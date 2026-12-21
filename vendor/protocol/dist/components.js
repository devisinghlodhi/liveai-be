import { z } from 'zod';
/** Hard limits. The backend truncates to these (and logs) instead of rejecting. */
export const LIMITS = {
    outlineMin: 3,
    outlineMax: 7,
    scenesMax: 8,
    bulletsMax: 6,
    diagramNodesMax: 10,
    diagramEdgesMax: 16,
    sequenceActorsMax: 6,
    sequenceMessagesMax: 12,
    codeLinesMax: 40,
    mathStepsMax: 8,
    compareColumnsMin: 2,
    compareColumnsMax: 3,
    comparePointsMax: 6,
    timelineEventsMax: 10,
    chartLabelsMax: 12,
    chartSeriesMax: 3,
    htmlMaxBytes: 20 * 1024,
    textMax: 400,
    narrationWordsSplit: 60,
};
export const SLOTS = ['main', 'left', 'right', 'top', 'bottom', 'aside'];
export const slotSchema = z.enum(SLOTS);
/** An id that cues can target: short, no spaces, no cue syntax characters. */
export const idSchema = z
    .string()
    .min(1)
    .max(48)
    .regex(/^[A-Za-z0-9_.-]+$/, 'ids use letters, digits, _ . - only');
