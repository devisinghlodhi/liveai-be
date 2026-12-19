import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { classPatch, suggestRequest, type ClassPatch, type SuggestRequest } from '@liveai/protocol';
import { z } from 'zod';
import { CourseService } from './course.service.js';

const idSchema = z.string().min(1).max(64);

/** Courses over REST: list, detail, class edits and progress. Planning and class generation stream over the socket. */
@Controller('courses')
export class CourseController {
  constructor(private readonly courses: CourseService) {}

  @Get()
  list() {
    return this.courses.list();
  }

  @Post('suggest')
  @HttpCode(200)
  suggest(@Body({ schema: suggestRequest }) body: SuggestRequest) {
    return this.courses.suggest(body);
  }

  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.courses.detail(id);
  }

  @Delete(':id')
  async remove(@Param('id', { schema: idSchema }) id: string) {
    await this.courses.remove(id);
    return { ok: true };
  }

  @Patch(':id/classes/:cid')
  patchClass(@Param('id', { schema: idSchema }) id: string, @Param('cid', { schema: idSchema }) cid: string, @Body({ schema: classPatch }) body: ClassPatch) {
    return this.courses.patchClass(id, cid, body);
  }

  @Post(':id/classes/:cid/complete')
  @HttpCode(200)
  complete(@Param('id', { schema: idSchema }) id: string, @Param('cid', { schema: idSchema }) cid: string) {
    return this.courses.complete(id, cid);
  }

  @Post(':id/classes/:cid/reset')
  @HttpCode(200)
  reset(@Param('id', { schema: idSchema }) id: string, @Param('cid', { schema: idSchema }) cid: string) {
    return this.courses.resetClass(id, cid);
  }
}
