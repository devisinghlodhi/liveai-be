// Installs this repo outside the pnpm workspace (Vercel's install command, see vercel.json).
//  - npm does not know `workspace:*`: those dependencies are pointed at the committed copies in vendor/.
//  - packages that only work on your own computer are left out: Claude Code and the SQLite file driver.
// This rewrites package.json and removes a source file: it is meant for a throwaway checkout, and refuses to run inside the workspace.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCAL_ONLY = ['@anthropic-ai/claude-agent-sdk', 'better-sqlite3', '@prisma/adapter-better-sqlite3'];
const root = join(import.meta.dirname, '..');
if (existsSync(join(root, '..', 'pnpm-workspace.yaml'))) {
  console.error('This is the workspace: run `pnpm install` in the parent folder instead.');
  process.exit(1);
}
const file = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(file, 'utf8'));
for (const [name, version] of Object.entries(pkg.dependencies)) {
  if (LOCAL_ONLY.includes(name)) delete pkg.dependencies[name];
  else if (version.startsWith('workspace:')) pkg.dependencies[name] = `file:./vendor/${name.replace('@liveai/', '')}`;
}
// its only importer skips it when hosted (llm.registry.ts), but Vercel would still compile it
rmSync(join(root, 'src/llm/providers/claude-agent-sdk.provider.ts'), { force: true });
writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
execFileSync('npm', ['install', '--install-links', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
// npm may still link the packages; Vercel's bundler needs real copies
for (const name of ['protocol', 'fixtures']) {
  const to = join(root, 'node_modules', '@liveai', name);
  rmSync(to, { recursive: true, force: true });
  cpSync(join(root, 'vendor', name), to, { recursive: true });
}
