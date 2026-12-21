import { type Chunk, type Cue } from './cues.js';
import type { AsideEndEvent, AsideStartEvent, CheckEvent, CueEvent, LessonEndEvent, LessonEvent, LessonStartEvent, SceneEvent, StepEvent } from './events.js';
export interface PlayChunk extends Chunk {
    /** Text sent to TTS (normalized later by toSpeech). */
    speak: string;
    /** Caption text. */
    caption: string;
}
interface ItemBase {
    /** Stable key: `${kind}:${seq}` */
    key: string;
    seq: number;
    branch: string;
}
export interface StepItem extends ItemBase {
    kind: 'step';
    step: StepEvent;
    scene: SceneEvent | null;
    /** First step of its scene: the scene transition (and clear) happens before it. */
    sceneStart: boolean;
    chunks: PlayChunk[];
    droppedCues: string[];
}
export interface CueItem extends ItemBase {
    kind: 'cue';
    cue: Cue | null;
    event: CueEvent;
    scene: SceneEvent | null;
}
export interface CheckItem extends ItemBase {
    kind: 'check';
    check: CheckEvent;
    scene: SceneEvent | null;
}
export interface StartItem extends ItemBase {
    kind: 'start';
    start: LessonStartEvent;
    chunks: PlayChunk[];
}
export interface EndItem extends ItemBase {
    kind: 'end';
    end: LessonEndEvent;
    chunks: PlayChunk[];
}
export type TimelineItem = StepItem | CueItem | CheckItem | StartItem | EndItem;
export interface AsideTrack {
    id: string;
    start: AsideStartEvent;
    end: AsideEndEvent | null;
    items: (StepItem | CueItem | CheckItem)[];
}
export interface Timeline {
    start: LessonStartEvent | null;
    end: LessonEndEvent | null;
    scenes: SceneEvent[];
    /** Main branch, in play order. */
    items: TimelineItem[];
    asides: AsideTrack[];
    lastSeq: number;
}
/** Build the chunks of a step: cues come from `say` when it has them, otherwise from narration. */
export declare function stepChunks(step: Pick<StepEvent, 'narration' | 'say'>): {
    chunks: PlayChunk[];
    dropped: string[];
};
export declare function startChunks(start: LessonStartEvent): PlayChunk[];
export declare function endChunks(end: LessonEndEvent, language?: string): PlayChunk[];
/** Pure: events (any order, possibly with duplicates) -> playable timeline. */
export declare function buildTimeline(input: LessonEvent[]): Timeline;
export declare function dedupeBySeq(events: LessonEvent[]): LessonEvent[];
/** Short text summary of a step, used in prompts (question context) and the transcript. */
export declare function summarizeStep(step: StepEvent): string;
export {};
