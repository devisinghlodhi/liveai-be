import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** A fresh data dir with a migrated SQLite DB. Call before importing app modules (env is read at import). */
export function freshDataDir() {
  const dir = mkdtempSync(join(tmpdir(), 'liveai-test-'));
  const url = `file:${join(dir, 'tutor.db')}`;
  process.env.DATA_DIR = dir;
  process.env.DATABASE_URL = url;
  execSync('npx prisma migrate deploy', { cwd: resolve(import.meta.dirname, '..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  return dir;
}

export interface RunMessage {
  e: string;
  d?: unknown;
}

/** Posts an action to /tutor/run and reads its streamed reply. */
export function runAction(url: string, token: string, sessionId: string, action: string, payload: unknown, headers: Record<string, string> = {}) {
  const messages: RunMessage[] = [];
  let acked!: (d: Record<string, unknown>) => void;
  const ack = new Promise<Record<string, unknown>>((r) => (acked = r));
  const done = (async () => {
    const res = await fetch(`${url}/tutor/run`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify({ sessionId, action, payload }) });
    if (!res.ok) throw new Error(`run ${res.status}`);
    const decoder = new TextDecoder();
    let buf = '';
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(bytes, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop()!;
      for (const line of lines.filter(Boolean)) {
        const m = JSON.parse(line) as RunMessage;
        messages.push(m);
        if (m.e === 'ack') acked(m.d as Record<string, unknown>);
      }
    }
    return messages;
  })();
  return { ack, done, messages };
}
