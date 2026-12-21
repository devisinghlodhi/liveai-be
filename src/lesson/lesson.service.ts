import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import {
  buildTimeline,
  LineSplitter,
  matchControlCommand,
  parseWithRepair,
  PROTOCOL_VERSION,
  StreamProcessor,
  type AskPayload,
  type IntentKind,
  type LessonEvent,
  type ServerError,
} from '@liveai/protocol';
import { env } from '../config/env.js';
import { LlmRegistry } from '../llm/llm.registry.js';
import { firstLineTimeout, LlmError, type LLMProvider } from '../llm/llm.types.js';
import { PROMPT_VERSION, PromptBuilder } from '../llm/prompt.builder.js';
import { GenerationsRepository } from '../storage/generations.repository.js';
import { hold } from '../tutor/run-context.js';
import { LessonsRepository } from '../storage/lessons.repository.js';
import { lessonKey, ReuseService } from '../storage/reuse.service.js';
import { SettingsService } from '../storage/settings.service.js';
import { UsageService } from '../storage/usage.service.js';
import { SessionService, type Generation, type TutorSession } from './session.service.js';

export interface RunResult {
  intent: IntentKind | null;
  ended: boolean;
  events: number;
  error?: LlmError;
  aborted: boolean;
}

const QUESTION_PRIORITY_INTENTS = new Set<IntentKind>(['redirect', 'lesson']);

