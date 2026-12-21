import { Injectable } from '@nestjs/common';
import type { ApiKeyId } from '@liveai/protocol';
import { LlmRegistry } from '../llm/llm.registry.js';
import { GeminiProvider } from '../llm/providers/gemini.provider.js';
import { ApiKeysService } from '../storage/api-keys.service.js';

export interface KeyCheck {
  ok: boolean;
  detail?: string;
  /** the key works, with a limit worth knowing (a restricted key) */
  warning?: boolean;
}

/** Checks that a saved key works, with the cheapest call each service offers (listing models or voices). */
@Injectable()
export class KeysService {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly llm: LlmRegistry,
  ) {}

  async check(id: ApiKeyId): Promise<KeyCheck> {
    await this.keys.refresh();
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
          return this.fromResponse(await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) }));
        case 'elevenlabs':
          return this.fromResponse(await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(8000) }), 'elevenlabs');
      }
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }

  async geminiModels() {
    await this.keys.refresh();
    return (this.llm.get('gemini') as GeminiProvider).models().catch(() => [] as string[]);
  }

  private fromHealth(h: { ok: boolean; detail?: string }): KeyCheck {
    return { ok: h.ok, detail: h.ok ? 'The key works' : h.detail };
  }

  private async fromResponse(res: Response, service?: 'elevenlabs'): Promise<KeyCheck> {
    if (res.ok) return { ok: true, detail: 'The key works' };
    const body = (await res.json().catch(() => ({}))) as { detail?: { status?: string; message?: string } | string; error?: { message?: string } };
    const d = typeof body.detail === 'object' ? body.detail : undefined;
    const message = d?.message ?? (typeof body.detail === 'string' ? body.detail : body.error?.message);
    // ElevenLabs: a restricted key is genuine (a wrong key answers invalid_api_key) and can still speak
    if (service === 'elevenlabs' && d?.status === 'missing_permissions') {
      return {
        ok: true,
        warning: true,
        detail: 'The key works for speech, but it may not list your voices, so the standard ElevenLabs voices are offered. To pick your own voices, turn on Voices: Read for this key in ElevenLabs.',
      };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, detail: `The key was refused (${res.status})${message ? `: ${message}` : ''}` };
    if (res.status === 429) return { ok: false, detail: `Rate limited or out of credit (429)${message ? `: ${message}` : ''}` };
    return { ok: false, detail: `Unexpected answer (${res.status})${message ? `: ${message}` : ''}` };
  }
}
