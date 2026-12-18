import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { env } from '../config/env.js';

const file = join(env.dataDir, 'local-token');

/** A random token generated on first run. The web app reads it from this file through its own server. */
export const localToken: string = (() => {
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim();
    if (t.length >= 32) return t;
  }
  const t = randomBytes(32).toString('base64url');
  writeFileSync(file, t, { mode: 0o600 });
  return t;
})();

export function tokenMatches(given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(localToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const Public = () => SetMetadata('public', true);

@Injectable()
export class LocalTokenGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.getType() !== 'http') return true; // the socket checks the token on connection
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const auth = req.headers.authorization ?? '';
    if (tokenMatches(auth.replace(/^Bearer\s+/i, ''))) return true;
    throw new UnauthorizedException('missing or invalid local token');
  }
}
