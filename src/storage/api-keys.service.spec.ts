import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { freshDataDir } from '../../test/helpers.js';

freshDataDir();
const { env } = await import('../config/env.js');
const { StorageModule } = await import('./storage.module.js');
const { ApiKeysService } = await import('./api-keys.service.js');
const { PrismaService } = await import('./prisma.service.js');

async function boot() {
  const mod = await Test.createTestingModule({ imports: [StorageModule] }).compile();
  await mod.init();
  return { mod, keys: mod.get(ApiKeysService), db: mod.get(PrismaService) };
}

describe('ApiKeysService', () => {
  it('saves a key encrypted, reports only its last four characters, and reads it back after a restart', async () => {
    const { mod, keys, db } = await boot();
    const status = await keys.set('elevenlabs', 'sk_test_elevenlabs_1234');
    expect(status).toMatchObject({ id: 'elevenlabs', source: 'settings', last4: '1234' });
    expect(JSON.stringify(keys.status())).not.toContain('sk_test_elevenlabs');

    const row = await db.setting.findUnique({ where: { key: 'apiKey.elevenlabs' } });
    expect(JSON.stringify(row?.value)).not.toContain('sk_test_elevenlabs');
    expect(statSync(join(env.dataDir, 'secret.key')).mode & 0o077).toBe(0);
    await mod.close();

    const again = await boot();
    expect(again.keys.get('elevenlabs')).toBe('sk_test_elevenlabs_1234');
    await again.mod.close();
  });

  it('falls back to the .env key, and back to it again when the saved key is removed', async () => {
    const { mod, keys } = await boot();
    env.geminiApiKey = 'env-gemini-key-9876';
    expect(keys.get('gemini')).toBe('env-gemini-key-9876');
    expect(keys.status().find((s) => s.id === 'gemini')).toMatchObject({ source: 'env', last4: '9876' });

    await keys.set('gemini', 'saved-gemini-key-5555');
    expect(keys.get('gemini')).toBe('saved-gemini-key-5555');
    await keys.remove('gemini');
    expect(keys.get('gemini')).toBe('env-gemini-key-9876');
    env.geminiApiKey = '';
    expect(keys.status().find((s) => s.id === 'gemini')).toEqual({ id: 'gemini', source: null });
    await mod.close();
  });

  it('skips a saved key it cannot decrypt instead of failing to start', async () => {
    const { mod, keys, db } = await boot();
    await keys.set('openai', 'sk-openai-test-0000');
    const row = await db.setting.findUnique({ where: { key: 'apiKey.openai' } });
    await db.setting.update({ where: { key: 'apiKey.openai' }, data: { value: { ...(row!.value as object), tag: Buffer.alloc(16).toString('base64') } } });
    await mod.close();

    const again = await boot();
    expect(again.keys.get('openai')).toBe('');
    expect(readFileSync(join(env.dataDir, 'secret.key'), 'utf8').length).toBeGreaterThan(40);
    await again.mod.close();
  });
});
