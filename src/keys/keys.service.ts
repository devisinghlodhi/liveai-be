import { Injectable } from '@nestjs/common';
import type { ApiKeyId } from '@liveai/protocol';
import { LlmRegistry } from '../llm/llm.registry.js';
import { GeminiProvider } from '../llm/providers/gemini.provider.js';
import { ApiKeysService } from '../storage/api-keys.service.js';

export interface KeyCheck {
  ok: boolean;
  detail?: string;
}

/** Checks that a saved key works, with the cheapest call each service offers (listing models or voices). */
@Injectable()
export class KeysService {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly llm: LlmRegistry,
  ) {}

  async check(id: ApiKeyId): Promise<KeyCheck> {
    const key = this.keys.get(id);
    if (!key) return { ok: false, detail: 'No key saved' };
    try {
      switch (id) {
        case 'anthropic':
          return this.fromHealth(await this.llm.get('anthropic-api').health());
        case 'openai-compatible':
          return this.fromHealth(await this.llm.get('openai-compatible').health());
        case 'gemini':
          return this.fromHealth(await this.llm.get('gemini').health());
        case 'openai':
          return this.fromStatus(await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) }));
        case 'elevenlabs':
          return this.fromStatus(await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(8000) }));
      }
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }

  geminiModels() {
    return (this.llm.get('gemini') as GeminiProvider).models().catch(() => [] as string[]);
  }

  private fromHealth(h: { ok: boolean; detail?: string }): KeyCheck {
    return { ok: h.ok, detail: h.ok ? 'The key works' : h.detail };
  }

  private fromStatus(res: Response): KeyCheck {
    if (res.ok) return { ok: true, detail: 'The key works' };
    if (res.status === 401 || res.status === 403) return { ok: false, detail: `The key was refused (${res.status})` };
    if (res.status === 429) return { ok: false, detail: 'The key works but is rate limited or out of credit (429)' };
    return { ok: false, detail: `Unexpected answer (${res.status})` };
  }
}
