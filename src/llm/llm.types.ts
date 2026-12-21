import type { LlmProviderId } from '@liveai/protocol';

export interface LlmRequest {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  model?: string;
  maxTokens?: number;
  signal: AbortSignal;
  /** Stable per tutor session: lets the Agent SDK keep a warm process. */
  sessionKey?: string;
}

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  ttftMs?: number;
  /** The model that is answering, when it isn't the one asked for (a busy model's stand-in). */
  model?: string;
}

export interface LLMProvider {
  id: LlmProviderId;
  /** Patience for the first line, when the service is slower to start than the default allows (see firstLineTimeout). */
  readonly firstLineTimeoutMs?: number;
  /** Raw text deltas. Usage (if known) is reported through `onUsage`. */
  stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string>;
  health(): Promise<{ ok: boolean; configured: boolean; detail?: string }>;
  /** Restart warm resources after a crash or hang (Agent SDK). */
  reset?(sessionKey?: string): Promise<void> | void;
  dispose?(): Promise<void> | void;
}

export type LlmErrorCode = 'usage_limit' | 'auth' | 'unavailable' | 'timeout' | 'bad_request' | 'aborted' | 'unknown';

export class LlmError extends Error {
  constructor(
    public readonly code: LlmErrorCode,
    message: string,
    public readonly retryable = code !== 'auth' && code !== 'bad_request',
  ) {
    super(message);
  }
}

/** How long to wait for this provider's first line. FIRST_LINE_TIMEOUT_MS can raise it, never shorten a provider's own. */
export function firstLineTimeout(provider: LLMProvider, base: number): number {
  return Math.max(base, provider.firstLineTimeoutMs ?? 0);
}

/** Map an HTTP-ish error from an SDK to an LlmError. */
export function classifyHttpError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;
  const e = err as { status?: number; name?: string; message?: string; code?: string };
  const msg = e?.message ?? String(err);
  if (e?.name === 'AbortError' || /aborted/i.test(msg)) return new LlmError('aborted', 'aborted', false);
  if (e?.status === 429 || /rate.?limit|usage limit|quota/i.test(msg)) return new LlmError('usage_limit', msg);
  if (e?.status === 401 || e?.status === 403 || /api key|unauthori[sz]ed|authentication/i.test(msg)) return new LlmError('auth', msg, false);
  if (e?.status === 400 || e?.status === 404) return new LlmError('bad_request', msg, false);
  if (e?.code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed|ENOTFOUND|connect/i.test(msg)) return new LlmError('unavailable', msg);
  if (e?.status && e.status >= 500) return new LlmError('unavailable', msg);
  return new LlmError('unknown', msg);
}

/** Resolves after ms, or rejects if the signal aborts. */
export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new LlmError('aborted', 'aborted', false));
    const t = setTimeout(() => {
      signal.removeEventListener('abort', on);
      resolve();
    }, ms);
    const on = () => {
      clearTimeout(t);
      reject(new LlmError('aborted', 'aborted', false));
    };
    signal.addEventListener('abort', on, { once: true });
  });
}
