import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ApiKeyId, Settings } from '@liveai/protocol';
import { env } from '../config/env.js';

/**
 * Whose library, courses, settings and keys a request is about. There are no accounts: each browser makes up a long
 * random token, keeps it and sends it along. The database knows only the token's hash, so a copy of the database
 * does not open anyone's space.
 */
export interface Learner {
  id: string;
  /** Read during this request; providers look here for the model and key to use. */
  settings?: Settings;
  keys?: Map<ApiKeyId, { value: string; updatedAt: string }>;
}

export const LEARNER_HEADER = 'x-learner';
/** Your own computer: one space, whichever browser you use. */
export const LOCAL_LEARNER = 'local';
const local: Learner = { id: LOCAL_LEARNER };

const context = new AsyncLocalStorage<Learner>();

/** The learner this work is for. Holds in everything a request starts, also what goes on after its answer. */
export function learner(): Learner {
  const l = context.getStore();
  if (l) return l;
  if (!env.browserSpaces) return local;
  throw new BadRequestException('This page is out of date: reload it');
}

export const learnerId = (token: string) => createHash('sha256').update(`learner ${token}`).digest('hex').slice(0, 32);

export const asLearner = <T>(id: string, fn: () => T): T => context.run({ id }, fn);

/** Runs each request as the learner its token names. Without a valid one, anything personal is refused. */
export function learnerMiddleware(req: { headers: Record<string, string | string[] | undefined> }, _res: unknown, next: () => void) {
  const token = req.headers[LEARNER_HEADER];
  if (env.browserSpaces && typeof token === 'string' && /^[\w-]{32,128}$/.test(token)) asLearner(learnerId(token), next);
  else next();
}
