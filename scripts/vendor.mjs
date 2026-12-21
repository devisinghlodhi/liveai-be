// Refreshes vendor/: the built @liveai packages from the workspace, committed so that this repo can be installed on
// its own (Vercel only gets this folder; see scripts/standalone-install.mjs).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

for (const name of ['protocol', 'fixtures']) {
  const from = join(import.meta.dirname, '..', '..', 'packages', name);
  if (!existsSync(join(from, 'dist', 'index.js'))) continue; // not in the workspace, or not built yet
  const to = join(import.meta.dirname, '..', 'vendor', name);
  const files = readdirSync(join(from, 'dist')).filter((f) => /\.(js|d\.ts)$/.test(f));
  mkdirSync(join(to, 'dist'), { recursive: true });
  for (const old of readdirSync(join(to, 'dist'))) if (!files.includes(old)) rmSync(join(to, 'dist', old));
  for (const f of files) copyFileSync(join(from, 'dist', f), join(to, 'dist', f));
  const { devDependencies: _dev, scripts: _scripts, ...pkg } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
  writeFileSync(join(to, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  console.log(`[vendor] @liveai/${name} -> vendor/${name}`);
}
