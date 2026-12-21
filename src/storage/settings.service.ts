import { Injectable } from '@nestjs/common';
import { DEFAULT_SETTINGS, settingsSchema, type Settings, type SettingsPatch } from '@liveai/protocol';
import { env } from '../config/env.js';
import { learner, LOCAL_LEARNER } from '../learner/learner.js';
import { PrismaService } from './prisma.service.js';

const rowKey = () => (learner().id === LOCAL_LEARNER ? 'settings' : `settings:${learner().id}`);

/** The asking learner's provider, model, voice, speed, language and level; editable in the UI. API keys: ApiKeysService. */
@Injectable()
export class SettingsService {
  constructor(private readonly db: PrismaService) {}

  async get(): Promise<Settings> {
    const me = learner();
    // hosted, another copy of the server may have changed them
    if (me.settings && !env.remoteDb) return me.settings;
    return (me.settings = this.complete(await this.saved()));
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    // only what was chosen is stored, so a new default (the free teacher once its key is set) reaches everyone else
    const saved = { ...(await this.saved()), ...patch };
    const next = settingsSchema.parse({ ...this.complete(saved), ...patch });
    await this.db.setting.upsert({ where: { key: rowKey() }, create: { key: rowKey(), value: saved }, update: { value: saved } });
    learner().settings = next;
    return next;
  }

  /** What prompts say about the learner. Nothing about past lessons: the result may be served to others who ask the same. */
  async profile() {
    const s = await this.get();
    return { level: s.level, language: s.language, speed: s.speed };
  }

  private async saved(): Promise<SettingsPatch> {
    return ((await this.db.setting.findUnique({ where: { key: rowKey() } }))?.value ?? {}) as SettingsPatch;
  }

  private complete(saved: SettingsPatch): Settings {
    const defaults: Settings = { ...DEFAULT_SETTINGS, llmProvider: env.geminiApiKey ? 'default' : 'mock' };
    const parsed = settingsSchema.safeParse({ ...defaults, ...saved });
    return parsed.success ? parsed.data : defaults;
  }
}
