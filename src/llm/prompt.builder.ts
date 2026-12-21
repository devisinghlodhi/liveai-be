import { readFileSync } from 'node:fs';
import { Injectable, Logger } from '@nestjs/common';
import { fixtures } from '@liveai/fixtures';
import {
  buildTimeline,
  componentCatalog,
  DEPTH_SIZING,
  LENGTH_SIZING,
  teachingLanguage,
  protocolCheatSheet,
  stripCues,
  summarizeStep,
  type ClassKind,
  type ClassLength,
  type CourseDepth,
  type CourseRequest,
  type LessonEvent,
  type PlayerPosition,
} from '@liveai/protocol';
import { env } from '../config/env.js';

/** Bump when the teacher prompt changes; stored with each lesson. */
export const PROMPT_VERSION = 'teacher-v3';
/** Bump when the planner prompt changes; stored with each course. */
export const PLANNER_VERSION = 'planner-v2';

/** What a class prompt needs to know about its course. */
export interface ClassContext {
  course: { title: string; topic: string; depth: CourseDepth; level: string; goal: string | null; focus: string[]; classLength: ClassLength; language: string; example: string | null };
  cls: { id: string; title: string; kind: ClassKind; objectives: string[]; concepts: string[]; number: number; total: number; sectionTitle: string; sectionNumber: number };
  covered: { title: string; objectives: string[]; concepts: string[]; summary: string[] | null; completed: boolean }[];
  next: { title: string }[];
}

export interface Profile {
  level: string;
  language: string;
  speed: number;
  topicsCovered: string;
}

export type PromptKind = 'lesson' | 'followup' | 'continue';

/**
 * Hinglish: Hindi sentences with English technical and everyday words, as Indian teachers speak.
 * Spoken text mixes Devanagari (for the Hindi voice) with English in Latin script; board text is all Roman.
 */
const HINGLISH_RULES = [
  'LANGUAGE: Hinglish (lesson_start "language":"hi-Latn"): the mix of Hindi and English that Indian teachers speak in class.',
  'Hindi grammar and flow, but keep in English every technical term (server, request, database, function, loop, API, variable) and the common English words Indians use anyway (process, step, example, simple, data, system, problem, fast, important, basically).',
  'Never use pure or bookish Hindi for these ("संगणक", "प्रक्रिया", "आंकड़े", "चर" are wrong; "computer", "process", "data", "variable" are right). Sound like a friendly senior explaining, not a textbook.',
  'TWO SCRIPTS:',
  '- narration and say are SPOKEN: write the Hindi words in Devanagari and the English words in Latin script, e.g. "अब server एक request भेजता है, और database से data लाता है।"',
  '- Everything SHOWN (lesson title, outline, scene titles, labels, bullets, notes, card text, check question, options, answer, explain, aside reasons, summary, next) is ROMAN Hinglish, no Devanagari, e.g. "Server request kaise handle karta hai", "Cache kyun zaroori hai".',
  '- Never copy narration into a shown field: a note, callout or bullet gets its own short Roman text, e.g. narration "अब server database से data माँगता है" -> note "Server database se data maangta hai".',
].join('\n');

@Injectable()
export class PromptBuilder {
  private readonly log = new Logger('Prompt');
  private systemCache: string | null = null;

  /** Teacher system prompt: role, how to teach, protocol, catalog generated from the zod schemas, two few-shot lessons. */
  system(): string {
    if (this.systemCache) return this.systemCache;
    // this form of the path tells Vercel's bundler to include the file
    const template = readFileSync(new URL('./prompts/teacher.md', import.meta.url), 'utf8');
    const examples = [fixtures.seasons, fixtures.dns].map((f) => `Question: "Explain ${f.title}"\n${f.ndjson.trim()}`).join('\n\n');
    this.systemCache = template.replace('{{CATALOG}}', componentCatalog()).replace('{{CHEATSHEET}}', protocolCheatSheet()).replace('{{EXAMPLES}}', examples);
    return this.systemCache;
  }

  private plannerCache: string | null = null;

  /** Planner system prompt (course plans). */
  plannerSystem(): string {
    this.plannerCache ??= readFileSync(new URL('./prompts/planner.md', import.meta.url), 'utf8');
    return this.plannerCache;
  }

  /** Small system prompt for wizard focus suggestions. */
  suggestSystem(): string {
    return [
      'You help a learner set up a course. Given a topic, suggest 3 to 6 focus areas they might care about, and the level most people start at.',
      'Answer with ONE JSON object on one line and nothing else:',
      '{"suggestions":[{"label":"2-4 words","why":"one short sentence"}],"recommendedLevel":"beginner|intermediate|expert"}',
      'If the topic is too vague to plan a course ("everything", "stuff") or harmful, answer {"suggestions":[],"clarify":"one short, friendly question or reason"} instead.',
    ].join('\n');
  }

