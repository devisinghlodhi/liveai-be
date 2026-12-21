/**
 * pnpm eval:prompts [provider] [--model x] [--n 3]
 * Runs a fixed set of questions through the teacher prompt and reports protocol health per answer:
 * valid / dropped / repaired / converted lines, scenes, cue targets that don't exist, time to first line.
 * Default provider is "mock" (free). Real providers use the same configuration as the API.
 */
import { buildTimeline, CUE_RE, LLM_PROVIDERS, parseCue, StreamProcessor, targetIdsOf, type LessonEvent, type LlmProviderId } from '@liveai/protocol';
import { env } from '../config/env.js';
import { PROMPT_VERSION, PromptBuilder } from '../llm/prompt.builder.js';
import type { LLMProvider } from '../llm/llm.types.js';
import { AnthropicApiProvider } from '../llm/providers/anthropic-api.provider.js';
import { ClaudeAgentSdkProvider } from '../llm/providers/claude-agent-sdk.provider.js';
import { MockProvider } from '../llm/providers/mock.provider.js';
import { GeminiProvider } from '../llm/providers/gemini.provider.js';
import { OpenAICompatibleProvider } from '../llm/providers/openai-compatible.provider.js';

const QUESTIONS = [
  'Explain how DNS works',
  'Teach me binary search with code',
  'What is the Pythagorean theorem?',
  'REST vs GraphQL: which should I use?',
  'How does a neural network learn?',
  'Photosynthesis samjhao, Hinglish mein',
  'Explain recursion to a 10 year old',
  'How does TCP make delivery reliable?',
];

const args = process.argv.slice(2);
const providerId = (args.find((a) => (LLM_PROVIDERS as readonly string[]).includes(a)) ?? 'mock') as LlmProviderId;
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const model = opt('model') ?? (providerId === 'claude-agent-sdk' || providerId === 'anthropic-api' ? 'claude-sonnet-5-5' : undefined);
const n = Math.min(QUESTIONS.length, Number(opt('n') ?? (providerId === 'mock' ? QUESTIONS.length : 3)));

const providers: Record<LlmProviderId, () => LLMProvider> = {
  default: () => new GeminiProvider(() => env.geminiApiKey, () => model ?? env.defaultGeminiModel, 'default'),
  mock: () => new MockProvider(() => 0),
  'claude-agent-sdk': () => new ClaudeAgentSdkProvider(() => model ?? 'claude-sonnet-5-5'),
  'anthropic-api': () => new AnthropicApiProvider(() => env.anthropicApiKey, () => model ?? 'claude-sonnet-5-5'),
  'openai-compatible': () => new OpenAICompatibleProvider(() => ({ baseURL: process.env.EVAL_OPENAI_BASE_URL ?? 'http://127.0.0.1:11434/v1', model: model ?? 'llama3.1' }), () => env.openaiCompatibleApiKey),
  gemini: () => new GeminiProvider(() => env.geminiApiKey, () => model ?? 'gemini-3.8-flash'),
};

/** Cue targets in the model's raw output that name no id seen so far (before the processor repairs them). */
function danglingCues(raw: string): number {
  const ids = new Set<string>();
  let bad = 0;
  for (const line of raw.split('\n')) {
    let e: { t?: string; id?: string; c?: string; props?: Record<string, unknown>; narration?: string; say?: string };
    try {
      e = JSON.parse(line.trim());
    } catch {
      continue;
    }
    if (e?.t !== 'step' || !e.id || !e.c) continue;
    ids.add(e.id);
    for (const id of targetIdsOf(e.c, e.props ?? {})) ids.add(id);
    for (const m of `${e.narration ?? ''} ${e.say ?? ''}`.matchAll(CUE_RE)) {
      const cue = parseCue(m[1], m[2] ?? '', m[0]);
      if (!cue || !cue.target || cue.action === 'pause' || cue.action === 'lines') continue;
      for (const t of cue.from ? [cue.from, cue.to!] : [cue.target]) if (!ids.has(t)) bad++;
    }
  }
  return bad;
}

async function main() {
  const provider = providers[providerId]();
  const prompts = new PromptBuilder();
  const profile = { level: 'beginner', language: 'en-IN', speed: 1 };
  console.log(`prompt ${PROMPT_VERSION} · provider ${providerId}${model ? ` · ${model}` : ''} · ${n} question(s) · system prompt ${prompts.system().length} chars\n`);
  const rows: Record<string, string | number>[] = [];
  for (const q of QUESTIONS.slice(0, n)) {
    const proc = new StreamProcessor({ lessonId: 'eval', expect: 'lesson' });
    const events: LessonEvent[] = [];
    const started = Date.now();
    let firstLine: number | undefined;
    let error = '';
    let raw = '';
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 180_000);
      for await (const d of provider.stream({ system: prompts.system(), messages: [{ role: 'user', content: prompts.newLesson(q, profile) }], model, signal: ac.signal, sessionKey: `eval-${q}` })) {
        raw += d;
        const out = proc.push(d);
        if (out.length && firstLine === undefined) firstLine = Date.now() - started;
        events.push(...out);
      }
      clearTimeout(timer);
      events.push(...proc.end());
    } catch (e) {
      error = (e as Error).message;
    }
    const tl = buildTimeline(events);
    rows.push({
      question: q.slice(0, 34),
      ok: error ? 'ERR' : tl.end ? 'yes' : 'no end',
      valid: proc.stats.valid,
      dropped: proc.stats.dropped,
      repaired: proc.stats.repaired,
      converted: proc.stats.converted,
      scenes: tl.scenes.length,
      steps: events.filter((e) => e.t === 'step').length,
      badCues: danglingCues(raw),
      firstLineMs: firstLine ?? '-',
      totalMs: Date.now() - started,
      ...(error ? { error: error.slice(0, 60) } : {}),
    });
    console.log(`${rows.at(-1)!.ok === 'yes' ? '✓' : '✗'} ${q}`);
  }
  console.log();
  console.table(rows);
  const total = rows.reduce((a, r) => a + Number(r.valid) + Number(r.dropped), 0);
  const dropped = rows.reduce((a, r) => a + Number(r.dropped), 0);
  console.log(`\nvalid line rate: ${total ? (((total - dropped) / total) * 100).toFixed(1) : '0'}%  (target ≥ 98%)`);
  await provider.dispose?.();
  process.exit(rows.every((r) => r.ok === 'yes') ? 0 : 1);
}

void main();