const text = z.string().min(1).max(LIMITS.textMax);
const base = { slot: slotSchema.optional() };
export const titleProps = z.object({ ...base, text, subtitle: text.optional() });
export const bulletsProps = z.object({
    ...base,
    items: z.array(z.object({ id: idSchema, text })).min(1).max(LIMITS.bulletsMax),
});
export const diagramProps = z.object({
    ...base,
    nodes: z
        .array(z.object({
        id: idSchema,
        label: z.string().min(1).max(60),
        icon: z.string().max(40).optional(),
        group: z.string().max(40).optional(),
    }))
        .min(1)
        .max(LIMITS.diagramNodesMax),
    edges: z
        .array(z.object({ from: idSchema, to: idSchema, label: z.string().max(60).optional() }))
        .max(LIMITS.diagramEdgesMax)
        .default([]),
    direction: z.enum(['LR', 'TB']).default('LR'),
});
export const sequenceProps = z.object({
    ...base,
    actors: z.array(idSchema).min(2).max(LIMITS.sequenceActorsMax),
    messages: z
        .array(z.object({ id: idSchema.optional(), from: idSchema, to: idSchema, text: z.string().max(80) }))
        .min(1)
        .max(LIMITS.sequenceMessagesMax),
    /** Display names for actors whose ids were made from names (filled in by the processor). */
    actorLabels: z.record(z.string(), z.string().max(60)).optional(),
});
export const codeProps = z.object({
    ...base,
    lang: z.string().min(1).max(24),
    code: z.string().min(1).refine((c) => c.split('\n').length <= LIMITS.codeLinesMax, {
        message: `code is limited to ${LIMITS.codeLinesMax} lines`,
    }),
    title: z.string().max(80).optional(),
});
export const mathProps = z.object({
    ...base,
    steps: z.array(z.object({ id: idSchema, tex: z.string().min(1).max(300) })).min(1).max(LIMITS.mathStepsMax),
});
export const compareProps = z.object({
    ...base,
    columns: z
        .array(z.object({
        id: idSchema,
        title: z.string().min(1).max(60),
        points: z.array(z.string().min(1).max(160)).max(LIMITS.comparePointsMax),
    }))
        .min(LIMITS.compareColumnsMin)
        .max(LIMITS.compareColumnsMax),
});
export const timelineProps = z.object({
    ...base,
    events: z
        .array(z.object({ id: idSchema, label: z.string().min(1).max(80), when: z.string().min(1).max(40) }))
        .min(1)
        .max(LIMITS.timelineEventsMax),
});
export const chartProps = z.object({
    ...base,
    kind: z.enum(['bar', 'line']),
    labels: z.array(z.string().max(30)).min(1).max(LIMITS.chartLabelsMax),
    series: z
        .array(z.object({ id: idSchema.optional(), name: z.string().max(40), values: z.array(z.number()) }))
        .min(1)
        .max(LIMITS.chartSeriesMax),
    title: z.string().max(80).optional(),
});
export const analogyProps = z.object({ ...base, concept: text, like: text, because: text });
export const noteProps = z.object({
    ...base,
    text,
    tone: z.enum(['info', 'warn', 'tip']).default('info'),
});
export const htmlProps = z.object({
    ...base,
    html: z.string().min(1).refine((h) => new TextEncoder().encode(h).length <= LIMITS.htmlMaxBytes, {
        message: 'html is limited to 20 KB',
    }),
    height: z.number().int().min(60).max(900).optional(),
});
export const iconProps = z.object({ ...base, name: z.string().min(1).max(40), label: z.string().max(60) });
/** A real picture: the teacher names what to show, the server finds a freely licensed one (never a URL). */
export const imageProps = z.object({
    ...base,
    /** The exact thing shown, as the title of its English Wikipedia article ("Taj Mahal", "Western honey bee"): its curated picture is used first. */
    subject: z.string().min(2).max(120).optional(),
    /** What the picture shows, as a short search phrase in English ("Taj Mahal", "honeybee on a flower"): the fallback search. */
    query: z.string().min(2).max(120),
    caption: z.string().min(1).max(160),
    /** A lucide icon shown if no suitable picture is found. */
    icon: z.string().max(40).optional(),
});
export const componentSchemas = {
    title: titleProps,
    bullets: bulletsProps,
    diagram: diagramProps,
    sequence: sequenceProps,
    code: codeProps,
    math: mathProps,
    compare: compareProps,
    timeline: timelineProps,
    chart: chartProps,
    analogy: analogyProps,
    note: noteProps,
    html: htmlProps,
    icon: iconProps,
    image: imageProps,
};
export const COMPONENT_NAMES = Object.keys(componentSchemas);
/** One line descriptions used to generate the prompt's component catalog. */
export const COMPONENT_DOCS = {
    title: 'Big handwritten heading. Use at the start of a scene.',
    bullets: `Up to ${LIMITS.bulletsMax} points, revealed one by one with [[reveal:<itemId>]].`,
    diagram: `Boxes and arrows, auto laid out (never give coordinates). Max ${LIMITS.diagramNodesMax} nodes. Draw nodes with [[draw:<nodeId>]] and edges with [[arrow:<from>><to>]].`,
    sequence: 'Sequence diagram. Messages are drawn on cue with [[draw:<messageId>]] (or messages.N).',
    code: `Code listing (max ${LIMITS.codeLinesMax} lines). Highlight lines with [[lines:3-5]]. Always give "say" so code is never read aloud.`,
    math: 'Step by step derivation in TeX. Reveal steps with [[reveal:<stepId>]]. Always give "say" with the formula in words.',
    compare: '2-3 side by side columns. Highlight a column with [[highlight:<columnId>]].',
    timeline: 'Horizontal timeline, drawn left to right with [[draw:<eventId>]].',
    chart: 'Small bar or line chart of simple data.',
    analogy: 'Callout card: concept, "it is like", because.',
    note: 'Sticky note (tone info, warn or tip).',
    html: 'Escape hatch: a small self-contained HTML snippet styled with Tailwind classes, sandboxed, no scripts loaded from the network. Use only when nothing else fits. Mark cue targets with data-id.',
    icon: 'A single lucide icon with a label.',
    image: 'A real photo of one concrete, recognisable thing (a place, landmark, animal, plant, object, machine, artwork, person). Give "subject": the exact title of its English Wikipedia article ("Steam locomotive", "Western honey bee", "Qutub Minar"), "query": a short English search phrase of 2-4 words naming the same thing, "caption": what the learner should notice, and "icon": a lucide icon used if no picture is found. Never a URL. Not for processes, inside views or ideas (photosynthesis, how the brain works, an algorithm): draw those with a diagram.',
};
/** Ids inside a component's props that cues can target. */
export function targetIdsOf(c, props) {
    switch (c) {
        case 'bullets':
            return (props.items ?? []).map((i) => i.id);
        case 'diagram':
            return (props.nodes ?? []).map((n) => n.id);
        case 'sequence':
            return [...(props.actors ?? []), ...(props.messages ?? []).map((m) => m.id).filter(Boolean)];
        case 'math':
            return (props.steps ?? []).map((s) => s.id);
        case 'compare':
            return (props.columns ?? []).map((c) => c.id);
        case 'timeline':
            return (props.events ?? []).map((e) => e.id);
        case 'chart':
            return (props.series ?? []).map((s) => s.id).filter(Boolean);
        default:
            return [];
    }
}
//# sourceMappingURL=components.js.map