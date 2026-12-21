import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

/** A generation that has not reported for this long is dead (its server stopped or was cut off). */
export const STALE_MS = 15_000;

/** Which generations are running, on any copy of the server. */
@Injectable()
export class GenerationsRepository {
  constructor(private readonly db: PrismaService) {}

  async start(g: { id: string; sessionId: string; lessonId: string; kind: string }) {
    await this.db.generation.create({ data: { ...g, heartbeatAt: new Date() } });
  }

  /** Report that a generation is alive; answers why it should stop, if someone asked. */
  async beat(id: string, lessonId: string): Promise<string | null> {
    const rows = await this.db.generation.updateManyAndReturn({ where: { id }, data: { heartbeatAt: new Date(), lessonId }, select: { cancel: true } });
    return rows[0]?.cancel ?? null;
  }

  async finish(id: string) {
    await this.db.generation.deleteMany({ where: { id } });
  }

  /** Live generations of a session, or for a lesson or course. */
  live(where: { sessionId?: string; lessonId?: string } = {}) {
    const any = [...(where.sessionId ? [{ sessionId: where.sessionId }] : []), ...(where.lessonId ? [{ lessonId: where.lessonId }] : [])];
    return this.db.generation.findMany({ where: { heartbeatAt: { gt: new Date(Date.now() - STALE_MS) }, ...(any.length ? { OR: any } : {}) } });
  }

  async askToStop(ids: string[], reason: string) {
    await this.db.generation.updateMany({ where: { id: { in: ids } }, data: { cancel: reason } });
  }

  /** Lessons and plans whose generation died become "incomplete" / "failed", so they can be continued. */
  async reconcile(): Promise<number> {
    const before = new Date(Date.now() - STALE_MS);
    await this.db.generation.deleteMany({ where: { heartbeatAt: { lte: before } } });
    const notIn = (await this.db.generation.findMany({ select: { lessonId: true } })).map((g) => g.lessonId);
    const lessons = await this.db.lesson.updateMany({ where: { status: 'generating', updatedAt: { lte: before }, id: { notIn } }, data: { status: 'incomplete' } });
    const courses = await this.db.course.updateMany({ where: { status: 'planning', updatedAt: { lte: before }, id: { notIn } }, data: { status: 'failed' } });
    const sections = await this.db.courseSection.updateMany({ where: { status: 'planning', courseId: { notIn }, course: { updatedAt: { lte: before } } }, data: { status: 'failed' } });
    return lessons.count + courses.count + sections.count;
  }
}
