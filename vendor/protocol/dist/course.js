import { z } from 'zod';
import { LEVELS } from './events.js';
import { LineSplitter, parseWithRepair, scanObjects } from './ndjson.js';
/* ------------------------------------------------------------- options */
export const COURSE_DEPTHS = ['essentials', 'proficient', 'expert'];
export const CLASS_LENGTHS = ['short', 'standard', 'long'];
export const CLASS_KINDS = ['lesson', 'review', 'project'];
/**
 * How much there is to learn, per depth: a total time budget and a number of sections.
 * Class length only slices that time into classes, so shorter classes mean more of them, never less material.
 */
export const DEPTH_SIZING = {
    essentials: { minutes: 150, range: [120, 180], sections: [3, 5], coverage: 'the core concepts end to end, with one small practice project' },
    proficient: { minutes: 360, range: [300, 420], sections: [5, 8], coverage: 'the core plus the common real-world toolkit, patterns and pitfalls, with a project section' },
    expert: { minutes: 720, range: [600, 840], sections: [8, 12], coverage: 'internals, performance, advanced patterns, the ecosystem and trade-offs, with a capstone project' },
};
/** How much one class holds, per class length. */
export const LENGTH_SIZING = {
    short: { scenes: [3, 4], steps: [6, 9], words: [350, 500], minutes: 5 },
    standard: { scenes: [5, 6], steps: [10, 14], words: [700, 1000], minutes: 10 },
    long: { scenes: [7, 8], steps: [14, 20], words: [1100, 1500], minutes: 15 },
};
/** A review class is shorter than a lesson. */
export const reviewMinutes = (length) => Math.max(3, Math.round(LENGTH_SIZING[length].minutes * 0.6));
/** Size of a course before it is planned: total time from the depth, classes from the class length. */
export function courseSize(depth, length) {
    const d = DEPTH_SIZING[depth];
    const sections = Math.round((d.sections[0] + d.sections[1]) / 2);
    return { sections, classes: Math.round(d.minutes / LENGTH_SIZING[length].minutes), minutes: d.minutes };
}
/** @deprecated use courseSize */
export const estimateCourse = courseSize;
/** How many classes fit a section's time budget (reviews included when practice is on). */
export function sectionClassCount(budgetMinutes, length, practice) {
    const len = LENGTH_SIZING[length].minutes;
    const review = practice ? reviewMinutes(length) : 0;
    const lessons = Math.max(1, Math.round((budgetMinutes - review) / len));
    return { lessons, review: practice ? 1 : 0, total: lessons + (practice ? 1 : 0) };
}
/**
 * Scale section budgets so they add up to the depth's total time (planners are sloppy with sums).
 * Every section keeps at least two classes' worth of time; budgets are rounded to the class length.
 */
export function normalizeBudgets(budgets, depth, length) {
    if (!budgets.length)
        return [];
    const target = DEPTH_SIZING[depth].minutes;
    const len = LENGTH_SIZING[length].minutes;
    const even = target / budgets.length;
    const raw = budgets.map((b) => (b && b > 0 ? b : even));
    const sum = raw.reduce((a, b) => a + b, 0);
    const out = raw.map((b) => Math.max(len * 2, Math.round((b * target) / sum / len) * len));
    // put the rounding remainder on the biggest section, so the total matches exactly when it can
    const diff = target - out.reduce((a, b) => a + b, 0);
    const big = out.indexOf(Math.max(...out));
    const fixed = Math.round(diff / len) * len;
    if (out[big] + fixed >= len * 2)
        out[big] += fixed;
    return out;
}
/* ------------------------------------------------------------- request */
export const courseRequest = z.object({
    topic: z.string().trim().min(2).max(200),
    goal: z.string().trim().max(500).optional(),
    knownAlready: z.string().trim().max(500).optional(),
    focus: z.array(z.string().trim().min(1).max(60)).max(6).default([]),
    level: z.enum(LEVELS).default('beginner'),
    depth: z.enum(COURSE_DEPTHS).default('essentials'),
    classLength: z.enum(CLASS_LENGTHS).default('standard'),
    practice: z.boolean().default(true),
    language: z.string().min(2).max(10).default('en-IN'),
    /** "Regenerate with a note". */
    note: z.string().trim().max(300).optional(),
});
export const suggestRequest = z.object({ topic: z.string().trim().min(2).max(200), language: z.string().min(2).max(10).default('en-IN') });
export const focusSuggestions = z.object({
    suggestions: z.array(z.object({ label: z.string().min(1).max(60), why: z.string().max(200).default('') })).max(6).default([]),
    recommendedLevel: z.enum(LEVELS).optional(),
    /** Set when the topic is too vague or not teachable: what to ask the learner. */
    clarify: z.string().max(300).optional(),
});
/* ------------------------------------------------------ plan events (LLM) */
const planId = z
    .string()
    .min(1)
    .max(40)
    .transform((s) => s.replace(/[^\w-]/g, '_'));
