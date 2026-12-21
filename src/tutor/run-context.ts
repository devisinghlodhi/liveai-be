import { AsyncLocalStorage } from 'node:async_hooks';

/** The streamed reply of the request being handled. */
export interface RunContext {
  emit(event: string, data: unknown): void;
  /** Keep the reply open until this work ends. */
  hold(work: Promise<unknown>): void;
}

export const runContext = new AsyncLocalStorage<RunContext>();

/**
 * Work that goes on after an action has been answered (a class being written, the next section's plan). The
 * request's reply stays open for it: hosted, a server copy may be stopped as soon as its request is over.
 */
export function hold(work: Promise<unknown>) {
  runContext.getStore()?.hold(work);
  work.catch(() => undefined);
}
