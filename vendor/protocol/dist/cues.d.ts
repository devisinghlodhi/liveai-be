import { type CueAction } from './events.js';
export interface Cue {
    action: CueAction;
    /** Main target id ('' when the cue has none, e.g. pause). For arrows it is "from>to". */
    target: string;
    from?: string;
    to?: string;
    /** For `lines`: inclusive 1-based range. */
    lines?: [number, number];
    /** For `pause`: milliseconds. */
    ms?: number;
    raw: string;
}
export interface Chunk {
    /** Cues fired before this chunk's text is spoken. */
    cues: Cue[];
    /** Display text (cue markers removed). May be empty for a trailing cue-only chunk. */
    text: string;
}
export declare const CUE_RE: RegExp;
/** Parse one cue from its parts. Returns null for unknown actions or unusable args. */
export declare function parseCue(actionRaw: string, argRaw?: string, raw?: string): Cue | null;
export declare function stripCues(text: string): string;
export declare function countWords(text: string): number;
/** Split text at sentence boundaries into pieces of roughly at most maxWords words. */
export declare function splitSentences(text: string, maxWords: number): string[];
export interface ChunkOptions {
    /** Chunks with fewer words are merged into the next chunk (default 3). */
    minWords?: number;
    /** Longer chunks are split at sentence boundaries (default 35). */
    maxWords?: number;
}
export interface ChunkResult {
    chunks: Chunk[];
    /** Cue markers that could not be parsed (unknown action, bad args). */
    dropped: string[];
}
/**
 * Split narration at cue markers. `[text, cue, text, cue, text]` becomes
 * `[{cues:[], text}, {cues:[cue], text}, {cues:[cue], text}]`: playing chunk i means
 * "fire its cues, then speak its text", so each cue fires when the text before it ends.
 */
export declare function chunkNarration(narration: string, opts?: ChunkOptions): ChunkResult;
