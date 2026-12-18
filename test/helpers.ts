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
