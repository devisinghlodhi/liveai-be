import { z } from 'zod';
import { LEVELS } from './events.js';
/* ------------------------------------------------------------ positions */
export const playerPosition = z.object({
    lessonId: z.string(),
    scene: z.string().optional(),
    step: z.string().optional(),
    chunk: z.number().int().min(0).optional(),
});
/* ------------------------------------------------------- client -> server */
export const sessionJoin = z.object({
    sessionId: z.string().max(64).optional(),
    lessonId: z.string().optional(),
    lastSeq: z.number().int().min(-1).optional(),
});
export const askPayload = z.object({
    text: z.string().trim().min(1).max(2000),
    mode: z.enum(['new', 'followup']),
    position: playerPosition.optional(),
    /** Client side request id, echoed in gen.status. */
    requestId: z.string().max(64).optional(),
});
export const interruptPayload = z.object({ position: playerPosition.optional() });
export const cancelPayload = z.object({ lessonId: z.string() });
export const checkAnswerPayload = z.object({ lessonId: z.string(), checkId: z.string(), answer: z.string().max(500) });
export const continuePayload = z.object({ lessonId: z.string() });
/* ------------------------------------------------------- server -> client */
export const GEN_STATES = ['thinking', 'streaming', 'done', 'error', 'cancelled'];
export const ERROR_ACTIONS = ['switch_provider', 'retry', 'continue'];
export const WS = {
    namespace: '/tutor',
    join: 'session.join',
    joined: 'session.joined',
    ask: 'ask',
    interrupt: 'interrupt',
    cancel: 'cancel',
    checkAnswer: 'check.answer',
    checkResult: 'check.result',
    continue: 'lesson.continue',
    event: 'lesson.event',
    status: 'gen.status',
    error: 'error',
    takenOver: 'session.taken_over',
};
/* -------------------------------------------------------------- settings */
/** `default` is the free teacher: it uses the server's own key, and people cannot choose its model. */
export const LLM_PROVIDERS = ['default', 'claude-agent-sdk', 'anthropic-api', 'openai-compatible', 'gemini', 'mock'];
/**
 * API keys the user can save from Settings. Stored encrypted in the database, never sent back to the browser
 * (the API only says whether one is set and its last four characters). A key in liveai-be/.env is the fallback.
 */
export const API_KEY_IDS = ['anthropic', 'openai-compatible', 'gemini', 'openai', 'elevenlabs'];
export const apiKeyBody = z.object({ value: z.string().trim().min(8).max(500).regex(/^\S+$/, 'no spaces') });
export const TTS_PROVIDERS = ['browser', 'kokoro', 'openai', 'elevenlabs'];
export const STT_PROVIDERS = ['webspeech', 'whisper', 'none'];
/**
 * Teaching languages offered in the UI. English is the default.
 * `speech` is the voice language for text without Devanagari (Devanagari is always read by a Hindi voice).
 * Hinglish board text is romanized Hindi: "hi-Latn" asks the player for an Indian-English voice, else the Hindi
 * voice (which reads Latin script with an Indian accent), and only then any English voice.
 */
