import { z } from 'zod';
import { type ComponentName } from './components.js';
export declare const PROTOCOL_VERSION: 1;
export declare const INTENT_KINDS: readonly ["lesson", "aside", "redirect", "control", "chat"];
export declare const LAYOUTS: readonly ["board", "cards", "split", "code", "full"];
export declare const LEVELS: readonly ["beginner", "intermediate", "expert"];
export type Level = (typeof LEVELS)[number];
export type Layout = (typeof LAYOUTS)[number];
export type IntentKind = (typeof INTENT_KINDS)[number];
export declare const positionRef: z.ZodObject<{
    scene: z.ZodString;
    step: z.ZodString;
}, z.core.$strip>;
export declare const intentBody: z.ZodObject<{
    t: z.ZodLiteral<"intent">;
    kind: z.ZodEnum<{
        aside: "aside";
        lesson: "lesson";
        redirect: "redirect";
        control: "control";
        chat: "chat";
    }>;
    topic: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export declare const lessonStartBody: z.ZodObject<{
    t: z.ZodLiteral<"lesson_start">;
    title: z.ZodString;
    level: z.ZodDefault<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    outline: z.ZodArray<z.ZodString>;
    language: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export declare const sceneBody: z.ZodObject<{
    t: z.ZodLiteral<"scene">;
    id: z.ZodString;
    layout: z.ZodDefault<z.ZodEnum<{
        code: "code";
        board: "board";
        cards: "cards";
        split: "split";
        full: "full";
    }>>;
    title: z.ZodOptional<z.ZodString>;
    clear: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
/** Generic step: the component's props are validated separately (see validateComponent). */
export declare const stepBody: z.ZodObject<{
    t: z.ZodLiteral<"step">;
    id: z.ZodString;
    scene: z.ZodString;
    c: z.ZodString;
    props: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    narration: z.ZodDefault<z.ZodString>;
    say: z.ZodOptional<z.ZodString>;
    hold: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export declare const CUE_ACTIONS: readonly ["draw", "reveal", "highlight", "circle", "underline", "arrow", "point", "zoom", "dim", "lines", "erase", "pause"];
export type CueAction = (typeof CUE_ACTIONS)[number];
export declare const cueBody: z.ZodObject<{
    t: z.ZodLiteral<"cue">;
    target: z.ZodDefault<z.ZodString>;
    action: z.ZodEnum<{
        draw: "draw";
        reveal: "reveal";
        highlight: "highlight";
        circle: "circle";
        underline: "underline";
        arrow: "arrow";
        point: "point";
        zoom: "zoom";
        dim: "dim";
        lines: "lines";
        erase: "erase";
        pause: "pause";
    }>;
    args: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const checkBody: z.ZodObject<{
    t: z.ZodLiteral<"check">;
    id: z.ZodOptional<z.ZodString>;
    question: z.ZodString;
    options: z.ZodOptional<z.ZodArray<z.ZodString>>;
    answer: z.ZodString;
    explain: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export declare const asideStartBody: z.ZodObject<{
    t: z.ZodLiteral<"aside_start">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodDefault<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const asideEndBody: z.ZodObject<{
    t: z.ZodLiteral<"aside_end">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodOptional<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const lessonEndBody: z.ZodObject<{
    t: z.ZodLiteral<"lesson_end">;
    summary: z.ZodDefault<z.ZodArray<z.ZodString>>;
    next: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strip>;
export declare const errorBody: z.ZodObject<{
    t: z.ZodLiteral<"error">;
    code: z.ZodString;
    message: z.ZodString;
}, z.core.$strip>;
/**
 * Backend only (redirect): main-branch scenes from `fromScene` onward that were written
 * before this event are superseded by what follows. Played scenes before it are kept.
 */
export declare const reviseBody: z.ZodObject<{
    t: z.ZodLiteral<"revise">;
    fromScene: z.ZodString;
    reason: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
/** Every event type the LLM may write. `error` is backend only. */
export declare const llmEventSchemas: {
    readonly intent: z.ZodObject<{
        t: z.ZodLiteral<"intent">;
        kind: z.ZodEnum<{
            aside: "aside";
            lesson: "lesson";
            redirect: "redirect";
            control: "control";
            chat: "chat";
        }>;
        topic: z.ZodDefault<z.ZodString>;
    }, z.core.$strip>;
    readonly lesson_start: z.ZodObject<{
        t: z.ZodLiteral<"lesson_start">;
        title: z.ZodString;
        level: z.ZodDefault<z.ZodEnum<{
            beginner: "beginner";
            intermediate: "intermediate";
            expert: "expert";
        }>>;
        outline: z.ZodArray<z.ZodString>;
        language: z.ZodDefault<z.ZodString>;
    }, z.core.$strip>;
    readonly scene: z.ZodObject<{
        t: z.ZodLiteral<"scene">;
        id: z.ZodString;
        layout: z.ZodDefault<z.ZodEnum<{
            code: "code";
            board: "board";
            cards: "cards";
            split: "split";
            full: "full";
        }>>;
        title: z.ZodOptional<z.ZodString>;
        clear: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strip>;
    readonly step: z.ZodObject<{
        t: z.ZodLiteral<"step">;
        id: z.ZodString;
        scene: z.ZodString;
        c: z.ZodString;
        props: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        narration: z.ZodDefault<z.ZodString>;
        say: z.ZodOptional<z.ZodString>;
        hold: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>;
    readonly cue: z.ZodObject<{
        t: z.ZodLiteral<"cue">;
        target: z.ZodDefault<z.ZodString>;
        action: z.ZodEnum<{
            draw: "draw";
            reveal: "reveal";
            highlight: "highlight";
            circle: "circle";
            underline: "underline";
            arrow: "arrow";
            point: "point";
            zoom: "zoom";
            dim: "dim";
            lines: "lines";
            erase: "erase";
            pause: "pause";
        }>;
        args: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>;
    readonly check: z.ZodObject<{
        t: z.ZodLiteral<"check">;
        id: z.ZodOptional<z.ZodString>;
        question: z.ZodString;
        options: z.ZodOptional<z.ZodArray<z.ZodString>>;
        answer: z.ZodString;
        explain: z.ZodDefault<z.ZodString>;
    }, z.core.$strip>;
    readonly aside_start: z.ZodObject<{
        t: z.ZodLiteral<"aside_start">;
        id: z.ZodOptional<z.ZodString>;
        reason: z.ZodDefault<z.ZodString>;
        returnTo: z.ZodOptional<z.ZodObject<{
            scene: z.ZodString;
            step: z.ZodString;
        }, z.core.$strip>>;
    }, z.core.$strip>;
    readonly aside_end: z.ZodObject<{
        t: z.ZodLiteral<"aside_end">;
        id: z.ZodOptional<z.ZodString>;
        reason: z.ZodOptional<z.ZodString>;
        returnTo: z.ZodOptional<z.ZodObject<{
            scene: z.ZodString;
            step: z.ZodString;
        }, z.core.$strip>>;
    }, z.core.$strip>;
    readonly lesson_end: z.ZodObject<{
        t: z.ZodLiteral<"lesson_end">;
        summary: z.ZodDefault<z.ZodArray<z.ZodString>>;
        next: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strip>;
};
export type LlmEventType = keyof typeof llmEventSchemas;
export declare const LLM_EVENT_TYPES: LlmEventType[];
export declare const bodySchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    t: z.ZodLiteral<"intent">;
    kind: z.ZodEnum<{
        aside: "aside";
        lesson: "lesson";
        redirect: "redirect";
        control: "control";
        chat: "chat";
    }>;
    topic: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"lesson_start">;
    title: z.ZodString;
    level: z.ZodDefault<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    outline: z.ZodArray<z.ZodString>;
    language: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"scene">;
    id: z.ZodString;
    layout: z.ZodDefault<z.ZodEnum<{
        code: "code";
        board: "board";
        cards: "cards";
        split: "split";
        full: "full";
    }>>;
    title: z.ZodOptional<z.ZodString>;
    clear: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"step">;
    id: z.ZodString;
    scene: z.ZodString;
    c: z.ZodString;
    props: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    narration: z.ZodDefault<z.ZodString>;
    say: z.ZodOptional<z.ZodString>;
    hold: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"cue">;
    target: z.ZodDefault<z.ZodString>;
    action: z.ZodEnum<{
        draw: "draw";
        reveal: "reveal";
        highlight: "highlight";
        circle: "circle";
        underline: "underline";
        arrow: "arrow";
        point: "point";
        zoom: "zoom";
        dim: "dim";
        lines: "lines";
        erase: "erase";
        pause: "pause";
    }>;
    args: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"check">;
    id: z.ZodOptional<z.ZodString>;
    question: z.ZodString;
    options: z.ZodOptional<z.ZodArray<z.ZodString>>;
    answer: z.ZodString;
    explain: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"aside_start">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodDefault<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"aside_end">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodOptional<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"lesson_end">;
    summary: z.ZodDefault<z.ZodArray<z.ZodString>>;
    next: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"error">;
    code: z.ZodString;
    message: z.ZodString;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"revise">;
    fromScene: z.ZodString;
    reason: z.ZodDefault<z.ZodString>;
}, z.core.$strip>], "t">;
export type EventBody = z.output<typeof bodySchema>;
export type EventType = EventBody['t'];
export declare const envelopeSchema: z.ZodObject<{
    v: z.ZodLiteral<1>;
    seq: z.ZodNumber;
    lessonId: z.ZodString;
    branch: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export type Envelope = z.output<typeof envelopeSchema>;
export declare const wireEventSchema: z.ZodIntersection<z.ZodObject<{
    v: z.ZodLiteral<1>;
    seq: z.ZodNumber;
    lessonId: z.ZodString;
    branch: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodDiscriminatedUnion<[z.ZodObject<{
    t: z.ZodLiteral<"intent">;
    kind: z.ZodEnum<{
        aside: "aside";
        lesson: "lesson";
        redirect: "redirect";
        control: "control";
        chat: "chat";
    }>;
    topic: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"lesson_start">;
    title: z.ZodString;
    level: z.ZodDefault<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    outline: z.ZodArray<z.ZodString>;
    language: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"scene">;
    id: z.ZodString;
    layout: z.ZodDefault<z.ZodEnum<{
        code: "code";
        board: "board";
        cards: "cards";
        split: "split";
        full: "full";
    }>>;
    title: z.ZodOptional<z.ZodString>;
    clear: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"step">;
    id: z.ZodString;
    scene: z.ZodString;
    c: z.ZodString;
    props: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    narration: z.ZodDefault<z.ZodString>;
    say: z.ZodOptional<z.ZodString>;
    hold: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"cue">;
    target: z.ZodDefault<z.ZodString>;
    action: z.ZodEnum<{
        draw: "draw";
        reveal: "reveal";
        highlight: "highlight";
        circle: "circle";
        underline: "underline";
        arrow: "arrow";
        point: "point";
        zoom: "zoom";
        dim: "dim";
        lines: "lines";
        erase: "erase";
        pause: "pause";
    }>;
    args: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"check">;
    id: z.ZodOptional<z.ZodString>;
    question: z.ZodString;
    options: z.ZodOptional<z.ZodArray<z.ZodString>>;
    answer: z.ZodString;
    explain: z.ZodDefault<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"aside_start">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodDefault<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"aside_end">;
    id: z.ZodOptional<z.ZodString>;
    reason: z.ZodOptional<z.ZodString>;
    returnTo: z.ZodOptional<z.ZodObject<{
        scene: z.ZodString;
        step: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"lesson_end">;
    summary: z.ZodDefault<z.ZodArray<z.ZodString>>;
    next: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"error">;
    code: z.ZodString;
    message: z.ZodString;
}, z.core.$strip>, z.ZodObject<{
    t: z.ZodLiteral<"revise">;
    fromScene: z.ZodString;
    reason: z.ZodDefault<z.ZodString>;
}, z.core.$strip>], "t">>;
type Body<T extends EventType> = Extract<EventBody, {
    t: T;
}>;
export type Wire<T extends EventType> = Envelope & Body<T>;
/** A validated step: `c` is a known component and `props` matched its schema. */
export type StepEvent = Envelope & Omit<Body<'step'>, 'c' | 'props'> & {
    c: ComponentName;
    props: Record<string, any>;
};
export type IntentEvent = Wire<'intent'>;
export type LessonStartEvent = Wire<'lesson_start'>;
export type SceneEvent = Wire<'scene'>;
export type CueEvent = Wire<'cue'>;
export type CheckEvent = Wire<'check'> & {
    id: string;
};
export type AsideStartEvent = Wire<'aside_start'> & {
    id: string;
};
export type AsideEndEvent = Wire<'aside_end'>;
export type LessonEndEvent = Wire<'lesson_end'>;
export type ErrorEvent = Wire<'error'>;
export type ReviseEvent = Wire<'revise'>;
export type LessonEvent = IntentEvent | LessonStartEvent | SceneEvent | StepEvent | CueEvent | CheckEvent | AsideStartEvent | AsideEndEvent | LessonEndEvent | ErrorEvent | ReviseEvent;
/** Light validation for events coming off the wire or out of storage. */
export declare function parseWireEvent(input: unknown): LessonEvent | null;
export {};
