import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { API_KEY_IDS, apiKeyBody, type ApiKeyId } from '@liveai/protocol';
import { z } from 'zod';
import { ApiKeysService } from '../storage/api-keys.service.js';
import { KeysService } from './keys.service.js';

const keyId = z.enum(API_KEY_IDS);

/** API keys from Settings. Values go in, never out: responses carry only the status (source, last four characters). */
@Controller()
export class KeysController {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly checks: KeysService,
  ) {}

  @Get('keys')
  async list() {
    await this.keys.refresh();
    return this.keys.status();
  }

  @Put('keys/:id')
  save(@Param('id', { schema: keyId }) id: ApiKeyId, @Body({ schema: apiKeyBody }) body: z.infer<typeof apiKeyBody>) {
    return this.keys.set(id, body.value);
  }

  @Delete('keys/:id')
  remove(@Param('id', { schema: keyId }) id: ApiKeyId) {
    return this.keys.remove(id);
  }

  @Post('keys/:id/test')
  @HttpCode(200)
  test(@Param('id', { schema: keyId }) id: ApiKeyId) {
    return this.checks.check(id);
  }

  @Get('providers/gemini/models')
  geminiModels() {
    return this.checks.geminiModels();
  }
}
