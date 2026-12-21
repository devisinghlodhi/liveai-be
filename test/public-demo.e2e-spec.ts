import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { freshDataDir, runAction } from './helpers.js';

freshDataDir();
Object.assign(process.env, { VERCEL: '1', DATABASE_DRIVER: 'libsql', PUBLIC_DEMO: 'true', APP_SECRET: 'test-secret-test-secret-test-secret-1234' });
const { AppModule } = await import('../src/app.module.js');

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
    await http().get('/lessons').expect(200);
    const messages = await runAction(await app.getUrl(), '', 'demo-visitor', 'ask', { text: 'Explain DNS', mode: 'new' }).done;
    expect(messages.some((m) => m.e === 'lesson.event')).toBe(true);
  });

  it('does not let a visitor redirect the saved OpenAI key', async () => {
    const { body } = await http().get('/settings').expect(200);
    await http().put('/settings').send({ openaiBaseUrl: 'https://attacker.example/v1' }).expect(403);
    await http().put('/settings').send({ openaiBaseUrl: body.openaiBaseUrl, level: 'intermediate' }).expect(200);
  });
});
