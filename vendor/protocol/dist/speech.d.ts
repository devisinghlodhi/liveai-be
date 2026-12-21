export interface SpeechOptions {
    /** Word or phrase -> how to say it. Matched case-insensitively on word boundaries. */
    pronunciations?: Record<string, string>;
}
/**
 * Text normalization before TTS: strip cue markers, markdown, emoji and URLs, and expand
 * symbols. Acronyms the model wants spelled are written as "D.N.S." in the narration, which
 * every engine reads letter by letter. Numbers are left to the TTS engine.
 */
export declare function toSpeech(input: string, opts?: SpeechOptions): string;
/** Caption text: cue markers and markdown removed, symbols kept. */
export declare function toCaption(input: string): string;
/** Estimated reading/speaking time for captions-only mode (about 3 words per second at 1x). */
export declare function estimateSpeechMs(text: string, speed?: number): number;
/** Rough check for Devanagari so a Hindi-capable voice can be chosen. */
export declare function hasDevanagari(text: string): boolean;