/** Playback speed range (the player menu offers 0.5× to 2× in 0.25 steps). */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
export const TEACHING_LANGUAGES = [
    { code: 'en-IN', short: 'EN', label: 'English', native: 'English', promptName: 'English', family: 'en', speech: 'en-IN' },
    { code: 'hi-IN', short: 'हिं', label: 'Hindi', native: 'हिन्दी', promptName: 'Hindi', family: 'hi', speech: 'hi-IN' },
    { code: 'hi-Latn', short: 'Hinglish', label: 'Hinglish', native: 'Hinglish', promptName: 'Hinglish', family: 'hinglish', speech: 'hi-Latn' },
];
/** The teaching language for a stored code ("hi", "hi-IN", "hi-Latn", "hinglish", "en-US" ...). Unknown codes count as English. */
export function teachingLanguage(code) {
    const c = code?.toLowerCase() ?? '';
    if (c.startsWith('hi-latn') || c.startsWith('hinglish'))
        return TEACHING_LANGUAGES[2];
    return c.startsWith('hi') ? TEACHING_LANGUAGES[1] : TEACHING_LANGUAGES[0];
}
/** "en" | "hi" | "hinglish" for a stored language code. */
export function languageFamily(code) {
    return teachingLanguage(code).family;
}
export const settingsSchema = z.object({
    llmProvider: z.enum(LLM_PROVIDERS),
    lessonModel: z.string().max(100),
    quickModel: z.string().max(100),
    openaiBaseUrl: z.string().max(300),
    openaiModel: z.string().max(100),
    geminiModel: z.string().max(100),
    ttsProvider: z.enum(TTS_PROVIDERS),
    voice: z.string().max(100),
    hindiVoice: z.string().max(100),
    speed: z.number().min(SPEED_MIN).max(SPEED_MAX),
    /** Teaching language: what the AI writes and says (courses, classes, the board). */
    language: z.string().min(2).max(10),
    /** App language: menus, buttons and messages of the web app. Independent of the teaching language. */
    uiLanguage: z.enum(['en', 'hi']),
    level: z.enum(LEVELS),
    sttProvider: z.enum(STT_PROVIDERS),
    theme: z.enum(['chalkboard', 'whiteboard']),
    captions: z.boolean(),
    keepPlayingWhenHidden: z.boolean(),
    /** Courses: generate the next class in the background while the current one plays. */
    prefetchNextClass: z.boolean(),
    pronunciations: z.record(z.string().max(60), z.string().max(120)),
    mockDelayMs: z.number().int().min(0).max(5000),
});
export const settingsPatchSchema = settingsSchema.partial();
export const DEFAULT_SETTINGS = {
    llmProvider: 'mock',
    lessonModel: 'claude-sonnet-5-5',
    quickModel: 'claude-haiku-5-5',
    openaiBaseUrl: 'http://127.0.0.1:11434/v1',
    openaiModel: 'llama3.1',
    geminiModel: 'gemini-3.8-flash',
    ttsProvider: 'browser',
    voice: 'af_heart',
    hindiVoice: 'hf_alpha',
    speed: 1,
    language: 'en-IN',
    uiLanguage: 'en',
    level: 'beginner',
    sttProvider: 'webspeech',
    theme: 'chalkboard',
    captions: false,
    keepPlayingWhenHidden: false,
    prefetchNextClass: true,
    pronunciations: {},
    mockDelayMs: 250,
};
export const ttsRequest = z.object({
    text: z.string().trim().min(1).max(1500),
    voice: z.string().max(100).optional(),
    speed: z.number().min(0.5).max(2).optional(),
    lang: z.string().max(10).optional(),
    provider: z.enum(TTS_PROVIDERS).optional(),
});
/* ------------------------------------------------- local control commands */
export const CONTROL_COMMANDS = ['repeat', 'back', 'next', 'slower', 'faster', 'pause', 'continue', 'stop'];
const CONTROL_PATTERNS = [
    ['repeat', /^(please )?(repeat( that)?|say (that|it) again|again|one more time|come again|dobara( bolo)?|phir se( bolo)?)$/],
    ['back', /^(please )?(go back|back|previous( step)?|last step|peeche( jao)?)$/],
    ['next', /^(please )?(skip( (it|this|ahead))?|next( step)?|move on|go on to the next|aage( badho)?)$/],
    ['slower', /^(please )?(slow( it)? down|slower|(speak|talk|go) slower|dheere( bolo)?)$/],
    ['faster', /^(please )?(speed( it)? up|faster|(speak|talk|go) faster|jaldi( bolo)?)$/],
    ['pause', /^(please )?(pause|hold on|wait|one (sec|second|minute)|ruko)$/],
    ['continue', /^(please )?(continue|resume|go on|go ahead|carry on|keep going|yes( please)?|ok(ay)?|sure|chalo|haan)$/],
    ['stop', /^(please )?(stop|stop (it|the lesson|talking)|that'?s enough|end( the)? lesson|bas)$/],
];
/** Local regex intent routing for control commands (no LLM call). */
export function matchControlCommand(transcript) {
    const t = transcript
        .toLowerCase()
        .replace(/[.,!?।]+/g, ' ')
        .replace(/\b(teacher|sir|ma'?am|miss|hey|um+|uh+)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!t || t.split(' ').length > 6)
        return null;
    for (const [cmd, re] of CONTROL_PATTERNS)
        if (re.test(t))
            return cmd;
    return null;
}
export const ACK_PHRASES = [
    'Good question.',
    'Let me show you.',
    'Ah, I see what you mean.',
    'Great, let me explain.',
    'Sure, one moment.',
    "Hmm, let's look at that.",
    "That's a smart thing to ask.",
    'Okay, let me draw that out.',
];
//# sourceMappingURL=wire.js.map