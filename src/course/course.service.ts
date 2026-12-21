import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationShutdown } from '@nestjs/common';
import {
  buildTimeline,
  courseRequest,
  focusSuggestions,
  DEPTH_SIZING,
  nextClass,
  nextUnplannedSection,
  normalizeBudgets,
  parseWithRepair,
  sectionClassCount,
  type ClassEvent,
  PlanProcessor,
  scanObjects,
  type ClassOpenPayload,
  type ClassOpenResult,
  type ClassPatch,
  type CourseDetail,
  type CourseRequest,
  type CourseStatusMessage,
  type FocusSuggestions,
  type PlanEvent,
  type SuggestRequest,
} from '@liveai/protocol';
import { env } from '../config/env.js';
import { LessonService } from '../lesson/lesson.service.js';
import { SessionService, type Generation, type Sink, type TutorSession } from '../lesson/session.service.js';
import { LlmRegistry } from '../llm/llm.registry.js';
import { firstLineTimeout, LlmError, delay } from '../llm/llm.types.js';
import { PLANNER_VERSION, PromptBuilder, type ClassContext } from '../llm/prompt.builder.js';
import { GenerationsRepository } from '../storage/generations.repository.js';
import { hold } from '../tutor/run-context.js';
import { CoursesRepository } from '../storage/courses.repository.js';
import { LessonsRepository } from '../storage/lessons.repository.js';
import { classKey, courseKey, ReuseService } from '../storage/reuse.service.js';
import { SettingsService } from '../storage/settings.service.js';
import { UsageService } from '../storage/usage.service.js';

const SUGGEST_TIMEOUT_MS = 15_000;

/** A class generated ahead of time on a side session; attached to the real session if opened while still generating. */
interface Prefetch {
  courseId: string;
  classId: string;
  lessonId: string;
  ghost: TutorSession;
  /** The real session's sink once attached; until then output is only persisted. */
  forward: Sink | null;
}

/** A tutor session's planning side session and its queue (outline first, then sections one at a time). */
interface Planner {
  s: TutorSession;
  chain: Promise<void>;
  /** Bumped by a new outline or a cancel: queued runs from before are dropped. */
  epoch: number;
}

/** Plan-based courses: plans the sections and classes, then generates each class as a lesson when it is opened. */
@Injectable()
export class CourseService implements OnApplicationShutdown {
  private readonly log = new Logger('Courses');
  private prefetches = new Map<string, Prefetch>();
  /** Planning runs on a side session per tutor session, so playing a class never cancels a plan being written. */
  private planners = new Map<string, Planner>();
  /** Plan event sequence numbers (per process; clients only use them to order events). */
  private seq = 0;
  /** Class generations started by openClass, until they end (they run in the background of the socket ack). */
  private running = new Set<Promise<unknown>>();

  constructor(
    private readonly llm: LlmRegistry,
    private readonly prompts: PromptBuilder,
    private readonly courses: CoursesRepository,
    private readonly lessons: LessonsRepository,
    private readonly lessonService: LessonService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly usage: UsageService,
    private readonly generations: GenerationsRepository,
    private readonly reuse: ReuseService,
  ) {}

  async onApplicationShutdown() {
    await Promise.all([...[...this.planners.values()].map((p) => p.s), ...[...this.prefetches.values()].map((p) => p.ghost)].map((g) => this.sessions.stop(g, 'shutdown')));
  }

  /* ---------------------------------------------------------- REST side */

  list() {
    return this.courses.list();
  }

  async detail(id: string): Promise<CourseDetail> {
    await this.generations.reconcile();
    const d = await this.courses.detail(id);
    if (!d) throw new NotFoundException('Course not found');
    return d;
  }

