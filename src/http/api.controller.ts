import { Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Put, Query } from '@nestjs/common';
import { settingsPatchSchema, type SettingsPatch } from '@liveai/protocol';
import { z } from 'zod';
import { Public } from '../auth/auth.js';
import { env } from '../config/env.js';
import { LlmRegistry } from '../llm/llm.registry.js';
import { GenerationsRepository } from '../storage/generations.repository.js';
import { LessonsRepository } from '../storage/lessons.repository.js';
import { SettingsService } from '../storage/settings.service.js';
import { UsageService } from '../storage/usage.service.js';

const positionSchema = z.object({ scene: z.string().max(100).optional(), step: z.string().max(100).optional(), chunk: z.number().int().min(0).optional() });
/** Services a hosted server may call for a visitor. Any address would let them reach whatever the server can. */
const OPENAI_HOSTS = ['api.openai.com', 'openrouter.ai', 'api.groq.com', 'api.mistral.ai', 'api.deepseek.com', 'api.together.xyz', 'api.x.ai', 'generativelanguage.googleapis.com'];
function allowedAddress(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return !!url && url.protocol === 'https:' && !url.port && !url.username && OPENAI_HOSTS.includes(url.hostname);
}
const idSchema = z.string().min(1).max(64);

@Controller()
export class ApiController {
  constructor(
    private readonly lessons: LessonsRepository,
    private readonly settings: SettingsService,
    private readonly llm: LlmRegistry,
    private readonly usage: UsageService,
    private readonly generations: GenerationsRepository,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { ok: true, version: '0.1.0' };
  }

  @Get('lessons')
  async list() {
    await this.generations.reconcile();
    return this.lessons.list();
  }

  @Get('lessons/:id')
  async get(@Param('id', { schema: idSchema }) id: string) {
    await this.generations.reconcile();
    const l = await this.lessons.get(id);
    if (!l) throw new NotFoundException('Lesson not found');
    return { lesson: this.lessons.summary(l), events: await this.lessons.events(id) };
  }

  /** What was added to a lesson after `after`, and its state: follows a lesson that another request is writing. */
  @Get('lessons/:id/events')
  async newEvents(@Param('id', { schema: idSchema }) id: string, @Query('after', { schema: z.coerce.number().int().min(-1) }) after: number) {
    await this.generations.reconcile();
    const l = await this.lessons.get(id);
    if (!l) throw new NotFoundException('Lesson not found');
    return { status: l.status, events: await this.lessons.events(id, after) };
  }

  @Delete('lessons/:id')
  async remove(@Param('id', { schema: idSchema }) id: string) {
    await this.lessons.delete(id);
    return { ok: true };
  }

  @Put('lessons/:id/position')
  async position(@Param('id', { schema: idSchema }) id: string, @Body({ schema: positionSchema }) body: z.infer<typeof positionSchema>) {
    await this.lessons.update(id, { lastPosition: body });
    return { ok: true };
  }

  @Get('settings')
  getSettings() {
    return this.settings.get();
  }

  @Put('settings')
  async saveSettings(@Body({ schema: settingsPatchSchema }) patch: SettingsPatch) {
    if (env.publicDemo && patch.openaiBaseUrl !== undefined && patch.openaiBaseUrl !== (await this.settings.get()).openaiBaseUrl && !allowedAddress(patch.openaiBaseUrl)) {
      throw new ForbiddenException(`Online, the address must be one of these over https: ${OPENAI_HOSTS.join(', ')}`);
    }
    return this.settings.update(patch);
  }

  @Get('providers/health')
  providers() {
    return this.llm.health();
  }

  @Get('usage')
  recentUsage() {
    return this.usage.recent();
  }
}