/** Builds prompts, runs the provider and the stream processor, persists and emits events. */
@Injectable()
export class LessonService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Lessons');

  constructor(
    private readonly llm: LlmRegistry,
    private readonly prompts: PromptBuilder,
    private readonly lessons: LessonsRepository,
    private readonly settings: SettingsService,
    private readonly usage: UsageService,
    private readonly sessions: SessionService,
    private readonly generations: GenerationsRepository,
    private readonly reuse: ReuseService,
  ) {}

  async onApplicationBootstrap() {
    const n = await this.generations.reconcile();
    if (n) this.log.warn(`${n} lesson(s) or plans were being written when the API stopped; they can be continued`);
  }

  /** Graceful shutdown: abort active streams and mark their lessons incomplete. */
  async onApplicationShutdown() {
    await Promise.all(this.sessions.all().map((s) => this.sessions.stop(s, 'shutdown')));
  }

  /* ------------------------------------------------------------------ ask */

  async ask(s: TutorSession, p: AskPayload) {
    s.lastAskAt = Date.now();
    const lessonId = p.position?.lessonId ?? s.lessonId;
    const lesson = lessonId && p.mode === 'followup' ? await this.lessons.get(lessonId) : null;

    // control commands are handled by the player; never spend an LLM call on them
    if (lesson && matchControlCommand(p.text)) {
      s.sink.status({ state: 'done', lessonId: lesson.id, provider: 'local', intent: 'control', requestId: p.requestId });
      return;
    }

    const active = await this.sessions.running(s);
    const wasGenerating = !!(active && lesson && active.lessonId === lesson.id && active.kind !== 'followup');
    // one LLM stream per session: a new question preempts the current generation
    await this.sessions.stop(s, 'preempt', lesson?.id);

    if (!lesson) return this.startLesson(s, p.text, p.requestId);
    const questionId = randomUUID();
    await this.lessons.addQuestion({ id: questionId, lessonId: lesson.id, position: p.position ?? undefined, transcript: p.text });
    const result = await this.followup(s, lesson.id, p);
    await this.lessons.setQuestionResult(questionId, { intent: result.intent ?? undefined, latencyMs: Date.now() - s.lastAskAt });
    // an aside interrupted the lesson's generation: carry on generating it
    if (wasGenerating && !result.error && (result.intent === 'aside' || result.intent === 'chat') && !s.active) {
      const after = await this.lessons.get(lesson.id);
      if (after && after.status !== 'complete') hold(this.continueLesson(s, lesson.id));
    }
  }

  async cancel(s: TutorSession, lessonId: string) {
    if (s.active?.lessonId === lessonId) await this.sessions.stop(s, 'cancel');
    else if (await this.lessons.get(lessonId)) await this.sessions.stopWhere({ lessonId }, 'cancel');
  }

  /* ------------------------------------------------------------ flows */

  private async startLesson(s: TutorSession, question: string, requestId?: string) {
    const { provider, lessonModel } = await this.llm.current();
    const settings = await this.settings.get();
    const id = randomUUID();
    // the mock teacher's lessons are placeholders: neither kept for others nor replaced by real ones
    const matchKey = provider.id === 'mock' ? null : lessonKey(question, settings.level, settings.language);
    const saved = await this.reuse.copyLesson(matchKey, { id });
    if (saved) return this.serveSaved(s, id, question, provider.id, saved, requestId);
    await this.lessons.create({ id, provider: provider.id, model: lessonModel ?? null, promptVersion: PROMPT_VERSION, language: settings.language, title: question.slice(0, 120), matchKey });
    await this.lessons.addQuestion({ id: randomUUID(), lessonId: id, transcript: question, intent: 'lesson' });
    s.lessonId = id;
    s.sink.status({ state: 'thinking', lessonId: id, provider: provider.id, model: lessonModel, requestId });
    const user = this.prompts.newLesson(question, await this.settings.profile());
    await this.generate(s, { lessonId: id, kind: 'lesson', provider, model: lessonModel, user, route: () => ({ lessonId: id, processor: new StreamProcessor({ lessonId: id, expect: 'lesson', log: this.plog(id) }) }) });
  }

  /** Someone asked the same before: play the learner's copy as if it had just been written. */
  private async serveSaved(s: TutorSession, id: string, question: string, provider: string, events: LessonEvent[], requestId?: string) {
    await this.lessons.addQuestion({ id: randomUUID(), lessonId: id, transcript: question, intent: 'lesson' });
    s.lessonId = id;
    s.sink.status({ state: 'thinking', lessonId: id, provider, requestId });
    for (const e of events) s.sink.event(e);
    s.sink.status({ state: 'done', lessonId: id, provider, intent: 'lesson', requestId });
  }

  /** Create the lesson row for a course class, before its generation starts (so the class can link to it). */
  async createClassLesson(o: { lessonId: string; courseId: string; title: string; language: string; matchKey: string | null }) {
    const { provider, lessonModel } = await this.llm.current();
    await this.lessons.create({ id: o.lessonId, provider: provider.id, model: lessonModel ?? null, promptVersion: PROMPT_VERSION, language: o.language, title: o.title.slice(0, 120), kind: 'class', courseId: o.courseId, matchKey: provider.id === 'mock' ? null : o.matchKey });
  }

  /** Generate a course class: a normal lesson with a course-aware prompt. Resolves when generation ends. */
  async runClass(s: TutorSession, o: { lessonId: string; user: string }): Promise<RunResult> {
    const { provider, lessonModel } = await this.llm.current();
    s.lessonId = o.lessonId;
    s.sink.status({ state: 'thinking', lessonId: o.lessonId, provider: provider.id, model: lessonModel });
    return this.generate(s, {
      lessonId: o.lessonId,
      kind: 'class',
      provider,
      model: lessonModel,
      user: o.user,
      route: () => ({ lessonId: o.lessonId, processor: new StreamProcessor({ lessonId: o.lessonId, expect: 'lesson', log: this.plog(o.lessonId) }) }),
    });
  }

  /** Follow-up question: the first (intent) line decides where the answer goes. */
  private async followup(s: TutorSession, lessonId: string, p: AskPayload): Promise<RunResult> {
    const { provider, lessonModel, quickModel } = await this.llm.current();
    s.lessonId = lessonId;
    s.sink.status({ state: 'thinking', lessonId, provider: provider.id, model: quickModel, requestId: p.requestId });
    const events = await this.lessons.events(lessonId);
    const user = this.prompts.followup(p.text, events, p.position, await this.settings.profile());
    const tl = buildTimeline(events);
    const existing = {
      stepIds: events.flatMap((e) => (e.t === 'step' ? [e.id] : [])),
      sceneIds: tl.scenes.map((x) => x.id),
      asideIds: tl.asides.map((a) => a.id),
      checkIds: events.flatMap((e) => (e.t === 'check' ? [e.id] : [])),
      sceneCount: tl.scenes.length,
      hasLessonStart: !!tl.start,
      title: tl.start?.title,
    };
    const position = p.position?.scene && p.position.step ? { scene: p.position.scene, step: p.position.step } : undefined;
    let pausedLessonId: string | undefined;

    const route = async (intent: IntentKind) => {
      const next = (await this.lessons.maxSeq(lessonId)) + 1;
      if (intent === 'lesson') {
        // a new topic: save the current lesson to finish later and start the new one
        await this.lessons.update(lessonId, { status: 'paused' });
        pausedLessonId = lessonId;
        const id = randomUUID();
        const settings = await this.settings.get();
        await this.lessons.create({ id, provider: provider.id, model: lessonModel ?? null, promptVersion: PROMPT_VERSION, language: settings.language, title: p.text.slice(0, 120) });
        s.lessonId = id;
        s.sink.status({ state: 'thinking', lessonId: id, provider: provider.id, model: lessonModel, pausedLessonId, intent, requestId: p.requestId });
        return { lessonId: id, processor: new StreamProcessor({ lessonId: id, expect: 'lesson', log: this.plog(id) }) };
      }
      if (intent === 'redirect') {
        // regenerate from the current scene; already played scenes are kept
        const fromScene = p.position?.scene ?? tl.scenes[tl.scenes.length - 1]?.id;
        let seq = next;
        if (fromScene) {
          const revise: LessonEvent = { v: PROTOCOL_VERSION, seq, lessonId, branch: 'main', t: 'revise', fromScene, reason: p.text.slice(0, 300) };
          await this.lessons.appendEvents([revise]);
          s.sink.event(revise);
          seq++;
        }
        // reshaped by this learner's question: no longer what others asked for
        await this.lessons.update(lessonId, { status: 'generating', matchKey: null });
        const keep = fromScene ? tl.scenes.slice(0, Math.max(0, tl.scenes.findIndex((x) => x.id === fromScene))).length : existing.sceneCount;
        return { lessonId, processor: new StreamProcessor({ lessonId, startSeq: seq, expect: 'lesson', existing: { ...existing, sceneCount: keep }, log: this.plog(lessonId) }) };
      }
      return { lessonId, processor: new StreamProcessor({ lessonId, startSeq: next, expect: 'aside', position, existing, log: this.plog(lessonId) }) };
    };

    const quick = quickModel ?? lessonModel;
    const result = await this.generate(s, {
      lessonId,
      kind: 'followup',
      provider,
      model: quick,
      user,
      route,
      // redirects and new lessons deserve the lesson model: restart with it if the quick model was used
      upgrade: quick !== lessonModel ? (intent) => (QUESTION_PRIORITY_INTENTS.has(intent) ? { model: lessonModel, user: `${user}\n\nINTENT: ${intent}. Start with {"t":"intent","kind":"${intent}"}.` } : null) : undefined,
      pausedLessonId: () => pausedLessonId,
    });
    return result;
  }

  /** "Continue generating": resume from the outline after the last generated scene. */
  async continueLesson(s: TutorSession, lessonId: string) {
    await this.sessions.stop(s, 'preempt', lessonId);
    const lesson = await this.lessons.get(lessonId);
    if (!lesson) return s.sink.error({ code: 'not_found', message: 'Lesson not found', retryable: false });
    const { provider, lessonModel } = await this.llm.current();
    const events = await this.lessons.events(lessonId);
    const tl = buildTimeline(events);
    if (tl.end) return s.sink.status({ state: 'done', lessonId, provider: provider.id });
    s.lessonId = lessonId;
    await this.lessons.update(lessonId, { status: 'generating' });
    s.sink.status({ state: 'thinking', lessonId, provider: provider.id, model: lessonModel });
    // continue in the language the lesson was started in, whatever the current setting
    const user = this.prompts.continuation(events, { ...(await this.settings.profile()), language: lesson.language });
    const startSeq = (await this.lessons.maxSeq(lessonId)) + 1;
    const existing = {
      stepIds: events.flatMap((e) => (e.t === 'step' ? [e.id] : [])),
      sceneIds: tl.scenes.map((x) => x.id),
      asideIds: tl.asides.map((a) => a.id),
      checkIds: events.flatMap((e) => (e.t === 'check' ? [e.id] : [])),
      sceneCount: tl.scenes.length,
      hasLessonStart: !!tl.start,
      title: tl.start?.title,
    };
    await this.generate(s, {
      lessonId,
      kind: 'continue',
      provider,
      model: lessonModel,
      user,
      route: () => ({ lessonId, processor: new StreamProcessor({ lessonId, startSeq, expect: 'lesson', existing, log: this.plog(lessonId) }) }),
      skipIntent: true,
    });
  }

  /* --------------------------------------------------------- the engine */

  private plog(lessonId: string) {
    return (level: 'warn' | 'info', message: string, data?: unknown) => {
      const text = `[${lessonId.slice(0, 8)}] ${message}${data !== undefined ? ` ${JSON.stringify(data).slice(0, 300)}` : ''}`;
      if (level === 'warn') this.log.warn(text);
      else this.log.debug(text);
    };
  }

  private async generate(
    s: TutorSession,
    o: {
      lessonId: string;
      kind: Generation['kind'];
      provider: LLMProvider;
      model?: string;
      user: string;
      route: (intent: IntentKind) => Promise<{ lessonId: string; processor: StreamProcessor }> | { lessonId: string; processor: StreamProcessor };
      upgrade?: (intent: IntentKind) => { model?: string; user: string } | null;
      pausedLessonId?: () => string | undefined;
      skipIntent?: boolean;
    },
  ): Promise<RunResult> {
    const abort = new AbortController();
    let resolveDone!: () => void;
    const gen: Generation = { id: randomUUID(), lessonId: o.lessonId, kind: o.kind, abort, done: new Promise((r) => (resolveDone = r)) };
    await this.sessions.begin(s, gen);
    const started = Date.now();
    let ttftMs: number | undefined;
    let firstLineMs: number | undefined;
    let usage: { inputTokens?: number; outputTokens?: number } = {};
    let target: { lessonId: string; processor: StreamProcessor } | null = null;
    let intent: IntentKind | null = null;
    let emitted = 0;
    let persist = Promise.resolve();
    let model = o.model;
    let user = o.user;
    let retried = false;
    let upgraded = false;
    let streamingSent = false;
    let preText = '';

    const out = (events: LessonEvent[]) => {
      if (!events.length) return;
      if (firstLineMs === undefined) firstLineMs = Date.now() - started;
      emitted += events.length;
      for (const e of events) {
        if (e.t === 'lesson_start') void this.lessons.update(e.lessonId, { title: e.title });
        s.sink.event(e);
      }
      const batch = events;
      persist = persist.then(() => this.lessons.appendEvents(batch)).catch((err) => this.log.error(`persist failed: ${(err as Error).message}`));
    };

    let error: LlmError | undefined;
    try {
      attempt: for (;;) {
        const attemptAbort = new AbortController();
        const onOuter = () => attemptAbort.abort();
        abort.signal.addEventListener('abort', onOuter, { once: true });
        const pre = new LineSplitter();
        preText = '';
        let gotDelta = false;
        // watchdog: no valid line within the timeout -> abort
        const watchdog = setTimeout(() => {
          if (emitted === 0 && !target?.processor.stats.valid) attemptAbort.abort(new LlmError('timeout', 'No valid output from the model in time'));
        }, firstLineTimeout(o.provider, env.firstLineTimeoutMs));
        try {
          const stream = o.provider.stream(
            { system: this.prompts.system(), messages: [{ role: 'user', content: user }], model, signal: attemptAbort.signal, sessionKey: s.id },
            (u) => {
              if (u.ttftMs !== undefined && ttftMs === undefined) ttftMs = u.ttftMs;
              if (u.model) model = u.model;
              usage = { inputTokens: u.inputTokens ?? usage.inputTokens, outputTokens: u.outputTokens ?? usage.outputTokens };
            },
          );
          for await (const delta of stream) {
            if (!gotDelta) {
              gotDelta = true;
              ttftMs ??= Date.now() - started;
            }
            if (!streamingSent) {
              streamingSent = true;
              s.sink.status({ state: 'streaming', lessonId: s.lessonId ?? o.lessonId, provider: o.provider.id, model, ttftMs });
            }
            if (!target) {
              // hold text back until the intent line decides where the answer goes
              preText += delta;
              const lines = pre.push(delta);
              if (!lines.length) continue;
              intent = o.skipIntent ? 'lesson' : readIntent(lines[0]);
              if (intent === 'control') {
                // the player handles control commands locally; nothing to generate
                attemptAbort.abort();
                break attempt;
              }
              const up = !upgraded && intent ? o.upgrade?.(intent) : null;
              if (up) {
                upgraded = true;
                this.log.log(`intent "${intent}": restarting with the lesson model`);
                attemptAbort.abort();
                model = up.model;
                user = up.user;
                continue attempt;
              }
              target = await o.route(intent ?? 'aside');
              gen.lessonId = target.lessonId;
              out(target.processor.push(preText));
            } else out(target.processor.push(delta));
            if (target?.processor.shouldAbort) throw new LlmError('bad_request', 'The model produced several malformed lines in a row', true);
            if (target?.processor.ended && (intent === 'aside' || intent === 'chat')) break;
          }
          break;
        } catch (e) {
          const reason = attemptAbort.signal.reason;
          if (upgraded && !target && attemptAbort.signal.aborted && !abort.signal.aborted && !(reason instanceof LlmError)) continue; // upgrade restart
          if (reason instanceof LlmError) {
            // Agent SDK crash or hang: restart the warm process and retry once
            if (reason.code === 'timeout' && !gotDelta && !retried && !abort.signal.aborted) {
              retried = true;
              this.log.warn('no tokens before the timeout; restarting the provider and retrying once');
              await o.provider.reset?.(s.id);
              continue;
            }
            throw reason;
          }
          throw e;
        } finally {
          clearTimeout(watchdog);
          abort.signal.removeEventListener('abort', onOuter);
        }
      }
      if (!target && preText.trim() && intent !== 'control') {
        // the whole answer was one line without a newline
        intent ??= readIntent(preText.trim()) ?? 'aside';
        target = await o.route(intent);
        out(target.processor.push(preText));
      }
    } catch (e) {
      error = e instanceof LlmError ? e : new LlmError('unknown', (e as Error)?.message ?? String(e));
      if (abort.signal.aborted) error = new LlmError('aborted', 'aborted', false);
    }

    const aborted = abort.signal.aborted;
    const lessonId = target?.lessonId ?? gen.lessonId;
    // finish: synthesize missing closing events unless the lesson was cut off (it can be continued)
    if (target && !error) out(target.processor.end());
    else if (target && (intent === 'aside' || intent === 'chat')) out(target.processor.end()); // close a cut-off aside
    await persist;

    const ended = !!target?.processor.ended;
    const totalMs = Date.now() - started;
    const isAside = intent === 'aside' || intent === 'chat';
    if (!isAside || o.kind !== 'followup') {
      const status = ended ? 'complete' : 'incomplete';
      await this.lessons.update(lessonId, { status, ...(model !== o.model ? { model } : {}), ...(ended ? { durationMs: await this.estimateDuration(lessonId) } : {}) });
    }
    if (o.kind === 'followup' && isAside) {
      // asides don't change the lesson's own status, unless it was generating before
      const l = await this.lessons.get(lessonId);
      if (l?.status === 'generating') await this.lessons.update(lessonId, { status: 'incomplete' });
    }

    void this.usage.record({
      provider: o.provider.id,
      model,
      kind: o.kind,
      ttftMs,
      firstLineMs,
      totalMs,
      ...usage,
      promptChars: user.length,
      validLines: target?.processor.stats.valid,
      droppedLines: target?.processor.stats.dropped,
      error: error && error.code !== 'aborted' ? `${error.code}: ${error.message}` : aborted ? `aborted (${gen.reason})` : undefined,
    });

    await this.sessions.finish(s, gen);
    resolveDone();

    if (error && error.code !== 'aborted') {
      s.sink.status({ state: 'error', lessonId, provider: o.provider.id, model, ttftMs, totalMs });
      s.sink.error(this.toServerError(error, o.provider.id, lessonId, emitted > 0));
    } else {
      s.sink.status({ state: aborted ? 'cancelled' : 'done', lessonId, provider: o.provider.id, model, ttftMs, totalMs, intent: intent ?? undefined, pausedLessonId: o.pausedLessonId?.() });
    }
    return { intent, ended, events: emitted, error, aborted };
  }

  toServerError(e: LlmError, provider: string, lessonId: string, partial: boolean): ServerError {
    // the free teacher runs on the server's key: its account details are not the visitor's business
    if (provider === 'default' && (e.code === 'usage_limit' || e.code === 'auth' || e.code === 'unavailable')) {
      this.log.warn(`free teacher: ${e.code}: ${e.message}`);
      const message = e.code === 'usage_limit' ? 'The free teacher has reached its limit for now. Try again later, or add your own API key in Settings.' : 'The free teacher is not available right now. Try again later, or add your own API key in Settings.';
      return { code: e.code, message, retryable: e.code !== 'auth', action: 'switch_provider', lessonId };
    }
    switch (e.code) {
      case 'usage_limit':
        return { code: 'usage_limit', message: provider === 'claude-agent-sdk' || provider === 'anthropic-api' ? 'Claude usage limit reached; switch provider or wait.' : `${provider} usage limit reached; switch provider or wait.`, retryable: true, action: 'switch_provider', lessonId };
      case 'auth':
        return { code: 'auth', message: `${provider}: ${e.message}`, retryable: false, action: 'switch_provider', lessonId };
      case 'unavailable':
        return { code: 'unavailable', message: `${provider} is unavailable: ${e.message}`, retryable: true, action: provider === 'mock' ? 'retry' : 'switch_provider', lessonId };
      case 'timeout':
        return { code: 'timeout', message: 'The teacher took too long to answer.', retryable: true, action: partial ? 'continue' : 'retry', lessonId };
      default:
        return { code: e.code, message: e.message, retryable: e.retryable, action: partial ? 'continue' : 'retry', lessonId };
    }
  }

  private async estimateDuration(lessonId: string) {
    const events = await this.lessons.events(lessonId);
    const words = events.reduce((a, e) => a + (e.t === 'step' ? (e.say ?? e.narration).split(/\s+/).length : 0), 0);
    const steps = events.filter((e) => e.t === 'step').length;
    return Math.round((words / 2.8) * 1000 + steps * 600);
  }
}

function readIntent(line: string): IntentKind | null {
  const r = parseWithRepair(line.replace(/^[^{]*/, ''), true);
  if (!r.ok) return null;
  const v = r.value as { t?: string; kind?: string };
  if (v?.t === 'intent' && typeof v.kind === 'string' && ['lesson', 'aside', 'redirect', 'control', 'chat'].includes(v.kind)) return v.kind as IntentKind;
  return null;
}