export const courseStartBody = z.object({
    t: z.literal('course_start'),
    title: z.string().min(1).max(120),
    description: z.string().max(600).default(''),
    language: z.string().min(2).max(10).default('en'),
    skipped: z.array(z.string().max(120)).max(20).default([]),
    /** One everyday scenario or project the classes keep coming back to ("a small online bookshop"). */
    example: z.string().max(240).optional(),
    refused: z.boolean().optional(),
    reason: z.string().max(300).optional(),
});
export const sectionBody = z.object({
    t: z.literal('section'),
    id: planId,
    title: z.string().min(1).max(120),
    summary: z.string().max(400).default(''),
    objectives: z.array(z.string().min(1).max(200)).max(8).default([]),
    /** Key topics the section's classes will cover (used to write the classes later). */
    topics: z.array(z.string().min(1).max(80)).max(20).default([]),
    /** Time budget in minutes. */
    minutes: z.number().int().min(1).max(600).optional(),
});
export const classBody = z.object({
    t: z.literal('class'),
    id: planId,
    section: planId.optional(),
    title: z.string().min(1).max(120),
    objectives: z.array(z.string().min(1).max(200)).max(8).default([]),
    concepts: z.array(z.string().min(1).max(60)).max(12).default([]),
    prereq: z.array(planId).max(8).default([]),
    kind: z.enum(CLASS_KINDS).catch('lesson').default('lesson'),
    minutes: z.number().int().min(1).max(60).optional(),
});
export const courseEndBody = z.object({ t: z.literal('course_end'), totalMinutes: z.number().int().min(0).optional() });
export const sectionEndBody = z.object({ t: z.literal('section_end') });
export const planEventSchemas = { course_start: courseStartBody, section: sectionBody, class: classBody, course_end: courseEndBody, section_end: sectionEndBody };
/**
 * Turns raw planner output into validated plan events: unique ids, prerequisites that point backwards,
 * counts clamped to the depth (outline) or to the section's budget (section).
 */
