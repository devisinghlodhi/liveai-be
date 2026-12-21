import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { freshDataDir } from './helpers.js';

freshDataDir();
process.env.APP_PASSWORD = 'a long test password';
process.env.APP_SECRET = 'test-secret-test-secret-test-secret-1234';
const { AppModule } = await import('../src/app.module.js');
const { configProblems } = await import('../src/config/env.js');

describe('sign-in (hosted)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  const signIn = (password: string) => request(app.getHttpServer()).post('/auth/sign-in').send({ password });
  const lessons = (token: string) => request(app.getHttpServer()).get('/lessons').set('authorization', `Bearer ${token}`);

  it('needs the password, and refuses forged, altered and expired sign-ins', async () => {
    expect((await request(app.getHttpServer()).get('/auth/status').expect(200)).body).toEqual({ password: true });
    await request(app.getHttpServer()).get('/lessons').expect(401);
    const { token } = (await signIn('a long test password').expect(200)).body as { token: string };
    await lessons(token).expect(200);
    const [expires, mac] = token.split('.');
    await lessons(`${Number(expires) + 1000}.${mac}`).expect(401);
    await lessons(`${expires}.`).expect(401);
    await lessons('').expect(401);
    vi.useFakeTimers({ now: Date.now() + 31 * 24 * 3600_000, toFake: ['Date'] });
    try {
      await lessons(token).expect(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses signing in after five wrong passwords, even for the right one', async () => {
    for (let i = 0; i < 5; i++) await signIn('wrong').expect(401);
    await signIn('a long test password').expect(429);
  });

  it('refuses to start hosted without a password, secret and database', () => {
    const ok = { hosted: true, remoteDb: true, publicDemo: false, appPassword: 'a long test password', appSecret: 'x'.repeat(32) };
    expect(configProblems(ok)).toEqual([]);
    expect(configProblems({ ...ok, appPassword: '' })).toHaveLength(1);
    expect(configProblems({ ...ok, appPassword: '', publicDemo: true })).toEqual([]);
    expect(configProblems({ ...ok, appPassword: '', appSecret: '', publicDemo: true })).toHaveLength(1);
    expect(configProblems({ ...ok, appPassword: 'short' })).toHaveLength(1);
    expect(configProblems({ ...ok, appSecret: 'short' })).toHaveLength(1);
    expect(configProblems({ ...ok, remoteDb: false })).toHaveLength(1);
    expect(configProblems({ hosted: false, remoteDb: false, publicDemo: false, appPassword: '', appSecret: '' })).toEqual([]);
  });
});
