import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { z } from 'zod';
import type { Response } from 'express';
import { Public } from '../auth/local-token.js';
import { IMAGE_FILE_RE, ImageService } from './image.service.js';

const query = z.string().trim().min(2).max(120);
const subject = query.optional();
const reportBody = z.object({ q: query, subject, source: z.string().trim().min(5).max(500) });

@Controller('images')
export class ImageController {
  constructor(private readonly images: ImageService) {}

  /** A picture for a board subject and search phrase, or { image: null } when none suitable was found. */
  @Get('resolve')
  async resolve(@Query('q', { schema: query }) q: string, @Query('subject', { schema: subject }) s?: string) {
    return { image: await this.images.resolve(q, s || undefined) };
  }

  /** The learner flags a picture as wrong for this subject: it is never used for it again; answers the next best. */
  @Post('report')
  @HttpCode(200)
  async report(@Body({ schema: reportBody }) body: z.infer<typeof reportBody>) {
    return { image: await this.images.report(body.q, body.subject, body.source) };
  }

  /**
   * The cached picture files. Public, so an <img> can load them (it cannot send the local token): they are
   * openly licensed pictures, and only hash-named files from the image folder are served.
   */
  @Public()
  @Get('file/:name')
  file(@Param('name') name: string, @Res() res: Response) {
    const path = IMAGE_FILE_RE.test(name) ? this.images.filePath(name) : null;
    if (!path) throw new NotFoundException();
    res.setHeader('cache-control', 'public, max-age=31536000, immutable');
    res.sendFile(path);
  }
}
