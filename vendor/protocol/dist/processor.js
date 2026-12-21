import { z } from 'zod';
import { componentSchemas, LIMITS } from './components.js';
import { CUE_RE, stripCues } from './cues.js';
import { llmEventSchemas, PROTOCOL_VERSION, } from './events.js';
import { LineSplitter, parseWithRepair, scanObjects } from './ndjson.js';
const ASIDE_LIKE = new Set(['aside', 'chat']);
/**
 * Turns raw LLM text deltas into validated, sequenced protocol events.
 * Pure and synchronous: timeouts, aborts and persistence belong to the caller.
 */
export class StreamProcessor {
    opts;
    stats = { lines: 0, valid: 0, dropped: 0, repaired: 0, converted: 0, failedInRow: 0 };
    splitter = new LineSplitter();
    seq;
    lessonId;
    log;
    intent = null;
    hasLessonStart;
    hasLessonEnd = false;
    title;
    outline = [];
    sceneIds;
    sceneMap = new Map();
    droppedScenes = new Set();
    sceneCount;
    currentScene = null;
    stepIds;
    asideIds;
    checkIds;
    aside = null;
    lastStep = null;
    anyContent = false;
    constructor(opts) {
        this.opts = opts;
        this.lessonId = opts.lessonId;
        this.seq = opts.startSeq ?? 0;
        this.log = opts.log ?? (() => { });
        const ex = opts.existing ?? {};
        this.sceneIds = new Set(ex.sceneIds ?? []);
        this.stepIds = new Set(ex.stepIds ?? []);
        this.asideIds = new Set(ex.asideIds ?? []);
        this.checkIds = new Set(ex.checkIds ?? []);
        this.sceneCount = ex.sceneCount ?? 0;
        this.hasLessonStart = ex.hasLessonStart ?? false;
        this.title = ex.title;
    }
    get nextSeq() {
        return this.seq;
    }
    get intentKind() {
        return this.intent;
    }
    get ended() {
        return this.hasLessonEnd;
    }
    /** More than 3 malformed lines in a row: the caller should abort with a retry option. */
    get shouldAbort() {
        return this.stats.failedInRow > 3;
    }
    push(delta) {
        const out = [];
        for (const line of this.splitter.push(delta))
            this.line(line, out, false);
        return out;
    }
    /** Flush the buffer and synthesize whatever closing events are missing. */
    end() {
        const out = [];
        for (const line of this.splitter.flush())
            this.line(line, out, true);
        if (this.aside)
            this.closeAside(out);
        if (!ASIDE_LIKE.has(this.intent ?? 'lesson') && this.anyContent && !this.hasLessonEnd) {
            this.log('warn', 'stream ended without lesson_end; synthesizing one from the outline');
            this.emit(out, { t: 'lesson_end', summary: this.outline.slice(0, 5) });
            this.hasLessonEnd = true;
        }
        return out;
    }
    /* ---------------------------------------------------------------- lines */
    line(line, out, isLast) {
        this.stats.lines++;
        const { objects, prose, tail } = scanObjects(line);
        if (tail)
            objects.push(tail);
        if (prose && objects.length === 0 && !/^[{[]/.test(prose)) {
            this.prose(prose, out);
            return;
        }
        if (prose && prose.replace(/[\s,;:.]/g, '').length > 0)
            this.log('info', 'ignored text around JSON', prose);
        for (const raw of objects) {
            const parsed = parseWithRepair(raw, isLast || raw === tail);
            if (!parsed.ok) {
                this.fail(out, 'malformed JSON line', raw);
                continue;
            }
            if (parsed.repaired)
                this.stats.repaired++;
            this.object(parsed.value, out);
        }
    }
    fail(_out, why, data) {
        this.stats.dropped++;
        this.stats.failedInRow++;
        this.log('warn', why, data);
    }
    /** Stray prose outside JSON becomes a spoken note so the teacher keeps talking. */
    prose(text, out) {
        const clean = text.replace(/^[-*#>\s]+/, '').trim();
        if (clean.split(/\s+/).length < 3) {
            this.stats.dropped++;
            this.log('info', 'dropped short stray text', clean);
            return;
        }
        this.log('warn', 'wrapped stray prose as a note', clean);
        this.stats.converted++;
        this.object({ t: 'step', c: 'note', props: { text: clean.slice(0, LIMITS.textMax) }, narration: clean }, out);
    }
    object(value, out) {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            return this.fail(out, 'line is not an object', value);
        const obj = value;
        const t = obj.t ?? obj.type;
        if (typeof t !== 'string' || !(t in llmEventSchemas)) {
            this.stats.dropped++;
            this.stats.failedInRow = 0; // valid JSON, just not ours
            this.log('warn', 'unknown event type dropped', t);
            return;
        }
        const type = t;
        const body = clampBody(type, { ...obj, t: type }, this.log);
        if (type === 'step')
            return this.step(body, out);
        const res = llmEventSchemas[type].safeParse(body);
        if (!res.success)
            return this.fail(out, `invalid ${type}`, { body, issues: z.prettifyError(res.error) });
        this.stats.failedInRow = 0;
        this.stats.valid++;
        this.handle(res.data, out);
    }
    /* --------------------------------------------------------------- events */
    handle(ev, out) {
        switch (ev.t) {
            case 'intent':
                if (this.intent)
                    return this.log('info', 'second intent dropped');
                this.intent = ev.kind;
                this.emit(out, ev);
                return;
            case 'lesson_start':
                if (ASIDE_LIKE.has(this.ensureIntent(out)))
                    return this.log('info', 'lesson_start inside an aside dropped');
                if (this.hasLessonStart)
                    return this.log('info', 'duplicate lesson_start dropped');
                this.hasLessonStart = true;
                this.title = ev.title;
                this.outline = ev.outline;
                this.anyContent = true;
                this.emit(out, ev);
                return;
            case 'scene': {
                if (!this.prelude(out, ev.title))
                    return;
                if (this.aside)
                    return this.log('info', 'scene inside an aside dropped');
                if (this.sceneCount >= LIMITS.scenesMax) {
                    this.droppedScenes.add(ev.id);
                    return this.log('warn', `scene over the ${LIMITS.scenesMax}-scene cap dropped`, ev.id);
                }
                const id = unique(ev.id, this.sceneIds);
                this.sceneMap.set(ev.id, id);
                this.sceneCount++;
                this.currentScene = id;
                this.emit(out, { ...ev, id });
                return;
            }
            case 'cue':
                if (!this.prelude(out))
                    return;
                this.emit(out, ev);
                return;
            case 'check': {
                if (!this.prelude(out))
                    return;
                this.emit(out, { ...ev, id: unique(ev.id ?? 'check', this.checkIds) });
                return;
            }
            case 'aside_start': {
                this.ensureIntent(out, 'aside');
                if (this.aside)
                    return this.log('info', 'nested aside_start dropped');
                this.openAside(out, ev.id, ev.reason, ev.returnTo);
                return;
            }
            case 'aside_end':
                if (!this.aside)
                    return this.log('info', 'aside_end without an open aside dropped');
                this.closeAside(out, ev.reason);
                return;
            case 'lesson_end':
                if (ASIDE_LIKE.has(this.ensureIntent(out))) {
                    if (this.aside)
                        this.closeAside(out);
                    return;
                }
                if (this.hasLessonEnd)
                    return;
                if (!this.anyContent)
                    return this.log('info', 'lesson_end before any content dropped');
                this.hasLessonEnd = true;
                this.emit(out, { ...ev, summary: ev.summary.length ? ev.summary : this.outline.slice(0, 5) });
                return;
            default:
                return;
        }
    }
    step(body, out) {
        const generic = llmEventSchemas.step.safeParse({
            ...body,
            id: typeof body.id === 'string' && body.id ? body.id : 'st',
            scene: typeof body.scene === 'string' && body.scene ? body.scene : (this.currentScene ?? 's1'),
            narration: typeof body.narration === 'string' ? body.narration : '',
        });
        if (!generic.success)
            return this.fail(out, 'invalid step', { body, issues: z.prettifyError(generic.error) });
        this.stats.failedInRow = 0;
        this.stats.valid++;
        const s = generic.data;
        if (this.droppedScenes.has(s.scene))
            return this.log('info', 'step of a dropped scene dropped', s.id);
        if (this.hasLessonEnd && !this.aside)
            return this.log('info', 'step after lesson_end dropped', s.id);
        if (!this.prelude(out, typeof s.props?.text === 'string' ? s.props.text : undefined))
            return;
        // scene: aside steps live on the aside branch; lesson steps need a real scene
        let scene;
        if (this.aside)
            scene = this.aside.id;
        else {
            const mapped = this.sceneMap.get(s.scene) ?? (this.sceneIds.has(s.scene) ? s.scene : null);
            if (mapped)
                scene = mapped;
            else if (this.currentScene)
                scene = this.currentScene;
            else {
                scene = unique('s1', this.sceneIds);
                this.sceneMap.set(s.scene, scene);
                this.sceneCount++;
                this.currentScene = scene;
                this.log('warn', 'step before any scene; synthesized one');
                this.emit(out, { t: 'scene', id: scene, layout: 'board', title: this.title });
            }
        }
        const id = unique(s.id, this.stepIds);
        let narration = s.narration;
        let say = s.say;
        if (id !== s.id) {
            narration = rewriteCueTargets(narration, { [s.id]: id });
            if (say)
                say = rewriteCueTargets(say, { [s.id]: id });
        }
        let c = s.c;
        let props;
        const schema = componentSchemas[s.c];
        const renames = {};
        const clamped = schema ? clampProps(s.c, structuredClone(s.props), this.log, renames) : null;
        if (Object.keys(renames).length) {
            this.stats.repaired++;
            this.log('warn', `${s.c}: names used as ids renamed`, renames);
            narration = rewriteCueTargets(narration, renames);
            if (say)
                say = rewriteCueTargets(say, renames);
        }
        const parsed = schema && clamped ? schema.safeParse(clamped) : null;
        if (parsed?.success) {
            props = dedupeIds(c, parsed.data, this.log);
            const points = c === 'note' ? noteAsPoints(props) : null;
            if (points) {
                // a paragraph on a sticky note is a wall of text: on a board it reads better as points
                this.stats.repaired++;
                this.log('info', 'long note shown as bullet points', points.length);
                c = 'bullets';
                props = { ...(props.slot ? { slot: props.slot } : {}), items: points.map((text, i) => ({ id: `p${i + 1}`, text })) };
            }
        }
        else {
            this.stats.converted++;
            this.log('warn', schema ? `invalid props for "${s.c}"; converted to note` : `unknown component "${s.c}"; converted to note`, {
                props: s.props,
                issues: parsed && !parsed.success ? z.prettifyError(parsed.error) : undefined,
            });
            c = 'note';
            const fallback = stripCues(narration) || (typeof s.props.text === 'string' ? s.props.text : '') || '…';
            props = noteFallback(fallback, s.props.slot);
        }
        this.anyContent = true;
        this.lastStep = { scene, step: id };
        this.emit(out, { ...s, id, scene, c, props, narration, ...(say !== undefined ? { say } : {}) });
    }
    /* -------------------------------------------------------------- helpers */
    ensureIntent(out, fallback) {
        if (!this.intent) {
            this.intent = fallback ?? (this.opts.expect === 'aside' ? 'aside' : 'lesson');
            this.log('warn', `missing intent; assumed "${this.intent}"`);
            this.emit(out, { t: 'intent', kind: this.intent, topic: '' });
        }
        return this.intent;
    }
    /** Make sure the opening events exist before content. Returns false if the event must be dropped. */
    prelude(out, titleHint) {
        const kind = this.ensureIntent(out);
        if (ASIDE_LIKE.has(kind)) {
            if (!this.aside)
                this.openAside(out, undefined, '', undefined);
            return true;
        }
        if (this.hasLessonEnd)
            return false;
        if (!this.hasLessonStart) {
            const title = (titleHint ?? this.title ?? 'Lesson').slice(0, 120);
            this.log('warn', 'missing lesson_start; synthesized one');
            this.hasLessonStart = true;
            this.title = title;
            this.outline = [title];
            this.emit(out, { t: 'lesson_start', title, level: 'intermediate', outline: [title], language: 'en' });
        }
        this.anyContent = true;
        return true;
    }
    openAside(out, id, reason, returnTo) {
        const asideId = unique(id ?? 'aside', this.asideIds);
        const back = returnTo ?? this.opts.position ?? this.lastStep ?? undefined;
        this.aside = { id: asideId, returnTo: back };
        this.anyContent = true;
        this.emit(out, { t: 'aside_start', id: asideId, reason, ...(back ? { returnTo: back } : {}) });
    }
    closeAside(out, reason) {
        const a = this.aside;
        this.emit(out, { t: 'aside_end', id: a.id, ...(reason ? { reason } : {}), ...(a.returnTo ? { returnTo: a.returnTo } : {}) });
        this.aside = null;
    }
    emit(out, body) {
        const branch = this.aside ? this.aside.id : 'main';
        out.push({ v: PROTOCOL_VERSION, seq: this.seq++, lessonId: this.lessonId, branch, ...body });
    }
}
/* ======================================================================= */
export function unique(id, used) {
    const base = id.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 40) || 'id';
    let out = base;
    for (let n = 2; used.has(out); n++)
        out = `${base}_${n}`;
    used.add(out);
    return out;
}
export function rewriteCueTargets(text, map) {
    return text.replace(CUE_RE, (full, action, arg) => {
        if (!arg)
            return full;
        const next = arg
            .split(/(>|->|-|\.|:)/)
            .map((p) => map[p.trim()] ?? p)
            .join('');
        return `[[${action}:${next}]]`;
    });
}
/** A plain (info) note of three or more sentences, as points; null when it should stay a note. */
export function noteAsPoints(props) {
    const text = String(props.text ?? '');
    if ((props.tone ?? 'info') !== 'info' || text.length < 160)
        return null;
    const parts = text
        .split(/(?<=[.!?।])\s+/)
        .map((x) => x.trim().replace(/[.।]$/, ''))
        .filter(Boolean);
    return parts.length >= 3 && parts.length <= LIMITS.bulletsMax ? parts : null;
}
function noteFallback(text, slot) {
    const props = { text: text.slice(0, LIMITS.textMax), tone: 'info' };
    if (typeof slot === 'string' && ['main', 'left', 'right', 'top', 'bottom', 'aside'].includes(slot))
        props.slot = slot;
    return props;
}
const trunc = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n - 1) + '…' : s);
/** Lenient fixes to event bodies before validation (truncation, common aliases). */
function clampBody(t, b, log) {
    if (t === 'lesson_start' && Array.isArray(b.outline) && b.outline.length > LIMITS.outlineMax) {
        log('warn', 'outline truncated', b.outline.length);
        b.outline = b.outline.slice(0, LIMITS.outlineMax);
    }
    if (t === 'lesson_start' && !Array.isArray(b.outline))
        b.outline = [String(b.title ?? 'Lesson')];
    if (t === 'lesson_start')
        b.title = trunc(b.title, 120);
    if (t === 'scene' && !b.id)
        b.id = 's';
    if (t === 'step') {
        if (b.component && !b.c)
            b.c = b.component;
        if (typeof b.hold === 'number')
            b.hold = Math.max(0, Math.min(15000, Math.round(b.hold)));
        if (!b.props || typeof b.props !== 'object' || Array.isArray(b.props))
            b.props = {};
    }
    if (t === 'lesson_end') {
        if (!Array.isArray(b.summary))
            b.summary = [];
        b.summary = b.summary.slice(0, 8).map((s) => trunc(String(s), 200));
        if (Array.isArray(b.next))
            b.next = b.next.slice(0, 5).map((s) => trunc(String(s), 120));
    }
    if (t === 'check' && Array.isArray(b.options))
        b.options = b.options.slice(0, 5).map(String);
    return b;
}
/** Truncate component props to the protocol limits (logged), and drop dangling references. */
/** A usable id from a name the model gave ("API Server" -> "api_server"); empty when nothing usable is left. */
export function slugId(name) {
    return String(name ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
}
const ID_RE = /^[A-Za-z0-9_.-]{1,48}$/;
/**
 * Names used as ids (with spaces, or in another script) are the commonest reason a diagram fails validation and
 * becomes a plain note. Give them valid ids, keep the name for display, and report the renames so the
 * narration's cues can follow.
 */
function fixIds(list, used, renames, prefix, label) {
    list.forEach((x, i) => {
        const raw = typeof x === 'string' ? x : x?.id;
        if (typeof raw === 'string' && ID_RE.test(raw)) {
            used.add(raw);
            return;
        }
        let id = slugId(raw ?? label(x)) || `${prefix}${i + 1}`;
        id = unique(id, used);
        if (typeof raw === 'string')
            renames[raw] = id;
        if (x && typeof x === 'object') {
            if (!x.label && typeof raw === 'string')
                x.label = raw;
            x.id = id;
        }
        else
            list[i] = id;
    });
}
export function clampProps(c, p, log = () => { }, renames = {}) {
    const cap = (key, max) => {
        if (Array.isArray(p[key]) && p[key].length > max) {
            log('warn', `${c}.${key} truncated to ${max}`, p[key].length);
            p[key] = p[key].slice(0, max);
        }
    };
    const ids = (arr, prefix) => {
        if (Array.isArray(arr))
            arr.forEach((x, i) => x && typeof x === 'object' && !x.id && (x.id = `${prefix}${i + 1}`));
    };
    switch (c) {
        case 'title':
            p.text = trunc(p.text, LIMITS.textMax);
            p.subtitle = trunc(p.subtitle, LIMITS.textMax);
            break;
        case 'note':
            p.text = trunc(p.text, LIMITS.textMax);
            break;
        case 'bullets':
            if (Array.isArray(p.items))
                p.items = p.items.map((it, i) => (typeof it === 'string' ? { id: `b${i + 1}`, text: it } : it));
            ids(p.items, 'b');
            cap('items', LIMITS.bulletsMax);
            if (Array.isArray(p.items))
                p.items.forEach((it) => (it.text = trunc(it.text, LIMITS.textMax)));
            break;
        case 'diagram': {
            cap('nodes', LIMITS.diagramNodesMax);
            if (Array.isArray(p.nodes)) {
                const before = { ...renames };
                fixIds(p.nodes, new Set(), renames, 'n', (n) => n?.label);
                if (Array.isArray(p.edges))
                    for (const e of p.edges)
                        if (e)
                            for (const k of ['from', 'to'])
                                if (renames[e[k]] && !(e[k] in before))
                                    e[k] = renames[e[k]];
            }
            if (Array.isArray(p.nodes))
                p.nodes.forEach((n) => n && (n.label = trunc(n.label ?? n.id, 60)));
            const known = new Set(Array.isArray(p.nodes) ? p.nodes.map((n) => n?.id) : []);
            if (Array.isArray(p.edges)) {
                const before = p.edges.length;
                p.edges = p.edges.filter((e) => e && known.has(e.from) && known.has(e.to));
                if (p.edges.length !== before)
                    log('warn', 'diagram edges with unknown nodes dropped', before - p.edges.length);
            }
            cap('edges', LIMITS.diagramEdgesMax);
            break;
        }
        case 'sequence': {
            cap('actors', LIMITS.sequenceActorsMax);
            if (Array.isArray(p.actors)) {
                // actors as objects ({id, label} or {name}) or as names with spaces
                const names = {};
                p.actors = p.actors.map((a) => (a && typeof a === 'object' ? (a.id ?? a.name ?? a.label) : a)).filter((a) => typeof a === 'string' && a.trim());
                const local = {};
                fixIds(p.actors, new Set(), local, 'a', () => undefined);
                Object.assign(renames, local);
                for (const [from, to] of Object.entries(local))
                    names[to] = from;
                if (Object.keys(names).length)
                    p.actorLabels = { ...(p.actorLabels ?? {}), ...names };
                const byLower = new Map(p.actors.map((a) => [a.toLowerCase(), a]));
                for (const [from, to] of Object.entries(local))
                    byLower.set(from.toLowerCase(), to);
                if (Array.isArray(p.messages))
                    for (const m of p.messages)
                        if (m)
                            for (const k of ['from', 'to'])
                                if (typeof m[k] === 'string')
                                    m[k] = byLower.get(m[k].toLowerCase()) ?? m[k];
            }
            const actors = new Set(Array.isArray(p.actors) ? p.actors : []);
            if (Array.isArray(p.messages)) {
                p.messages = p.messages.filter((m) => m && actors.has(m.from) && actors.has(m.to));
                ids(p.messages, 'm');
            }
            cap('messages', LIMITS.sequenceMessagesMax);
            break;
        }
        case 'code':
            if (typeof p.code === 'string') {
                const lines = p.code.replace(/\t/g, '  ').split('\n');
                if (lines.length > LIMITS.codeLinesMax) {
                    log('warn', `code truncated to ${LIMITS.codeLinesMax} lines`, lines.length);
                    p.code = lines.slice(0, LIMITS.codeLinesMax).join('\n');
                }
                else
                    p.code = lines.join('\n');
            }
            if (!p.lang)
                p.lang = 'text';
            break;
        case 'math':
            if (Array.isArray(p.steps))
                p.steps = p.steps.map((s, i) => (typeof s === 'string' ? { id: `m${i + 1}`, tex: s } : s));
            ids(p.steps, 'm');
            cap('steps', LIMITS.mathStepsMax);
            break;
        case 'compare':
            ids(p.columns, 'col');
            cap('columns', LIMITS.compareColumnsMax);
            if (Array.isArray(p.columns))
                p.columns.forEach((col) => {
                    if (Array.isArray(col?.points))
                        col.points = col.points.slice(0, LIMITS.comparePointsMax).map((x) => trunc(String(x), 160));
                });
            break;
        case 'timeline':
            ids(p.events, 'e');
            cap('events', LIMITS.timelineEventsMax);
            break;
        case 'chart':
            cap('labels', LIMITS.chartLabelsMax);
            cap('series', LIMITS.chartSeriesMax);
            if (Array.isArray(p.series) && Array.isArray(p.labels))
                p.series.forEach((s) => Array.isArray(s?.values) && (s.values = s.values.slice(0, p.labels.length)));
            break;
        case 'html':
            if (typeof p.html === 'string' && new TextEncoder().encode(p.html).length > LIMITS.htmlMaxBytes) {
                log('warn', 'html over the 20 KB cap dropped');
                return null;
            }
            break;
    }
    return p;
}
/** Suffix duplicate ids inside one component's props (node, node_2). */
export function dedupeIds(c, props, log = () => { }) {
    const keys = {
        bullets: ['items'],
        diagram: ['nodes'],
        math: ['steps'],
        compare: ['columns'],
        timeline: ['events'],
        sequence: ['messages'],
        chart: ['series'],
    };
    for (const key of keys[c] ?? []) {
        const used = new Set();
        for (const item of props[key] ?? []) {
            if (!item?.id)
                continue;
            const before = item.id;
            item.id = unique(item.id, used);
            if (before !== item.id)
                log('warn', `duplicate id "${before}" in ${c}.${key} renamed to "${item.id}"`);
        }
    }
    return props;
}
//# sourceMappingURL=processor.js.map