import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { DEFAULT_SETTINGS, LLM_PROVIDERS, type LlmProviderId, type ProviderHealth } from '@liveai/protocol';
import { ApiKeysService } from '../storage/api-keys.service.js';
import { SettingsService } from '../storage/settings.service.js';
import { env } from '../config/env.js';
import { learner } from '../learner/learner.js';
import { LlmError, type LLMProvider } from './llm.types.js';
import { AnthropicApiProvider } from './providers/anthropic-api.provider.js';
import { GeminiProvider } from './providers/gemini.provider.js';
import { MockProvider } from './providers/mock.provider.js';
import { OpenAICompatibleProvider } from './providers/openai-compatible.provider.js';

// Claude Code runs on your own computer with your own login: hosted, neither exists, and the package isn't installed
const agentSdkModule = './providers/claude-agent-sdk.provider.js';
const agentSdk = env.hosted ? null : ((await import(agentSdkModule)) as { ClaudeAgentSdkProvider: new (model: () => string) => LLMProvider });
const NOT_HOSTED = 'Works only on your own computer. Choose Gemini or a Claude API key here.';
const hostedAgentSdk: LLMProvider = {
  id: 'claude-agent-sdk',
  health: async () => ({ ok: false, configured: false, detail: NOT_HOSTED }),
  // eslint-disable-next-line require-yield
  async *stream() {
    throw new LlmError('unavailable', NOT_HOSTED, false);
  },
};

/** All model access goes through here. Switching providers is a setting change, not a code change. */
@Injectable()
export class LlmRegistry implements OnApplicationShutdown {
  private readonly log = new Logger('Llm');
  private readonly providers: Record<LlmProviderId, LLMProvider>;

  constructor(
    private readonly settings: SettingsService,
    private readonly keys: ApiKeysService,
  ) {
    // one provider serves everyone: it reads the settings and key of the learner whose request is running
    const s = () => learner().settings ?? DEFAULT_SETTINGS;
    this.providers = {
      default: new GeminiProvider(() => env.geminiApiKey, () => env.defaultGeminiModel, 'default'),
      'claude-agent-sdk': agentSdk ? new agentSdk.ClaudeAgentSdkProvider(() => s().lessonModel) : hostedAgentSdk,
      'anthropic-api': new AnthropicApiProvider(() => keys.get('anthropic'), () => s().lessonModel),
      'openai-compatible': new OpenAICompatibleProvider(() => ({ baseURL: s().openaiBaseUrl, model: s().openaiModel }), () => keys.get('openai-compatible')),
      gemini: new GeminiProvider(() => keys.get('gemini'), () => s().geminiModel),
      mock: new MockProvider(() => s().mockDelayMs),
    };
  }

  /** The selected provider and the models to use for lessons and quick answers. */
  async current(): Promise<{ provider: LLMProvider; lessonModel?: string; quickModel?: string }> {
    const [s] = await Promise.all([this.settings.get(), this.keys.refresh()]);
    const provider = this.providers[s.llmProvider];
    if (s.llmProvider === 'openai-compatible') return { provider, lessonModel: s.openaiModel, quickModel: s.openaiModel };
    if (s.llmProvider === 'gemini') return { provider, lessonModel: s.geminiModel, quickModel: s.geminiModel };
    // its model is the server's choice: the server pays
    if (s.llmProvider === 'default') return { provider, lessonModel: env.defaultGeminiModel, quickModel: env.defaultGeminiModel };
    if (s.llmProvider === 'mock') return { provider };
    return { provider, lessonModel: s.lessonModel, quickModel: s.quickModel || s.lessonModel };
  }

  get(id: LlmProviderId) {
    return this.providers[id];
  }

  async health(): Promise<ProviderHealth[]> {
    await Promise.all([this.settings.get(), this.keys.refresh()]);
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
