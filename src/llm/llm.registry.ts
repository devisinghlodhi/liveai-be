import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { LLM_PROVIDERS, type LlmProviderId, type ProviderHealth } from '@liveai/protocol';
import { ApiKeysService } from '../storage/api-keys.service.js';
import { SettingsService } from '../storage/settings.service.js';
import type { LLMProvider } from './llm.types.js';
import { AnthropicApiProvider } from './providers/anthropic-api.provider.js';
import { GeminiProvider } from './providers/gemini.provider.js';
import { ClaudeAgentSdkProvider } from './providers/claude-agent-sdk.provider.js';
import { MockProvider } from './providers/mock.provider.js';
import { OpenAICompatibleProvider } from './providers/openai-compatible.provider.js';

/** All model access goes through here. Switching providers is a setting change, not a code change. */
@Injectable()
export class LlmRegistry implements OnApplicationShutdown {
  private readonly log = new Logger('Llm');
  private readonly providers: Record<LlmProviderId, LLMProvider>;
  private settingsSnapshot = { lessonModel: 'claude-sonnet-5-5', openaiBaseUrl: '', openaiModel: '', geminiModel: '', mockDelayMs: 250 };

  constructor(
    private readonly settings: SettingsService,
    keys: ApiKeysService,
  ) {
    this.providers = {
      'claude-agent-sdk': new ClaudeAgentSdkProvider(() => this.settingsSnapshot.lessonModel),
      'anthropic-api': new AnthropicApiProvider(() => keys.get('anthropic'), () => this.settingsSnapshot.lessonModel),
      'openai-compatible': new OpenAICompatibleProvider(() => ({ baseURL: this.settingsSnapshot.openaiBaseUrl, model: this.settingsSnapshot.openaiModel }), () => keys.get('openai-compatible')),
      gemini: new GeminiProvider(() => keys.get('gemini'), () => this.settingsSnapshot.geminiModel),
      mock: new MockProvider(() => this.settingsSnapshot.mockDelayMs),
    };
  }

  /** The selected provider and the models to use for lessons and quick answers. */
  async current(): Promise<{ provider: LLMProvider; lessonModel?: string; quickModel?: string }> {
    const s = await this.settings.get();
    this.settingsSnapshot = s;
    const provider = this.providers[s.llmProvider];
    if (s.llmProvider === 'openai-compatible') return { provider, lessonModel: s.openaiModel, quickModel: s.openaiModel };
    if (s.llmProvider === 'gemini') return { provider, lessonModel: s.geminiModel, quickModel: s.geminiModel };
    if (s.llmProvider === 'mock') return { provider };
    return { provider, lessonModel: s.lessonModel, quickModel: s.quickModel || s.lessonModel };
  }

  get(id: LlmProviderId) {
    return this.providers[id];
  }

  async health(): Promise<ProviderHealth[]> {
    this.settingsSnapshot = await this.settings.get();
    return Promise.all(
      LLM_PROVIDERS.map(async (id) => {
        try {
          const h = await Promise.race([
            this.providers[id].health(),
            new Promise<{ ok: boolean; configured: boolean; detail: string }>((r) => setTimeout(() => r({ ok: false, configured: true, detail: 'health check timed out' }), 8000)),
          ]);
          return { id, ...h };
        } catch (e) {
          return { id, ok: false, configured: false, detail: (e as Error).message };
        }
      }),
    );
  }

  async onApplicationShutdown() {
    for (const p of Object.values(this.providers)) await p.dispose?.();
    this.log.log('providers disposed');
  }
}
