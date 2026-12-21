import { CUE_ACTIONS } from './events.js';
export const CUE_RE = /\[\[\s*([A-Za-z_]+)\s*(?::([^\]]*?))?\s*\]\]/g;
const ACTIONS = new Set(CUE_ACTIONS);
/** Parse one cue from its parts. Returns null for unknown actions or unusable args. */
export function parseCue(actionRaw, argRaw = '', raw = '') {
    const action = actionRaw.trim().toLowerCase();
    if (!ACTIONS.has(action))
        return null;
    const arg = argRaw.trim();
    const cue = { action: action, target: arg, raw: raw || `[[${action}${arg ? ':' + arg : ''}]]` };
    switch (action) {
        case 'arrow': {
            const m = arg.split(/\s*(?:->|>)\s*/);
            if (m.length !== 2 || !m[0] || !m[1])
                return null;
            cue.from = m[0];
            cue.to = m[1];
            cue.target = `${m[0]}>${m[1]}`;
            break;
        }
        case 'lines': {
            const m = /^(?:([A-Za-z0-9_.-]+)[.:])?(\d+)(?:\s*-\s*(\d+))?$/.exec(arg);
            if (!m)
                return null;
            const a = Number(m[2]);
            const b = m[3] ? Number(m[3]) : a;
            cue.lines = [Math.min(a, b), Math.max(a, b)];
            cue.target = m[1] ?? '';
            break;
        }
        case 'pause': {
            const ms = arg ? Number(arg) : 500;
            if (!Number.isFinite(ms) || ms < 0)
                return null;
            cue.ms = Math.min(ms, 5000);
            cue.target = '';
            break;
        }
        case 'zoom':
        case 'erase':
        case 'dim':
            // target optional: zoom with no target resets, erase/dim with no target apply to the whole board
            break;
        default:
            if (!arg)
                return null; // every other action needs a target
    }
    return cue;
}
export function stripCues(text) {
    return text.replace(CUE_RE, ' ').replace(/\s+/g, ' ').trim();
}
export function countWords(text) {
    const t = text.trim();
    return t ? t.split(/\s+/).length : 0;
}
/** Split text at sentence boundaries into pieces of roughly at most maxWords words. */
export function splitSentences(text, maxWords) {
    const sentences = text.match(/[^.!?।]+(?:[.!?।]+["')\]]*|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    const out = [];
    let cur = '';
    for (const s of sentences) {
        if (cur && countWords(cur) + countWords(s) > maxWords) {
            out.push(cur);
            cur = s;
        }
        else {
            cur = cur ? `${cur} ${s}` : s;
        }
    }
    if (cur)
        out.push(cur);
    return out;
}
/**
 * Split narration at cue markers. `[text, cue, text, cue, text]` becomes
 * `[{cues:[], text}, {cues:[cue], text}, {cues:[cue], text}]`: playing chunk i means
 * "fire its cues, then speak its text", so each cue fires when the text before it ends.
 */
export function chunkNarration(narration, opts = {}) {
    const minWords = opts.minWords ?? 3;
    const maxWords = opts.maxWords ?? 35;
    const dropped = [];
    const raw = [{ cues: [], text: '' }];
    let last = 0;
    const push = (t) => {
        const clean = t.replace(/\s+/g, ' ').trim();
        if (!clean)
            return;
        const cur = raw[raw.length - 1];
        cur.text = cur.text ? `${cur.text} ${clean}` : clean;
    };
    for (const m of narration.matchAll(CUE_RE)) {
        push(narration.slice(last, m.index));
        last = m.index + m[0].length;
        const cue = parseCue(m[1], m[2] ?? '', m[0]);
        if (!cue) {
            dropped.push(m[0]);
            continue;
        }
        const cur = raw[raw.length - 1];
        if (cur.text)
            raw.push({ cues: [cue], text: '' });
        else
            cur.cues.push(cue);
    }
    push(narration.slice(last));
    // split long chunks at sentence boundaries; the cues stay with the first piece
    const split = [];
    for (const c of raw) {
        if (countWords(c.text) > maxWords) {
            splitSentences(c.text, maxWords).forEach((piece, i) => split.push({ cues: i === 0 ? c.cues : [], text: piece }));
        }
        else
            split.push(c);
    }
    // merge tiny chunks forward (the next cue then fires slightly earlier, which is acceptable)
    const merged = [];
    let carry = null;
    for (const c of split) {
        const cur = carry
            ? { cues: [...carry.cues, ...c.cues], text: [carry.text, c.text].filter(Boolean).join(' ') }
            : c;
        carry = null;
        const words = countWords(cur.text);
        if (words > 0 && words < minWords)
            carry = cur;
        else
            merged.push(cur);
    }
    if (carry) {
        // a tiny last chunk: merge backwards if possible (its cues must still fire before its text)
        const prev = merged[merged.length - 1];
        if (prev && carry.cues.length === 0)
            prev.text = `${prev.text} ${carry.text}`.trim();
        else
            merged.push(carry);
    }
    const chunks = merged.filter((c) => c.text || c.cues.length);
    return { chunks, dropped };
}
//# sourceMappingURL=cues.js.map