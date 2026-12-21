import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DEFAULT_SETTINGS, focusSuggestions, teachingLanguage, type CourseRequest, type FocusSuggestions, type LessonEvent } from '@liveai/protocol';
import { env } from '../config/env.js';
import { learner, LOCAL_LEARNER } from '../learner/learner.js';
import { PrismaService } from './prisma.service.js';

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const json = (v: unknown) => v as object;

/** The same request however it is typed: capitals, spacing, quotes and sentence marks don't count (C++, C# and 3.14 stay apart). */
export function normalizeRequest(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/["'`“”‘’]/g, '')
    .replace(/(?:[?.,;:।…]|(?<!\d)!)+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const language = (code: string) => teachingLanguage(code).code;

export const lessonKey = (question: string, level: string, lang: string) => {
  const q = normalizeRequest(question);
  return q ? hash(['lesson', q, level, language(lang)]) : null;
};

export const courseKey = (r: CourseRequest) => {
  const n = (s?: string | null) => normalizeRequest(s ?? '');
  return n(r.topic) ? hash(['course', n(r.topic), n(r.goal), n(r.knownAlready), r.focus.map(n).sort(), r.level, r.depth, r.classLength, r.practice, language(r.language), n(r.note)]) : null;
};

/** A class of one plan. Its wording counts, because copies of a plan write their later sections separately. */
export const classKey = (originId: string, c: { id: string; kind: string; title: string; objectives: unknown; concepts: unknown }) =>
  hash(['class', originId, c.id, c.kind, c.title, c.objectives, c.concepts]);

const suggestKey = (topic: string, lang: string) => `suggest:${hash([normalizeRequest(topic), language(lang)])}`;
const BACKFILLED = 'reuse.backfilled';
/** How many equal lessons or courses to look at, newest first. */
const CANDIDATES = 5;

/**
 * What was made for one learner serves others who ask for the same, without a model call. They get a copy of their
 * own, so their questions, edits and deletions stay theirs, and nothing personal (questions, progress) is copied.
 * This is the only place that reads across learners.
 */
@Injectable()
export class ReuseService implements OnModuleInit {
  private readonly log = new Logger('Reuse');

  constructor(private readonly db: PrismaService) {}

  async onModuleInit() {
    await this.backfill();
    // your own computer: what was made before spaces existed is yours; online it is only a source for copies
    if (env.browserSpaces) return;
    const mine = { where: { ownerId: null }, data: { ownerId: LOCAL_LEARNER } };
    await this.db.lesson.updateMany(mine);
    await this.db.course.updateMany(mine);
  }

  /** Copy a finished lesson that matches the key to the learner; answers its events, or null if there is none. */
  async copyLesson(key: string | null, to: { id: string; title?: string; courseId?: string }): Promise<LessonEvent[] | null> {
    if (!key) return null;
    const found = await this.db.lesson.findMany({ where: { matchKey: key, status: 'complete' }, orderBy: { createdAt: 'desc' }, take: CANDIDATES });
    for (const src of found) {
      const rows = await this.db.lessonEvent.findMany({ where: { lessonId: src.id, branchId: 'main' }, orderBy: { seq: 'asc' } });
      // later intents belong to someone's questions; a revised lesson was reshaped by them
      const main = rows.map((r) => r.payload as unknown as LessonEvent).filter((e, i) => e.t !== 'error' && (e.t !== 'intent' || i === 0));
      if (main.some((e) => e.t === 'revise') || !main.some((e) => e.t === 'lesson_end')) continue;
      const events = main.map((e, seq) => ({ ...e, lessonId: to.id, seq }));
      const { provider, model, promptVersion, durationMs } = src;
      await this.db.$transaction([
        this.db.lesson.create({
          data: { id: to.id, ownerId: learner().id, matchKey: key, title: to.title ?? src.title, status: 'complete', provider, model, promptVersion, language: src.language, durationMs, kind: to.courseId ? 'class' : 'quick', courseId: to.courseId },
        }),
        this.db.lessonEvent.createMany({ data: events.map((e) => ({ lessonId: to.id, seq: e.seq, type: e.t, payload: json(e) })) }),
      ]);
      this.log.log(`served a saved lesson (${events.length} events)`);
      return events;
    }
    return null;
  }

  /** Copy a planned course that matches the request to the learner; answers its id, or null if there is none. */
  async copyCourse(key: string | null, r: CourseRequest): Promise<string | null> {
    if (!key) return null;
    const found = await this.db.course.findMany({ where: { matchKey: key, status: 'ready' }, orderBy: { createdAt: 'desc' }, take: CANDIDATES, include: { sections: true, classes: true } });
    const ready = (c: (typeof found)[number]) => c.sections.filter((s) => s.status === 'ready').length;
    const src = found.filter((c) => ready(c)).sort((a, b) => ready(b) - ready(a))[0];
    if (!src) return null;
    const id = randomUUID();
    await this.db.$transaction([
      this.db.course.create({
        data: {
          id,
          ownerId: learner().id,
          matchKey: key,
          originId: src.originId ?? src.id,
          title: src.title,
          description: src.description,
          example: src.example,
          skipped: json(src.skipped),
          reason: src.reason,
          status: 'ready',
          topic: r.topic,
          goal: r.goal || null,
          knownAlready: r.knownAlready || null,
          note: r.note || null,
          focus: r.focus,
          level: r.level,
          depth: r.depth,
          classLength: r.classLength,
          practice: r.practice,
          language: r.language,
          provider: src.provider,
          model: src.model,
          promptVersion: src.promptVersion,
        },
      }),
      this.db.courseSection.createMany({
        data: src.sections.map((s) => ({ ...s, courseId: id, objectives: json(s.objectives), topics: s.topics === null ? undefined : json(s.topics), status: s.status === 'ready' ? 'ready' : 'planned' })),
      }),
      this.db.courseClass.createMany({ data: src.classes.filter((c) => src.sections.some((s) => s.id === c.sectionId && s.status === 'ready')).map((c) => plainClass(c, id)) }),
    ]);
    this.log.log(`served a saved course plan (${src.sections.length} sections)`);
    return id;
  }

  /** Copy a section's classes from another copy of the same plan that has them already. */
  async copySection(courseId: string, sectionId: string): Promise<boolean> {
    const course = await this.db.course.findFirst({ where: { id: courseId, ownerId: learner().id }, include: { sections: { where: { id: sectionId } } } });
    const sec = course?.sections[0];
    if (!course?.originId || !sec) return false;
    const src = await this.db.courseSection.findFirst({
      where: { id: sectionId, title: sec.title, summary: sec.summary, status: 'ready', course: { originId: course.originId, id: { not: courseId }, matchKey: { not: null } } },
      select: { courseId: true },
    });
    const classes = src ? await this.db.courseClass.findMany({ where: { courseId: src.courseId, sectionId }, orderBy: { order: 'asc' } }) : [];
    if (!classes.length) return false;
    await this.db.courseClass.createMany({ data: classes.map((c) => plainClass(c, courseId)) });
    return true;
  }

  /** Focus suggestions are kept too: seeing the same choices is what makes two people's courses match. */
  async suggestions(topic: string, lang: string): Promise<FocusSuggestions | null> {
    const row = await this.db.setting.findUnique({ where: { key: suggestKey(topic, lang) } });
    const parsed = focusSuggestions.safeParse(row?.value);
    return parsed.success ? parsed.data : null;
  }

  async keepSuggestions(topic: string, lang: string, value: FocusSuggestions) {
    const key = suggestKey(topic, lang);
    await this.db.setting.upsert({ where: { key }, create: { key, value: json(value) }, update: { value: json(value) } });
  }

  /** Once: give what was made before this existed its keys. The level wasn't kept with a lesson; it was the one in Settings. */
  private async backfill() {
    if (await this.db.setting.findUnique({ where: { key: BACKFILLED } })) return;
    const settings = (await this.db.setting.findUnique({ where: { key: 'settings' } }))?.value as { level?: string } | undefined;
    const level = settings?.level ?? DEFAULT_SETTINGS.level;
    const lessons = await this.db.lesson.findMany({
      where: { matchKey: null, kind: 'quick', status: 'complete', provider: { not: 'mock' } },
      include: { questions: { where: { intent: 'lesson' }, orderBy: { createdAt: 'asc' }, take: 1 } },
    });
    for (const l of lessons) {
      const matchKey = l.questions[0]?.position === null ? lessonKey(l.questions[0].transcript, level, l.language) : null;
      if (matchKey) await this.db.lesson.update({ where: { id: l.id }, data: { matchKey } });
    }
    const courses = await this.db.course.findMany({ where: { matchKey: null, provider: { not: 'mock' } }, include: { classes: true } });
    for (const c of courses) {
      const originId = c.originId ?? c.id;
      const edited = c.classes.some((x) => x.removed);
      const request = { ...c, goal: c.goal ?? undefined, knownAlready: c.knownAlready ?? undefined, note: c.note ?? undefined, focus: Array.isArray(c.focus) ? c.focus.filter((f) => typeof f === 'string') : [] } as CourseRequest;
      await this.db.course.update({ where: { id: c.id }, data: { originId, matchKey: edited ? null : courseKey(request) } });
      for (const x of c.classes) if (x.lessonId) await this.db.lesson.updateMany({ where: { id: x.lessonId, provider: { not: 'mock' } }, data: { matchKey: classKey(originId, x) } });
    }
    await this.db.setting.upsert({ where: { key: BACKFILLED }, create: { key: BACKFILLED, value: true }, update: { value: true } });
    if (lessons.length || courses.length) this.log.log(`${lessons.length} lesson(s) and ${courses.length} course(s) can now be served again`);
  }
}

/** A class as planned, without anyone's progress. */
function plainClass(c: { id: string; sectionId: string; order: number; kind: string; title: string; objectives: unknown; concepts: unknown; prereq: unknown; minutes: number }, courseId: string) {
  return { courseId, id: c.id, sectionId: c.sectionId, order: c.order, kind: c.kind, title: c.title, objectives: json(c.objectives), concepts: json(c.concepts), prereq: json(c.prereq), minutes: c.minutes };
}
