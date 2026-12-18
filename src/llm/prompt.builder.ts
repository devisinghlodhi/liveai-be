import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { fixtures } from '@liveai/fixtures';
import { buildTimeline, componentCatalog, teachingLanguage, protocolCheatSheet, stripCues, summarizeStep, type LessonEvent, type PlayerPosition } from '@liveai/protocol';
import { env } from '../config/env.js';

/** Bump when the teacher prompt changes; stored with each lesson. */
export const PROMPT_VERSION = 'teacher-v2';

export interface Profile {
  level: string;
  language: string;
  speed: number;
  topicsCovered: string;
}

export type PromptKind = 'lesson' | 'followup' | 'continue';

@Injectable()
export class PromptBuilder {
  private readonly log = new Logger('Prompt');
  private systemCache: string | null = null;

  /** Teacher system prompt: role, protocol, catalog generated from the zod schemas, two few-shot lessons. */
  system(): string {
    if (this.systemCache) return this.systemCache;
    const template = readFileSync(join(import.meta.dirname, 'prompts', 'teacher.md'), 'utf8');
    const examples = [fixtures.dns, fixtures['binary-search']].map((f) => `Question: "Explain ${f.title}"\n${f.ndjson.trim()}`).join('\n\n');
    this.systemCache = template.replace('{{CATALOG}}', componentCatalog()).replace('{{CHEATSHEET}}', protocolCheatSheet()).replace('{{EXAMPLES}}', examples);
    return this.systemCache;
  }

  /** An explicit, per-request language instruction: the most reliable way to get the right language. */
  languageBlock(language: string) {
    const lang = teachingLanguage(language);
    if (lang.code.startsWith('hi'))
      return [
        'LANGUAGE: Hindi (lesson_start "language":"hi").',
        'Write narration, say, titles, outline, labels, bullets, notes, check questions, explanations, aside reasons, summary and next topics in simple spoken Hindi, in Devanagari script.',
        'Keep technical terms, product names, acronyms and code in English (Latin script), e.g. "DNS", "API", "server". In narration, write acronyms the way a Hindi speaker says them.',
        'Use everyday Hindi a teacher would speak, not formal or literary Hindi.',
      ].join('\n');
    return 'LANGUAGE: English (lesson_start "language":"en"). Write everything in simple spoken English.';
  }

  private profileBlock(p: Profile) {
    return [
      `LEARNER: level=${p.level}`,
      this.languageBlock(p.language),
      p.topicsCovered ? `WHAT THE LEARNER ALREADY KNOWS:\n${p.topicsCovered}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  newLesson(question: string, profile: Profile): string {
    return this.cap([
      'KIND: lesson',
      this.profileBlock(profile),
      `QUESTION: ${question}`,
      'Write a complete lesson as NDJSON: intent (kind "lesson"), lesson_start, scenes with steps (and one check if it helps), lesson_end.',
    ]);
  }

  /** Question context for an interrupt: title, outline, current scene and step, the last ~3 narrations. Not the whole script. */
  followup(question: string, events: LessonEvent[], position: PlayerPosition | undefined, profile: Profile): string {
    const tl = buildTimeline(events);
    const steps = tl.items.filter((i) => i.kind === 'step');
    let idx = steps.findIndex((s) => s.kind === 'step' && s.step.id === position?.step);
    if (idx < 0) idx = steps.length - 1;
    const cur = steps[idx];
    const recent = steps.slice(Math.max(0, idx - 3), idx + 1).map((s) => (s.kind === 'step' ? `- ${stripCues(s.step.narration)}` : ''));
    const sceneTitle = cur?.kind === 'step' ? (cur.scene?.title ?? cur.scene?.id) : '';
    const finished = !!tl.end && idx >= steps.length - 1;
    return this.cap([
      'KIND: followup',
      this.profileBlock(profile),
      `LESSON: ${tl.start?.title ?? 'untitled'}`,
      `OUTLINE: ${(tl.start?.outline ?? []).join(' | ')}`,
      cur?.kind === 'step' ? `CURRENT SCENE: ${sceneTitle} (id ${cur.step.scene})\nCURRENT STEP: ${summarizeStep(cur.step)}` : '',
      `LAST THINGS YOU SAID:\n${recent.join('\n')}`,
      finished ? 'The lesson has finished; treat questions about it as asides.' : '',
      `QUESTION: ${question}`,
      [
        'The learner interrupted with this question. First write an intent line, choosing:',
        '- "aside": a follow-up about the current content. Write aside_start, 1 to 3 short steps (no scene lines), aside_end. Then stop.',
        '- "redirect": they want it explained differently ("no, I meant", "simpler"). Rewrite the lesson from the current scene onward: new scenes with steps and lesson_end. Do not write lesson_start.',
        '- "lesson": a completely new topic. Write a complete new lesson (lesson_start ... lesson_end).',
        '- "chat": small talk or a meta question. Write one step with a "note" component. Then stop.',
      ].join('\n'),
    ]);
  }

  /** Resume generation after an interruption: continue from the outline after the last generated scene. */
  continuation(events: LessonEvent[], profile: Profile): string {
    const tl = buildTimeline(events);
    const done = tl.scenes.map((s, i) => `${i + 1}. ${s.title ?? s.id} (id ${s.id})`);
    const lastStep = [...tl.items].reverse().find((i) => i.kind === 'step');
    return this.cap([
      'KIND: continue',
      this.profileBlock(profile),
      `LESSON: ${tl.start?.title ?? 'untitled'}`,
      `OUTLINE: ${(tl.start?.outline ?? []).join(' | ')}`,
      `SCENES ALREADY TAUGHT:\n${done.join('\n') || '(none)'}`,
      lastStep?.kind === 'step' ? `LAST THING YOU SAID: ${stripCues(lastStep.step.narration)}` : '',
      'Continue the same lesson from where it stopped: write only the remaining scenes and steps, then lesson_end. Do not repeat taught scenes. Do not write intent or lesson_start. Use new scene and step ids.',
    ]);
  }

  /** Cap the prompt size and log it. */
  private cap(parts: string[]): string {
    let text = parts.filter(Boolean).join('\n\n');
    if (text.length > env.maxPromptChars) {
      this.log.warn(`prompt truncated from ${text.length} to ${env.maxPromptChars} chars`);
      text = text.slice(text.length - env.maxPromptChars);
    }
    this.log.debug(`prompt ${text.length} chars (+ system ${this.system().length})`);
    return text;
  }
}
