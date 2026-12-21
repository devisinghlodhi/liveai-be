import { Injectable } from '@nestjs/common';
import type {
  ClassEvent,
  ClassKind,
  ClassLength,
  ClassState,
  CourseClassInfo,
  CourseDepth,
  CourseDetail,
  CourseRequest,
  CourseStatus,
  CourseSummary,
  Level,
  SectionEvent,
  SectionState,
} from '@liveai/protocol';
import { learner } from '../learner/learner.js';
import { PrismaService } from './prisma.service.js';

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The asking learner's courses, their sections and classes. A class's lesson lives in the Lesson table. */
@Injectable()
export class CoursesRepository {
  constructor(private readonly db: PrismaService) {}

  create(data: { id: string; request: CourseRequest; provider: string; model: string | null; promptVersion: string; matchKey: string | null }) {
    const r = data.request;
    return this.db.course.create({
      data: {
        id: data.id,
        ownerId: learner().id,
        originId: data.id,
        matchKey: data.matchKey,
        title: r.topic.slice(0, 120),
        topic: r.topic,
        goal: r.goal || null,
        knownAlready: r.knownAlready || null,
        focus: r.focus,
        level: r.level,
        depth: r.depth,
        classLength: r.classLength,
        practice: r.practice,
        language: r.language,
        note: r.note || null,
        skipped: [],
        status: 'planning',
        provider: data.provider,
        model: data.model,
        promptVersion: data.promptVersion,
      },
    });
  }

  get(id: string) {
    return this.db.course.findFirst({ where: { id, ownerId: learner().id } });
  }

  async update(id: string, data: Partial<{ title: string; description: string; example: string | null; status: CourseStatus; skipped: string[]; reason: string | null; lastClassId: string; provider: string; model: string | null; promptVersion: string; note: string | null; matchKey: string | null; originId: string }>) {
    await this.db.course.updateMany({ where: { id, ownerId: learner().id }, data });
  }

  async delete(id: string) {
    // sections, classes and the classes' lessons cascade
    await this.db.course.deleteMany({ where: { id, ownerId: learner().id } });
  }

  async addSection(courseId: string, ev: SectionEvent) {
    const order = await this.db.courseSection.count({ where: { courseId } });
    await this.db.courseSection.create({ data: { courseId, id: ev.id, order, title: ev.title, summary: ev.summary, objectives: ev.objectives, topics: ev.topics, minutes: ev.minutes, status: 'planned' } });
  }

  async updateSection(courseId: string, id: string, data: Partial<{ status: SectionState; minutes: number }>) {
    await this.db.courseSection.updateMany({ where: { courseId, id }, data });
    // counts as activity, so the section isn't taken for abandoned before its generation starts
    if (data.status === 'planning') await this.db.course.updateMany({ where: { id: courseId }, data: { updatedAt: new Date() } });
  }

  getSection(courseId: string, id: string) {
    return this.db.courseSection.findFirst({ where: { courseId, id, course: { ownerId: learner().id } } });
  }

  /** Classes are ordered by section, then by position in the section (sections are written in any order). */
  async addClass(courseId: string, ev: ClassEvent) {
    const sec = await this.db.courseSection.findUnique({ where: { courseId_id: { courseId, id: ev.section } }, select: { order: true } });
    const inSection = await this.db.courseClass.count({ where: { courseId, sectionId: ev.section } });
    const order = (sec?.order ?? 0) * 1000 + inSection;
    await this.db.courseClass.create({
      data: { courseId, id: ev.id, sectionId: ev.section, order, kind: ev.kind, title: ev.title, objectives: ev.objectives, concepts: ev.concepts, prereq: ev.prereq, minutes: ev.minutes },
    });
  }

  /** Remove a section's classes (to write them again); taken lessons are detached by the caller. */
  async clearSectionClasses(courseId: string, sectionId: string) {
    await this.db.courseClass.deleteMany({ where: { courseId, sectionId } });
  }

  /** Remove the plan (for "regenerate"); classes listed in `keep` (already taken) stay. */
  async clearPlan(courseId: string, keep: string[] = []) {
    await this.db.courseClass.deleteMany({ where: { courseId, id: { notIn: keep } } });
    const keptSections = (await this.db.courseClass.findMany({ where: { courseId }, select: { sectionId: true } })).map((c) => c.sectionId);
    await this.db.courseSection.deleteMany({ where: { courseId, id: { notIn: keptSections } } });
  }

  getClass(courseId: string, id: string) {
    return this.db.courseClass.findFirst({ where: { courseId, id, course: { ownerId: learner().id } } });
  }

