import { Test } from '@nestjs/testing';
import type { CourseEventMessage, CourseStatusMessage, GenStatus, LessonEvent, ServerError } from '@liveai/protocol';
import { freshDataDir } from '../../test/helpers.js';

freshDataDir();
const { CourseService } = await import('./course.service.js');
const { LessonService } = await import('../lesson/lesson.service.js');
const { SessionService } = await import('../lesson/session.service.js');
const { LlmRegistry } = await import('../llm/llm.registry.js');
const { PromptBuilder } = await import('../llm/prompt.builder.js');
const { StorageModule } = await import('../storage/storage.module.js');
const { LessonsRepository } = await import('../storage/lessons.repository.js');
const { SettingsService } = await import('../storage/settings.service.js');

describe('CourseService (mock provider)', () => {
  let courses: InstanceType<typeof CourseService>;
  let sessions: InstanceType<typeof SessionService>;
  let lessons: InstanceType<typeof LessonsRepository>;
  let settings: InstanceType<typeof SettingsService>;
  let prompts: InstanceType<typeof PromptBuilder>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [StorageModule], providers: [CourseService, LessonService, SessionService, LlmRegistry, PromptBuilder] }).compile();
    courses = mod.get(CourseService);
    sessions = mod.get(SessionService);
    lessons = mod.get(LessonsRepository);
    settings = mod.get(SettingsService);
    prompts = mod.get(PromptBuilder);
    await settings.update({ llmProvider: 'mock', mockDelayMs: 0, prefetchNextClass: true });
  });

  function session() {
    const out = { events: [] as LessonEvent[], status: [] as GenStatus[], errors: [] as ServerError[], plan: [] as CourseEventMessage[], planStatus: [] as CourseStatusMessage[] };
    const s = sessions.getOrCreate(undefined, () => ({
      event: (e) => out.events.push(e),
      status: (x) => out.status.push(x),
      error: (e) => out.errors.push(e),
      course: (m) => out.plan.push(m),
      courseStatus: (m) => out.planStatus.push(m),
    }));
    return { s, out };
  }

  async function planned(topic = 'Python', extra: object = {}) {
    const x = session();
    const { courseId } = await courses.create(x.s, { topic, depth: 'essentials', classLength: 'short', level: 'beginner', practice: true, language: 'en-IN', focus: [], ...extra });
    await courses.settle(x.s);
    return { ...x, courseId };
  }

  it('streams the outline, scales budgets to the depth, then writes the first section', async () => {
    const { out, courseId } = await planned();
    // outline run, then section 1 run
    expect(out.planStatus.map((x) => `${x.sectionId ?? 'outline'}:${x.state}`)).toEqual(['outline:thinking', 'outline:streaming', 'outline:done', 'sec1:thinking', 'sec1:streaming', 'sec1:done']);
    expect(out.plan[0].event).toMatchObject({ t: 'course_start', title: 'Python: a guided course' });
    const d = await courses.detail(courseId);
    expect(d.status).toBe('ready');
    expect(d.sections.map((x) => [x.id, x.state])).toEqual([['sec1', 'ready'], ['sec2', 'planned'], ['sec3', 'planned'], ['sec4', 'planned']]);
    expect(d.sections.reduce((a, x) => a + x.minutes, 0)).toBe(150); // essentials: 2.5 h whatever the class length
    expect(d.totalMinutes).toBe(150);
    // sec1: 30 min of 5-minute classes with practice = 5 lessons + 1 review
    expect(d.classes.map((c) => c.id)).toEqual(['sec1-c1', 'sec1-c2', 'sec1-c3', 'sec1-c4', 'sec1-c5', 'sec1-c6']);
    expect(d.classes.at(-1)).toMatchObject({ kind: 'review', minutes: 3 });
    expect(d.classes[1].prereq).toEqual(['sec1-c1']);
  });

  it('shorter classes mean more classes, not less time', async () => {
    const short = await planned('Go', { classLength: 'short', depth: 'expert' });
    const long = await planned('Go', { classLength: 'long', depth: 'expert' });
    const ds = await courses.detail(short.courseId);
    const dl = await courses.detail(long.courseId);
    expect(ds.totalMinutes).toBe(720);
    expect(dl.totalMinutes).toBe(720);
    expect(ds.classes.length).toBeGreaterThan(dl.classes.length * 2);
  });

  it('plans in Hindi when asked', async () => {
    const { courseId } = await planned('Python', { language: 'hi-IN' });
    const d = await courses.detail(courseId);
    expect(d.title).toMatch(/कोर्स/);
    expect(d.classes.at(-1)?.title).toMatch(/दोहराव/);
  });

  it('writes a section on request, queued, with ids and order after earlier sections', async () => {
    const { s, out, courseId } = await planned();
    expect(await courses.planSection(s, courseId, 'sec3')).toEqual({ ok: true, state: 'planning' });
    expect(await courses.planSection(s, courseId, 'sec3')).toMatchObject({ state: 'planning' }); // no duplicate run
    await courses.planSection(s, courseId, 'sec2');
    await courses.settle(s);
    const d = await courses.detail(courseId);
    expect(d.sections.map((x) => x.state)).toEqual(['ready', 'ready', 'ready', 'planned']);
    // sec3 was written before sec2, but classes still come in section order
    expect(d.classes.map((c) => c.sectionId)).toEqual([...d.classes.map((c) => c.sectionId)].sort());
    expect(out.planStatus.filter((x) => x.sectionId === 'sec3').at(-1)?.state).toBe('done');
    expect(await courses.planSection(s, courseId, 'sec3')).toEqual({ ok: true, state: 'ready' });
  });

  it('prepares all remaining sections', async () => {
    const { s, courseId } = await planned();
    expect(await courses.prepareAll(s, courseId)).toEqual({ ok: true, queued: 3 });
    await courses.settle(s);
    const d = await courses.detail(courseId);
    expect(d.sections.every((x) => x.state === 'ready')).toBe(true);
    expect(d.classes.reduce((a, c) => a + c.minutes, 0)).toBeGreaterThan(130); // close to the 150-minute budget
  });

  it('opens a class: generates it once with course context, then replays it', async () => {
    const { s, out, courseId } = await planned();
    const first = await courses.openClass(s, { courseId, classId: 'sec1-c2' });
    expect(first).toMatchObject({ ok: true, mode: 'generating' });
    await courses.settle(s);
    const lessonId = (first as { lessonId: string }).lessonId;
    expect(out.events.at(-1)?.t).toBe('lesson_end');
    expect(await lessons.get(lessonId)).toMatchObject({ kind: 'class', courseId, status: 'complete', title: 'Core building blocks' });
    expect((await lessons.list()).some((l) => l.id === lessonId)).toBe(false);
    expect(await courses.openClass(s, { courseId, classId: 'sec1-c2' })).toEqual({ ok: true, lessonId, mode: 'cached' });
  });

  it('builds the class prompt from what came before and what comes next', async () => {
    const { s, courseId } = await planned();
    await courses.openClass(s, { courseId, classId: 'sec1-c1' });
    await courses.settle(s);
    await courses.complete(courseId, 'sec1-c1');
    const d = await courses.detail(courseId);
    const ctx = await (courses as unknown as { classContext: (c: typeof d, id: string) => Promise<Parameters<typeof prompts.classLesson>[0]> }).classContext(d, 'sec1-c3');
    const p = prompts.classLesson(ctx, { level: 'beginner', language: 'en-IN', speed: 1, topicsCovered: '' });
    expect(p).toMatch(/THIS CLASS: 3 of 6, section 1 "First steps"/);
    expect(p).toMatch(/What it is for: Explain and use what it is for/); // c1's recap
    expect(p).toMatch(/\(planned; assume known\)/);
    expect(p).toMatch(/COMES NEXT \(do not teach these yet\): Practice 1: What it is for; Practice 1: Core building blocks/);
  });

  it('the section prompt carries the roadmap, the budget and what is already written', async () => {
    const { courseId } = await planned();
    const c = (await courses.detail(courseId));
    const user = prompts.planSection(
      { topic: 'Python', depth: 'essentials', classLength: 'short', level: 'beginner', practice: true, language: 'en-IN', focus: [] },
      { title: c.title, description: c.description, sections: c.sections, section: c.sections[1], count: { lessons: 7, review: 1, total: 8 }, written: [{ sectionTitle: 'First steps', classes: [{ id: 'sec1-c1', title: 'What it is for' }] }] },
    );
    expect(user).toMatch(/2\. Working with Python \(40 min\)  <- THIS SECTION/);
    expect(user).toMatch(/sec1-c1 What it is for/);
    expect(user).toMatch(/Write EXACTLY 8 classes: 7 classes and then 1 review class/);
  });

  it('completes classes and points to the next one', async () => {
    const { s, courseId } = await planned();
    await courses.openClass(s, { courseId, classId: 'sec1-c1' });
    await courses.settle(s);
    const r = await courses.complete(courseId, 'sec1-c1');
    expect(r.next?.id).toBe('sec1-c2');
    expect(r.course.completedCount).toBe(1);
  });

  it('prefetches the next class and attaches; halfway through a section it writes the next section', async () => {
    await settings.update({ mockDelayMs: 15 });
    try {
      const { s, out, courseId } = await planned();
      const pf = await courses.prefetch(s, courseId, 'sec1-c1');
      expect(pf).toMatchObject({ ok: true, classId: 'sec1-c2' });
      expect(await courses.prefetch(s, courseId, 'sec1-c1')).toMatchObject({ ok: false, reason: 'busy' });
      await new Promise((r) => setTimeout(r, 120));
      expect(out.events).toHaveLength(0);
      const open = await courses.openClass(s, { courseId, classId: 'sec1-c2' });
      expect(open).toMatchObject({ ok: true, mode: 'attached' });
      await courses.settle(s);
      expect(out.events.at(-1)?.t).toBe('lesson_end');
      // class 4 of 6 in sec1: sec2 gets written in the background
      expect(await courses.prefetch(s, courseId, 'sec1-c4')).toMatchObject({ section: 'sec2' });
      await courses.settle(s);
      expect((await courses.detail(courseId)).sections[1].state).toBe('ready');
    } finally {
      await settings.update({ mockDelayMs: 0 });
    }
  });

  it('does not prefetch when turned off', async () => {
    const { s, courseId } = await planned();
    await settings.update({ prefetchNextClass: false });
    expect(await courses.prefetch(s, courseId, 'sec1-c1')).toMatchObject({ ok: false, reason: 'disabled' });
    await settings.update({ prefetchNextClass: true });
  });

  it('renames, removes and resets classes', async () => {
    const { s, courseId } = await planned();
    await courses.patchClass(courseId, 'sec1-c3', { title: 'Hello world' });
    let d = await courses.patchClass(courseId, 'sec1-c6', { removed: true });
    expect(d.classes.find((c) => c.id === 'sec1-c3')?.title).toBe('Hello world');
    expect(d.classes.some((c) => c.id === 'sec1-c6')).toBe(false);
    const open = (await courses.openClass(s, { courseId, classId: 'sec1-c1' })) as { lessonId: string };
    await courses.settle(s);
    d = await courses.resetClass(courseId, 'sec1-c1');
    expect(d.classes[0]).toMatchObject({ state: 'planned', lessonId: null });
    expect(await lessons.get(open.lessonId)).toBeNull();
  });

  it('regenerating keeps taken classes as quick lessons', async () => {
    const { s, courseId } = await planned();
    const open = (await courses.openClass(s, { courseId, classId: 'sec1-c1' })) as { lessonId: string };
    await courses.settle(s);
    await courses.regenerate(s, courseId, 'more practical');
    await courses.settle(s);
    const d = await courses.detail(courseId);
    expect(d.status).toBe('ready');
    expect(d.classes.every((c) => c.lessonId === null)).toBe(true);
    expect(await lessons.get(open.lessonId)).toMatchObject({ kind: 'quick', courseId: null });
  });

  it('a failed outline is marked failed and writes no section', async () => {
    const { out, courseId } = await planned('mock-fail topic');
    expect(out.planStatus.at(-1)).toMatchObject({ state: 'error' });
    expect(out.planStatus.some((x) => x.sectionId)).toBe(false);
    expect((await courses.detail(courseId)).status).toBe('failed');
  });

  it('continues a cut-off outline without repeating it', async () => {
    const { s, courseId } = await planned();
    await courses.continuePlan(s, courseId);
    await courses.settle(s);
    const d = await courses.detail(courseId);
    expect(d.sections.at(-1)).toMatchObject({ id: 'sec9', title: 'Where to go next' });
  });

  it('deleting a course deletes its class lessons', async () => {
    const { s, courseId } = await planned();
    const open = (await courses.openClass(s, { courseId, classId: 'sec1-c1' })) as { lessonId: string };
    await courses.settle(s);
    await courses.remove(courseId);
    await expect(courses.detail(courseId)).rejects.toThrow('Course not found');
    expect(await lessons.get(open.lessonId)).toBeNull();
  });

  it('suggests focus areas, and asks to narrow a vague topic', async () => {
    expect((await courses.suggest({ topic: 'Python', language: 'en-IN' })).suggestions.length).toBeGreaterThan(2);
    expect(await courses.suggest({ topic: 'everything', language: 'en-IN' })).toMatchObject({ suggestions: [], clarify: expect.any(String) });
    expect(await courses.suggest({ topic: 'mock-fail', language: 'en-IN' })).toEqual({ suggestions: [] });
  });
});
