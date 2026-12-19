import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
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

/** Tutor session state: active lesson, generation status, abort controllers. One active generation per session. */
@Injectable()
export class SessionService {
  private sessions = new Map<string, TutorSession>();

  getOrCreate(id: string | undefined, sink: (sessionId: string) => Sink): TutorSession {
    const sid = id && /^[\w-]{8,64}$/.test(id) ? id : randomUUID();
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

  /** Abort the session's active generation and wait for it to wind down. */
  async stop(s: TutorSession, reason: Generation['reason']) {
    const g = s.active;
    if (!g) return;
    g.reason = reason;
    g.abort.abort();
    await g.done.catch(() => {});
  }
}
