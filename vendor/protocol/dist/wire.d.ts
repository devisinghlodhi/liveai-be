import { z } from 'zod';
export declare const playerPosition: z.ZodObject<{
    lessonId: z.ZodString;
    scene: z.ZodOptional<z.ZodString>;
    step: z.ZodOptional<z.ZodString>;
    chunk: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export type PlayerPosition = z.infer<typeof playerPosition>;
export declare const sessionJoin: z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    lessonId: z.ZodOptional<z.ZodString>;
    lastSeq: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export declare const askPayload: z.ZodObject<{
    text: z.ZodString;
    mode: z.ZodEnum<{
        new: "new";
        followup: "followup";
    }>;
    position: z.ZodOptional<z.ZodObject<{
        lessonId: z.ZodString;
        scene: z.ZodOptional<z.ZodString>;
        step: z.ZodOptional<z.ZodString>;
        chunk: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>>;
    requestId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const interruptPayload: z.ZodObject<{
    position: z.ZodOptional<z.ZodObject<{
        lessonId: z.ZodString;
        scene: z.ZodOptional<z.ZodString>;
        step: z.ZodOptional<z.ZodString>;
        chunk: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const cancelPayload: z.ZodObject<{
    lessonId: z.ZodString;
}, z.core.$strip>;
export declare const checkAnswerPayload: z.ZodObject<{
    lessonId: z.ZodString;
    checkId: z.ZodString;
    answer: z.ZodString;
}, z.core.$strip>;
export declare const continuePayload: z.ZodObject<{
    lessonId: z.ZodString;
}, z.core.$strip>;
export type SessionJoin = z.infer<typeof sessionJoin>;
export type AskPayload = z.infer<typeof askPayload>;
export type InterruptPayload = z.infer<typeof interruptPayload>;
export type CancelPayload = z.infer<typeof cancelPayload>;
export type CheckAnswerPayload = z.infer<typeof checkAnswerPayload>;
export type ContinuePayload = z.infer<typeof continuePayload>;
export declare const GEN_STATES: readonly ["thinking", "streaming", "done", "error", "cancelled"];
export type GenState = (typeof GEN_STATES)[number];
export interface GenStatus {
    state: GenState;
    lessonId?: string;
    requestId?: string;
    provider: string;
    model?: string;
    ttftMs?: number;
    totalMs?: number;
    /** For new topics asked mid-lesson: the lesson that was saved as paused. */
    pausedLessonId?: string;
    intent?: string;
}
export interface SessionJoined {
    sessionId: string;
    lessonId: string | null;
    generating: boolean;
}
export declare const ERROR_ACTIONS: readonly ["switch_provider", "retry", "continue"];
export interface ServerError {
    code: string;
    message: string;
    retryable: boolean;
    action?: (typeof ERROR_ACTIONS)[number];
    lessonId?: string;
}
export interface CheckResult {
    checkId: string;
    correct: boolean;
    explain: string;
}
export declare const WS: {
    readonly namespace: "/tutor";
    readonly join: "session.join";
    readonly joined: "session.joined";
    readonly ask: "ask";
    readonly interrupt: "interrupt";
    readonly cancel: "cancel";
    readonly checkAnswer: "check.answer";
    readonly checkResult: "check.result";
    readonly continue: "lesson.continue";
    readonly event: "lesson.event";
    readonly status: "gen.status";
    readonly error: "error";
    readonly takenOver: "session.taken_over";
};
/** `default` is the free teacher: it uses the server's own key, and people cannot choose its model. */
export declare const LLM_PROVIDERS: readonly ["default", "claude-agent-sdk", "anthropic-api", "openai-compatible", "gemini", "mock"];
/**
 * API keys the user can save from Settings. Stored encrypted in the database, never sent back to the browser
 * (the API only says whether one is set and its last four characters). A key in liveai-be/.env is the fallback.
 */
export declare const API_KEY_IDS: readonly ["anthropic", "openai-compatible", "gemini", "openai", "elevenlabs"];
export type ApiKeyId = (typeof API_KEY_IDS)[number];
export interface ApiKeyStatus {
    id: ApiKeyId;
    /** where the key in use comes from */
    source: 'settings' | 'env' | null;
    /** last four characters of the key in use */
    last4?: string;
    updatedAt?: string;
}
export declare const apiKeyBody: z.ZodObject<{
    value: z.ZodString;
}, z.core.$strip>;
export declare const TTS_PROVIDERS: readonly ["browser", "kokoro", "openai", "elevenlabs"];
export declare const STT_PROVIDERS: readonly ["webspeech", "whisper", "none"];
export type LlmProviderId = (typeof LLM_PROVIDERS)[number];
export type TtsProviderId = (typeof TTS_PROVIDERS)[number];
/**
 * Teaching languages offered in the UI. English is the default.
 * `speech` is the voice language for text without Devanagari (Devanagari is always read by a Hindi voice).
 * Hinglish board text is romanized Hindi: "hi-Latn" asks the player for an Indian-English voice, else the Hindi
 * voice (which reads Latin script with an Indian accent), and only then any English voice.
 */
/** Playback speed range (the player menu offers 0.5× to 2× in 0.25 steps). */
export declare const SPEED_MIN = 0.5;
export declare const SPEED_MAX = 2;
export declare const TEACHING_LANGUAGES: readonly [{
    readonly code: "en-IN";
    readonly short: "EN";
    readonly label: "English";
    readonly native: "English";
    readonly promptName: "English";
    readonly family: "en";
    readonly speech: "en-IN";
}, {
    readonly code: "hi-IN";
    readonly short: "हिं";
    readonly label: "Hindi";
    readonly native: "हिन्दी";
    readonly promptName: "Hindi";
    readonly family: "hi";
    readonly speech: "hi-IN";
}, {
    readonly code: "hi-Latn";
    readonly short: "Hinglish";
    readonly label: "Hinglish";
    readonly native: "Hinglish";
    readonly promptName: "Hinglish";
    readonly family: "hinglish";
    readonly speech: "hi-Latn";
}];
export type TeachingLanguage = (typeof TEACHING_LANGUAGES)[number];
export type LanguageFamily = TeachingLanguage['family'];
/** The teaching language for a stored code ("hi", "hi-IN", "hi-Latn", "hinglish", "en-US" ...). Unknown codes count as English. */
export declare function teachingLanguage(code: string | null | undefined): TeachingLanguage;
/** "en" | "hi" | "hinglish" for a stored language code. */
export declare function languageFamily(code: string | null | undefined): LanguageFamily;
export declare const settingsSchema: z.ZodObject<{
    llmProvider: z.ZodEnum<{
        default: "default";
        "claude-agent-sdk": "claude-agent-sdk";
        "anthropic-api": "anthropic-api";
        "openai-compatible": "openai-compatible";
        gemini: "gemini";
        mock: "mock";
    }>;
    lessonModel: z.ZodString;
    quickModel: z.ZodString;
    openaiBaseUrl: z.ZodString;
    openaiModel: z.ZodString;
    geminiModel: z.ZodString;
    ttsProvider: z.ZodEnum<{
        openai: "openai";
        elevenlabs: "elevenlabs";
        browser: "browser";
        kokoro: "kokoro";
    }>;
    voice: z.ZodString;
    hindiVoice: z.ZodString;
    speed: z.ZodNumber;
    language: z.ZodString;
    uiLanguage: z.ZodEnum<{
        en: "en";
        hi: "hi";
    }>;
    level: z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>;
    sttProvider: z.ZodEnum<{
        webspeech: "webspeech";
        whisper: "whisper";
        none: "none";
    }>;
    theme: z.ZodEnum<{
        chalkboard: "chalkboard";
        whiteboard: "whiteboard";
    }>;
    captions: z.ZodBoolean;
    keepPlayingWhenHidden: z.ZodBoolean;
    prefetchNextClass: z.ZodBoolean;
    pronunciations: z.ZodRecord<z.ZodString, z.ZodString>;
    mockDelayMs: z.ZodNumber;
}, z.core.$strip>;
export type Settings = z.infer<typeof settingsSchema>;
export declare const settingsPatchSchema: z.ZodObject<{
    llmProvider: z.ZodOptional<z.ZodEnum<{
        default: "default";
        "claude-agent-sdk": "claude-agent-sdk";
        "anthropic-api": "anthropic-api";
        "openai-compatible": "openai-compatible";
        gemini: "gemini";
        mock: "mock";
    }>>;
    lessonModel: z.ZodOptional<z.ZodString>;
    quickModel: z.ZodOptional<z.ZodString>;
    openaiBaseUrl: z.ZodOptional<z.ZodString>;
    openaiModel: z.ZodOptional<z.ZodString>;
    geminiModel: z.ZodOptional<z.ZodString>;
    ttsProvider: z.ZodOptional<z.ZodEnum<{
        openai: "openai";
        elevenlabs: "elevenlabs";
        browser: "browser";
        kokoro: "kokoro";
    }>>;
    voice: z.ZodOptional<z.ZodString>;
    hindiVoice: z.ZodOptional<z.ZodString>;
    speed: z.ZodOptional<z.ZodNumber>;
    language: z.ZodOptional<z.ZodString>;
    uiLanguage: z.ZodOptional<z.ZodEnum<{
        en: "en";
        hi: "hi";
    }>>;
    level: z.ZodOptional<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    sttProvider: z.ZodOptional<z.ZodEnum<{
        webspeech: "webspeech";
        whisper: "whisper";
        none: "none";
    }>>;
    theme: z.ZodOptional<z.ZodEnum<{
        chalkboard: "chalkboard";
        whiteboard: "whiteboard";
    }>>;
    captions: z.ZodOptional<z.ZodBoolean>;
    keepPlayingWhenHidden: z.ZodOptional<z.ZodBoolean>;
    prefetchNextClass: z.ZodOptional<z.ZodBoolean>;
    pronunciations: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    mockDelayMs: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;
export declare const DEFAULT_SETTINGS: Settings;
export interface LessonSummary {
    id: string;
    title: string;
    status: 'generating' | 'complete' | 'incomplete' | 'paused';
    provider: string;
    model: string | null;
    language: string;
    createdAt: string;
    durationMs: number | null;
    lastPosition: {
        scene?: string;
        step?: string;
        chunk?: number;
    } | null;
    questionCount?: number;
}
export interface ProviderHealth {
    id: string;
    ok: boolean;
    configured: boolean;
    detail?: string;
}
export declare const ttsRequest: z.ZodObject<{
    text: z.ZodString;
    voice: z.ZodOptional<z.ZodString>;
    speed: z.ZodOptional<z.ZodNumber>;
    lang: z.ZodOptional<z.ZodString>;
    provider: z.ZodOptional<z.ZodEnum<{
        openai: "openai";
        elevenlabs: "elevenlabs";
        browser: "browser";
        kokoro: "kokoro";
    }>>;
}, z.core.$strip>;
export type TtsRequest = z.infer<typeof ttsRequest>;
export declare const CONTROL_COMMANDS: readonly ["repeat", "back", "next", "slower", "faster", "pause", "continue", "stop"];
export type ControlCommand = (typeof CONTROL_COMMANDS)[number];
/** Local regex intent routing for control commands (no LLM call). */
export declare function matchControlCommand(transcript: string): ControlCommand | null;
export declare const ACK_PHRASES: readonly ["Good question.", "Let me show you.", "Ah, I see what you mean.", "Great, let me explain.", "Sure, one moment.", "Hmm, let's look at that.", "That's a smart thing to ask.", "Okay, let me draw that out."];
