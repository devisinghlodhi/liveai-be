import { Injectable } from '@nestjs/common';
import type { LessonEvent, LessonSummary } from '@liveai/protocol';
import { PrismaService } from './prisma.service.js';

export type LessonStatus = LessonSummary['status'];

@Injectable()
export class LessonsRepository {
  constructor(private readonly db: PrismaService) {}

  create(data: { id: string; provider: string; model: string | null; promptVersion: string; language: string; title?: string; kind?: 'quick' | 'class'; courseId?: string }) {
    return this.db.lesson.create({ data: { ...data, status: 'generating' } });
  }

  get(id: string) {
    return this.db.lesson.findUnique({ where: { id } });
  }

  async update(id: string, data: Partial<{ title: string; status: LessonStatus; durationMs: number; lastPosition: object; model: string; provider: string }>) {
    await this.db.lesson.updateMany({ where: { id }, data });
  }

  async list(): Promise<LessonSummary[]> {
    // course classes are listed with their course, not here
    const rows = await this.db.lesson.findMany({ where: { kind: 'quick' }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { questions: true } } } });
    return rows.map((r) => this.summary(r, r._count.questions));
  }

  summary(r: NonNullable<Awaited<ReturnType<LessonsRepository['get']>>>, questionCount?: number): LessonSummary {
    return {
      id: r.id,
      title: r.title,
      status: r.status as LessonStatus,
      provider: r.provider,
      model: r.model,
      language: r.language,
      createdAt: r.createdAt.toISOString(),
      durationMs: r.durationMs,
      lastPosition: (r.lastPosition as LessonSummary['lastPosition']) ?? null,
      questionCount,
    };
  }

  /** A class lesson whose course plan was replaced becomes a quick class, so nothing taken is lost. */
  async detachFromCourse(id: string) {
    await this.db.lesson.updateMany({ where: { id }, data: { kind: 'quick', courseId: null } });
  }

  async delete(id: string) {
    // events and questions cascade; orphaned audio is left to the TTS cache LRU
    await this.db.lesson.deleteMany({ where: { id } });
  }

  /** Idempotent by (lessonId, seq). */
  async appendEvents(events: LessonEvent[]) {
    if (!events.length) return;
    await this.db.$transaction(
      events.map((e) =>
        this.db.lessonEvent.upsert({
          where: { lessonId_seq: { lessonId: e.lessonId, seq: e.seq } },
          create: { lessonId: e.lessonId, seq: e.seq, type: e.t, payload: e as object, branchId: e.branch ?? 'main' },
          update: {},
        }),
      ),
    );
  }

  async events(lessonId: string, afterSeq = -1): Promise<LessonEvent[]> {
    const rows = await this.db.lessonEvent.findMany({ where: { lessonId, seq: { gt: afterSeq } }, orderBy: { seq: 'asc' } });
    return rows.map((r) => r.payload as unknown as LessonEvent);
  }

  async maxSeq(lessonId: string): Promise<number> {
    const r = await this.db.lessonEvent.aggregate({ where: { lessonId }, _max: { seq: true } });
    return r._max.seq ?? -1;
  }

  /** Lessons left "generating" by a crash or restart become "incomplete". */
  async markInterrupted() {
    const r = await this.db.lesson.updateMany({ where: { status: 'generating' }, data: { status: 'incomplete' } });
    return r.count;
  }

  addQuestion(q: { id: string; lessonId: string | null; position?: object; transcript: string; intent?: string; latencyMs?: number }) {
    return this.db.question.create({ data: q });
  }

  async setQuestionResult(id: string, data: { intent?: string; latencyMs?: number }) {
    await this.db.question.updateMany({ where: { id }, data });
  }
}
