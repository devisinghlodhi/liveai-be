import { z } from 'zod';
import { LEVELS } from './events.js';
export declare const COURSE_DEPTHS: readonly ["essentials", "proficient", "expert"];
export declare const CLASS_LENGTHS: readonly ["short", "standard", "long"];
export declare const CLASS_KINDS: readonly ["lesson", "review", "project"];
export type CourseDepth = (typeof COURSE_DEPTHS)[number];
export type ClassLength = (typeof CLASS_LENGTHS)[number];
export type ClassKind = (typeof CLASS_KINDS)[number];
/**
 * How much there is to learn, per depth: a total time budget and a number of sections.
 * Class length only slices that time into classes, so shorter classes mean more of them, never less material.
 */
export declare const DEPTH_SIZING: Record<CourseDepth, {
    minutes: number;
    range: [number, number];
    sections: [number, number];
    coverage: string;
}>;
/** How much one class holds, per class length. */
export declare const LENGTH_SIZING: Record<ClassLength, {
    scenes: [number, number];
    steps: [number, number];
    words: [number, number];
    minutes: number;
}>;
/** A review class is shorter than a lesson. */
export declare const reviewMinutes: (length: ClassLength) => number;
/** Size of a course before it is planned: total time from the depth, classes from the class length. */
export declare function courseSize(depth: CourseDepth, length: ClassLength): {
    sections: number;
    classes: number;
    minutes: number;
};
/** @deprecated use courseSize */
export declare const estimateCourse: typeof courseSize;
/** How many classes fit a section's time budget (reviews included when practice is on). */
export declare function sectionClassCount(budgetMinutes: number, length: ClassLength, practice: boolean): {
    lessons: number;
    review: number;
    total: number;
};
/**
 * Scale section budgets so they add up to the depth's total time (planners are sloppy with sums).
 * Every section keeps at least two classes' worth of time; budgets are rounded to the class length.
 */
