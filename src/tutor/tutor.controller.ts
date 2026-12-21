import { Body, Controller, Post, Res } from '@nestjs/common';
import { waitUntil } from '@vercel/functions';
import type { Response } from 'express';
import { z } from 'zod';
import { learner } from '../learner/learner.js';
import { runContext } from './run-context.js';
import { TutorService } from './tutor.service.js';

const runBody = z.object({
  sessionId: z.string().regex(/^[\w-]{8,64}$/),
  action: z.string().max(40),
  payload: z.unknown(),
});

/** Keeps proxies from closing a quiet reply while the model is thinking. */
const PING_MS = 15_000;

/**
 * One action per request; everything it causes streams back in the reply, one JSON message per line:
 * `{e:"ack",d}` with the answer, the events and statuses as they happen, then `{e:"end"}` once all work is done.
 * If the browser goes away the work still finishes and is saved, so a reload picks the lesson up from the database.
 */
@Controller('tutor')
export class TutorController {
  constructor(private readonly tutor: TutorService) {}

  @Post('run')
  async run(@Body({ schema: runBody }) body: z.infer<typeof runBody>, @Res() res: Response) {
    learner(); // refuses a request without one while it can still get an error status
    res.status(200).setHeader('content-type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('cache-control', 'no-store, no-transform');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    const write = (line: string) => void (!res.writableEnded && !res.destroyed && res.write(line));
    const emit = (e: string, d?: unknown) => write(`${JSON.stringify({ e, d })}\n`);
    const ping = setInterval(() => write('\n'), PING_MS);

    const held = new Set<Promise<unknown>>();
    const hold = (work: Promise<unknown>) => {
      const p: Promise<unknown> = work.catch(() => undefined).finally(() => held.delete(p));
      held.add(p);
    };
    const work = runContext.run({ emit, hold }, async () => {
      emit('ack', await this.tutor.run(body.sessionId, body.action, body.payload));
      while (held.size) await Promise.all(held); // held work may start more
    });
    waitUntil(work); // hosted: keep this copy alive until the work ends, even if the browser left
    try {
      await work;
      emit('end');
    } finally {
      clearInterval(ping);
      res.end();
    }
  }
}
