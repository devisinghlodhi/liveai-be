import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { freshDataDir, runAction } from './helpers.js';

freshDataDir();
Object.assign(process.env, { VERCEL: '1', DATABASE_DRIVER: 'libsql', PUBLIC_DEMO: 'true', APP_SECRET: 'test-secret-test-secret-test-secret-1234' });
const { AppModule } = await import('../src/app.module.js');

const visitor = 'v'.repeat(43);

describe('public demo (hosted, no sign-in)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  it('asks for no password and teaches anyone', async () => {
    expect((await http().get('/auth/status').expect(200)).body).toEqual({ password: false });
    await http().get('/lessons').set('x-learner', visitor).expect(200);
    const messages = await runAction(await app.getUrl(), '', 'demo-visitor', 'ask', { text: 'Explain DNS', mode: 'new' }, { 'x-learner': visitor }).done;
    expect(messages.some((m) => m.e === 'lesson.event')).toBe(true);
  });
});
