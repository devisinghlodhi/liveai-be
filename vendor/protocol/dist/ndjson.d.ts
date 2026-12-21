/** Buffers raw text deltas and yields complete, non-empty lines. Code fences are skipped. */
export declare class LineSplitter {
    private buf;
    push(delta: string): string[];
    flush(): string[];
}
/**
 * Splits a line into top-level JSON object candidates and the prose around them, e.g.
 * `Sure! {"t":"intent"}{"t":"scene"}` -> prose "Sure!", two objects.
 * An object still open at the end of the line is returned as `tail` (for brace repair).
 */
export declare function scanObjects(line: string): {
    objects: string[];
    prose: string;
    tail: string;
};
/** Close any brackets left open (outside strings), in the right order. */
export declare function closeBrackets(s: string): string;
export type ParseOutcome = {
    ok: true;
    value: unknown;
    repaired: boolean;
} | {
    ok: false;
};
/** JSON.parse with cheap repairs: trailing commas, smart quotes, unclosed brackets. */
export declare function parseWithRepair(text: string, allowClose?: boolean): ParseOutcome;
