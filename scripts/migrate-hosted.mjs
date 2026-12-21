// Applies prisma/migrations to the hosted database (Prisma's own migrate command can't reach Turso). Runs during
// Vercel's build; each migration is applied once, together with the note that it was.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@libsql/client';

const url = process.env.DATABASE_URL ?? process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error('TURSO_DATABASE_URL is not set: add it (and TURSO_AUTH_TOKEN) to the project, then deploy again.');
  process.exit(1);
}
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
const dir = join(import.meta.dirname, '..', 'prisma', 'migrations');
await db.execute('CREATE TABLE IF NOT EXISTS "_hosted_migrations" ("name" TEXT PRIMARY KEY, "appliedAt" TEXT NOT NULL)');
const done = new Set((await db.execute('SELECT name FROM "_hosted_migrations"')).rows.map((r) => r.name));
for (const name of readdirSync(dir).sort()) {
  const file = join(dir, name, 'migration.sql');
  if (done.has(name) || !existsSync(file)) continue;
  const sql = readFileSync(file, 'utf8').replace(/^--.*$/gm, '');
  const statements = sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean);
  await db.migrate([...statements, { sql: 'INSERT INTO "_hosted_migrations" VALUES (?, ?)', args: [name, new Date().toISOString()] }]);
  console.log(`[migrate] ${name}`);
}
console.log('[migrate] the database is up to date');
db.close();