  async updateClass(courseId: string, id: string, data: Partial<{ title: string; removed: boolean; lessonId: string | null; summary: string[]; completedAt: Date | null; rewrite: boolean }>) {
    await this.db.courseClass.updateMany({ where: { courseId, id }, data });
  }

  classByLesson(lessonId: string) {
    return this.db.courseClass.findFirst({ where: { lessonId } });
  }

  async list(): Promise<CourseSummary[]> {
    const rows = await this.db.course.findMany({
      where: { ownerId: learner().id },
      orderBy: { updatedAt: 'desc' },
      include: { classes: { where: { removed: false }, select: { minutes: true, completedAt: true } }, sections: { select: { minutes: true, status: true } } },
    });
    return rows.map((r) => ({
      ...this.base(r),
      classCount: r.classes.length,
      completedCount: r.classes.filter((c) => c.completedAt).length,
      totalMinutes: plannedMinutes(r.sections, r.classes),
    }));
  }

  async detail(id: string): Promise<CourseDetail | null> {
    const r = await this.db.course.findFirst({
      where: { id, ownerId: learner().id },
      include: { sections: { orderBy: { order: 'asc' } }, classes: { where: { removed: false }, orderBy: { order: 'asc' } } },
    });
    if (!r) return null;
    const lessonIds = r.classes.flatMap((c) => (c.lessonId ? [c.lessonId] : []));
    const lessons = new Map((await this.db.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, status: true } })).map((l) => [l.id, l.status]));
    const classes: CourseClassInfo[] = r.classes.map((c) => ({
      id: c.id,
      sectionId: c.sectionId,
      order: c.order,
      kind: c.kind as ClassKind,
      title: c.title,
      objectives: arr(c.objectives),
      concepts: arr(c.concepts),
      prereq: arr(c.prereq),
      minutes: c.minutes,
      state: classState(c.lessonId ? lessons.get(c.lessonId) : undefined),
      lessonId: c.lessonId && lessons.has(c.lessonId) ? c.lessonId : null,
      completed: !!c.completedAt,
    }));
    // sections that lost all their classes (removed) are still shown, so the plan's shape stays recognisable
    return {
      ...this.base(r),
      classCount: classes.length,
      completedCount: classes.filter((c) => c.completed).length,
      totalMinutes: plannedMinutes(r.sections, classes),
      description: r.description,
      example: r.example ?? null,
      goal: r.goal,
      knownAlready: r.knownAlready,
      focus: arr(r.focus),
      practice: r.practice,
      skipped: arr(r.skipped),
      reason: r.reason,
      sections: r.sections.map((s) => ({
        id: s.id,
        order: s.order,
        title: s.title,
        summary: s.summary,
        objectives: arr(s.objectives),
        topics: arr(s.topics),
        minutes: s.minutes || classes.filter((c) => c.sectionId === s.id).reduce((a, c) => a + c.minutes, 0),
        state: s.status as SectionState,
      })),
      classes,
    };
  }

  /** Summaries of completed classes before `order`, most recent last: context for the next class. */
  async covered(courseId: string, beforeOrder: number) {
    const rows = await this.db.courseClass.findMany({ where: { courseId, removed: false, order: { lt: beforeOrder } }, orderBy: { order: 'asc' } });
    return rows.map((c) => ({ id: c.id, order: c.order, title: c.title, objectives: arr(c.objectives), concepts: arr(c.concepts), summary: c.summary ? arr(c.summary) : null, completed: !!c.completedAt }));
  }

  async classesAfter(courseId: string, order: number, take = 2) {
    return this.db.courseClass.findMany({ where: { courseId, removed: false, order: { gt: order } }, orderBy: { order: 'asc' }, take });
  }

  private base(r: { id: string; title: string; topic: string; depth: string; classLength: string; level: string; language: string; status: string; createdAt: Date; lastClassId: string | null }) {
    return {
      id: r.id,
      title: r.title,
      topic: r.topic,
      depth: r.depth as CourseDepth,
      classLength: r.classLength as ClassLength,
      level: r.level as Level,
      language: r.language,
      status: r.status as CourseStatus,
      createdAt: r.createdAt.toISOString(),
      lastClassId: r.lastClassId,
    };
  }
}

/** Planned time: section budgets, or the written classes' minutes where a section has no budget. */
function plannedMinutes(sections: { minutes: number }[], classes: { minutes: number }[]) {
  const budget = sections.reduce((a, s) => a + s.minutes, 0);
  return budget > 0 ? budget : classes.reduce((a, c) => a + c.minutes, 0);
}

function classState(lessonStatus: string | undefined): ClassState {
  if (!lessonStatus) return 'planned';
  if (lessonStatus === 'generating') return 'generating';
  if (lessonStatus === 'complete') return 'ready';
  return 'partial';
}
