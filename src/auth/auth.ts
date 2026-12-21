import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { env } from '../config/env.js';

const file = join(env.dataDir, 'local-token');

/**
 * Without a password: a random token generated on first run, which the web app reads from this file through its
 * own server. That server runs on the same computer; hosted, it would hand the token to every visitor, so with a
 * password set there is no such token and people sign in.
 */
export const localToken: string = (() => {
  if (env.appPassword || env.publicDemo) return '';
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim();
    if (t.length >= 32) return t;
  }
  const t = randomBytes(32).toString('base64url');
  writeFileSync(file, t, { mode: 0o600 });
  return t;
})();

export function tokenMatches(given: unknown): boolean {
  if (typeof given !== 'string' || !given) return false;
  return env.appPassword ? signInValid(given) : same(given, localToken);
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
export const passwordMatches = (given: string) => !!env.appPassword && same(given, env.appPassword);

const SIGN_IN_MS = 30 * 24 * 3600_000;
/** Signed with the secret and the password: changing either signs everyone out. */
const sign = (expires: string) => createHmac('sha256', `${env.appSecret}\n${env.appPassword}`).update(`sign-in ${expires}`).digest('base64url');

/** A sign-in that lasts 30 days, valid on every copy of the server. */
export function createSignIn(now = Date.now()): string {
  const expires = String(now + SIGN_IN_MS);
  return `${expires}.${sign(expires)}`;
}

function signInValid(given: string): boolean {
  const [expires, mac, extra] = given.split('.');
  return !!mac && extra === undefined && /^\d{13}$/.test(expires) && same(mac, sign(expires)) && Number(expires) > Date.now();
}

export const Public = () => SetMetadata('public', true);

@Injectable()
export class LocalTokenGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (env.publicDemo) return true;
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const auth = req.headers.authorization ?? '';
    if (tokenMatches(auth.replace(/^Bearer\s+/i, ''))) return true;
    throw new UnauthorizedException('sign in first');
  }
}
