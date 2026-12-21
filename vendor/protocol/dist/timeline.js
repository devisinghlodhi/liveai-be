import { languageFamily } from './wire.js';
import { chunkNarration, parseCue } from './cues.js';
import { toCaption } from './speech.js';
const plain = (text) => text.trim() ? [{ cues: [], text: text.trim(), speak: text.trim(), caption: toCaption(text) }] : [];
/** Build the chunks of a step: cues come from `say` when it has them, otherwise from narration. */
export function stepChunks(step) {
    const narr = chunkNarration(step.narration ?? '');
    if (!step.say) {
        return { chunks: narr.chunks.map((c) => ({ ...c, speak: c.text, caption: c.text })), dropped: narr.dropped };
    }
    const say = chunkNarration(step.say);
    const sayHasCues = say.chunks.some((c) => c.cues.length);
    if (sayHasCues)
        return { chunks: say.chunks.map((c) => ({ ...c, speak: c.text, caption: c.text })), dropped: say.dropped };
    // say without cues: all narration cues fire before the spoken line; captions show the spoken words
    const cues = narr.chunks.flatMap((c) => c.cues);
    const text = say.chunks.map((c) => c.text).join(' ');
    return { chunks: [{ cues, text, speak: text, caption: text }], dropped: narr.dropped };
}
/** Words the player itself says (intro and recap), per teaching language. */
const PHRASES = {
    en: { plan: "Here's the plan:", and: 'and', recap: 'To recap:', done: "That's the lesson.", stop: '.' },
    hi: { plan: 'आज हम ये देखेंगे:', and: 'और', recap: 'तो दोहरा लेते हैं:', done: 'आज का पाठ यहीं पूरा होता है।', stop: '।' },
    // romanized, like Hinglish board text (the outline and summary they introduce are romanized too)
    hinglish: { plan: 'Aaj hum ye dekhenge:', and: 'aur', recap: 'Chaliye recap karte hain:', done: 'Aaj ka lesson yahin complete hota hai.', stop: '.' },
};
function phrases(language) {
    return PHRASES[languageFamily(language)];
}
/** End a sentence once: no "?." or "।." */
function sentence(text, stop) {
    const t = text.trim();
    return /[.!?।]$/.test(t) ? t : `${t}${stop}`;
}
function listJoin(items, and) {
    if (items.length <= 1)
        return items.join('');
    return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}
