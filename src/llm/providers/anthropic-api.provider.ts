import Anthropic from '@anthropic-ai/sdk';
import { classifyHttpError, LlmError, type LLMProvider, type LlmRequest, type LlmUsage } from '../llm.types.js';

/** Claude with an API key (TUTOR_ANTHROPIC_API_KEY): messages.stream(), usage reported per lesson. */
export class AnthropicApiProvider implements LLMProvider {
  readonly id = 'anthropic-api' as const;
  private client: Anthropic | null;

  constructor(
    apiKey: string,
    private readonly defaultModel: () => string,
  ) {
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
  }

  async health() {
    if (!this.client) return { ok: false, configured: false, detail: 'Set TUTOR_ANTHROPIC_API_KEY in liveai-be/.env' };
    try {
      await this.client.models.list({ limit: 1 });
      return { ok: true, configured: true };
    } catch (e) {
      return { ok: false, configured: true, detail: classifyHttpError(e).message };
    }
  }

  async *stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    if (!this.client) throw new LlmError('auth', 'TUTOR_ANTHROPIC_API_KEY is not set', false);
    const started = Date.now();
    let first = true;
    try {
      const stream = this.client.messages.stream(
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
