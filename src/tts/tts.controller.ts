import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { TTS_PROVIDERS, ttsRequest, type TtsProviderId, type TtsRequest } from '@liveai/protocol';
import type { Response } from 'express';
import { SettingsService } from '../storage/settings.service.js';
import { TtsService } from './tts.service.js';

@Controller('tts')
export class TtsController {
  constructor(
    private readonly tts: TtsService,
    private readonly settings: SettingsService,
  ) {}

  @Post()
  async speak(@Body({ schema: ttsRequest }) body: TtsRequest, @Res() res: Response) {
    const s = await this.settings.get();
    const provider = body.provider && body.provider !== 'browser' ? body.provider : s.ttsProvider;
    // romanized Hinglish (hi-Latn) is read by the English voice; Devanagari always by the Hindi voice
    const lang = (body.lang ?? '').toLowerCase();
    const hindi = (lang.startsWith('hi') && !lang.startsWith('hi-latn')) || /[ऀ-ॿ]/.test(body.text);
    const voice = body.voice || (hindi ? s.hindiVoice : s.voice);
    const out = await this.tts.synth({ ...body, provider: provider as TtsProviderId, voice });
    res.setHeader('content-type', out.type);
    res.setHeader('x-tts-cache', out.cached ? 'hit' : 'miss');
    res.setHeader('cache-control', 'private, max-age=86400');
    res.end(out.audio);
  }

  @Get('voices')
  async voices(@Query('provider') provider?: string) {
    const p = (TTS_PROVIDERS as readonly string[]).includes(provider ?? '') ? (provider as TtsProviderId) : (await this.settings.get()).ttsProvider;
    return this.tts.voices(p);
  }
}
