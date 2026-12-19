import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { TtsProviderId, TtsRequest } from '@liveai/protocol';
import { env } from '../config/env.js';
import { ApiKeysService } from '../storage/api-keys.service.js';

export interface Voice {
  id: string;
  name: string;
  lang?: string;
}

interface TtsAdapter {
  synth(text: string, voice: string, speed: number, lang: string): Promise<{ audio: Buffer; type: string }>;
  voices(): Promise<Voice[]>;
}

/** Kokoro voice ids start with a language letter (af_heart = American English female, hf_alpha = Hindi female, ...). */
const KOKORO_LANGS: Record<string, string> = { a: 'en-US', b: 'en-GB', h: 'hi', e: 'es', f: 'fr', i: 'it', j: 'ja', p: 'pt-BR', z: 'zh' };

class KokoroAdapter implements TtsAdapter {
  async synth(text: string, voice: string, speed: number) {
    const res = await fetch(`${env.kokoroUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'kokoro', input: text, voice, speed, response_format: 'mp3' }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`kokoro ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), type: 'audio/mpeg' };
  }
  async voices() {
    const res = await fetch(`${env.kokoroUrl}/v1/audio/voices`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`kokoro ${res.status}`);
    // older Kokoro-FastAPI lists names; newer versions list { id, name, ... } objects
    const j = (await res.json()) as { voices?: (string | { id?: string; name?: string })[] };
    return (j.voices ?? [])
      .map((v) => (typeof v === 'string' ? v : (v.id ?? v.name ?? '')))
      .filter(Boolean)
      .map((id) => ({ id, name: id, lang: KOKORO_LANGS[id[0]] ?? 'other' }));
  }
}

class OpenAiTtsAdapter implements TtsAdapter {
  constructor(private readonly key: () => string) {}
  async synth(text: string, voice: string, speed: number) {
    const key = this.key();
    if (!key) throw new Error('no OpenAI API key: add one in Settings');
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: env.openaiTtsModel, input: text, voice: voice || 'alloy', speed, response_format: 'mp3' }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`openai tts ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), type: 'audio/mpeg' };
  }
  async voices() {
    return ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'].map((v) => ({ id: v, name: v }));
  }
}

class ElevenLabsAdapter implements TtsAdapter {
  constructor(private readonly key: () => string) {}
  async synth(text: string, voice: string, speed: number) {
    const key = this.key();
    if (!key) throw new Error('no ElevenLabs API key: add one in Settings');
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { speed: Math.min(1.2, Math.max(0.7, speed)) } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`elevenlabs ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), type: 'audio/mpeg' };
  }
  async voices() {
    const key = this.key();
    if (!key) return [];
    const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`elevenlabs ${res.status}`);
    const j = (await res.json()) as { voices: { voice_id: string; name: string }[] };
    return j.voices.map((v) => ({ id: v.voice_id, name: v.name }));
  }
}

/** Server TTS with a sha256-keyed disk cache (LRU by mtime, capped at TTS_CACHE_MAX_BYTES). */
@Injectable()
export class TtsService {
  private readonly log = new Logger('Tts');
  private readonly dir = join(env.dataDir, 'tts-cache');
  private readonly adapters: Partial<Record<TtsProviderId, TtsAdapter>>;
  private inflight = new Map<string, Promise<{ audio: Buffer; type: string; cached: boolean }>>();
  private writes = 0;

  constructor(keys: ApiKeysService) {
    this.adapters = {
      kokoro: new KokoroAdapter(),
      openai: new OpenAiTtsAdapter(() => keys.get('openai')),
      elevenlabs: new ElevenLabsAdapter(() => keys.get('elevenlabs')),
    };
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
  }

  key(provider: string, voice: string, speed: number, text: string) {
    return createHash('sha256').update(`${provider}|${voice}|${speed.toFixed(2)}|${text}`).digest('hex');
  }

  synth(req: TtsRequest & { provider: TtsProviderId; voice: string }): Promise<{ audio: Buffer; type: string; cached: boolean }> {
    const speed = req.speed ?? 1;
    const k = this.key(req.provider, req.voice, speed, req.text);
    const existing = this.inflight.get(k); // two tabs asking for the same chunk share one request
    if (existing) return existing;
    const p = this.doSynth(k, req, speed).finally(() => this.inflight.delete(k));
    this.inflight.set(k, p);
    return p;
  }

  private async doSynth(k: string, req: TtsRequest & { provider: TtsProviderId; voice: string }, speed: number) {
    const file = join(this.dir, `${k}.mp3`);
    try {
      const audio = await readFile(file);
      const now = new Date();
      void utimes(file, now, now).catch(() => {});
      return { audio, type: 'audio/mpeg', cached: true };
    } catch {
      /* miss */
    }
    const adapter = this.adapters[req.provider];
    if (!adapter) throw new ServiceUnavailableException(`no server TTS for provider "${req.provider}"`);
    let out: { audio: Buffer; type: string };
    try {
      out = await adapter.synth(req.text, req.voice, speed, req.lang ?? 'en');
    } catch (e) {
      throw new ServiceUnavailableException(`${req.provider} TTS failed: ${(e as Error).message}`);
    }
    await writeFile(file, out.audio).catch((e) => this.log.warn(`cache write failed: ${(e as Error).message}`));
    if (++this.writes % 50 === 0) void this.evict();
    return { ...out, cached: false };
  }

  async voices(provider: TtsProviderId): Promise<Voice[]> {
    try {
      return (await this.adapters[provider]?.voices()) ?? [];
    } catch (e) {
      this.log.warn(`voices for ${provider}: ${(e as Error).message}`);
      return [];
    }
  }

  /** Drop least recently used files until the cache fits. */
  async evict() {
    const names = await readdir(this.dir);
    const files = await Promise.all(names.map(async (n) => ({ n, s: await stat(join(this.dir, n)).catch(() => null) })));
    const live = files.filter((f) => f.s).sort((a, b) => a.s!.mtimeMs - b.s!.mtimeMs);
    let total = live.reduce((a, f) => a + f.s!.size, 0);
    for (const f of live) {
      if (total <= env.ttsCacheMaxBytes) break;
      await unlink(join(this.dir, f.n)).catch(() => {});
      total -= f.s!.size;
    }
  }
}
