import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayInit,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import {
  askPayload,
  cancelPayload,
  checkAnswerPayload,
  classOpenPayload,
  continuePayload,
  COURSE_WS,
  courseContinuePayload,
  courseCreatePayload,
  courseRegeneratePayload,
  sectionPayload,
  sessionJoin,
  WS,
  type SessionJoined,
} from '@liveai/protocol';
import { z } from 'zod';
import { env } from '../config/env.js';
import { tokenMatches } from '../auth/local-token.js';
import { CourseService } from '../course/course.service.js';
import { LessonService } from '../lesson/lesson.service.js';
import { SessionService, type TutorSession } from '../lesson/session.service.js';
import { LessonsRepository } from '../storage/lessons.repository.js';

const room = (sessionId: string) => `s:${sessionId}`;

/** Socket.IO namespace /tutor; one room per tutor session; auth by the local token. */
@WebSocketGateway({ namespace: WS.namespace, cors: { origin: env.webOrigins, credentials: true } })
export class TutorGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit {
  /** Generation keeps running this long with no client, so a reload or short network drop loses nothing. */
  static readonly ORPHAN_MS = 60_000;
  private orphanTimers = new Map<string, NodeJS.Timeout>();
  private readonly log = new Logger('TutorGateway');
  @WebSocketServer() server!: Server;

  constructor(
    private readonly sessions: SessionService,
    private readonly lessons: LessonService,
    private readonly repo: LessonsRepository,
    private readonly courses: CourseService,
  ) {}

  afterInit(server: Server) {
    server.use((socket, next) => {
      if (tokenMatches(socket.handshake.auth?.token)) return next();
      next(new Error('unauthorized'));
    });
  }

  handleConnection(socket: Socket) {
    this.log.debug(`connected ${socket.id}`);
  }

  async handleDisconnect(socket: Socket) {
    const sid = socket.data.sessionId as string | undefined;
    if (!sid) return;
    const left = await this.server.in(room(sid)).fetchSockets();
    if (left.length) return;
    clearTimeout(this.orphanTimers.get(sid));
    this.orphanTimers.set(
      sid,
      setTimeout(() => {
        this.orphanTimers.delete(sid);
        const s = this.sessions.get(sid);
        if (s?.active) {
          this.log.log(`no client for ${TutorGateway.ORPHAN_MS / 1000}s: stopping generation (lesson can be continued)`);
          void this.sessions.stop(s, 'cancel');
        }
      }, TutorGateway.ORPHAN_MS),
    );
  }

  private parse<T extends z.ZodType>(schema: T, body: unknown, socket: Socket): z.infer<T> | null {
    const r = schema.safeParse(body);
    if (!r.success) {
      socket.emit(WS.error, { code: 'bad_request', message: z.prettifyError(r.error), retryable: false });
      return null;
    }
    return r.data;
  }

  private session(socket: Socket): TutorSession | null {
    const id = socket.data.sessionId as string | undefined;
    const s = id ? this.sessions.get(id) : undefined;
    if (!s) socket.emit(WS.error, { code: 'no_session', message: 'Join a session first', retryable: true });
    return s ?? null;
  }

  @SubscribeMessage(WS.join)
  async join(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(sessionJoin, body ?? {}, socket);
    if (!p) return;
    const s = this.sessions.getOrCreate(p.sessionId, (sid) => ({
      event: (e) => this.server.to(room(sid)).emit(WS.event, e),
      status: (st) => this.server.to(room(sid)).emit(WS.status, st),
      error: (err) => this.server.to(room(sid)).emit(WS.error, err),
      course: (m) => this.server.to(room(sid)).emit(COURSE_WS.event, m),
      courseStatus: (m) => this.server.to(room(sid)).emit(COURSE_WS.status, m),
    }));
    // two tabs: the last one to join takes control, the other is told
    const others = await this.server.in(room(s.id)).fetchSockets();
    for (const o of others) {
      if (o.id === socket.id) continue;
      o.emit(WS.takenOver, {});
      o.leave(room(s.id));
    }
    socket.data.sessionId = s.id;
    clearTimeout(this.orphanTimers.get(s.id));
    this.orphanTimers.delete(s.id);
    await socket.join(room(s.id));
    if (p.lessonId) s.lessonId = p.lessonId;
    const joined: SessionJoined = { sessionId: s.id, lessonId: s.lessonId, generating: !!s.active };
    socket.emit(WS.joined, joined);
    // replay events missed while disconnected, from the DB
    if (p.lessonId && p.lastSeq !== undefined) {
      const missed = await this.repo.events(p.lessonId, p.lastSeq);
      for (const e of missed) socket.emit(WS.event, e);
      if (s.active?.lessonId === p.lessonId) socket.emit(WS.status, { state: 'streaming', lessonId: p.lessonId, provider: 'resumed' });
    }
  }