  suggest(topic: string, language: string): string {
    return ['KIND: suggest', this.languageBlock(language).split('\n')[0].replace(/ \(lesson_start[^)]*\)/, ''), `TOPIC: ${topic}`].join('\n');
  }

  private planHeader(r: CourseRequest) {
    const lang = teachingLanguage(r.language);
    return [
      `LANGUAGE: ${lang.promptName} (course_start "language":"${lang.family === 'hinglish' ? 'hi-Latn' : lang.code.slice(0, 2)}")${
        lang.family === 'hi'
          ? '. Hindi in Devanagari script; technical terms stay in English.'
          : lang.family === 'hinglish'
            ? '. Hinglish in Roman (Latin) script, the way Indian teachers write it: Hindi grammar, every technical term and common English word in English, e.g. "Python mein variables kaise kaam karte hain". No Devanagari.'
            : ''
      }`,
      `TOPIC: ${r.topic}`,
      r.goal ? `GOAL: ${r.goal}` : '',
      r.focus.length ? `FOCUS AREAS: ${r.focus.join(', ')}` : '',
      r.knownAlready ? `ALREADY KNOWS: ${r.knownAlready}` : '',
      `STARTING LEVEL: ${r.level}`,
    ];
  }

  /** Step A: the course outline, sections with time budgets (or the rest of a cut-off outline). */
  plan(r: CourseRequest, opts: { existing?: string[] } = {}): string {
    const d = DEPTH_SIZING[r.depth];
    const len = LENGTH_SIZING[r.classLength];
    return this.cap([
      'KIND: plan',
      'TASK: outline',
      ...this.planHeader(r),
      `DEPTH: ${r.depth} — cover ${d.coverage}.`,
      `SECTIONS: ${d.sections[0]}-${d.sections[1]}.`,
      `TOTAL TIME: ${d.minutes} minutes of classes (section "minutes" must add up to this; about ${Math.round(d.minutes / len.minutes)} classes of ${len.minutes} minutes in all).`,
      `PRACTICE: ${r.practice ? 'on (each section will end with a review class)' : 'off'}`,
      r.note ? `LEARNER'S NOTE ON THE PREVIOUS PLAN: ${r.note}` : '',
      opts.existing?.length
        ? `THE OUTLINE SO FAR (it was cut off):\n${opts.existing.join('\n')}\nContinue it: write only the remaining sections, then course_end. Do not write course_start. Use new ids.`
        : 'Write the outline as NDJSON: course_start, the sections, course_end.',
    ]);
  }

  /** Step B: the classes of one section, sized to its budget, knowing the whole roadmap and what is already written. */
  planSection(
    r: CourseRequest,
    c: {
      title: string;
      description: string;
      sections: { id: string; title: string; topics: string[]; minutes: number }[];
      section: { id: string; title: string; summary: string; objectives: string[]; topics: string[]; minutes: number };
      count: { lessons: number; review: number; total: number };
      written: { sectionTitle: string; classes: { id: string; title: string }[] }[];
      existing?: { id: string; title: string }[];
    },
  ): string {
    const len = LENGTH_SIZING[r.classLength];
    const roadmap = c.sections.map((s, i) => `${i + 1}. ${s.title} (${s.minutes} min)${s.id === c.section.id ? '  <- THIS SECTION' : `: ${s.topics.slice(0, 8).join(', ')}`}`);
    // classes already written in other sections: titles with ids (for prereq), capped
    let written = c.written.map((w) => `${w.sectionTitle}: ${w.classes.map((x) => `${x.id} ${x.title}`).join('; ')}`).join('\n');
    if (written.length > 2500) written = `${written.slice(0, 2497)}...`;
    const n = c.existing?.length ? c.count.total - c.existing.length : c.count.total;
    return this.cap([
      'KIND: section',
      'TASK: section',
      ...this.planHeader(r),
      `COURSE: "${c.title}" (${r.depth}). ${c.description}`,
      `ROADMAP:\n${roadmap.join('\n')}`,
      written ? `ALREADY WRITTEN IN OTHER SECTIONS (do not repeat; you may use these ids as prereq):\n${written}` : '',
      `THIS SECTION: ${c.section.id} "${c.section.title}" — ${c.section.summary}`,
      c.section.objectives.length ? `OBJECTIVES: ${c.section.objectives.join(' | ')}` : '',
      `TOPICS: ${c.section.topics.join(' | ') || c.section.title}`,
      `BUDGET: ${c.section.minutes} minutes. CLASS LENGTH: ${r.classLength} (about ${len.minutes} minutes, ${len.scenes[0]}-${len.scenes[1]} board scenes each).`,
      `PRACTICE: ${r.practice ? 'on' : 'off'}`,
      c.existing?.length
        ? `THIS SECTION SO FAR (it came out too short):\n${c.existing.map((x) => `${x.id} ${x.title}`).join('\n')}\nWrite ${n} MORE classes that continue it (no repeats${c.count.review ? ', the last one is the review' : ''}), then section_end.`
        : `Write EXACTLY ${c.count.total} classes: ${c.count.lessons} ${c.count.lessons === 1 ? 'class' : 'classes'}${c.count.review ? ' and then 1 review class' : ''}. Then section_end.`,
    ]);
  }

  /** A course class: a normal lesson, told where it sits in the course so nothing is skipped or repeated. */
  classLesson(c: ClassContext, profile: Profile): string {
    const len = LENGTH_SIZING[c.course.classLength];
    // the last 6 classes in detail (their real recap when taken), earlier ones by title; capped
    const recent = c.covered.slice(-6);
    const older = c.covered.slice(0, -6);
    const lines = [
      ...(older.length ? [`  - Earlier: ${older.map((x) => x.title).join('; ')}`] : []),
      ...recent.map((x) => `  - ${x.title}: ${(x.summary?.length ? x.summary : x.objectives).join('; ')}${x.completed ? '' : ' (planned; assume known)'}`),
    ];
    let covered = lines.join('\n');
    if (covered.length > 1500) covered = `${covered.slice(0, 1497)}...`;
    const kindRule =
      c.cls.kind === 'review'
        ? 'This is a REVIEW class: briefly recall each idea of the section on the board, then ask 3 to 5 check questions (check events) across the objectives, with short explanations, then a recap.'
        : c.cls.kind === 'project'
          ? 'This is a PROJECT class: build something small and real step by step with what was learned (code, diagram and sequence components), explaining each decision.'
          : 'Teach exactly the objectives below. Include one check if it helps.';
    return this.cap([
      'KIND: class',
      this.profileBlock({ ...profile, level: c.course.level, language: c.course.language, topicsCovered: '' }),
      `COURSE: "${c.course.title}" (${c.course.depth}, starting level ${c.course.level}${c.course.goal ? `, goal: ${c.course.goal}` : ''}${c.course.focus.length ? `, focus: ${c.course.focus.join(', ')}` : ''})`,
      `THIS CLASS: ${c.cls.number} of ${c.cls.total}, section ${c.cls.sectionNumber} "${c.cls.sectionTitle}"`,
      `CLASS_TITLE: ${c.cls.title}`,
      `OBJECTIVES: ${c.cls.objectives.join(' | ') || c.cls.title}`,
      c.cls.concepts.length ? `KEY CONCEPTS: ${c.cls.concepts.join(', ')}` : '',
      c.course.example ? `RUNNING EXAMPLE: ${c.course.example}. The whole course keeps coming back to it: use it for your hook and worked example where it fits, so the learner builds on something familiar.` : '',
      covered ? `ALREADY COVERED (recall in a sentence if useful; do not re-teach):\n${covered}` : 'This is the first class of the course: start from the very beginning.',
      c.next.length ? `COMES NEXT (do not teach these yet): ${c.next.map((n) => n.title).join('; ')}` : 'This is the last class of the course: end by congratulating the learner.',
      `LENGTH: ${c.course.classLength}: ${len.scenes[0]}-${len.scenes[1]} scenes, ${len.steps[0]}-${len.steps[1]} steps, about ${len.words[0]}-${len.words[1]} words of narration.`,
      kindRule,
      `Write the class as a complete lesson in NDJSON: intent (kind "lesson"), lesson_start (title "${c.cls.title}"), scenes with steps, lesson_end.${c.covered.length ? ' Start with a one-sentence bridge from the previous class, as a quick question the learner can answer in their head.' : ''} lesson_end.summary lists what the learner can now do; leave lesson_end.next empty.`,
    ]);
  }

  /** An explicit, per-request language instruction: the most reliable way to get the right language. */
  languageBlock(language: string) {
    const lang = teachingLanguage(language);
    if (lang.family === 'hinglish') return HINGLISH_RULES;
    if (lang.family === 'hi')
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
