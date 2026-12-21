import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { API_KEY_IDS, type ApiKeyId, type ApiKeyStatus } from '@liveai/protocol';
import { env } from '../config/env.js';
import { learner, LOCAL_LEARNER } from '../learner/learner.js';
import { PrismaService } from './prisma.service.js';

interface Sealed {
  v: 1;
  iv: string;
  tag: string;
  data: string;
  updatedAt: string;
}

/** The .env fallback for each key, on your own computer only: online, those are not the visitor's keys. */
const ENV_KEYS: Record<ApiKeyId, () => string> = {
  anthropic: () => env.anthropicApiKey,
  'openai-compatible': () => env.openaiCompatibleApiKey,
  gemini: () => env.geminiApiKey,
  openai: () => env.openaiApiKey,
  elevenlabs: () => env.elevenlabsApiKey,
};

const rowKey = (id: ApiKeyId) => (learner().id === LOCAL_LEARNER ? `apiKey.${id}` : `apiKey.${id}:${learner().id}`);

/**
 * The asking learner's API keys, saved from Settings. Encrypted (AES-256-GCM) with a key file kept beside the database
 * (data/secret.key, readable by the owner only; hosted: derived from APP_SECRET), so a copied database alone doesn't reveal them.
 * Keys are never returned to the browser and never logged: callers get the value, the UI gets a status.
 */
@Injectable()
export class ApiKeysService implements OnModuleInit {
  private readonly log = new Logger('ApiKeys');
  private secret: Buffer | null = null;

  constructor(private readonly db: PrismaService) {}

  async onModuleInit() {
    if (!env.browserSpaces) await this.load();
  }

  /** Read the learner's keys, once per request; call before get() and status(). Hosted, another copy of the server may have changed them. */
  async refresh() {
    if (env.remoteDb || !learner().keys) await this.load();
  }

  private get saved() {
    return (learner().keys ??= new Map());
  }

  /** The key in use: the one saved in Settings, else (on your own computer) the .env one, else ''. */
  get(id: ApiKeyId): string {
    return this.saved.get(id)?.value || (env.browserSpaces ? '' : ENV_KEYS[id]());
  }

  status(): ApiKeyStatus[] {
    return API_KEY_IDS.map((id) => {
      const s = this.saved.get(id);
      const value = this.get(id);
      return {
        id,
        source: s ? 'settings' : value ? 'env' : null,
        ...(value ? { last4: value.slice(-4) } : {}),
        ...(s ? { updatedAt: s.updatedAt } : {}),
      };
    });
  }

  async set(id: ApiKeyId, value: string): Promise<ApiKeyStatus> {
    await this.refresh();
    const updatedAt = new Date().toISOString();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const sealed: Sealed = { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'), updatedAt };
    await this.db.setting.upsert({ where: { key: rowKey(id) }, create: { key: rowKey(id), value: { ...sealed } }, update: { value: { ...sealed } } });
    this.saved.set(id, { value, updatedAt });
    return this.status().find((s) => s.id === id)!;
  }

  async remove(id: ApiKeyId): Promise<ApiKeyStatus> {
    await this.refresh();
    await this.db.setting.deleteMany({ where: { key: rowKey(id) } });
    this.saved.delete(id);
    return this.status().find((s) => s.id === id)!;
  }

  private async load() {
    const rows = await this.db.setting.findMany({ where: { key: { in: API_KEY_IDS.map(rowKey) } } });
    const saved: NonNullable<ReturnType<typeof learner>['keys']> = (learner().keys = new Map());
    for (const id of API_KEY_IDS) {
      const row = rows.find((r) => r.key === rowKey(id));
      if (!row) continue;
      try {
        const s = row.value as unknown as Sealed;
        const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(s.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(s.tag, 'base64'));
        const value = Buffer.concat([decipher.update(Buffer.from(s.data, 'base64')), decipher.final()]).toString('utf8');
        saved.set(id, { value, updatedAt: s.updatedAt });
      } catch {
        // the key file changed or the row is damaged: the key has to be entered again
        this.log.warn(`the saved ${id} key could not be read; enter it again in Settings`);
      }
    }
  }

  private key(): Buffer {
    if (this.secret) return this.secret;
    if (env.appSecret) return (this.secret = Buffer.from(hkdfSync('sha256', env.appSecret, '', 'liveai api keys', 32)));
    const file = join(env.dataDir, 'secret.key');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch {
      /* not supported on this file system */
    }
    this.secret = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
    if (this.secret.length !== 32) throw new Error(`${file} is not a 32-byte key`);
    return this.secret;
  }
}
