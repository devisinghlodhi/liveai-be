import { classifyHttpError, LlmError, type LLMProvider, type LlmRequest, type LlmUsage } from '../llm.types.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

/** An HTTP failure shaped like the SDK errors classifyHttpError understands. */
async function httpError(res: Response): Promise<Error> {
  let message = `Gemini ${res.status}`;
  try {
    const j = (await res.json()) as GeminiChunk | GeminiChunk[];
    const err = Array.isArray(j) ? j[0]?.error : j.error;
    if (err?.message) message = `Gemini ${res.status}: ${err.message}`;
  } catch {
    /* not JSON */
  }
  // Gemini answers a bad key with 400 API_KEY_INVALID: report it as an auth problem
  const status = /api key/i.test(message) ? 401 : res.status;
  return Object.assign(new Error(message), { status });
}

/** Google Gemini through its own REST API (streamGenerateContent over SSE), with the key saved in Settings or GEMINI_API_KEY. */
export class GeminiProvider implements LLMProvider {
  readonly id = 'gemini' as const;

  constructor(
    private readonly apiKey: () => string,
    private readonly defaultModel: () => string,
  ) {}

  /** Model ids that can write text, newest names first. */
  async models(signal?: AbortSignal): Promise<string[]> {
    const key = this.apiKey();
    if (!key) return [];
    const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: signal ?? AbortSignal.timeout(8000) });
    if (!res.ok) throw await httpError(res);
    const j = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    return (j.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/i.test(m.name))
      .map((m) => m.name.replace(/^models\//, ''))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }

  async health() {
    if (!this.apiKey()) return { ok: false, configured: false, detail: 'Add a Gemini API key below' };
    const model = this.defaultModel();
    try {
      const ids = await this.models();
      const has = !model || ids.includes(model);
      return { ok: has, configured: true, detail: has ? `Gemini (${model})` : `Model "${model}" is not available for this key` };
    } catch (e) {
      return { ok: false, configured: true, detail: classifyHttpError(e).message };
    }
  }

  async *stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    const key = this.apiKey();
    if (!key) throw new LlmError('auth', 'No Gemini API key: add one in Settings', false);
    const model = req.model || this.defaultModel();
    const started = Date.now();
    let first = true;
    try {
      const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          // thinking tokens count against the output budget, so leave room for both
          generationConfig: { maxOutputTokens: (req.maxTokens ?? 8000) + 8000 },
        }),
        signal: req.signal,
      });
      if (!res.ok || !res.body) throw await httpError(res);

      const decoder = new TextDecoder();
      let buf = '';
      let usage: GeminiChunk['usageMetadata'];
      for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += decoder.decode(bytes, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const chunk = JSON.parse(line.slice(5)) as GeminiChunk;
          if (chunk.error) throw Object.assign(new Error(`Gemini: ${chunk.error.message ?? chunk.error.status}`), { status: chunk.error.code });
          if (chunk.promptFeedback?.blockReason) throw new LlmError('bad_request', `Gemini blocked the request (${chunk.promptFeedback.blockReason})`, false);
          if (chunk.usageMetadata) usage = chunk.usageMetadata;
          for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
            if (!part.text || part.thought) continue;
            if (first) {
              first = false;
              onUsage?.({ ttftMs: Date.now() - started });
            }
            yield part.text;
          }
        }
      }
      if (usage) onUsage?.({ inputTokens: usage.promptTokenCount, outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) });
    } catch (e) {
      throw classifyHttpError(e);
    }
  }
}
