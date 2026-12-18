import { Test } from '@nestjs/testing';
import type { GenStatus, LessonEvent, ServerError } from '@liveai/protocol';
import { freshDataDir } from '../../test/helpers.js';

freshDataDir();
const { LessonService } = await import('./lesson.service.js');
const { SessionService } = await import('./session.service.js');
const { LlmRegistry } = await import('../llm/llm.registry.js');
const { PromptBuilder } = await import('../llm/prompt.builder.js');
const { StorageModule } = await import('../storage/storage.module.js');
const { LessonsRepository } = await import('../storage/lessons.repository.js');
const { SettingsService } = await import('../storage/settings.service.js');

describe('LessonService (mock provider)', () => {
  let lessons: InstanceType<typeof LessonService>;
  let sessions: InstanceType<typeof SessionService>;
  let repo: InstanceType<typeof LessonsRepository>;
  let settings: InstanceType<typeof SettingsService>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [StorageModule], providers: [LessonService, SessionService, LlmRegistry, PromptBuilder] }).compile();
    lessons = mod.get(LessonService);
    sessions = mod.get(SessionService);
    repo = mod.get(LessonsRepository);
    settings = mod.get(SettingsService);
    await settings.update({ llmProvider: 'mock', mockDelayMs: 0 });
  });

  function session() {
    const out = { events: [] as LessonEvent[], status: [] as GenStatus[], errors: [] as ServerError[] };
    const s = sessions.getOrCreate(undefined, () => ({ event: (e) => out.events.push(e), status: (x) => out.status.push(x), error: (e) => out.errors.push(e) }));
    return { s, out };
  }

  it('generates, persists and completes a lesson', async () => {
    const { s, out } = session();
    await lessons.ask(s, { text: 'Explain how DNS works', mode: 'new' });
    expect(out.errors).toEqual([]);
    expect(out.events[0].t).toBe('intent');
    expect(out.events.at(-1)!.t).toBe('lesson_end');
    const seqs = out.events.map((e) => e.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i));
    const stored = await repo.events(s.lessonId!);
    expect(stored.map((e) => e.seq)).toEqual(seqs);
    const l = await repo.get(s.lessonId!);
    expect(l?.status).toBe('complete');
    expect(l?.title).not.toMatch(/^Explain how/); // lesson_start title replaces the question
    expect(out.status.map((x) => x.state)).toEqual(['thinking', 'streaming', 'done']);
  });

  it('answers a follow-up as an aside with continuing seq numbers', async () => {
    const { s, out } = session();
    await lessons.ask(s, { text: 'Teach me binary search', mode: 'new' });
    const lessonId = s.lessonId!;
    const before = out.events.length;
    await lessons.ask(s, { text: 'why is it fast?', mode: 'followup', position: { lessonId } });
    const aside = out.events.slice(before);
    expect(aside.map((e) => e.t)).toEqual(['intent', 'aside_start', 'step', 'step', 'aside_end']);
    expect(aside[0].seq).toBe(before);
    expect(aside.every((e) => e.branch !== 'main' || e.t === 'intent')).toBe(true);
    expect((await repo.get(lessonId))?.status).toBe('complete');
  });

  it('redirect writes a revise event and regenerates from the current scene', async () => {
    const { s, out } = session();
    await lessons.ask(s, { text: 'Explain DNS', mode: 'new' });
    const lessonId = s.lessonId!;
    const scene = out.events.find((e) => e.t === 'scene') as Extract<LessonEvent, { t: 'scene' }>;
    out.events.length = 0;
    await lessons.ask(s, { text: 'Explain it more simply', mode: 'followup', position: { lessonId, scene: scene.id } });
    expect(out.events[0]).toMatchObject({ t: 'revise', fromScene: scene.id });
    expect(out.events.at(-1)!.t).toBe('lesson_end');
  });

  it('control commands never reach the model', async () => {
    const { s, out } = session();
    await lessons.ask(s, { text: 'Explain DNS', mode: 'new' });
    const n = out.events.length;
    await lessons.ask(s, { text: 'say that again', mode: 'followup', position: { lessonId: s.lessonId! } });
    expect(out.events.length).toBe(n);
    expect(out.status.at(-1)).toMatchObject({ state: 'done', intent: 'control' });
  });

  it('a provider failure becomes a typed error with an action', async () => {
    const { s, out } = session();
    await lessons.ask(s, { text: 'mock-limit please', mode: 'new' });
    expect(out.errors[0]).toMatchObject({ code: 'usage_limit', action: 'switch_provider' });
    expect((await repo.get(s.lessonId!))?.status).toBe('incomplete');
  });

  it('cancel stops generation and leaves the lesson incomplete but continuable', async () => {
    await settings.update({ mockDelayMs: 20 });
    const { s, out } = session();
    const p = lessons.ask(s, { text: 'Explain DNS', mode: 'new' });
    await new Promise((r) => setTimeout(r, 120));
    await lessons.cancel(s, s.lessonId!);
    await p;
    expect(out.status.at(-1)?.state).toBe('cancelled');
    expect((await repo.get(s.lessonId!))?.status).toBe('incomplete');
    // continue generating finishes it
    await lessons.continueLesson(s, s.lessonId!);
    const tl = await repo.events(s.lessonId!);
    expect(tl.at(-1)!.t).toBe('lesson_end');
    expect((await repo.get(s.lessonId!))?.status).toBe('complete');
  });

  it('a new question preempts the running generation', async () => {
    await settings.update({ mockDelayMs: 20 });
    const { s, out } = session();
    const first = lessons.ask(s, { text: 'Explain DNS', mode: 'new' });
    await new Promise((r) => setTimeout(r, 120));
    const firstId = s.lessonId!;
    await lessons.ask(s, { text: 'Teach me pythagoras', mode: 'new' });
    await first;
    expect(s.lessonId).not.toBe(firstId);
    expect(out.status.some((x) => x.state === 'cancelled' && x.lessonId === firstId)).toBe(true);
    expect((await repo.get(s.lessonId!))?.status).toBe('complete');
  });

  it('teaches in Hindi when the language setting is Hindi, and asides follow it', async () => {
    await settings.update({ language: 'hi-IN', mockDelayMs: 0 });
    try {
      const { s, out } = session();
      await lessons.ask(s, { text: 'DNS samjhao', mode: 'new' });
      const start = out.events.find((e) => e.t === 'lesson_start') as Extract<LessonEvent, { t: 'lesson_start' }>;
      expect(start.language).toBe('hi');
      expect((await repo.get(s.lessonId!))?.language).toBe('hi-IN');
      const n = out.events.length;
      await lessons.ask(s, { text: 'aisa kyun?', mode: 'followup', position: { lessonId: s.lessonId! } });
      const step = out.events.slice(n).find((e) => e.t === 'step') as Extract<LessonEvent, { t: 'step' }>;
      expect(step.narration).toMatch(/[\u0900-\u097F]/);
    } finally {
      await settings.update({ language: 'en-IN' });
    }
  });
});
