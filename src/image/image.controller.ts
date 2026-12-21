import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ImageService } from './image.service.js';

const query = z.string().trim().min(2).max(120);
const subject = query.optional();
const reportBody = z.object({ q: query, subject, source: z.string().trim().min(5).max(500) });

@Controller('images')
export class ImageController {
  constructor(private readonly images: ImageService) {}

  /** Pictures for a board subject and search phrase, best first; none when nothing suitable was found. */
  @Get('resolve')
  async resolve(@Query('q', { schema: query }) q: string, @Query('subject', { schema: subject }) s?: string) {
    return { images: await this.images.resolve(q, s || undefined) };
  }

  /** The learner flags a picture as wrong for this subject: it is never used for it again; answers what is left. */
  @Post('report')
  @HttpCode(200)
  async report(@Body({ schema: reportBody }) body: z.infer<typeof reportBody>) {
    return { images: await this.images.report(body.q, body.subject, body.source) };
  }
}