export function startChunks(start) {
    const p = phrases(start.language);
    const outline = start.outline.filter((o) => o.trim() && o.trim() !== start.title.trim());
    const title = sentence(start.title, p.stop);
    return plain(outline.length >= 2 ? `${title} ${p.plan} ${sentence(listJoin(outline, p.and), p.stop)}` : title);
}
export function endChunks(end, language) {
    const p = phrases(language);
    if (!end.summary.length)
        return plain(p.done);
    return plain(`${p.recap} ${end.summary.map((s) => sentence(s.replace(/[.!।]+$/, ''), p.stop)).join(' ')}`);
}
/** Pure: events (any order, possibly with duplicates) -> playable timeline. */
export function buildTimeline(input) {
    const events = dedupeBySeq(input);
    const tl = { start: null, end: null, scenes: [], items: [], asides: [], lastSeq: -1 };
    const scenes = new Map();
    const sceneHasStep = new Set();
    const asides = new Map();
    for (const ev of events) {
        tl.lastSeq = Math.max(tl.lastSeq, ev.seq);
        const key = `${ev.t}:${ev.seq}`;
        const base = { key, seq: ev.seq, branch: ev.branch ?? 'main' };
        const aside = base.branch !== 'main' ? asides.get(base.branch) : undefined;
        switch (ev.t) {
            case 'lesson_start':
                if (!tl.start) {
                    tl.start = ev;
                    tl.items.push({ ...base, kind: 'start', start: ev, chunks: startChunks(ev) });
                }
                break;
            case 'scene':
                scenes.set(ev.id, ev);
                tl.scenes.push(ev);
                break;
            case 'step': {
                const scene = scenes.get(ev.scene) ?? null;
                const { chunks, dropped } = stepChunks(ev);
                const item = {
                    ...base,
                    kind: 'step',
                    step: ev,
                    scene,
                    sceneStart: !aside && !sceneHasStep.has(ev.scene),
                    chunks,
                    droppedCues: dropped,
                };
                if (aside)
                    aside.items.push(item);
                else {
                    sceneHasStep.add(ev.scene);
                    tl.items.push(item);
                }
                break;
            }
            case 'cue': {
                const prevScene = lastScene(tl);
                const item = { ...base, kind: 'cue', event: ev, cue: parseCue(ev.action, ev.action === 'arrow' || ev.action === 'lines' || ev.action === 'pause' ? (ev.args ?? ev.target) : ev.target), scene: prevScene };
                if (aside)
                    aside.items.push(item);
                else
                    tl.items.push(item);
                break;
            }
            case 'check': {
                const item = { ...base, kind: 'check', check: ev, scene: lastScene(tl) };
                if (aside)
                    aside.items.push(item);
                else
                    tl.items.push(item);
                break;
            }
            case 'aside_start':
                asides.set(ev.id, { id: ev.id, start: ev, end: null, items: [] });
                tl.asides.push(asides.get(ev.id));
                break;
            case 'aside_end': {
                const a = asides.get(ev.branch) ?? (ev.id ? asides.get(ev.id) : undefined);
                if (a)
                    a.end = ev;
                break;
            }
            case 'revise': {
                const from = tl.scenes.findIndex((sc) => sc.id === ev.fromScene);
                if (from < 0)
                    break;
                const gone = new Set(tl.scenes.slice(from).map((sc) => sc.id));
                tl.scenes = tl.scenes.slice(0, from);
                tl.items = tl.items.filter((it) => {
                    if (it.kind === 'end')
                        return false;
                    if (it.kind === 'start')
                        return true;
                    return !(it.scene && gone.has(it.scene.id));
                });
                tl.end = null;
                for (const id of gone)
                    sceneHasStep.delete(id);
                break;
            }
            case 'lesson_end':
                if (!tl.end) {
                    tl.end = ev;
                    tl.items.push({ ...base, kind: 'end', end: ev, chunks: endChunks(ev, tl.start?.language) });
                }
                break;
            default:
                break;
        }
    }
    return tl;
}
function lastScene(tl) {
    for (let i = tl.items.length - 1; i >= 0; i--) {
        const it = tl.items[i];
        if (it.kind === 'step')
            return it.scene;
    }
    return tl.scenes[tl.scenes.length - 1] ?? null;
}
export function dedupeBySeq(events) {
    const bySeq = new Map();
    for (const e of events)
        if (!bySeq.has(e.seq))
            bySeq.set(e.seq, e);
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
/** Short text summary of a step, used in prompts (question context) and the transcript. */
export function summarizeStep(step) {
    const p = step.props;
    const bits = [];
    switch (step.c) {
        case 'diagram':
            bits.push(`nodes: ${(p.nodes ?? []).map((n) => `${n.id}(${n.label})`).join(', ')}`);
            break;
        case 'bullets':
            bits.push((p.items ?? []).map((i) => i.text).join(' | '));
            break;
        case 'code':
            bits.push(`${p.lang} code, ${String(p.code ?? '').split('\n').length} lines`);
            break;
        case 'math':
            bits.push((p.steps ?? []).map((s) => s.tex).join(' ; '));
            break;
        case 'compare':
            bits.push((p.columns ?? []).map((c) => c.title).join(' vs '));
            break;
        default:
            if (p.text)
                bits.push(String(p.text));
    }
    return `${step.c}: ${bits.join(' ').slice(0, 240)}`;
}
//# sourceMappingURL=timeline.js.map