  @SubscribeMessage(WS.ask)
  async ask(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const s = this.session(socket);
    const p = s && this.parse(askPayload, body, socket);
    if (!s || !p) return;
    try {
      await this.lessons.ask(s, p);
    } catch (e) {
      this.log.error(`ask failed: ${(e as Error).stack ?? e}`);
      s.sink.error({ code: 'internal', message: (e as Error).message, retryable: true, action: 'retry' });
    }
  }

  /** The player paused for a question; generation keeps running in the background. */
  @SubscribeMessage(WS.interrupt)
  interrupt() {
    return { ok: true };
  }

  @SubscribeMessage(WS.cancel)
  async cancel(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const s = this.session(socket);
    const p = s && this.parse(cancelPayload, body, socket);
    if (s && p) await this.lessons.cancel(s, p.lessonId);
  }

  @SubscribeMessage(WS.continue)
  async continueLesson(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const s = this.session(socket);
    const p = s && this.parse(continuePayload, body, socket);
    if (s && p) await this.lessons.continueLesson(s, p.lessonId);
  }

  @SubscribeMessage(WS.checkAnswer)
  async checkAnswer(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const s = this.session(socket);
    const p = s && this.parse(checkAnswerPayload, body, socket);
    if (!s || !p) return;
    await this.repo.addQuestion({ id: crypto.randomUUID(), lessonId: p.lessonId, position: { check: p.checkId }, transcript: `[check ${p.checkId}] ${p.answer}`, intent: 'check' });
  }

  /* ------------------------------------------------------------ courses */

  /** Runs a course action and answers the socket ack; errors become an ack with ok: false. */
  private async courseAction<T>(socket: Socket, fn: (s: TutorSession) => Promise<T>): Promise<T | { ok: false; code: string; message: string }> {
    const s = this.session(socket);
    if (!s) return { ok: false, code: 'no_session', message: 'Join a session first' };
    try {
      return await fn(s);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (!status || status >= 500) this.log.error(`course action failed: ${(e as Error).stack ?? e}`);
      return { ok: false, code: status === 404 ? 'not_found' : 'internal', message: (e as Error).message };
    }
  }

  @SubscribeMessage(COURSE_WS.create)
  createCourse(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(courseCreatePayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid course request' };
    return this.courseAction(socket, async (s) => ({ ok: true, ...(await this.courses.create(s, p.request)) }));
  }

  @SubscribeMessage(COURSE_WS.regenerate)
  regenerateCourse(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(courseRegeneratePayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, async (s) => ({ ok: true, ...(await this.courses.regenerate(s, p.courseId, p.note)) }));
  }

  @SubscribeMessage(COURSE_WS.continuePlan)
  continuePlan(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(courseContinuePayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, async (s) => ({ ok: true, ...(await this.courses.continuePlan(s, p.courseId)) }));
  }

  @SubscribeMessage(COURSE_WS.cancel)
  cancelPlan(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(courseContinuePayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, async (s) => {
      await this.courses.cancel(s, p.courseId);
      return { ok: true };
    });
  }

  @SubscribeMessage(COURSE_WS.section)
  planSection(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(sectionPayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, (s) => this.courses.planSection(s, p.courseId, p.sectionId));
  }

  @SubscribeMessage(COURSE_WS.prepareAll)
  prepareAll(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(courseContinuePayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, (s) => this.courses.prepareAll(s, p.courseId));
  }

  @SubscribeMessage(COURSE_WS.openClass)
  openClass(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(classOpenPayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, (s) => this.courses.openClass(s, p));
  }

  @SubscribeMessage(COURSE_WS.prefetch)
  prefetchClass(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(classOpenPayload, body, socket);
    if (!p) return { ok: false, code: 'bad_request', message: 'Invalid request' };
    return this.courseAction(socket, (s) => this.courses.prefetch(s, p.courseId, p.classId));
  }
}