export declare function normalizeBudgets(budgets: (number | undefined)[], depth: CourseDepth, length: ClassLength): number[];
export declare const courseRequest: z.ZodObject<{
    topic: z.ZodString;
    goal: z.ZodOptional<z.ZodString>;
    knownAlready: z.ZodOptional<z.ZodString>;
    focus: z.ZodDefault<z.ZodArray<z.ZodString>>;
    level: z.ZodDefault<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    depth: z.ZodDefault<z.ZodEnum<{
        expert: "expert";
        essentials: "essentials";
        proficient: "proficient";
    }>>;
    classLength: z.ZodDefault<z.ZodEnum<{
        short: "short";
        standard: "standard";
        long: "long";
    }>>;
    practice: z.ZodDefault<z.ZodBoolean>;
    language: z.ZodDefault<z.ZodString>;
    note: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type CourseRequest = z.infer<typeof courseRequest>;
export declare const suggestRequest: z.ZodObject<{
    topic: z.ZodString;
    language: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export type SuggestRequest = z.infer<typeof suggestRequest>;
export declare const focusSuggestions: z.ZodObject<{
    suggestions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        why: z.ZodDefault<z.ZodString>;
    }, z.core.$strip>>>;
    recommendedLevel: z.ZodOptional<z.ZodEnum<{
        beginner: "beginner";
        intermediate: "intermediate";
        expert: "expert";
    }>>;
    clarify: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type FocusSuggestions = z.infer<typeof focusSuggestions>;
export declare const courseStartBody: z.ZodObject<{
    t: z.ZodLiteral<"course_start">;
    title: z.ZodString;
    description: z.ZodDefault<z.ZodString>;
    language: z.ZodDefault<z.ZodString>;
    skipped: z.ZodDefault<z.ZodArray<z.ZodString>>;
    example: z.ZodOptional<z.ZodString>;
    refused: z.ZodOptional<z.ZodBoolean>;
    reason: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const sectionBody: z.ZodObject<{
    t: z.ZodLiteral<"section">;
    id: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    title: z.ZodString;
    summary: z.ZodDefault<z.ZodString>;
    objectives: z.ZodDefault<z.ZodArray<z.ZodString>>;
    topics: z.ZodDefault<z.ZodArray<z.ZodString>>;
    minutes: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export declare const classBody: z.ZodObject<{
    t: z.ZodLiteral<"class">;
    id: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    section: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
    title: z.ZodString;
    objectives: z.ZodDefault<z.ZodArray<z.ZodString>>;
    concepts: z.ZodDefault<z.ZodArray<z.ZodString>>;
    prereq: z.ZodDefault<z.ZodArray<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>>;
    kind: z.ZodDefault<z.ZodCatch<z.ZodEnum<{
        lesson: "lesson";
        review: "review";
        project: "project";
    }>>>;
    minutes: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export declare const courseEndBody: z.ZodObject<{
    t: z.ZodLiteral<"course_end">;
    totalMinutes: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export declare const sectionEndBody: z.ZodObject<{
    t: z.ZodLiteral<"section_end">;
}, z.core.$strip>;
export declare const planEventSchemas: {
    readonly course_start: z.ZodObject<{
        t: z.ZodLiteral<"course_start">;
        title: z.ZodString;
        description: z.ZodDefault<z.ZodString>;
        language: z.ZodDefault<z.ZodString>;
        skipped: z.ZodDefault<z.ZodArray<z.ZodString>>;
        example: z.ZodOptional<z.ZodString>;
        refused: z.ZodOptional<z.ZodBoolean>;
        reason: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>;
    readonly section: z.ZodObject<{
        t: z.ZodLiteral<"section">;
        id: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
        title: z.ZodString;
        summary: z.ZodDefault<z.ZodString>;
        objectives: z.ZodDefault<z.ZodArray<z.ZodString>>;
        topics: z.ZodDefault<z.ZodArray<z.ZodString>>;
        minutes: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>;
    readonly class: z.ZodObject<{
        t: z.ZodLiteral<"class">;
        id: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
        section: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
        title: z.ZodString;
        objectives: z.ZodDefault<z.ZodArray<z.ZodString>>;
        concepts: z.ZodDefault<z.ZodArray<z.ZodString>>;
        prereq: z.ZodDefault<z.ZodArray<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>>;
        kind: z.ZodDefault<z.ZodCatch<z.ZodEnum<{
            lesson: "lesson";
            review: "review";
            project: "project";
        }>>>;
        minutes: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>;
    readonly course_end: z.ZodObject<{
        t: z.ZodLiteral<"course_end">;
        totalMinutes: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>;
    readonly section_end: z.ZodObject<{
        t: z.ZodLiteral<"section_end">;
    }, z.core.$strip>;
};
export type CourseStartEvent = z.infer<typeof courseStartBody>;
export type SectionEvent = z.infer<typeof sectionBody> & {
    minutes: number;
};
export type ClassEvent = z.infer<typeof classBody> & {
    section: string;
    minutes: number;
};
export type CourseEndEvent = z.infer<typeof courseEndBody> & {
    totalMinutes: number;
};
export type SectionEndEvent = z.infer<typeof sectionEndBody>;
export type PlanEvent = CourseStartEvent | SectionEvent | ClassEvent | CourseEndEvent | SectionEndEvent;
export interface PlanProcessorOptions {
    depth: CourseDepth;
    classLength: ClassLength;
    /**
     * "outline": course_start, sections (with time budgets), course_end. Classes are not part of an outline.
     * "section": the classes of one section, then section_end.
     */
    mode?: 'outline' | 'section';
    /** Section mode: the section being written, and how many classes fit its budget. */
    section?: {
        id: string;
        classes: number;
    };
    /** Ids already in the course (continuing an outline, or classes of other sections). */
    existing?: {
        sectionIds: string[];
        classIds: string[];
        hasStart: boolean;
    };
    log?: (level: 'warn' | 'info', message: string, data?: unknown) => void;
}
/**
 * Turns raw planner output into validated plan events: unique ids, prerequisites that point backwards,
 * counts clamped to the depth (outline) or to the section's budget (section).
 */
export declare class PlanProcessor {
    private readonly o;
    readonly stats: {
        lines: number;
        valid: number;
        dropped: number;
        clamped: number;
        failedInRow: number;
    };
    private splitter;
    private sectionIds;
    private classIds;
    /** Section mode: the model's own class ids -> the ids we gave them. */
    private localIds;
    private newSections;
    private newClasses;
    private hasStart;
    private hasEnd;
    private refused;
    private minutes;
    private readonly mode;
    private readonly log;
    constructor(o: PlanProcessorOptions);
    get ended(): boolean;
    get wasRefused(): boolean;
    /** Several malformed lines in a row: the model is lost. */
    get shouldAbort(): boolean;
    /** What this run added. */
    get counts(): {
        sections: number;
        classes: number;
    };
    push(delta: string): PlanEvent[];
    /** Flush the last line and synthesize the missing end event. */
    end(): PlanEvent[];
    private line;
    private drop;
    /** A valid event we chose not to keep: not a sign the model is lost. */
    private clamp;
    private accept;
    private outlineEvent;
    private sectionEvent;
}
export type ClassState = 'planned' | 'generating' | 'ready' | 'partial';
export interface CourseClassInfo {
    id: string;
    sectionId: string;
    order: number;
    kind: ClassKind;
    title: string;
    objectives: string[];
    concepts: string[];
    prereq: string[];
    minutes: number;
    state: ClassState;
    lessonId: string | null;
    completed: boolean;
}
/** A section's classes are written when the learner reaches it (or asks to prepare it). */
export type SectionState = 'planned' | 'planning' | 'ready' | 'failed';
export interface CourseSectionInfo {
    id: string;
    order: number;
    title: string;
    summary: string;
    objectives: string[];
    topics: string[];
    /** Time budget in minutes. */
    minutes: number;
    state: SectionState;
}
export type CourseStatus = 'planning' | 'ready' | 'failed' | 'refused';
export interface CourseSummary {
    id: string;
    title: string;
    topic: string;
    depth: CourseDepth;
    classLength: ClassLength;
    level: (typeof LEVELS)[number];
    language: string;
    status: CourseStatus;
    createdAt: string;
    classCount: number;
    completedCount: number;
    /** Planned time: the sum of the section budgets. */
    totalMinutes: number;
    lastClassId: string | null;
}
export interface CourseDetail extends CourseSummary {
    description: string;
    /** The running example its classes keep coming back to (from the planner). */
    example: string | null;
    goal: string | null;
    knownAlready: string | null;
    focus: string[];
    practice: boolean;
    skipped: string[];
    reason: string | null;
    sections: CourseSectionInfo[];
    classes: CourseClassInfo[];
}
/** The first section after `classId`'s section whose classes are not written yet. */
export declare function nextUnplannedSection(course: Pick<CourseDetail, 'classes' | 'sections'>, classId: string): CourseSectionInfo | null;
/** The class after `classId`, skipping nothing (removed classes are not listed). */
export declare function nextClass(course: Pick<CourseDetail, 'classes'>, classId: string): CourseClassInfo | null;
/** Where to continue: the class after the last completed one, or the first not completed. */
export declare function resumeClass(course: Pick<CourseDetail, 'classes' | 'lastClassId'>): CourseClassInfo | null;
export declare const courseCreatePayload: z.ZodObject<{
    request: z.ZodObject<{
        topic: z.ZodString;
        goal: z.ZodOptional<z.ZodString>;
        knownAlready: z.ZodOptional<z.ZodString>;
        focus: z.ZodDefault<z.ZodArray<z.ZodString>>;
        level: z.ZodDefault<z.ZodEnum<{
            beginner: "beginner";
            intermediate: "intermediate";
            expert: "expert";
        }>>;
        depth: z.ZodDefault<z.ZodEnum<{
            expert: "expert";
            essentials: "essentials";
            proficient: "proficient";
        }>>;
        classLength: z.ZodDefault<z.ZodEnum<{
            short: "short";
            standard: "standard";
            long: "long";
        }>>;
        practice: z.ZodDefault<z.ZodBoolean>;
        language: z.ZodDefault<z.ZodString>;
        note: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>;
}, z.core.$strip>;
export declare const courseRegeneratePayload: z.ZodObject<{
    courseId: z.ZodString;
    note: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const courseContinuePayload: z.ZodObject<{
    courseId: z.ZodString;
}, z.core.$strip>;
export declare const sectionPayload: z.ZodObject<{
    courseId: z.ZodString;
    sectionId: z.ZodString;
}, z.core.$strip>;
export declare const classOpenPayload: z.ZodObject<{
    courseId: z.ZodString;
    classId: z.ZodString;
    regenerate: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
export type ClassOpenPayload = z.infer<typeof classOpenPayload>;
/** Answer to class.open (socket ack). */
export type ClassOpenResult = {
    ok: true;
    lessonId: string;
    mode: 'cached' | 'generating' | 'attached';
} | {
    ok: false;
    code: string;
    message: string;
};
/** Streamed plan event, with the course it belongs to. */
export interface CourseEventMessage {
    courseId: string;
    seq: number;
    event: PlanEvent;
}
export interface CourseStatusMessage {
    courseId: string;
    /** Set when the status is about writing one section's classes (not the outline). */
    sectionId?: string;
    state: 'thinking' | 'streaming' | 'done' | 'error' | 'cancelled';
    provider: string;
    ttftMs?: number;
    error?: {
        code: string;
        message: string;
        action?: 'switch_provider' | 'retry' | 'continue';
    };
}
export declare const COURSE_WS: {
    readonly create: "course.create";
    readonly regenerate: "course.regenerate";
    readonly continuePlan: "course.continue";
    readonly cancel: "course.cancel";
    readonly event: "course.event";
    readonly status: "course.status";
    readonly section: "course.section";
    readonly prepareAll: "course.prepareAll";
    readonly openClass: "class.open";
    readonly prefetch: "class.prefetch";
};
export declare const classPatch: z.ZodObject<{
    title: z.ZodOptional<z.ZodString>;
    removed: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
export type ClassPatch = z.infer<typeof classPatch>;
