import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { GenerationsRepository } from '../storage/generations.repository.js';
import type { CourseEventMessage, CourseStatusMessage, GenStatus, LessonEvent, ServerError } from '@liveai/protocol';

/** Where a session's output goes (the gateway emits to the session's room). */
export interface Sink {
  event(e: LessonEvent): void;
  status(s: GenStatus): void;
  error(e: ServerError): void;
  /** Course plan events and status (optional: tests and prefetch sinks may ignore them). */
  course?(m: CourseEventMessage): void;
  courseStatus?(m: CourseStatusMessage): void;
}

export interface Generation {
  id: string;
  lessonId: string;
  kind: 'lesson' | 'followup' | 'continue' | 'class' | 'plan';
  abort: AbortController;
  /** Why it was aborted: user cancel, a newer question, or shutdown. */
  reason?: 'cancel' | 'preempt' | 'shutdown';
  done: Promise<void>;
}

export interface TutorSession {
  id: string;
  lessonId: string | null;
  active: Generation | null;
  sink: Sink;
  lastAskAt: number;
}

/** How often a generation reports that it is alive and checks whether it should stop. */
const BEAT_MS = 1000;
const STOP_WAIT_MS = 10_000;

/** Tutor session state: active lesson, generation status, abort controllers. One active generation per session. */
@Injectable()
export class SessionService {
  private readonly log = new Logger('Sessions');
  private sessions = new Map<string, TutorSession>();
  private beats = new Map<string, NodeJS.Timeout>();

  constructor(private readonly generations: GenerationsRepository) {}

  /** A generation starts: record it, keep reporting, and stop it when another request asks to. */
  async begin(s: TutorSession, gen: Generation) {
    s.active = gen;
    await this.generations.start({ id: gen.id, sessionId: s.id, lessonId: gen.lessonId, kind: gen.kind });
    const beat = async () => {
      const reason = await this.generations.beat(gen.id, gen.lessonId).catch((e: Error) => void this.log.warn(`heartbeat failed: ${e.message}`));
      if (reason && !gen.abort.signal.aborted) {
        gen.reason = reason as Generation['reason'];
        gen.abort.abort();
      }
      if (this.beats.has(gen.id)) this.beats.set(gen.id, setTimeout(beat, BEAT_MS));
    };
    this.beats.set(gen.id, setTimeout(beat, BEAT_MS));
  }

  async finish(s: TutorSession, gen: Generation) {
    clearTimeout(this.beats.get(gen.id));
    this.beats.delete(gen.id);
    await this.generations.finish(gen.id).catch((e: Error) => this.log.warn(`could not close generation: ${e.message}`));
    if (s.active === gen) s.active = null;
  }

  /** What this session is generating, here or on another copy of the server. */
  async running(s: TutorSession): Promise<{ lessonId: string; kind: string } | null> {
    return s.active ?? (await this.generations.live({ sessionId: s.id }))[0] ?? null;
  }

  getOrCreate(id: string | undefined, sink: (sessionId: string) => Sink): TutorSession {
    const sid = id && /^[\w-]{8,128}$/.test(id) ? id : randomUUID();
    let s = this.sessions.get(sid);
    if (!s) {
      s = { id: sid, lessonId: null, active: null, sink: sink(sid), lastAskAt: 0 };
      this.sessions.set(sid, s);
    }
    return s;
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  all() {
    return [...this.sessions.values()];
  }

  /**
   * Abort the session's active generation and wait for it to wind down, wherever it runs. With a lessonId, also
   * whatever else is writing that lesson (a prefetched class), so two generations never write to one lesson.
   */
  async stop(s: TutorSession, reason: 'cancel' | 'preempt' | 'shutdown', lessonId?: string) {
    const g = s.active;
    if (g) {
      g.reason = reason;
      g.abort.abort();
      await g.done.catch(() => {});
    }
    if (reason !== 'shutdown') await this.stopWhere({ sessionId: s.id, lessonId }, reason);
  }

  /** Stop generations by session or lesson through the database, and wait until they are gone (or dead). */
  async stopWhere(where: { sessionId?: string; lessonId?: string }, reason: 'cancel' | 'preempt') {
    const until = Date.now() + STOP_WAIT_MS;
    let asked = false;
    for (;;) {
      const live = await this.generations.live(where);
      if (!live.length || Date.now() > until) return;
      if (!asked) await this.generations.askToStop(live.map((g) => g.id), reason);
      asked = true;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
