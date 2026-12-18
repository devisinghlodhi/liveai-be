import { BadRequestException, Controller, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import type { Request } from 'express';
import { env } from '../config/env.js';

const MAX_BYTES = 8 * 1024 * 1024;

/** Optional: proxies recorded audio to a local whisper server (OpenAI-compatible /v1/audio/transcriptions). */
@Controller('stt')
export class SttController {
  @Post()
  async transcribe(@Req() req: Request, @Query('lang') lang?: string) {
    if (!env.whisperUrl) throw new ServiceUnavailableException('Speech-to-text server is not configured (WHISPER_URL)');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req as AsyncIterable<Buffer>) {
      size += c.length;
      if (size > MAX_BYTES) throw new BadRequestException('recording too long');
      chunks.push(c);
    }
    if (!size) throw new BadRequestException('empty recording');
    const type = req.headers['content-type'] ?? 'audio/webm';
    const form = new FormData();
    form.append('file', new Blob([Buffer.concat(chunks)], { type }), `audio.${type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'mp4' : 'webm'}`);
    form.append('model', 'whisper-1');
    if (lang) form.append('language', lang.slice(0, 2));
    const res = await fetch(`${env.whisperUrl}/v1/audio/transcriptions`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) }).catch((e: Error) => {
      throw new ServiceUnavailableException(`whisper unreachable: ${e.message}`);
    });
    if (!res.ok) throw new ServiceUnavailableException(`whisper ${res.status}`);
    const j = (await res.json()) as { text?: string };
    return { text: (j.text ?? '').trim() };
  }
}
