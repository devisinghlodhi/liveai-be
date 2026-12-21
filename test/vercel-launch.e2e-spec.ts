import { once } from 'node:events';
import { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { freshDataDir } from './helpers.js';

freshDataDir();
Object.assign(process.env, { VERCEL: '1', DATABASE_DRIVER: 'libsql', PUBLIC_DEMO: 'true', APP_SECRET: 'test-secret-test-secret-test-secret-1234', WEB_ORIGINS: 'https://web.example/' });

/** Vercel loads main.ts with listen() replaced by one that only notes the server, then sends requests to that server. */
it('starts under a launcher that takes over listen()', async () => {
  const listen = Server.prototype.listen;
  let server: Server | undefined;
  Server.prototype.listen = function (this: Server) {
    server = this;
    Server.prototype.listen = listen;
    return this;
  } as typeof listen;
  try {
    await import('../src/main.js');
    await vi.waitFor(() => expect(server).toBeDefined(), { timeout: 900 });
  } finally {
    Server.prototype.listen = listen;
  }
  server!.listen(0, '127.0.0.1');
  await once(server!, 'listening');
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const preflight = await fetch(`${url}/settings`, { method: 'OPTIONS', headers: { origin: 'https://web.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-learner' } });
  expect(preflight.headers.get('access-control-allow-origin')).toBe('https://web.example');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('x-learner');
  expect((await fetch(`${url}/settings`, { headers: { 'x-learner': 'v'.repeat(43) } })).status).toBe(200);
  server!.close();
}, 20_000);
