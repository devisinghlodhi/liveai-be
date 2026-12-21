import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Post, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../config/env.js';
import { PrismaService } from '../storage/prisma.service.js';
import { createSignIn, passwordMatches, Public } from './auth.js';

const signInBody = z.object({ password: z.string().min(1).max(200) });
const ROW = 'signInFailures';
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60_000;

@Controller('auth')
export class AuthController {
  constructor(private readonly db: PrismaService) {}

  /** Whether the web app has to ask for the password. */
  @Public()
  @Get('status')
  status() {
    return { password: !!env.appPassword && !env.publicDemo };
  }

  /** Five wrong passwords pause signing in for five minutes. Counted in the database, so for all server copies. */
  @Public()
  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Body({ schema: signInBody }) body: z.infer<typeof signInBody>) {
    const row = (await this.db.setting.findUnique({ where: { key: ROW } }))?.value as { count: number; at: number } | undefined;
    const count = row && Date.now() - row.at < LOCK_MS ? row.count : 0;
    if (count >= MAX_FAILURES) throw new HttpException('Too many wrong passwords. Try again in five minutes.', HttpStatus.TOO_MANY_REQUESTS);
    if (!passwordMatches(body.password)) {
      const value = { count: count + 1, at: Date.now() };
      await this.db.setting.upsert({ where: { key: ROW }, create: { key: ROW, value }, update: { value } });
      throw new UnauthorizedException('Wrong password');
    }
    if (row) await this.db.setting.deleteMany({ where: { key: ROW } });
    return { token: createSignIn() };
  }
}
