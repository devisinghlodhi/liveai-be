import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const abs = (p: string) => (isAbsolute(p) ? p : join(root, p));

/** Process configuration. API keys here are fallbacks: keys saved in Settings (encrypted in the DB) win. Never sent to the browser. */
export const env = {
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? '127.0.0.1',
  webOrigins: (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000').split(',').map((s) => s.trim()),
  dataDir: abs(process.env.DATA_DIR ?? 'data'),
  databaseUrl: process.env.DATABASE_URL ?? `file:${join(abs(process.env.DATA_DIR ?? 'data'), 'tutor.db')}`,
  ttsCacheMaxBytes: Number(process.env.TTS_CACHE_MAX_BYTES ?? 2 * 1024 ** 3),

  /** Key for the anthropic-api provider. Deliberately NOT ANTHROPIC_API_KEY (see the Agent SDK note). */
  anthropicApiKey: process.env.TUTOR_ANTHROPIC_API_KEY ?? '',
  /** Set by accident, this makes the Agent SDK bill the API instead of the subscription. */
  anthropicApiKeyInEnv: !!process.env.ANTHROPIC_API_KEY,
  openaiCompatibleApiKey: process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.OPENAI_API_KEY ?? '',
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  elevenlabsApiKey: process.env.ELEVENLABS_API_KEY ?? '',
  kokoroUrl: (process.env.KOKORO_URL ?? 'http://127.0.0.1:8880').replace(/\/$/, ''),
  whisperUrl: (process.env.WHISPER_URL ?? '').replace(/\/$/, ''),
  openaiTtsModel: process.env.OPENAI_TTS_MODEL ?? 'gpt-4o-mini-tts',

  /** No valid line within this long aborts the generation. */
  firstLineTimeoutMs: Number(process.env.FIRST_LINE_TIMEOUT_MS ?? 20_000),
  maxPromptChars: Number(process.env.MAX_PROMPT_CHARS ?? 60_000),
};

mkdirSync(env.dataDir, { recursive: true });
