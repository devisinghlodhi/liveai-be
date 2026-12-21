import { OpenAI } from 'openai';
import { classifyHttpError, type LLMProvider, type LlmRequest, type LlmUsage } from '../llm.types.js';

/** OpenAI, Gemini (OpenAI-compatible endpoint), OpenRouter, Ollama, LM Studio: baseURL + apiKey + model. */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id = 'openai-compatible' as const;

  constructor(
    private readonly cfg: () => { baseURL: string; model: string },
    private readonly apiKey: () => string,
  ) {}

  private client() {
    // local servers (Ollama, LM Studio) accept any key
    return new OpenAI({ baseURL: this.cfg().baseURL, apiKey: this.apiKey() || 'not-needed', maxRetries: 1 });
  }

  async health() {
    const { baseURL, model } = this.cfg();
    try {
      const list = await this.client().models.list();
      const ids: string[] = [];
      for await (const m of list) ids.push(m.id);
      const has = !model || ids.length === 0 || ids.some((id) => id === model || id.startsWith(`${model}:`) || id.endsWith(`/${model}`));
      return { ok: has, configured: true, detail: has ? `${baseURL} (${model})` : `Model "${model}" not found at ${baseURL}` };
    } catch (e) {
      return { ok: false, configured: !!baseURL, detail: `${baseURL}: ${classifyHttpError(e).message}` };
    }
  }

  async *stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    const started = Date.now();
    let first = true;
    try {
      const stream = await this.client().chat.completions.create(
        {
          model: req.model ?? this.cfg().model,
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: req.maxTokens ?? 8000,
          messages: [{ role: 'system', content: req.system }, ...req.messages],
        },
        { signal: req.signal },
      );
      for await (const chunk of stream) {
        const text = chunk.choices?.[0]?.delta?.content;
        if (text) {
          if (first) {
            first = false;
            onUsage?.({ ttftMs: Date.now() - started });
          }
          yield text;
        }
        if (chunk.usage) onUsage?.({ inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens });
      }
    } catch (e) {
      throw classifyHttpError(e);
    }
  }
}
