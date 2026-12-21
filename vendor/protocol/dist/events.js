import { z } from 'zod';
import { idSchema, LIMITS } from './components.js';
export const PROTOCOL_VERSION = 1;
export const INTENT_KINDS = ['lesson', 'aside', 'redirect', 'control', 'chat'];
export const LAYOUTS = ['board', 'cards', 'split', 'code', 'full'];
export const LEVELS = ['beginner', 'intermediate', 'expert'];
export const positionRef = z.object({ scene: z.string(), step: z.string() });
/* ---------------- bodies written by the LLM (no envelope) ---------------- */
export const intentBody = z.object({
    t: z.literal('intent'),
    kind: z.enum(INTENT_KINDS),
    topic: z.string().max(200).default(''),
});
export const lessonStartBody = z.object({
    t: z.literal('lesson_start'),
    title: z.string().min(1).max(120),
    level: z.enum(LEVELS).default('intermediate'),
    outline: z.array(z.string().min(1).max(120)).min(1).max(LIMITS.outlineMax),
    language: z.string().min(2).max(10).default('en'),
});
export const sceneBody = z.object({
    t: z.literal('scene'),
    id: idSchema,
    layout: z.enum(LAYOUTS).default('board'),
    title: z.string().max(120).optional(),
    clear: z.boolean().optional(),
});
/** Generic step: the component's props are validated separately (see validateComponent). */
export const stepBody = z.object({
    t: z.literal('step'),
    id: idSchema,
    scene: idSchema,
    c: z.string().min(1),
    props: z.record(z.string(), z.unknown()).default({}),
    narration: z.string().max(2000).default(''),
    say: z.string().max(2000).optional(),
    hold: z.number().int().min(0).max(15000).optional(),
});
export const CUE_ACTIONS = [
    'draw',
    'reveal',
    'highlight',
    'circle',
    'underline',
    'arrow',
    'point',
    'zoom',
    'dim',
    'lines',
    'erase',
    'pause',
];
export const cueBody = z.object({
    t: z.literal('cue'),
    target: z.string().max(100).default(''),
    action: z.enum(CUE_ACTIONS),
    args: z.string().max(100).optional(),
});
export const checkBody = z.object({
    t: z.literal('check'),
    id: idSchema.optional(),
    question: z.string().min(1).max(300),
    options: z.array(z.string().min(1).max(120)).max(5).optional(),
    answer: z.string().min(1).max(200),
    explain: z.string().max(500).default(''),
});
export const asideStartBody = z.object({
    t: z.literal('aside_start'),
    id: idSchema.optional(),
    reason: z.string().max(300).default(''),
    returnTo: positionRef.optional(),
});
export const asideEndBody = z.object({
    t: z.literal('aside_end'),
    id: idSchema.optional(),
    reason: z.string().max(300).optional(),
    returnTo: positionRef.optional(),
});
export const lessonEndBody = z.object({
    t: z.literal('lesson_end'),
    summary: z.array(z.string().min(1).max(200)).max(8).default([]),
    next: z.array(z.string().min(1).max(120)).max(5).optional(),
});
export const errorBody = z.object({
    t: z.literal('error'),
    code: z.string(),
    message: z.string(),
});
/**
 * Backend only (redirect): main-branch scenes from `fromScene` onward that were written
 * before this event are superseded by what follows. Played scenes before it are kept.
 */
export const reviseBody = z.object({
    t: z.literal('revise'),
    fromScene: z.string(),
    reason: z.string().max(300).default(''),
});
/** Every event type the LLM may write. `error` is backend only. */
export const llmEventSchemas = {
    intent: intentBody,
    lesson_start: lessonStartBody,
    scene: sceneBody,
    step: stepBody,
    cue: cueBody,
    check: checkBody,
    aside_start: asideStartBody,
    aside_end: asideEndBody,
    lesson_end: lessonEndBody,
};
export const LLM_EVENT_TYPES = Object.keys(llmEventSchemas);
export const bodySchema = z.discriminatedUnion('t', [
    intentBody,
    lessonStartBody,
    sceneBody,
    stepBody,
    cueBody,
    checkBody,
    asideStartBody,
    asideEndBody,
    lessonEndBody,
    errorBody,
    reviseBody,
]);
/* ---------------- envelope ---------------- */
export const envelopeSchema = z.object({
    v: z.literal(PROTOCOL_VERSION),
    seq: z.number().int().min(0),
    lessonId: z.string().min(1),
    /** 'main' or the id of the aside branch this event belongs to. */
    branch: z.string().default('main'),
});
export const wireEventSchema = z.intersection(envelopeSchema, bodySchema);
/** Light validation for events coming off the wire or out of storage. */
export function parseWireEvent(input) {
    const r = wireEventSchema.safeParse(input);
    return r.success ? r.data : null;
}
//# sourceMappingURL=events.js.map