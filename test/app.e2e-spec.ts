import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { freshDataDir, runAction as run } from './helpers.js';

const dir = freshDataDir();
const { AppModule } = await import('../src/app.module.js');

describe('API (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let url: string;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    token = readFileSync(join(dir, 'local-token'), 'utf8').trim();
    await request(app.getHttpServer()).put('/settings').set('authorization', `Bearer ${token}`).send({ mockDelayMs: 0 }).expect(200);
  });
  afterAll(() => app.close());

  it('health is public; everything else needs the local token', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/lessons').expect(401);
    await request(app.getHttpServer()).get('/lessons').set('authorization', 'Bearer nope').expect(401);
    await request(app.getHttpServer()).get('/lessons').set('authorization', `Bearer ${token}`).expect(200);
  });

  it('validates settings', async () => {
    await request(app.getHttpServer()).put('/settings').set('authorization', `Bearer ${token}`).send({ speed: 9 }).expect(400);
  });

  it('rejects actions without the token, unknown actions and bad payloads', async () => {
    await request(app.getHttpServer()).post('/tutor/run').send({ sessionId: 'session-1', action: 'ask', payload: {} }).expect(401);
    await request(app.getHttpServer()).post('/tutor/run').set('authorization', `Bearer ${token}`).send({ sessionId: 'x', action: 'ask' }).expect(400);
    expect(await run(url, token, 'session-1', 'nope', {}).ack).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await run(url, token, 'session-1', 'ask', { text: '' }).ack).toMatchObject({ ok: false, code: 'bad_request' });
  });

  it('streams a lesson in the reply, persists it and serves the missing tail', async () => {
    const r = run(url, token, 'session-lesson', 'ask', { text: 'Explain DNS', mode: 'new' });
    const messages = await r.done;
    const events = messages.filter((m) => m.e === 'lesson.event').map((m) => m.d as { seq: number; t: string; lessonId: string });
    expect(events.at(-1)?.t).toBe('lesson_end');
    expect(messages.at(-1)?.e).toBe('end');
    const lessonId = events[0].lessonId;

    const auth = { authorization: `Bearer ${token}` };
    const res = await request(app.getHttpServer()).get(`/lessons/${lessonId}`).set(auth).expect(200);
    expect(res.body.events.length).toBe(events.length);
    expect(res.body.lesson.status).toBe('complete');
    const tail = await request(app.getHttpServer()).get(`/lessons/${lessonId}/events?after=4`).set(auth).expect(200);
    expect(tail.body.status).toBe('complete');
    expect(tail.body.events.length).toBe(events.length - 5);
    expect(tail.body.events[0].seq).toBe(5);
  });

  it('plans a course in the reply, then opens a class and tracks progress over REST', async () => {
    const auth = { authorization: `Bearer ${token}` };
    const sid = 'session-course';
    expect(await run(url, token, sid, 'course.create', { request: { topic: 'x' } }).ack).toMatchObject({ ok: false, code: 'bad_request' });
    const creating = run(url, token, sid, 'course.create', { request: { topic: 'Rust', depth: 'essentials', classLength: 'short' } });
    const created = await creating.ack;
    expect(created).toMatchObject({ ok: true, courseId: expect.any(String) });
    // the reply stays open for the outline and the first section's classes
    const plan = (await creating.done).filter((m) => m.e === 'course.event').map((m) => m.d as { event: { t: string } });
    expect(plan[0].event.t).toBe('course_start');
    expect(plan.some((m) => m.event.t === 'course_end')).toBe(true);
    expect(plan.at(-1)?.event.t).toBe('section_end');

    const id = created.courseId as string;
    const detail = await request(app.getHttpServer()).get(`/courses/${id}`).set(auth).expect(200);
    expect(detail.body).toMatchObject({ status: 'ready', title: 'Rust: a guided course' });
    expect(detail.body.classes.length).toBe(6);
    expect(detail.body.totalMinutes).toBe(150);
    const section = run(url, token, sid, 'course.section', { courseId: id, sectionId: 'sec2' });
    expect(await section.ack).toEqual({ ok: true, state: 'planning' });
    await section.done;
    expect((await request(app.getHttpServer()).get('/courses').set(auth).expect(200)).body.some((c: { id: string }) => c.id === id)).toBe(true);

    const opening = run(url, token, sid, 'class.open', { courseId: id, classId: 'sec1-c1' });
    expect(await opening.ack).toMatchObject({ ok: true, mode: 'generating' });
    expect((await opening.done).filter((m) => m.e === 'gen.status').at(-1)?.d).toMatchObject({ state: 'done' });
    expect(await run(url, token, sid, 'class.open', { courseId: id, classId: 'nope' }).ack).toMatchObject({ ok: false, code: 'not_found' });

    const completed = await request(app.getHttpServer()).post(`/courses/${id}/classes/sec1-c1/complete`).set(auth).expect(200);
    expect(completed.body.next.id).toBe('sec1-c2');
    expect(completed.body.course.completedCount).toBe(1);
    await request(app.getHttpServer()).patch(`/courses/${id}/classes/sec1-c2`).set(auth).send({ title: '' }).expect(400);
    await request(app.getHttpServer()).patch(`/courses/${id}/classes/zz`).set(auth).send({ title: 'x' }).expect(404);
    await request(app.getHttpServer()).get('/courses/missing').set(auth).expect(404);
    await request(app.getHttpServer()).post('/courses/suggest').set(auth).send({ topic: 'Rust' }).expect(200);
    await request(app.getHttpServer()).post('/courses/suggest').set(auth).send({}).expect(400);
    await request(app.getHttpServer()).get('/courses').expect(401);
    await request(app.getHttpServer()).delete(`/courses/${id}`).set(auth).expect(200);
    await request(app.getHttpServer()).get(`/courses/${id}`).set(auth).expect(404);
  });

  describe('two copies of the server on one database', () => {
    let other: INestApplication;
    let url2: string;
    beforeAll(async () => {
      const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
      other = mod.createNestApplication();
      await other.listen(0, '127.0.0.1');
      url2 = await other.getUrl();
    });
    afterAll(() => other.close());
    const slow = (ms: number) => request(app.getHttpServer()).put('/settings').set('authorization', `Bearer ${token}`).send({ mockDelayMs: ms }).expect(200);

    /** Starts a slow lesson on the first copy; resolves once a few events are out. */
    async function startLesson(sid: string) {
      const r = run(url, token, sid, 'ask', { text: 'Explain DNS', mode: 'new' });
      await vi.waitFor(() => expect(r.messages.filter((m) => m.e === 'lesson.event').length).toBeGreaterThan(3), { timeout: 5000 });
      return { r, lessonId: (r.messages.find((m) => m.e === 'lesson.event')!.d as { lessonId: string }).lessonId };
    }

    it('one can follow and cancel a lesson the other is writing', async () => {
      await slow(300);
      const { r, lessonId } = await startLesson('session-two');
      const auth = { authorization: `Bearer ${token}` };
      const seen = await request(other.getHttpServer()).get(`/lessons/${lessonId}/events?after=-1`).set(auth).expect(200);
      expect(seen.body.status).toBe('generating');
      expect(seen.body.events.length).toBeGreaterThan(1);

      expect(await run(url2, token, 'session-two', 'cancel', { lessonId }).ack).toMatchObject({ ok: true });
      expect((await r.done).filter((m) => m.e === 'gen.status').at(-1)?.d).toMatchObject({ state: 'cancelled' });
      expect((await request(other.getHttpServer()).get(`/lessons/${lessonId}`).set(auth)).body.lesson.status).toBe('incomplete');
    });

    it('a new question on one stops the lesson on the other, and their events never collide', async () => {
      await slow(300);
      const { r, lessonId } = await startLesson('session-three');
      const asked = run(url2, token, 'session-three', 'ask', { text: 'What is a resolver?', mode: 'followup', position: { lessonId } });
      await r.done;
      await slow(0);
      await asked.done;
      const { body } = await request(app.getHttpServer()).get(`/lessons/${lessonId}`).set('authorization', `Bearer ${token}`).expect(200);
      const seqs = (body.events as { seq: number }[]).map((e) => e.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i));
      const streamed = [...r.messages, ...asked.messages].filter((m) => m.e === 'lesson.event').map((m) => m.d as { seq: number; lessonId: string });
      expect(new Set(streamed.filter((e) => e.lessonId === lessonId).map((e) => e.seq)).size).toBe(seqs.length);
    });
  });
});
