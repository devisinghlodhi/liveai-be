import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { io } from 'socket.io-client';
import { freshDataDir } from './helpers.js';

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

  it('rejects sockets without the token', async () => {
    const s = io(`${url}/tutor`, { auth: { token: 'bad' }, transports: ['websocket'], reconnection: false });
    const err = await new Promise<Error>((r) => s.on('connect_error', r));
    expect(err.message).toBe('unauthorized');
    s.close();
  });

  it('streams a lesson over the socket, persists it and replays it on reconnect', async () => {
    const s = io(`${url}/tutor`, { auth: { token }, transports: ['websocket'] });
    const events: { seq: number; t: string; lessonId: string }[] = [];
    s.on('lesson.event', (e) => events.push(e));
    const joined = await new Promise<{ sessionId: string }>((r) => {
      s.on('session.joined', r);
      s.emit('session.join', {});
    });
    await new Promise<void>((r) => {
      s.on('gen.status', (st: { state: string }) => st.state === 'done' && r());
      s.emit('ask', { text: 'Explain DNS', mode: 'new' });
    });
    s.close();
    expect(events.at(-1)?.t).toBe('lesson_end');
    const lessonId = events[0].lessonId;

    const res = await request(app.getHttpServer()).get(`/lessons/${lessonId}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(res.body.events.length).toBe(events.length);
    expect(res.body.lesson.status).toBe('complete');

    // reconnect with lastSeq: only the missing tail comes back
    const s2 = io(`${url}/tutor`, { auth: { token }, transports: ['websocket'] });
    const replay: { seq: number }[] = [];
    s2.on('lesson.event', (e) => replay.push(e));
    await new Promise((r) => {
      s2.on('session.joined', r);
      s2.emit('session.join', { sessionId: joined.sessionId, lessonId, lastSeq: 4 });
    });
    await new Promise((r) => setTimeout(r, 100));
    s2.close();
    expect(replay[0].seq).toBe(5);
    expect(replay.length).toBe(events.length - 5);
  });

  it('plans a course over the socket, then opens a class and tracks progress over REST', async () => {
    const auth = { authorization: `Bearer ${token}` };
    const s = io(`${url}/tutor`, { auth: { token }, transports: ['websocket'] });
    const plan: { seq: number; event: { t: string } }[] = [];
    s.on('course.event', (m) => plan.push(m));
    await new Promise((r) => {
      s.on('session.joined', r);
      s.emit('session.join', {});
    });
    // bad request -> ack with ok false, nothing created
    const bad = await s.emitWithAck('course.create', { request: { topic: 'x' } });
    expect(bad).toMatchObject({ ok: false, code: 'bad_request' });
    const done = new Promise<void>((r) => s.on('course.status', (st: { state: string; sectionId?: string }) => st.state === 'done' && st.sectionId && r()));
    const created = await s.emitWithAck('course.create', { request: { topic: 'Rust', depth: 'essentials', classLength: 'short' } });
    expect(created).toMatchObject({ ok: true, courseId: expect.any(String) });
    await done;
    expect(plan[0].event.t).toBe('course_start');
    expect(plan.some((m) => m.event.t === 'course_end')).toBe(true);
    expect(plan.at(-1)?.event.t).toBe('section_end');

    const id = created.courseId as string;
    const detail = await request(app.getHttpServer()).get(`/courses/${id}`).set(auth).expect(200);
    expect(detail.body).toMatchObject({ status: 'ready', title: 'Rust: a guided course' });
    expect(detail.body.classes.length).toBe(6);
    expect(detail.body.totalMinutes).toBe(150);
    expect(await s.emitWithAck('course.section', { courseId: created.courseId, sectionId: 'sec2' })).toEqual({ ok: true, state: 'planning' });
    expect((await request(app.getHttpServer()).get('/courses').set(auth).expect(200)).body.some((c: { id: string }) => c.id === id)).toBe(true);

    const classDone = new Promise<void>((r) => s.on('gen.status', (st: { state: string }) => st.state === 'done' && r()));
    const opened = await s.emitWithAck('class.open', { courseId: id, classId: 'sec1-c1' });
    expect(opened).toMatchObject({ ok: true, mode: 'generating' });
    await classDone;
    expect(await s.emitWithAck('class.open', { courseId: id, classId: 'nope' })).toMatchObject({ ok: false, code: 'not_found' });
    s.close();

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
});