export class PlanProcessor {
    o;
    stats = { lines: 0, valid: 0, dropped: 0, clamped: 0, failedInRow: 0 };
    splitter = new LineSplitter();
    sectionIds;
    classIds;
    /** Section mode: the model's own class ids -> the ids we gave them. */
    localIds = new Map();
    newSections = 0;
    newClasses = 0;
    hasStart;
    hasEnd = false;
    refused = false;
    minutes = 0;
    mode;
    log;
    constructor(o) {
        this.o = o;
        this.mode = o.mode ?? 'outline';
        this.sectionIds = [...(o.existing?.sectionIds ?? [])];
        this.classIds = [...(o.existing?.classIds ?? [])];
        this.hasStart = !!o.existing?.hasStart || this.mode === 'section';
        this.log = o.log ?? (() => { });
        if (this.mode === 'section' && !o.section)
            throw new Error('section mode needs a section');
    }
    get ended() {
        return this.hasEnd;
    }
    get wasRefused() {
        return this.refused;
    }
    /** Several malformed lines in a row: the model is lost. */
    get shouldAbort() {
        return this.stats.failedInRow > 3;
    }
    /** What this run added. */
    get counts() {
        return { sections: this.newSections, classes: this.newClasses };
    }
    push(delta) {
        return this.splitter.push(delta).flatMap((l) => this.line(l));
    }
    /** Flush the last line and synthesize the missing end event. */
    end() {
        const out = this.splitter.flush().flatMap((l) => this.line(l, true));
        if (this.hasEnd || this.refused)
            return out;
        if (this.mode === 'outline' && this.sectionIds.length) {
            this.hasEnd = true;
            out.push({ t: 'course_end', totalMinutes: this.minutes });
        }
        if (this.mode === 'section' && this.newClasses) {
            this.hasEnd = true;
            out.push({ t: 'section_end' });
        }
        return out;
    }
    line(raw, allowClose = false) {
        const text = raw.trim();
        if (!text || text.startsWith('```'))
            return [];
        this.stats.lines++;
        const { objects } = scanObjects(text);
        const candidates = objects.length ? objects : [text];
        const out = [];
        for (const c of candidates) {
            const parsed = parseWithRepair(c, allowClose);
            if (!parsed.ok) {
                this.drop('unparseable line', c.slice(0, 120));
                continue;
            }
            const ev = this.accept(parsed.value);
            if (ev) {
                this.stats.valid++;
                this.stats.failedInRow = 0;
                out.push(ev);
            }
        }
        return out;
    }
    drop(why, data) {
        this.stats.dropped++;
        this.stats.failedInRow++;
        this.log('warn', `dropped: ${why}`, data);
    }
    /** A valid event we chose not to keep: not a sign the model is lost. */
    clamp(why, data) {
        this.stats.clamped++;
        this.stats.failedInRow = 0;
        this.log('info', `clamped: ${why}`, data);
        return null;
    }
    accept(value) {
        const t = value?.t;
        const schema = typeof t === 'string' ? planEventSchemas[t] : undefined;
        if (!schema) {
            this.drop('unknown event', t);
            return null;
        }
        const r = schema.safeParse(value);
        if (!r.success) {
            this.drop(`invalid ${String(t)}`, r.error.issues[0]?.message);
            return null;
        }
        const ev = r.data;
        if (this.hasEnd || this.refused)
            return this.clamp('event after the end');
        return this.mode === 'outline' ? this.outlineEvent(ev) : this.sectionEvent(ev);
    }
    outlineEvent(ev) {
        const size = DEPTH_SIZING[this.o.depth];
        switch (ev.t) {
            case 'course_start': {
                if (this.hasStart)
                    return this.clamp('second course_start');
                this.hasStart = true;
                if (ev.refused)
                    this.refused = true;
                return ev;
            }
            case 'section': {
                if (this.sectionIds.length >= size.sections[1])
                    return this.clamp('too many sections');
                const id = unique(ev.id, this.sectionIds);
                this.sectionIds.push(id);
                this.newSections++;
                const minutes = ev.minutes ?? Math.round(size.minutes / ((size.sections[0] + size.sections[1]) / 2));
                this.minutes += minutes;
                return { ...ev, id, minutes };
            }
            case 'course_end': {
                if (!this.sectionIds.length)
                    return this.clamp('course_end with no sections');
                this.hasEnd = true;
                return { t: 'course_end', totalMinutes: this.minutes };
            }
            default:
                return this.clamp(`${ev.t} in an outline`);
        }
    }
    sectionEvent(ev) {
        const sec = this.o.section;
        switch (ev.t) {
            case 'class': {
                // a little slack over the budget, then stop
                if (this.newClasses >= sec.classes + 2)
                    return this.clamp('too many classes for the section budget');
                const id = unique(`${sec.id}-c${this.newClasses + 1}`, this.classIds);
                const prereq = ev.prereq.map((p) => this.localIds.get(p) ?? p).filter((p) => this.classIds.includes(p));
                this.localIds.set(ev.id, id);
                this.classIds.push(id);
                this.newClasses++;
                const minutes = ev.kind === 'review' ? reviewMinutes(this.o.classLength) : LENGTH_SIZING[this.o.classLength].minutes;
                this.minutes += minutes;
                return { ...ev, id, section: sec.id, prereq, minutes };
            }
            case 'section_end': {
                if (!this.newClasses)
                    return this.clamp('section_end with no classes');
                this.hasEnd = true;
                return ev;
            }
            default:
                return this.clamp(`${ev.t} while writing a section`);
        }
    }
}
function unique(id, used) {
    if (!used.includes(id))
        return id;
    let i = 2;
    while (used.includes(`${id}_${i}`))
        i++;
    return `${id}_${i}`;
}
/** The first section after `classId`'s section whose classes are not written yet. */
export function nextUnplannedSection(course, classId) {
    const cls = course.classes.find((c) => c.id === classId);
    const idx = course.sections.findIndex((s) => s.id === cls?.sectionId);
    const next = course.sections[idx + 1];
    return next && next.state !== 'ready' ? next : null;
}
/** The class after `classId`, skipping nothing (removed classes are not listed). */
export function nextClass(course, classId) {
    const i = course.classes.findIndex((c) => c.id === classId);
    return i >= 0 ? (course.classes[i + 1] ?? null) : null;
}
/** Where to continue: the class after the last completed one, or the first not completed. */
export function resumeClass(course) {
    const last = course.classes.find((c) => c.id === course.lastClassId);
    if (last && !last.completed)
        return last;
    return course.classes.find((c) => !c.completed) ?? null;
}
/* ---------------------------------------------------------------- wire */
export const courseCreatePayload = z.object({ request: courseRequest });
export const courseRegeneratePayload = z.object({ courseId: z.string().min(1).max(64), note: z.string().trim().max(300).optional() });
export const courseContinuePayload = z.object({ courseId: z.string().min(1).max(64) });
export const sectionPayload = z.object({ courseId: z.string().min(1).max(64), sectionId: z.string().min(1).max(64) });
export const classOpenPayload = z.object({ courseId: z.string().min(1).max(64), classId: z.string().min(1).max(64), regenerate: z.boolean().optional() });
export const COURSE_WS = {
    create: 'course.create',
    regenerate: 'course.regenerate',
    continuePlan: 'course.continue',
    cancel: 'course.cancel',
    event: 'course.event',
    status: 'course.status',
    section: 'course.section',
    prepareAll: 'course.prepareAll',
    openClass: 'class.open',
    prefetch: 'class.prefetch',
};
export const classPatch = z.object({ title: z.string().trim().min(1).max(120).optional(), removed: z.boolean().optional() });
//# sourceMappingURL=course.js.map