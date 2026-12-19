import { Controller, Get, NotFoundException, Param, Query, Res } from '@nestjs/common';
import { z } from 'zod';
import type { Response } from 'express';
import { Public } from '../auth/local-token.js';
import { IMAGE_FILE_RE, ImageService } from './image.service.js';

const query = z.string().trim().min(2).max(120);

@Controller('images')
export class ImageController {
  constructor(private readonly images: ImageService) {}

  /** A picture for a board search phrase, or { image: null } when none suitable was found. */
  @Get('resolve')
  async resolve(@Query('q', { schema: query }) q: string) {
    return { image: await this.images.resolve(q) };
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
