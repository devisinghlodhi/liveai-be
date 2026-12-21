/** Buffers raw text deltas and yields complete, non-empty lines. Code fences are skipped. */
export class LineSplitter {
    buf = '';
    push(delta) {
        this.buf += delta;
        const parts = this.buf.split(/\r?\n/);
        this.buf = parts.pop() ?? '';
        return parts.map((l) => l.trim()).filter((l) => l && !isFence(l));
    }
    flush() {
        const rest = this.buf.trim();
        this.buf = '';
        return rest && !isFence(rest) ? [rest] : [];
    }
}
function isFence(line) {
    return /^```[\w-]*$/.test(line) || line === '~~~';
}
/**
 * Splits a line into top-level JSON object candidates and the prose around them, e.g.
 * `Sure! {"t":"intent"}{"t":"scene"}` -> prose "Sure!", two objects.
 * An object still open at the end of the line is returned as `tail` (for brace repair).
 */
export function scanObjects(line) {
    const objects = [];
    let prose = '';
    let depth = 0;
    let start = -1;
    let inStr = false;
    let esc = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (depth === 0) {
            if (ch === '{') {
                depth = 1;
                start = i;
                inStr = false;
            }
            else
                prose += ch;
            continue;
        }
        if (inStr) {
            if (esc)
                esc = false;
            else if (ch === '\\')
                esc = true;
            else if (ch === '"')
                inStr = false;
            continue;
        }
        if (ch === '"')
            inStr = true;
        else if (ch === '{' || ch === '[')
            depth++;
        else if (ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) {
                objects.push(line.slice(start, i + 1));
                start = -1;
            }
        }
    }
    return { objects, prose: prose.trim(), tail: depth > 0 && start >= 0 ? line.slice(start) : '' };
}
/** Close any brackets left open (outside strings), in the right order. */
export function closeBrackets(s) {
    const stack = [];
    let inStr = false;
    let esc = false;
    for (const ch of s) {
        if (inStr) {
            if (esc)
                esc = false;
            else if (ch === '\\')
                esc = true;
            else if (ch === '"')
                inStr = false;
            continue;
        }
        if (ch === '"')
            inStr = true;
        else if (ch === '{')
            stack.push('}');
        else if (ch === '[')
            stack.push(']');
        else if ((ch === '}' || ch === ']') && stack.length)
            stack.pop();
    }
    return (inStr ? s + '"' : s) + stack.reverse().join('');
}
/** JSON.parse with cheap repairs: trailing commas, smart quotes, unclosed brackets. */
export function parseWithRepair(text, allowClose = false) {
    const attempts = [];
    const noTrailing = (s) => s.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
    // smart quotes used as JSON delimiters (next to : , { } [ ]) first, then all of them
    const delimiters = (s) => s.replace(/([:{,[]\s*)[“”„]/g, '$1"').replace(/[“”](\s*[,}\]:])/g, '"$1');
    const straight = (s) => s.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");
    attempts.push(text, noTrailing(text), noTrailing(delimiters(text)), noTrailing(straight(text)));
    if (allowClose) {
        attempts.push(closeBrackets(noTrailing(text)), closeBrackets(noTrailing(delimiters(text))));
    }
    for (let i = 0; i < attempts.length; i++) {
        try {
            return { ok: true, value: JSON.parse(attempts[i]), repaired: i > 0 };
        }
        catch {
            /* next attempt */
        }
    }
    return { ok: false };
}
//# sourceMappingURL=ndjson.js.map