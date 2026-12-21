import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { freshDataDir, runAction } from './helpers.js';

freshDataDir();
Object.assign(process.env, { VERCEL: '1', DATABASE_DRIVER: 'libsql', PUBLIC_DEMO: 'true', APP_SECRET: 'test-secret-test-secret-test-secret-1234', GEMINI_API_KEY: 'server-key-0001', ELEVENLABS_API_KEY: 'server-voice-key-0002' });
const { AppModule } = await import('../src/app.module.js');
const { LlmRegistry } = await import('../src/llm/llm.registry.js');
const { MockProvider } = await import('../src/llm/providers/mock.provider.js');
const { PrismaService } = await import('../src/storage/prisma.service.js');
const { ReuseService, normalizeRequest } = await import('../src/storage/reuse.service.js');

const token = (name: string) => name.padEnd(40, '0');
const [asha, ben, cara] = ['asha', 'ben', 'cara'].map(token);
interface Lesson { id: string; title: string; questionCount: number }
interface Event { lessonId: string; seq: number; t: string }

describe('separate spaces per browser, shared content', () => {
  let app: INestApplication;
  let url: string;
  let model: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    // the free teacher, answered by the mock instead of Google
    const mock = new MockProvider(() => 0);
    model = vi.fn((...a: Parameters<typeof mock.stream>) => mock.stream(...a));
    app.get(LlmRegistry).get('default').stream = model as never;
  });
  afterAll(() => app.close());
  beforeEach(() => model.mockClear());

  const call = (who: string, method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string) => request(app.getHttpServer())[method](path).set('x-learner', who);
  const run = async (who: string, action: string, payload: unknown, session = 'same-session') => {
    const r = runAction(url, '', session, action, payload, { 'x-learner': who });
    const messages = await r.done;
    return { ack: await r.ack, messages, events: messages.filter((m) => m.e === 'lesson.event').map((m) => m.d as Event) };
  };
  const ask = async (who: string, text: string) => (await run(who, 'ask', { text, mode: 'new' })).events;
  const lessons = async (who: string) => (await call(who, 'get', '/lessons').expect(200)).body as Lesson[];

  it('refuses personal requests without a token, before streaming anything', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/lessons').expect(400);
    await call('short', 'get', '/settings').expect(400);
    await request(app.getHttpServer()).post('/tutor/run').send({ sessionId: 'same-session', action: 'ask', payload: { text: 'x', mode: 'new' } }).expect(400);
  });

  it('starts everyone on the free teacher and keeps settings apart', async () => {
    expect((await call(asha, 'get', '/settings').expect(200)).body.llmProvider).toBe('default');
    await call(asha, 'put', '/settings').send({ theme: 'whiteboard' }).expect(200);
    expect((await call(asha, 'get', '/settings')).body.theme).toBe('whiteboard');
    expect((await call(ben, 'get', '/settings')).body.theme).toBe('chalkboard');
  });

  it("keeps keys apart, and never offers the server's keys", async () => {
    const source = async (who: string, id: string) => (await call(who, 'get', '/keys').expect(200)).body.find((k: { id: string }) => k.id === id).source;
    expect(await source(asha, 'gemini')).toBeNull();
    expect(await source(asha, 'elevenlabs')).toBeNull();
    const saved = await call(asha, 'put', '/keys/gemini').send({ value: 'ashas-own-key-7777' }).expect(200);
    expect(saved.body).toMatchObject({ source: 'settings', last4: '7777' });
    expect(await source(asha, 'gemini')).toBe('settings');
    expect(await source(ben, 'gemini')).toBeNull();
    // the key sent to Google is the asking learner's, also with two requests at once
    const sent: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (!String(input).includes('googleapis.com')) return real(input, init);
      sent.push((init!.headers as Record<string, string>)['x-goog-api-key']);
      return new Response('{"models":[]}', { headers: { 'content-type': 'application/json' } });
    });
    try {
      await call(ben, 'put', '/keys/gemini').send({ value: 'bens-own-key-8888' }).expect(200);
      await Promise.all([call(asha, 'get', '/providers/gemini/models').expect(200), call(ben, 'get', '/providers/gemini/models').expect(200)]);
      expect(sent.sort()).toEqual(['ashas-own-key-7777', 'bens-own-key-8888']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('serves the same question from the database as a private copy', async () => {
    const first = await ask(asha, 'Explain DNS');
    expect(model).toHaveBeenCalledTimes(1);
    const id = first[0].lessonId;
    await run(asha, 'ask', { text: 'why is that?', mode: 'followup', position: { lessonId: id } });
    model.mockClear();

    const copy = await ask(ben, '  explain   dns?');
    expect(model).not.toHaveBeenCalled();
    expect(copy.map((e) => e.t)).toEqual(first.map((e) => e.t)); // without asha's question and its answer
    expect(copy.map((e) => e.seq)).toEqual(copy.map((_, i) => i));
    expect(copy[0].lessonId).not.toBe(id);
    expect(copy.every((e) => e.lessonId === copy[0].lessonId)).toBe(true);

    expect((await lessons(ben)).map((l) => l.id)).toEqual([copy[0].lessonId]);
    expect(await lessons(cara)).toEqual([]);
    // another level is another lesson
    await call(cara, 'put', '/settings').send({ level: 'intermediate' }).expect(200);
    await ask(cara, 'Explain DNS');
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("does not let one learner read, change, stop or delete another's lesson", async () => {
    const id = (await lessons(asha))[0].id;
    await call(ben, 'get', `/lessons/${id}`).expect(404);
    await call(ben, 'get', `/lessons/${id}/events?after=-1`).expect(404);
    await call(ben, 'put', `/lessons/${id}/position`).send({ scene: 'hacked' });
    await call(ben, 'delete', `/lessons/${id}`);
    await run(ben, 'lesson.continue', { lessonId: id });
    expect((await run(ben, 'check.answer', { lessonId: id, checkId: 'c1', answer: 'x' })).ack.ok).toBe(false);
    const mine = (await call(asha, 'get', `/lessons/${id}`).expect(200)).body;
    expect(mine.lesson.lastPosition).toBeNull();
    // deleting your own copy leaves the other one
    await call(asha, 'delete', `/lessons/${id}`).expect(200);
    expect(await lessons(asha)).toEqual([]);
    expect((await lessons(ben)).length).toBe(1);
  });

  it('a lesson reshaped by a question is not served to others', async () => {
    const e = await ask(asha, 'Teach me pythagoras');
    const scene = (e.find((x) => x.t === 'scene') as Event & { id: string }).id;
    await run(asha, 'ask', { text: 'Explain it more simply', mode: 'followup', position: { lessonId: e[0].lessonId, scene } });
    model.mockClear();
    await ask(ben, 'Teach me pythagoras');
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('shares course plans, sections and classes, but not progress or edits', async () => {
    const course = { topic: 'Rust', depth: 'essentials', classLength: 'short' };
    const a = (await run(asha, 'course.create', { request: course })).ack.courseId as string;
    const opened = (await run(asha, 'class.open', { courseId: a, classId: 'sec1-c1' })).ack;
    expect(opened).toMatchObject({ mode: 'generating' });
    await call(asha, 'post', `/courses/${a}/classes/sec1-c1/complete`).expect(200);
    model.mockClear();

    const made = (await run(ben, 'course.create', { request: { ...course, topic: 'rust ' } })).ack;
    const b = made.courseId as string;
    expect(made).toMatchObject({ ok: true, saved: true });
    expect(b).not.toBe(a);
    const detail = (await call(ben, 'get', `/courses/${b}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'ready', completedCount: 0, topic: 'rust' });
    expect(detail.classes.every((c: { lessonId: string | null }) => c.lessonId === null)).toBe(true);
    const cls = (await run(ben, 'class.open', { courseId: b, classId: 'sec1-c1' })).ack;
    expect(cls).toMatchObject({ ok: true, mode: 'cached' });
    expect(cls.lessonId).not.toBe(opened.lessonId);
    expect(model).not.toHaveBeenCalled();

    // a section asha gets written later reaches ben's copy too, and the prefetch uses saved classes
    await run(asha, 'course.section', { courseId: a, sectionId: 'sec2' });
    await run(asha, 'class.open', { courseId: a, classId: 'sec1-c2' });
    model.mockClear();
    await run(ben, 'course.section', { courseId: b, sectionId: 'sec2' });
    await run(ben, 'class.prefetch', { courseId: b, classId: 'sec1-c1' });
    const after = (await call(ben, 'get', `/courses/${b}`)).body;
    expect(after.sections[1].state).toBe('ready');
    expect(after.classes.find((c: { id: string }) => c.id === 'sec1-c2').state).toBe('ready');
    expect(model).not.toHaveBeenCalled();

    // "write it again" really writes it again
    expect((await run(ben, 'class.open', { courseId: b, classId: 'sec1-c1', regenerate: true })).ack).toMatchObject({ mode: 'generating' });
    expect(model).toHaveBeenCalledTimes(1);

    // no way into each other's course
    await call(asha, 'get', `/courses/${b}`).expect(404);
    await call(asha, 'patch', `/courses/${b}/classes/sec1-c1`).send({ title: 'mine' }).expect(404);
    await call(asha, 'delete', `/courses/${b}`);
    await call(ben, 'get', `/courses/${b}`).expect(200);

    // an edited plan stays private
    await call(asha, 'patch', `/courses/${a}/classes/sec1-c3`).send({ title: 'My private title' }).expect(200);
    await call(ben, 'patch', `/courses/${b}/classes/sec1-c3`).send({ title: 'Also private' }).expect(200);
    expect((await run(cara, 'course.create', { request: { ...course, level: 'beginner' } })).ack.saved).toBeUndefined();
  });

  it('keeps lessons from before in nobody\'s library, but serves them', async () => {
    const db = app.get(PrismaService);
    const old = await ask(asha, 'What is gravity');
    await db.lesson.updateMany({ where: { id: old[0].lessonId }, data: { ownerId: null, matchKey: null } });
    await db.setting.deleteMany({ where: { key: 'reuse.backfilled' } });
    await app.get(ReuseService).onModuleInit();
    expect((await lessons(asha)).some((l) => l.id === old[0].lessonId)).toBe(false);
    model.mockClear();
    expect((await ask(ben, 'what is gravity?')).length).toBe(old.length);
    expect(model).not.toHaveBeenCalled();
  });

  it('allows only known services as the API address', async () => {
    await call(ben, 'put', '/settings').send({ openaiBaseUrl: 'https://openrouter.ai/api/v1' }).expect(200);
    for (const bad of ['https://attacker.example/v1', 'http://api.openai.com/v1', 'http://169.254.169.254/latest', 'https://api.openai.com@attacker.example/', 'nonsense']) await call(ben, 'put', '/settings').send({ openaiBaseUrl: bad }).expect(403);
  });

  it('tells requests apart that only look alike', () => {
    const same = (a: string, b: string) => normalizeRequest(a) === normalizeRequest(b);
    expect(same('What is DNS?', ' what  is dns')).toBe(true);
    expect(same('Newton’s laws', "newton's laws!")).toBe(true);
    expect(same('DNS क्या है?', 'dns क्या है।')).toBe(true);
    for (const [a, b] of [['C++', 'C'], ['C#', 'C'], ['5!', '5'], ['3.14', '314'], ['2-1', '2+1']]) expect(same(a, b)).toBe(false);
  });
});
