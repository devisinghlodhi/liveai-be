import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { query, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { LlmError, type LLMProvider, type LlmRequest, type LlmUsage } from '../llm.types.js';

/** Minimal async queue used as the streaming input of a warm Claude Code process. */
class AsyncQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiters: ((r: IteratorResult<T>) => void)[] = [];
  private closed = false;
  push(item: T) {
    const w = this.waiters.shift();
    if (w) w({ value: item, done: false });
    else this.items.push(item);
  }
  close() {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined as never, done: true });
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false });
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true });
        return new Promise((r) => this.waiters.push(r));
      },
    };
  }
}

interface Turn {
  deltas: AsyncQueue<string | Error>;
  started: number;
  firstAt?: number;
  onUsage?: (u: LlmUsage) => void;
  done: Promise<void>;
  finish: () => void;
}

const MAX_TURNS_PER_PROCESS = 12;

/**
 * One warm Claude Code process (streaming input mode), used as a plain text generator:
 * no tools, no filesystem settings, custom system prompt, empty temp cwd.
 */
class WarmSession {
  readonly q: Query;
  private input = new AsyncQueue<SDKUserMessage>();
  private turn: Turn | null = null;
  private abort = new AbortController();
  dead = false;
  turns = 0;
  /** Resolves when the previous turn has fully finished (its result arrived). */
  private idle: Promise<void> = Promise.resolve();

  constructor(
    readonly system: string,
    readonly model: string | undefined,
  ) {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // never bill the API from this provider
    env.CLAUDE_AGENT_SDK_CLIENT_APP = 'liveai-tutor/0.1';
    this.q = query({
      prompt: this.input,
      options: {
        systemPrompt: system,
        model,
        tools: [],
        allowedTools: [],
        settingSources: [],
        includePartialMessages: true,
        persistSession: false,
        cwd: mkdtempSync(join(tmpdir(), 'liveai-sdk-')),
        abortController: this.abort,
        env,
      },
    });
    void this.pump();
  }

  private async pump() {
    try {
      for await (const m of this.q) this.dispatch(m);
      this.die(new LlmError('unavailable', 'Claude Code process exited'));
    } catch (e) {
      this.die(mapSdkError(e));
    }
  }

  private die(err: LlmError) {
    if (this.dead) return;
    this.dead = true;
    if (this.turn) {
      this.turn.deltas.push(err);
      this.turn.deltas.close();
      this.turn.finish();
      this.turn = null;
    }
  }

