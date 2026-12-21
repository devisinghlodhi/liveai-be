import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
/** Running on Vercel: no lasting disk, and many short-lived copies of the server. */
const hosted = !!process.env.VERCEL;
const abs = (p: string) => (isAbsolute(p) ? p : join(root, p));

const dataDir = hosted ? join(tmpdir(), 'liveai') : abs(process.env.DATA_DIR ?? 'data');
const databaseUrl = process.env.DATABASE_URL ?? process.env.TURSO_DATABASE_URL ?? `file:${join(dataDir, 'tutor.db')}`;

/** Process configuration. API keys here are fallbacks: keys saved in Settings (encrypted in the DB) win. Never sent to the browser. */
export const env = {
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? '127.0.0.1',
  webOrigins: (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000').split(',').map((s) => s.trim().replace(/\/+$/, '')),
  hosted,
  dataDir,
  databaseUrl,
  /** A libSQL database over the network (Turso) instead of a local SQLite file. DATABASE_DRIVER=libsql runs that mode on a file, for tests. */
  remoteDb: /^(libsql|https?|wss?):/.test(databaseUrl) || process.env.DATABASE_DRIVER === 'libsql',
  databaseToken: process.env.TURSO_AUTH_TOKEN ?? '',

  /** Sign-in: with a password set, the web app asks for it; without one, only this computer can use the API. */
  appPassword: process.env.APP_PASSWORD ?? '',
  /** Hosted without any sign-in: every visitor can use everything, on your AI credit. Ignored on your own computer. */
  publicDemo: hosted && process.env.PUBLIC_DEMO === 'true',
  /**
   * Every browser has its own library, courses, settings and keys (see learner.ts). On your own computer there is one
   * space for all browsers, so clearing one never loses your lessons; BROWSER_SPACES=true separates them there too.
   */
  browserSpaces: hosted || process.env.BROWSER_SPACES === 'true',
  /** Signs sign-ins and encrypts saved API keys when hosted. */
  appSecret: process.env.APP_SECRET ?? '',
  ttsCacheMaxBytes: Number(process.env.TTS_CACHE_MAX_BYTES ?? 2 * 1024 ** 3),

  /** Key for the anthropic-api provider. Deliberately NOT ANTHROPIC_API_KEY (see the Agent SDK note). */
  anthropicApiKey: process.env.TUTOR_ANTHROPIC_API_KEY ?? '',
  /** Set by accident, this makes the Agent SDK bill the API instead of the subscription. */
  anthropicApiKeyInEnv: !!process.env.ANTHROPIC_API_KEY,
  openaiCompatibleApiKey: process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.OPENAI_API_KEY ?? '',
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  /** Pays for the free default teacher; on your own computer also the fallback for the Gemini teacher. */
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  defaultGeminiModel: process.env.DEFAULT_GEMINI_MODEL || 'gemini-3.8-flash',
  elevenlabsApiKey: process.env.ELEVENLABS_API_KEY ?? '',
  kokoroUrl: (process.env.KOKORO_URL ?? 'http://127.0.0.1:8880').replace(/\/$/, ''),
  whisperUrl: (process.env.WHISPER_URL ?? '').replace(/\/$/, ''),
  openaiTtsModel: process.env.OPENAI_TTS_MODEL ?? 'gpt-4o-mini-tts',

  /** No valid line within this long aborts the generation. */
  firstLineTimeoutMs: Number(process.env.FIRST_LINE_TIMEOUT_MS ?? 20_000),
  maxPromptChars: Number(process.env.MAX_PROMPT_CHARS ?? 60_000),
};

/** What must be set before the API may be reachable from the internet. Empty when all is well. */
export function configProblems(e: Pick<typeof env, 'hosted' | 'remoteDb' | 'publicDemo' | 'appPassword' | 'appSecret'>): string[] {
  const out: string[] = [];
  if (e.hosted && !e.remoteDb) out.push('TURSO_DATABASE_URL is not set: a hosted copy has no disk to keep the database on');
  if (e.hosted && !e.appPassword && !e.publicDemo) out.push('APP_PASSWORD is not set: anyone could use the API and spend your credit (set PUBLIC_DEMO=true if you want that)');
  if (e.appPassword && !e.publicDemo && e.appPassword.length < 12) out.push('APP_PASSWORD must have at least 12 characters');
  if ((e.hosted || e.appPassword) && e.appSecret.length < 32) out.push('APP_SECRET must have at least 32 characters (openssl rand -base64 32)');
  return out;
}
const problems = configProblems(env);
if (problems.length) throw new Error(`Not starting:\n- ${problems.join('\n- ')}`);

mkdirSync(env.dataDir, { recursive: true });
