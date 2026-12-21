import { Injectable } from '@nestjs/common';
import { DEFAULT_SETTINGS, settingsSchema, type Settings, type SettingsPatch } from '@liveai/protocol';
import { env } from '../config/env.js';
import { PrismaService } from './prisma.service.js';

/** Provider, model, voice, speed, language and level; stored in the DB and editable in the UI. API keys: ApiKeysService. */
@Injectable()
export class SettingsService {
  private cache: Settings | null = null;

  constructor(private readonly db: PrismaService) {}

  async get(): Promise<Settings> {
    // hosted, another copy of the server may have changed them
    if (this.cache && !env.remoteDb) return this.cache;
    const row = await this.db.setting.findUnique({ where: { key: 'settings' } });
    const merged = { ...DEFAULT_SETTINGS, ...(row?.value as object | undefined) };
    const parsed = settingsSchema.safeParse(merged);
    this.cache = parsed.success ? parsed.data : DEFAULT_SETTINGS;
    return this.cache;
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    const next = settingsSchema.parse({ ...(await this.get()), ...patch });
    await this.db.setting.upsert({ where: { key: 'settings' }, create: { key: 'settings', value: next }, update: { value: next } });
    this.cache = next;
    return next;
  }

  /** The learner profile used in prompts. */
  async profile() {
    const s = await this.get();
    const p = await this.db.learnerProfile.findUnique({ where: { id: 1 } });
    return { level: s.level, language: s.language, speed: s.speed, topicsCovered: p?.topicsCovered ?? '' };
  }

  /** Keep a short "what the learner knows" note: newest first, capped. */
  async addCoveredTopic(title: string, summary: string[]) {
    const p = await this.db.learnerProfile.findUnique({ where: { id: 1 } });
    const line = `- ${title}: ${summary.slice(0, 3).join('; ')}`.slice(0, 300);
    const lines = [line, ...(p?.topicsCovered ?? '').split('\n').filter((l) => l && l !== line)];
    let text = '';
    for (const l of lines) {
      if ((text + l).length > 1500) break;
      text += (text ? '\n' : '') + l;
    }
    await this.db.learnerProfile.upsert({ where: { id: 1 }, create: { id: 1, topicsCovered: text }, update: { topicsCovered: text } });
  }
}
