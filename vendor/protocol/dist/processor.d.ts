import { type ComponentName } from './components.js';
import { type LessonEvent } from './events.js';
export type ProcessorLog = (level: 'warn' | 'info', message: string, data?: unknown) => void;
export interface ProcessorOptions {
    lessonId: string;
    /** Next seq to assign (continuing an existing lesson). Default 0. */
    startSeq?: number;
    /** What the caller asked for. Asides and chats are wrapped in aside_start/aside_end. */
    expect?: 'lesson' | 'aside';
    /** Where the learner was when they asked (used for aside returnTo). */
    position?: {
        scene: string;
        step: string;
    };
    /** Ids already used in this lesson (when continuing it). */
    existing?: {
        stepIds?: string[];
        sceneIds?: string[];
        asideIds?: string[];
        checkIds?: string[];
        sceneCount?: number;
        hasLessonStart?: boolean;
        title?: string;
    };
    log?: ProcessorLog;
}
export interface ProcessorStats {
    lines: number;
    valid: number;
    dropped: number;
    repaired: number;
    converted: number;
    failedInRow: number;
}
/**
 * Turns raw LLM text deltas into validated, sequenced protocol events.
 * Pure and synchronous: timeouts, aborts and persistence belong to the caller.
 */
export declare class StreamProcessor {
    private readonly opts;
    readonly stats: ProcessorStats;
    private splitter;
    private seq;
    private readonly lessonId;
    private readonly log;
    private intent;
    private hasLessonStart;
    private hasLessonEnd;
    private title;
    private outline;
    private sceneIds;
    private sceneMap;
    private droppedScenes;
    private sceneCount;
    private currentScene;
    private stepIds;
    private asideIds;
    private checkIds;
    private aside;
    private lastStep;
    private anyContent;
    constructor(opts: ProcessorOptions);
    get nextSeq(): number;
    get intentKind(): "aside" | "lesson" | "redirect" | "control" | "chat" | null;
    get ended(): boolean;
    /** More than 3 malformed lines in a row: the caller should abort with a retry option. */
    get shouldAbort(): boolean;
    push(delta: string): LessonEvent[];
    /** Flush the buffer and synthesize whatever closing events are missing. */
    end(): LessonEvent[];
    private line;
    private fail;
    /** Stray prose outside JSON becomes a spoken note so the teacher keeps talking. */
    private prose;
    private object;
    private handle;
    private step;
    private ensureIntent;
    /** Make sure the opening events exist before content. Returns false if the event must be dropped. */
    private prelude;
    private openAside;
    private closeAside;
    private emit;
}
export declare function unique(id: string, used: Set<string>): string;
export declare function rewriteCueTargets(text: string, map: Record<string, string>): string;
/** A plain (info) note of three or more sentences, as points; null when it should stay a note. */
export declare function noteAsPoints(props: Record<string, any>): string[] | null;
/** Truncate component props to the protocol limits (logged), and drop dangling references. */
/** A usable id from a name the model gave ("API Server" -> "api_server"); empty when nothing usable is left. */
export declare function slugId(name: unknown): string;
export declare function clampProps(c: string, p: Record<string, any>, log?: ProcessorLog, renames?: Record<string, string>): Record<string, any> | null;
/** Suffix duplicate ids inside one component's props (node, node_2). */
export declare function dedupeIds(c: ComponentName, props: Record<string, any>, log?: ProcessorLog): Record<string, any>;
