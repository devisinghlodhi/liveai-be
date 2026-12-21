import { Injectable, Logger, NotFoundException } from '@nestjs/common';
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
  WS,
} from '@liveai/protocol';
import { z } from 'zod';
import { CourseService } from '../course/course.service.js';
import { LessonService } from '../lesson/lesson.service.js';
import { SessionService, type TutorSession } from '../lesson/session.service.js';
import { learner } from '../learner/learner.js';
import { LessonsRepository } from '../storage/lessons.repository.js';
import { runContext } from './run-context.js';

type Ack = { ok: boolean; code?: string; message?: string; [k: string]: unknown };

/** What the player and the course pages can ask for. Output goes to the reply of the request that caused it. */
@Injectable()
export class TutorService {
  private readonly log = new Logger('Tutor');

  constructor(
    private readonly sessions: SessionService,
    private readonly lessons: LessonService,
    private readonly repo: LessonsRepository,
    private readonly courses: CourseService,
  ) {}

  /** Run one action. Resolves with its answer; longer work continues in the reply (see hold). */
  async run(sessionId: string, action: string, body: unknown): Promise<Ack> {
    const emit = (event: string) => (data: unknown) => runContext.getStore()?.emit(event, data);
    // the browser makes up its session id, so it only counts within its own space
    const s = this.sessions.getOrCreate(`${learner().id}-${sessionId}`, () => ({
      event: emit(WS.event),
      status: emit(WS.status),
      error: emit(WS.error),
      course: emit(COURSE_WS.event),
      courseStatus: emit(COURSE_WS.status),
    }));
    const act = <T extends z.ZodType>(schema: T, fn: (p: z.infer<T>) => Promise<object | void>) => this.act(s, schema, body, fn);
    switch (action) {
      case WS.ask:
        return act(askPayload, (p) => this.lessons.ask(s, p));
      case WS.cancel:
        return act(cancelPayload, (p) => this.lessons.cancel(s, p.lessonId));
      case WS.continue:
        return act(continuePayload, async (p) => void (await this.lessons.continueLesson(s, p.lessonId)));
      case WS.checkAnswer:
        return act(checkAnswerPayload, async (p) => {
          if (!(await this.repo.get(p.lessonId))) throw new NotFoundException('Lesson not found');
          await this.repo.addQuestion({ id: crypto.randomUUID(), lessonId: p.lessonId, position: { check: p.checkId }, transcript: `[check ${p.checkId}] ${p.answer}`, intent: 'check' });
        });
      case COURSE_WS.create:
        return act(courseCreatePayload, (p) => this.courses.create(s, p.request));
      case COURSE_WS.regenerate:
        return act(courseRegeneratePayload, (p) => this.courses.regenerate(s, p.courseId, p.note));
      case COURSE_WS.continuePlan:
        return act(courseContinuePayload, (p) => this.courses.continuePlan(s, p.courseId));
      case COURSE_WS.cancel:
        return act(courseContinuePayload, (p) => this.courses.cancel(s, p.courseId));
      case COURSE_WS.section:
        return act(sectionPayload, (p) => this.courses.planSection(s, p.courseId, p.sectionId));
      case COURSE_WS.prepareAll:
        return act(courseContinuePayload, (p) => this.courses.prepareAll(s, p.courseId));
      case COURSE_WS.openClass:
        return act(classOpenPayload, (p) => this.courses.openClass(s, p));
      case COURSE_WS.prefetch:
        return act(classOpenPayload, (p) => this.courses.prefetch(s, p.courseId, p.classId));
      default:
        return { ok: false, code: 'bad_request', message: `Unknown action "${action}"` };
    }
  }

  private async act<T extends z.ZodType>(s: TutorSession, schema: T, body: unknown, fn: (p: z.infer<T>) => Promise<object | void>): Promise<Ack> {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const message = z.prettifyError(parsed.error);
      s.sink.error({ code: 'bad_request', message, retryable: false });
      return { ok: false, code: 'bad_request', message };
    }
    try {
      return { ok: true, ...(await fn(parsed.data)) };
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (!status || status >= 500) this.log.error(`action failed: ${(e as Error).stack ?? e}`);
      const code = status === 404 ? 'not_found' : 'internal';
      s.sink.error({ code, message: (e as Error).message, retryable: code === 'internal', action: 'retry' });
      return { ok: false, code, message: (e as Error).message };
    }
  }
}
