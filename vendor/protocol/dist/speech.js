import { CUE_RE } from './cues.js';
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const SYMBOLS = [
    [/<->|↔/g, ' to and from '],
    [/->|→|⟶/g, ' to '],
    [/=>|⇒/g, ' gives '],
    [/<-|←/g, ' from '],
    [/>=|≥/g, ' greater than or equal to '],
    [/<=|≤/g, ' less than or equal to '],
    [/!==?|≠/g, ' not equal to '],
    [/===?/g, ' equals '],
    [/\s=\s/g, ' equals '],
    [/≈/g, ' approximately '],
    [/±/g, ' plus or minus '],
    [/×/g, ' times '],
    [/÷/g, ' divided by '],
    [/√\s*/g, ' square root of '],
    [/π/g, ' pi '],
    [/∞/g, ' infinity '],
    [/\s&\s/g, ' and '],
    [/(\d)\s*%/g, '$1 percent'],
    [/\s\+\s/g, ' plus '],
    [/(\d)\s*-\s*(\d)/g, '$1 minus $2'],
    [/\s\*\s/g, ' times '],
    [/\s\/\s/g, ' divided by '],
    [/\s<\s/g, ' less than '],
    [/\s>\s/g, ' greater than '],
];
const POWERS = [
    [/([A-Za-z0-9)])\s*(?:\^\s*2|²)/g, '$1 squared'],
    [/([A-Za-z0-9)])\s*(?:\^\s*3|³)/g, '$1 cubed'],
    [/([A-Za-z0-9)])\s*\^\s*\{?([A-Za-z0-9]+)\}?/g, '$1 to the power of $2'],
];
function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/**
 * Text normalization before TTS: strip cue markers, markdown, emoji and URLs, and expand
 * symbols. Acronyms the model wants spelled are written as "D.N.S." in the narration, which
 * every engine reads letter by letter. Numbers are left to the TTS engine.
 */
export function toSpeech(input, opts = {}) {
    let t = input.replace(CUE_RE, ' ');
    t = t.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1'); // markdown links -> their text
    t = t.replace(URL_RE, ' ');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    t = t.replace(/`([^`]*)`/g, '$1');
    t = t.replace(/(\*\*|__|\*|~~)(.+?)\1/g, '$2');
    t = t.replace(/^\s{0,3}(#{1,6}|>|[-*+]\s)\s*/gm, '');
    t = t.replace(EMOJI_RE, '');
    for (const [re, s] of POWERS)
        t = t.replace(re, s);
    for (const [re, s] of SYMBOLS)
        t = t.replace(re, s);
    if (opts.pronunciations) {
        for (const [word, say] of Object.entries(opts.pronunciations)) {
            if (!word.trim())
                continue;
            t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, 'giu'), say);
        }
    }
    return t.replace(/[*_#`|]/g, ' ').replace(/\s+/g, ' ').trim();
}
/** Caption text: cue markers and markdown removed, symbols kept. */
export function toCaption(input) {
    return input
        .replace(CUE_RE, ' ')
        .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
        .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
        .replace(/\s+/g, ' ')
        .trim();
}
/** Estimated reading/speaking time for captions-only mode (about 3 words per second at 1x). */
export function estimateSpeechMs(text, speed = 1) {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return Math.max(800, Math.round(((words / 2.8) * 1000) / speed));
}
/** Rough check for Devanagari so a Hindi-capable voice can be chosen. */
export function hasDevanagari(text) {
    return /[ऀ-ॿ]/.test(text);
}
//# sourceMappingURL=speech.js.map