  private dispatch(m: SDKMessage) {
    const t = this.turn;
    if (!t) return;
    if (m.type === 'stream_event') {
      const ev = m.event as { type: string; delta?: { type: string; text?: string } };
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        if (!t.firstAt) {
          t.firstAt = Date.now();
          t.onUsage?.({ ttftMs: t.firstAt - t.started });
        }
        t.deltas.push(ev.delta.text);
      }
      return;
    }
    if (m.type === 'assistant' && m.error) {
      t.deltas.push(mapAssistantError(m.error));
      return;
    }
    if (m.type === 'result') {
      const r = m as { is_error?: boolean; result?: string; api_error_status?: number | null; subtype: string; usage?: { input_tokens?: number; output_tokens?: number } };
      if (r.is_error || r.subtype !== 'success') {
        t.deltas.push(r.api_error_status === 429 || /limit/i.test(r.result ?? '') ? new LlmError('usage_limit', 'Claude usage limit reached; switch provider or wait') : new LlmError('unknown', r.result || r.subtype));
      }
      t.onUsage?.({ inputTokens: r.usage?.input_tokens, outputTokens: r.usage?.output_tokens });
      t.deltas.close();
      t.finish();
      this.turn = null;
    }
  }

  async *ask(text: string, signal: AbortSignal, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    await this.idle;
    if (this.dead) throw new LlmError('unavailable', 'Claude Code process is not running');
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r));
    const turn: Turn = { deltas: new AsyncQueue(), started: Date.now(), onUsage, done, finish };
    this.turn = turn;
    this.idle = done;
    this.turns++;
    const onAbort = () => {
      // stop this turn; the process stays warm for the next question
      void this.q.interrupt().catch(() => {});
      turn.deltas.push(new LlmError('aborted', 'aborted', false));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    this.input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
    try {
      for await (const d of turn.deltas) {
        if (d instanceof Error) throw d;
        yield d;
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  close() {
    this.dead = true;
    this.input.close();
    this.abort.abort();
  }
}

function mapAssistantError(code: string): LlmError {
  switch (code) {
    case 'rate_limit':
    case 'billing_error':
      return new LlmError('usage_limit', 'Claude usage limit reached; switch provider or wait');
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
    case 'account_on_hold':
      return new LlmError('auth', 'Claude Code is not logged in. Run `claude` and log in, or switch provider.', false);
    case 'overloaded':
    case 'server_error':
      return new LlmError('unavailable', `Claude is unavailable (${code})`);
    case 'model_not_found':
    case 'invalid_request':
      return new LlmError('bad_request', `Claude rejected the request (${code})`, false);
    default:
      return new LlmError('unknown', `Claude error: ${code}`);
  }
}

function mapSdkError(e: unknown): LlmError {
  if (e instanceof LlmError) return e;
  const msg = (e as Error)?.message ?? String(e);
  if (/abort/i.test(msg)) return new LlmError('aborted', 'aborted', false);
  if (/ENOENT|not found|spawn/i.test(msg)) return new LlmError('unavailable', `Claude Code could not start: ${msg}`);
  if (/limit/i.test(msg)) return new LlmError('usage_limit', 'Claude usage limit reached; switch provider or wait');
  return new LlmError('unknown', msg);
}

/** Default provider: the developer's own Claude Code login (personal subscription). */
export class ClaudeAgentSdkProvider implements LLMProvider {
  readonly id = 'claude-agent-sdk' as const;
  private readonly log = new Logger('ClaudeAgentSdk');
  private sessions = new Map<string, WarmSession>();

  constructor(private readonly defaultModel: () => string) {
    if (process.env.ANTHROPIC_API_KEY) {
      this.log.warn('ANTHROPIC_API_KEY is set: the Agent SDK would bill the API. It is removed from the Claude Code process environment.');
    } else this.log.log('Agent SDK auth mode: Claude Code login (subscription)');
  }

  async health() {
    const status = await new Promise<{ ok: boolean; detail?: string }>((resolve) => {
      execFile('claude', ['auth', 'status'], { timeout: 10_000 }, (err, stdout) => {
        if (err) return resolve({ ok: false, detail: 'Claude Code CLI not found or not logged in. Install it and run `claude` to log in.' });
        try {
          const j = JSON.parse(stdout) as { loggedIn?: boolean; authMethod?: string };
          resolve(j.loggedIn ? { ok: true, detail: `logged in (${j.authMethod ?? 'claude'})` } : { ok: false, detail: 'Not logged in: run `claude` and log in' });
        } catch {
          resolve({ ok: true, detail: 'claude CLI present' });
        }
      });
    });
    const warn = process.env.ANTHROPIC_API_KEY ? ' (warning: ANTHROPIC_API_KEY is set in the API environment)' : '';
    return { ok: status.ok, configured: true, detail: (status.detail ?? '') + warn };
  }

  private session(req: LlmRequest): WarmSession {
    const model = req.model ?? this.defaultModel();
    const key = `${req.sessionKey ?? 'default'}|${model}`;
    const hash = createHash('sha1').update(req.system).digest('hex');
    let s = this.sessions.get(key);
    if (s && (s.dead || s.turns >= MAX_TURNS_PER_PROCESS || createHash('sha1').update(s.system).digest('hex') !== hash)) {
      s.close();
      s = undefined;
    }
    if (!s) {
      s = new WarmSession(req.system, model);
      this.sessions.set(key, s);
      this.log.log(`started a warm Claude Code process (${model})`);
    }
    return s;
  }

  /** Warm processes keep their own history, so only the latest user message is sent. */
  stream(req: LlmRequest, onUsage?: (u: LlmUsage) => void): AsyncIterable<string> {
    const last = req.messages[req.messages.length - 1];
    if (!last || last.role !== 'user') throw new LlmError('bad_request', 'last message must be from the user', false);
    return this.session(req).ask(last.content, req.signal, onUsage);
  }

  reset(sessionKey?: string) {
    for (const [k, s] of this.sessions) {
      if (!sessionKey || k.startsWith(`${sessionKey}|`)) {
        s.close();
        this.sessions.delete(k);
      }
    }
  }

  dispose() {
    this.reset();
  }
}