  async remove(id: string) {
    if (!(await this.courses.get(id))) return;
    for (const p of this.planners.values()) if (p.s.active?.lessonId === id) {
      p.epoch++;
      await this.sessions.stop(p.s, 'cancel');
    }
    for (const s of this.sessions.all()) if (s.active?.lessonId === id) await this.sessions.stop(s, 'cancel');
    for (const [k, p] of this.prefetches) if (p.courseId === id) await this.stopPrefetch(k);
    await this.sessions.stopWhere({ lessonId: id }, 'cancel');
    await this.courses.delete(id);
  }

  async patchClass(courseId: string, classId: string, patch: ClassPatch) {
    await this.requireClass(courseId, classId);
    await this.courses.updateClass(courseId, classId, patch);
    await this.courses.update(courseId, { matchKey: null }); // the learner's own version now: not for others
    return this.detail(courseId);
  }

  /** The player reached lesson_end: mark the class done and keep its recap for later classes. */
  async complete(courseId: string, classId: string) {
    const cls = await this.requireClass(courseId, classId);
    let summary: string[] = [];
    if (cls.lessonId) summary = buildTimeline(await this.lessons.events(cls.lessonId)).end?.summary ?? [];
    await this.courses.updateClass(courseId, classId, { completedAt: new Date(), ...(summary.length ? { summary } : {}) });
    await this.courses.update(courseId, { lastClassId: classId });
    const d = await this.detail(courseId);
    return { course: d, next: nextClass(d, classId) };
  }

  /** Forget a class's generated lesson; it is generated again when next opened. */
  async resetClass(courseId: string, classId: string) {
    const cls = await this.requireClass(courseId, classId);
    if (cls.lessonId) {
      for (const s of this.sessions.all()) if (s.active?.lessonId === cls.lessonId) await this.sessions.stop(s, 'cancel');
      await this.sessions.stopWhere({ lessonId: cls.lessonId }, 'cancel');
      await this.lessons.delete(cls.lessonId);
    }
    await this.courses.updateClass(courseId, classId, { lessonId: null, completedAt: null, rewrite: true });
    return this.detail(courseId);
  }

