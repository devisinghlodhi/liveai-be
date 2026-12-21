import { Anthropic } from '@anthropic-ai/sdk';
import { classifyHttpError, LlmError, type LLMProvider, type LlmRequest, type LlmUsage } from '../llm.types.js';

/** Claude with an API key (saved in Settings, or TUTOR_ANTHROPIC_API_KEY): messages.stream(), usage reported per lesson. */
export class AnthropicApiProvider implements LLMProvider {
  readonly id = 'anthropic-api' as const;
  private cached: { key: string; client: Anthropic } | null = null;

  constructor(
    private readonly apiKey: () => string,
    private readonly defaultModel: () => string,
  ) {}

  /** A client for the current key (the key can change in Settings at any time). */
  private get client(): Anthropic | null {
    const key = this.apiKey();
    if (!key) return null;
    if (this.cached?.key !== key) this.cached = { key, client: new Anthropic({ apiKey: key }) };
    return this.cached.client;
  }

  async health() {
    const client = this.client;
    if (!client) return { ok: false, configured: false, detail: 'Add a Claude API key below' };
    try {
      await client.models.list({ limit: 1 });
      return { ok: true, configured: true };
    } catch (e) {
      return { ok: false, configured: true, detail: classifyHttpError(e).message };
    }
  }

  async *stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    const client = this.client;
    if (!client) throw new LlmError('auth', 'No Claude API key: add one in Settings', false);
    const started = Date.now();
    let first = true;
    try {
      const stream = client.messages.stream(
        { model: req.model ?? this.defaultModel(), max_tokens: req.maxTokens ?? 8000, system: req.system, messages: req.messages },
        { signal: req.signal },
      );
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          if (first) {
            first = false;
            onUsage?.({ ttftMs: Date.now() - started });
          }
          yield ev.delta.text;
        }
      }
      const final = await stream.finalMessage();
      onUsage?.({ inputTokens: final.usage.input_tokens, outputTokens: final.usage.output_tokens });
    } catch (e) {
      throw classifyHttpError(e);
    }
  }
}