  /** Wizard step 2: a few focus areas for the topic, from the quick model. Never fails: no suggestions on error. */
  async suggest(r: SuggestRequest): Promise<FocusSuggestions> {
    const { provider, quickModel, lessonModel } = await this.llm.current();
    const shared = provider.id !== 'mock';
    const saved = shared ? await this.reuse.suggestions(r.topic, r.language) : null;
    if (saved) return saved;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new LlmError('timeout', 'suggestions timed out')), firstLineTimeout(provider, SUGGEST_TIMEOUT_MS));
    const started = Date.now();
    let usedModel = quickModel ?? lessonModel;
    let text = '';
    try {
      for await (const d of provider.stream({ system: this.prompts.suggestSystem(), messages: [{ role: 'user', content: this.prompts.suggest(r.topic, r.language) }], model: quickModel ?? lessonModel, signal: abort.signal, sessionKey: 'suggest', maxTokens: 600 }, (u) => void (usedModel = u.model ?? usedModel))) {
        text += d;
        if (text.length > 6000) break;
      }
    } catch (e) {
      this.log.warn(`suggestions failed: ${(e as Error).message}`);
      return { suggestions: [] };
    } finally {
      clearTimeout(timer);
      void this.usage.record({ provider: provider.id, model: usedModel, kind: 'suggest', totalMs: Date.now() - started, promptChars: r.topic.length });
    }
    for (const candidate of scanObjects(text.replace(/\n/g, ' ')).objects) {
      const parsed = parseWithRepair(candidate, true);
      const ok = parsed.ok && focusSuggestions.safeParse(parsed.value);
      if (ok && ok.success) {
        if (shared && ok.data.suggestions.length) await this.reuse.keepSuggestions(r.topic, r.language, ok.data);
        return ok.data;
      }
    }
    return { suggestions: [] };
  }

  /* --------------------------------------------------------- planning */

  /** Create a course: the outline streams first, then the first section's classes. Resolves with the id right away. */
  async create(s: TutorSession, raw: CourseRequest) {
    const request = courseRequest.parse(raw);
    const { provider, lessonModel } = await this.llm.current();
    const matchKey = provider.id === 'mock' ? null : courseKey(request);
    const saved = await this.reuse.copyCourse(matchKey, request);
    if (saved) return { courseId: saved, saved: true };
    const id = randomUUID();
    await this.courses.create({ id, request, provider: provider.id, model: lessonModel ?? null, promptVersion: PLANNER_VERSION, matchKey });
    this.startOutline(s, id, request, {});
    return { courseId: id };
  }

  /** A new plan for the same course. Classes already taken keep their lessons, which move to the quick-class library. */
  async regenerate(s: TutorSession, courseId: string, note?: string) {
    const c = await this.courses.get(courseId);
    if (!c) throw new NotFoundException('Course not found');
    const d = (await this.courses.detail(courseId))!;
    for (const cls of d.classes) if (cls.lessonId) await this.lessons.detachFromCourse(cls.lessonId);
    await this.courses.clearPlan(courseId);
    const { provider, lessonModel } = await this.llm.current();
    const request = { ...this.requestOf(c), note: note || undefined };
    // a different plan from here on, so it gets its own origin
    await this.courses.update(courseId, { originId: randomUUID(), matchKey: provider.id === 'mock' ? null : courseKey(request), status: 'planning', note: note || null, provider: provider.id, model: lessonModel ?? null, promptVersion: PLANNER_VERSION, skipped: [], reason: null });
    this.startOutline(s, courseId, request, {});
    return { courseId };
  }

  /** "Continue planning" after a cut-off outline. */
  async continuePlan(s: TutorSession, courseId: string) {
    const c = await this.courses.get(courseId);
    if (!c) throw new NotFoundException('Course not found');
    const d = (await this.courses.detail(courseId))!;
    if (!d.sections.length) return this.regenerate(s, courseId, c.note ?? undefined);
    const existing = d.sections.map((sec) => `Section ${sec.id} (${sec.minutes} min): ${sec.title} — ${sec.topics.join(', ')}`);
    await this.courses.update(courseId, { status: 'planning' });
    this.startOutline(s, courseId, this.requestOf(c), { existing, sectionIds: d.sections.map((x) => x.id) });
    return { courseId };
  }

  async cancel(s: TutorSession, courseId: string) {
    const p = this.planners.get(s.id);
    if (p) p.epoch++; // drop queued section runs too
    if (p?.s.active?.lessonId === courseId) await this.sessions.stop(p.s, 'cancel');
    else if (await this.courses.get(courseId)) await this.sessions.stopWhere({ lessonId: courseId }, 'cancel');
  }

  /** Write one section's classes (when the learner reaches it, or asks). Queued behind other planning. */
  async planSection(s: TutorSession, courseId: string, sectionId: string) {
    const sec = await this.courses.getSection(courseId, sectionId);
    if (!sec) throw new NotFoundException('Section not found');
    if (sec.status === 'ready' || sec.status === 'planning') return { ok: true, state: sec.status };
    await this.courses.updateSection(courseId, sectionId, { status: 'planning' });
    const p = this.planner(s);
    const epoch = p.epoch;
    this.enqueue(p, () => (p.epoch === epoch ? this.runSection(p.s, courseId, sectionId) : this.courses.updateSection(courseId, sectionId, { status: 'planned' })));
    return { ok: true, state: 'planning' as const };
  }

  /** "Prepare all sections now": queue every section whose classes are not written yet. */
  async prepareAll(s: TutorSession, courseId: string) {
    const d = await this.detail(courseId);
    const todo = d.sections.filter((x) => x.state === 'planned' || x.state === 'failed');
    for (const sec of todo) await this.planSection(s, courseId, sec.id);
    return { ok: true, queued: todo.length };
  }

  /** The planning side session for a tutor session (its output goes to the tutor session's clients), with a queue. */
  private planner(s: TutorSession): Planner {
    let p = this.planners.get(s.id);
    if (!p) {
      p = { s: { id: `${s.id}:plan`, lessonId: null, active: null, sink: s.sink, lastAskAt: 0 }, chain: Promise.resolve(), epoch: 0 };
      this.planners.set(s.id, p);
    }
    return p;
  }

  private enqueue(p: Planner, fn: () => Promise<unknown>) {
    p.chain = p.chain.then(fn).then(
      () => undefined,
      (e) => this.log.error(`planning failed: ${(e as Error).stack ?? e}`),
    );
    hold(p.chain);
    return p.chain;
  }

  /** A new outline replaces whatever this session was planning. */
  private startOutline(tutor: TutorSession, courseId: string, request: CourseRequest, cont: { existing?: string[]; sectionIds?: string[] }) {
    const p = this.planner(tutor);
    const epoch = ++p.epoch;
    if (p.s.active) {
      p.s.active.reason = 'preempt';
      p.s.active.abort.abort();
    }
    this.enqueue(p, async () => {
      if (p.epoch !== epoch) return;
      const ok = await this.runOutline(p.s, courseId, request, cont);
      if (!ok || p.epoch !== epoch) return;
      // the first section's classes right away, so the course can start
      const d = await this.courses.detail(courseId);
      const first = d?.sections.find((x) => x.state === 'planned');
      if (first) {
        await this.courses.updateSection(courseId, first.id, { status: 'planning' });
        await this.runSection(p.s, courseId, first.id);
      }
    });
  }

  private requestOf(c: NonNullable<Awaited<ReturnType<CoursesRepository['get']>>>, note?: string): CourseRequest {
    return courseRequest.parse({
      topic: c.topic,
      goal: c.goal ?? undefined,
      knownAlready: c.knownAlready ?? undefined,
      focus: Array.isArray(c.focus) ? c.focus : [],
      level: c.level,
      depth: c.depth,
      classLength: c.classLength,
      practice: c.practice,
      language: c.language,
      note: note ?? c.note ?? undefined,
    });
  }

  /** Step A: stream the outline; on success, scale the section budgets to the depth's total time. */
  private async runOutline(s: TutorSession, courseId: string, request: CourseRequest, cont: { existing?: string[]; sectionIds?: string[] }) {
    const proc = new PlanProcessor({
      depth: request.depth,
      classLength: request.classLength,
      existing: cont.existing ? { sectionIds: cont.sectionIds ?? [], classIds: [], hasStart: true } : undefined,
      log: this.plog(courseId),
    });
    const r = await this.runPlanner(s, { courseId, user: this.prompts.plan(request, { existing: cont.existing }), proc, kind: 'plan' });
    const finalStatus = proc.wasRefused ? 'refused' : proc.ended ? 'ready' : 'failed';
    if (finalStatus === 'ready') {
      const secs = (await this.courses.detail(courseId))?.sections ?? [];
      const budgets = normalizeBudgets(
        secs.map((x) => x.minutes),
        request.depth,
        request.classLength,
      );
      for (let i = 0; i < secs.length; i++) if (budgets[i] !== secs[i].minutes) await this.courses.updateSection(courseId, secs[i].id, { minutes: budgets[i] });
    }
    await this.courses.update(courseId, { status: finalStatus });
    r.report();
    return finalStatus === 'ready';
  }

  /** Step B: stream one section's classes, sized to its budget. A section that comes out short is topped up once. */
  private async runSection(s: TutorSession, courseId: string, sectionId: string) {
    const c = await this.courses.get(courseId);
    const d = await this.courses.detail(courseId);
    const sec = d?.sections.find((x) => x.id === sectionId);
    if (!c || !d || !sec) return;
    if (d.classes.some((x) => x.sectionId === sectionId)) {
      // already has classes (written by another tab or before a restart)
      await this.courses.updateSection(courseId, sectionId, { status: 'ready' });
      return;
    }
    if (c.provider !== 'mock' && (await this.reuse.copySection(courseId, sectionId))) {
      await this.courses.updateSection(courseId, sectionId, { status: 'ready' });
      s.sink.courseStatus?.({ courseId, sectionId, provider: c.provider, state: 'done' });
      return;
    }
    const request = this.requestOf(c);
    const count = sectionClassCount(sec.minutes || DEPTH_SIZING[request.depth].minutes / Math.max(1, d.sections.length), request.classLength, request.practice);
    const ctx = {
      title: d.title,
      description: d.description,
      sections: d.sections.map((x) => ({ id: x.id, title: x.title, topics: x.topics, minutes: x.minutes })),
      section: { id: sec.id, title: sec.title, summary: sec.summary, objectives: sec.objectives, topics: sec.topics, minutes: sec.minutes },
      count,
      written: d.sections
        .filter((x) => x.id !== sectionId)
        .map((x) => ({ sectionTitle: x.title, classes: d.classes.filter((k) => k.sectionId === x.id).map((k) => ({ id: k.id, title: k.title })) }))
        .filter((w) => w.classes.length),
    };
    let classIds = d.classes.map((x) => x.id);
    let written: { id: string; title: string }[] = [];
    let ok = false;
    for (let round = 0; round < 2; round++) {
      const proc = new PlanProcessor({
        depth: request.depth,
        classLength: request.classLength,
        mode: 'section',
        section: { id: sectionId, classes: count.total - written.length },
        existing: { sectionIds: d.sections.map((x) => x.id), classIds, hasStart: true },
        log: this.plog(courseId),
      });
      const user = this.prompts.planSection(request, { ...ctx, existing: written.length ? written : undefined });
      const r = await this.runPlanner(s, { courseId, sectionId, user, proc, kind: 'section', onClass: (e) => written.push({ id: e.id, title: e.title }) });
      classIds = [...classIds, ...written.map((w) => w.id)].filter((x, i, a) => a.indexOf(x) === i);
      ok = written.length > 0 && !r.error && !r.aborted;
      // a section well short of its budget gets one more round; otherwise we are done
      if (!ok || written.length >= Math.ceil(count.total * 0.7) || round === 1) {
        r.report();
        break;
      }
      this.log.warn(`section ${sectionId}: ${written.length} of ${count.total} classes; asking for the rest`);
    }
    await this.courses.updateSection(courseId, sectionId, { status: ok ? 'ready' : 'failed' });
  }

  private plog(courseId: string) {
    return (level: 'warn' | 'info', message: string, data?: unknown) =>
      (level === 'warn' ? this.log.warn : this.log.debug).call(this.log, `[plan ${courseId.slice(0, 8)}] ${message} ${data !== undefined ? JSON.stringify(data).slice(0, 200) : ''}`);
  }

  /**
   * The planner engine: one streamed call, validated by a PlanProcessor, persisted and emitted as it arrives.
   * Returns once persisted; `report()` sends the final status (callers may do more work first).
   */
  private async runPlanner(
    s: TutorSession,
    o: { courseId: string; sectionId?: string; user: string; proc: PlanProcessor; kind: 'plan' | 'section'; onClass?: (e: ClassEvent) => void },
  ): Promise<{ error?: LlmError; aborted: boolean; report: () => void }> {
    const { courseId, sectionId, user, proc } = o;
    const abort = new AbortController();
    let resolveDone!: () => void;
    const gen: Generation = { id: randomUUID(), lessonId: courseId, kind: 'plan', abort, done: new Promise((r) => (resolveDone = r)) };
    await this.sessions.begin(s, gen);
    const { provider, lessonModel } = await this.llm.current();
    const status = (m: Omit<CourseStatusMessage, 'courseId' | 'provider' | 'sectionId'>) => s.sink.courseStatus?.({ courseId, sectionId, provider: provider.id, ...m });
    status({ state: 'thinking' });

    const started = Date.now();
    let ttftMs: number | undefined;
    let usage: { inputTokens?: number; outputTokens?: number } = {};
    let persist = Promise.resolve();
    let error: LlmError | undefined;
    const out = (events: PlanEvent[]) => {
      for (const event of events) {
        s.sink.course?.({ courseId, seq: this.seq++, event });
        if (event.t === 'class') o.onClass?.(event);
        persist = persist.then(() => this.persistPlanEvent(courseId, event)).catch((e) => this.log.error(`plan persist failed: ${(e as Error).message}`));
      }
    };

    let retried = false;
    let usedModel = lessonModel;
    try {
      for (;;) {
        if (abort.signal.aborted) throw new LlmError('aborted', 'aborted', false);
        const attempt = new AbortController();
        const onOuter = () => attempt.abort();
        abort.signal.addEventListener('abort', onOuter, { once: true });
        let gotDelta = false;
        // a plan's first line can take longer than a lesson's: double the usual first-line timeout
        const watchdog = setTimeout(() => {
          if (!proc.stats.valid) attempt.abort(new LlmError('timeout', 'No plan from the model in time'));
        }, firstLineTimeout(provider, env.firstLineTimeoutMs * 2));
        try {
          const stream = provider.stream(
            { system: this.prompts.plannerSystem(), messages: [{ role: 'user', content: user }], model: lessonModel, signal: attempt.signal, sessionKey: s.id, maxTokens: 16000 },
            (u) => {
              if (u.ttftMs !== undefined) ttftMs ??= u.ttftMs;
              if (u.model) usedModel = u.model;
              usage = { inputTokens: u.inputTokens ?? usage.inputTokens, outputTokens: u.outputTokens ?? usage.outputTokens };
            },
          );
          for await (const d of stream) {
            if (!gotDelta) {
              gotDelta = true;
              ttftMs ??= Date.now() - started;
              status({ state: 'streaming', ttftMs });
            }
            out(proc.push(d));
            if (proc.shouldAbort) throw new LlmError('bad_request', 'The model produced several malformed plan lines in a row', true);
            if (proc.ended || proc.wasRefused) break;
          }
          break;
        } catch (e) {
          const reason = attempt.signal.reason;
          if (reason instanceof LlmError) {
            if (reason.code === 'timeout' && !gotDelta && !retried && !abort.signal.aborted) {
              retried = true;
              this.log.warn('planner: no tokens before the timeout; restarting the provider and retrying once');
              await provider.reset?.(s.id);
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
    } catch (e) {
      error = e instanceof LlmError ? e : new LlmError('unknown', (e as Error)?.message ?? String(e));
      if (abort.signal.aborted) error = new LlmError('aborted', 'aborted', false);
    }
    // a run that stopped without its end line is still usable when it produced something (unless an error cut it off)
    if (!error) out(proc.end());
    await persist;

    void this.usage.record({
      provider: provider.id,
      model: usedModel,
      kind: o.kind,
      ttftMs,
      totalMs: Date.now() - started,
      ...usage,
      promptChars: user.length,
      validLines: proc.stats.valid,
      droppedLines: proc.stats.dropped,
      error: error && error.code !== 'aborted' ? `${error.code}: ${error.message}` : undefined,
    });
    await this.sessions.finish(s, gen);
    resolveDone();
    const aborted = abort.signal.aborted;
    return {
      error: error && error.code !== 'aborted' ? error : undefined,
      aborted,
      report: () => {
        if (error && error.code !== 'aborted') {
          const se = this.lessonService.toServerError(error, provider.id, courseId, proc.counts.sections + proc.counts.classes > 0);
          status({ state: 'error', error: { code: se.code, message: se.message, action: se.action } });
        } else status({ state: aborted ? 'cancelled' : 'done' });
      },
    };
  }

  private async persistPlanEvent(courseId: string, e: PlanEvent) {
    switch (e.t) {
      case 'course_start':
        return this.courses.update(courseId, { title: e.title, description: e.description, example: e.example ?? null, skipped: e.skipped, ...(e.refused ? { reason: e.reason ?? 'This topic cannot be taught here.' } : {}) });
      case 'section':
        return this.courses.addSection(courseId, e);
      case 'class':
        return this.courses.addClass(courseId, e);
      default:
        return;
    }
  }

  /* ------------------------------------------------------------ classes */

  /** Play a class: replay its lesson if it exists, attach to its prefetch, or generate it now. */
  async openClass(s: TutorSession, p: ClassOpenPayload): Promise<ClassOpenResult> {
    const course = await this.courses.detail(p.courseId);
    const cls = course?.classes.find((c) => c.id === p.classId);
    if (!course || !cls) return { ok: false, code: 'not_found', message: 'Class not found' };
    await this.courses.update(course.id, { lastClassId: cls.id });

    const pf = this.prefetches.get(s.id);
    if (pf && pf.courseId === course.id && pf.classId === cls.id && !p.regenerate) {
      this.attach(s, pf);
      return { ok: true, lessonId: pf.lessonId, mode: 'attached' };
    }
    if (cls.lessonId && p.regenerate) {
      await this.resetClass(course.id, cls.id);
    } else if (cls.lessonId) {
      const generatingHere = s.active?.lessonId === cls.lessonId;
      return { ok: true, lessonId: cls.lessonId, mode: generatingHere ? 'attached' : 'cached' };
    }

    await this.sessions.stop(s, 'preempt');
    const { lessonId, saved } = await this.startClassLesson(course, cls);
    if (saved) return { ok: true, lessonId, mode: 'cached' };
    const user = this.prompts.classLesson(await this.classContext(course, cls.id), await this.settings.profile());
    const run = this.lessonService.runClass(s, { lessonId, user }).catch((e) => this.log.error(`class generation failed: ${(e as Error).stack ?? e}`));
    hold(run);
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
    return { ok: true, lessonId, mode: 'generating' };
  }

  /** The lesson row for a class about to be taught: a copy of the same class if someone has had it, else a new one to write. */
  private async startClassLesson(course: CourseDetail, cls: CourseDetail['classes'][number], lessonId: string = randomUUID()): Promise<{ lessonId: string; saved: boolean }> {
    const [{ provider }, row, c] = await Promise.all([this.llm.current(), this.courses.getClass(course.id, cls.id), this.courses.get(course.id)]);
    const matchKey = classKey(c?.originId ?? course.id, cls);
    const saved = provider.id !== 'mock' && !row?.rewrite && !!(await this.reuse.copyLesson(matchKey, { id: lessonId, courseId: course.id }));
    if (!saved) await this.lessonService.createClassLesson({ lessonId, courseId: course.id, title: cls.title, language: course.language, matchKey });
    await this.courses.updateClass(course.id, cls.id, { lessonId, rewrite: false });
    return { lessonId, saved };
  }

  /** The player is near the end of a class: generate the next one in the background (one ahead, at most one at a time). */
  async prefetch(s: TutorSession, courseId: string, classId: string) {
    if (!(await this.settings.get()).prefetchNextClass) return { ok: false, reason: 'disabled' };
    const course = await this.courses.detail(courseId);
    // halfway through a section (or at its end), write the next section's classes in the background
    const cur = course?.classes.find((c) => c.id === classId);
    const inSection = course?.classes.filter((c) => c.sectionId === cur?.sectionId) ?? [];
    const upcoming = course && cur ? nextUnplannedSection(course, classId) : null;
    let section: string | undefined;
    if (upcoming && upcoming.state === 'planned' && inSection.indexOf(cur!) >= Math.floor(inSection.length / 2)) {
      await this.planSection(s, courseId, upcoming.id);
      section = upcoming.id;
    }
    if (this.prefetches.has(s.id)) return { ok: false, reason: 'busy', section };
    const next = course && nextClass(course, classId);
    if (!course || !next || next.lessonId) return { ok: false, reason: 'nothing to prefetch', section };

    const lessonId = randomUUID();
    const pf: Prefetch = { courseId, classId: next.id, lessonId, forward: null, ghost: null! };
    // output goes nowhere until the learner opens the class; then it is forwarded to their session
    const fwd: Sink = {
      event: (e) => pf.forward?.event(e),
      status: (st) => pf.forward?.status(st),
      error: (err) => (pf.forward ? pf.forward.error(err) : this.log.warn(`prefetch failed: ${err.message}`)),
    };
    pf.ghost = { id: `${s.id}:prefetch`, lessonId: null, active: null, sink: fwd, lastAskAt: 0 };
    this.prefetches.set(s.id, pf);
    if ((await this.startClassLesson(course, next, lessonId)).saved) {
      this.prefetches.delete(s.id);
      return { ok: true, classId: next.id, section };
    }
    const user = this.prompts.classLesson(await this.classContext(course, next.id), await this.settings.profile());
    this.log.log(`prefetching "${next.title}"`);
    hold(
      this.lessonService
        .runClass(pf.ghost, { lessonId, user })
        .catch((e) => this.log.error(`prefetch failed: ${(e as Error).stack ?? e}`))
        .finally(() => {
          if (this.prefetches.get(s.id) === pf) this.prefetches.delete(s.id);
        }),
    );
    return { ok: true, classId: next.id, section };
  }

  /** Hand a running prefetch over to the learner's session: live events, cancel and asides then work as usual. */
  private attach(s: TutorSession, pf: Prefetch) {
    pf.forward = s.sink;
    const gen = pf.ghost.active;
    if (gen) {
      s.active = gen;
      s.lessonId = pf.lessonId;
      void gen.done.then(() => {
        if (s.active === gen) s.active = null;
      });
    }
  }

  private async stopPrefetch(key: string) {
    const pf = this.prefetches.get(key);
    if (!pf) return;
    this.prefetches.delete(key);
    await this.sessions.stop(pf.ghost, 'cancel');
  }

  private async classContext(course: CourseDetail, classId: string): Promise<ClassContext> {
    const idx = course.classes.findIndex((c) => c.id === classId);
    const cls = course.classes[idx];
    const sectionIdx = course.sections.findIndex((x) => x.id === cls.sectionId);
    const covered = (await this.courses.covered(course.id, cls.order)).filter((c) => course.classes.some((x) => x.id === c.id));
    return {
      course: { title: course.title, topic: course.topic, depth: course.depth, level: course.level, goal: course.goal, focus: course.focus, classLength: course.classLength, language: course.language, example: course.example },
      cls: {
        id: cls.id,
        title: cls.title,
        kind: cls.kind,
        objectives: cls.objectives,
        concepts: cls.concepts,
        number: idx + 1,
        total: course.classes.length,
        sectionTitle: course.sections[sectionIdx]?.title ?? '',
        sectionNumber: sectionIdx + 1,
      },
      covered,
      next: course.classes.slice(idx + 1, idx + 3).map((c) => ({ title: c.title })),
    };
  }

  private async requireClass(courseId: string, classId: string) {
    const cls = await this.courses.getClass(courseId, classId);
    if (!cls) throw new NotFoundException('Class not found');
    return cls;
  }

  /** Test helper: wait until the session's generation (plan or class) ends. */
  async settle(s: TutorSession, timeoutMs = 10_000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const pf = this.prefetches.get(s.id);
      const planner = this.planners.get(s.id);
      if (planner) await planner.chain;
      if (this.running.size) await Promise.all([...this.running]);
      if (!s.active && !this.prefetches.get(s.id) && !this.running.size && (!planner || !planner.s.active)) {
        // the queue may have grown while we waited
        if (!planner || (await Promise.race([planner.chain.then(() => true), delay(5, new AbortController().signal).then(() => false)]))) return;
      }
      await (s.active?.done ?? pf?.ghost.active?.done ?? delay(20, new AbortController().signal));
      await delay(10, new AbortController().signal);
    }
    throw new BadRequestException('settle timed out');
  }
}
