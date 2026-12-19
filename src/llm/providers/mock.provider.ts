import { fixtures, plans, type FixtureId } from '@liveai/fixtures';
import { delay, LlmError, type LLMProvider, type LlmRequest } from '../llm.types.js';

/**
 * Development and tests: replays packages/fixtures/*.ndjson with a delay per line.
 * The prompt builder marks the request kind in the first line of the user message.
 */
export class MockProvider implements LLMProvider {
  readonly id = 'mock' as const;

  constructor(private readonly delayMs: () => number = () => 250) {}

  async health() {
    return { ok: true, configured: true, detail: 'Replays hand-written lessons' };
  }

  pick(req: LlmRequest): string {
    const user = req.messages[req.messages.length - 1]?.content ?? '';
    const kind = /^KIND: (\w+)/m.exec(user)?.[1] ?? 'lesson';
    const question = (/^QUESTION: (.*)$/m.exec(user)?.[1] ?? user).toLowerCase();
    // the mock has Hindi demos only; Hinglish uses them too
    const hindi = /^LANGUAGE: Hin(di|glish)/m.test(user);
    if (/mock-fail/.test(question)) throw new LlmError('unavailable', 'mock provider failure (requested)');
    if (/mock-limit/.test(question)) throw new LlmError('usage_limit', 'Claude usage limit reached (mock)');
    if (kind === 'suggest' || kind === 'plan') {
      const t = /^TOPIC: (.*)$/m.exec(user)?.[1]?.trim() ?? 'the topic';
      if (/mock-fail/.test(t)) throw new LlmError('unavailable', 'mock provider failure (requested)');
      if (kind === 'suggest') return suggestScript(t);
      if (/^THE OUTLINE SO FAR/m.test(user)) return planTail(hindi);
      return plans[hindi ? 'plan-hi' : 'plan-en'].replaceAll('{{TOPIC}}', t.replace(/["\\]/g, '').slice(0, 60));
    }
    if (kind === 'section') return sectionScript(user, hindi);
    if (kind === 'class') return classScript(user, hindi);
    if (kind === 'followup') {
      if (/^(hi|hello|hey|thanks|thank you|how are you)/.test(question)) return fixtures['chat-hello'].ndjson;
      if (/simpl|easier|no,? i meant|again but/.test(question)) return redirectScript();
      if (/^(teach me|explain|what is|how does)/.test(question) && /binary|pythag|graphql|rest/.test(question)) {
        return fixtures[topic(question)].ndjson;
      }
      return fixtures[hindi ? 'aside-hi' : 'aside-why'].ndjson;
    }
    if (kind === 'continue') return continueScript();
    if (hindi) return fixtures['dns-hi'].ndjson; // the one Hindi demo lesson
    return fixtures[topic(question)].ndjson;
  }

  async *stream(req: LlmRequest): AsyncIterable<string> {
    const script = this.pick(req);
    const lines = script.split('\n');
    await delay(Math.min(800, this.delayMs() * 2), req.signal); // "thinking"
    for (const line of lines) {
      // emit each line in a few deltas, like a real token stream
      const parts = line.match(/.{1,40}/g) ?? [''];
      for (let i = 0; i < parts.length; i++) {
        if (req.signal.aborted) throw new LlmError('aborted', 'aborted', false);
        yield parts[i] + (i === parts.length - 1 ? '\n' : '');
      }
      await delay(this.delayMs(), req.signal);
    }
  }
}

function topic(q: string): FixtureId {
  if (/binary|search|algorithm/.test(q)) return 'binary-search';
  if (/pythag|triangle|hypotenuse/.test(q)) return 'pythagoras';
  if (/rest|graphql/.test(q)) return 'rest-vs-graphql';
  if (/tour|component/.test(q)) return 'components-tour';
  if (/broken|malformed/.test(q)) return 'broken';
  return 'dns';
}

function redirectScript() {
  return [
    '{"t":"intent","kind":"redirect","topic":"simpler explanation"}',
    '{"t":"scene","id":"simple","layout":"board","title":"A simpler way to see it","clear":true}',
    '{"t":"step","id":"simple1","scene":"simple","c":"analogy","props":{"concept":"The idea","like":"Asking a librarian for a book","because":"You say the name, they find where it lives."},"narration":"Let me put it more simply. It is like asking a librarian for a book: you say the name, and they find where it lives."}',
    '{"t":"lesson_end","summary":["Same idea, simpler words"]}',
  ].join('\n');
}

function continueScript() {
  return [
    '{"t":"scene","id":"more","layout":"board","title":"Wrapping up","clear":true}',
    '{"t":"step","id":"more1","scene":"more","c":"note","props":{"text":"That covers the rest of the plan.","tone":"tip"},"narration":"Let us wrap up the rest of the plan."}',
    '{"t":"lesson_end","summary":["Finished the remaining scenes"]}',
  ].join('\n');
}

function suggestScript(topic: string) {
  if (/^(everything|anything|stuff|things?)$/i.test(topic)) return JSON.stringify({ suggestions: [], clarify: 'That is very broad. Which subject would you like to start with?' });
  return JSON.stringify({
    suggestions: [
      { label: 'Core concepts', why: `The ideas everything in ${topic} builds on` },
      { label: 'Hands-on practice', why: 'Learn by building small things' },
      { label: 'Real-world use', why: 'How it is used at work' },
      { label: 'Interview prep', why: 'The questions people get asked' },
    ],
    recommendedLevel: 'beginner',
  });
}

function planTail(hindi: boolean) {
  return [
    `{"t":"section","id":"sec9","title":"${hindi ? 'आगे क्या' : 'Where to go next'}","summary":"","objectives":[],"topics":["${hindi ? 'अगले कदम' : 'Next steps'}"],"minutes":20}`,
    '{"t":"course_end"}',
  ].join('\n');
}

/** The classes of one section: one per topic, then "practice" classes up to the count asked for, then the review. */
function sectionScript(user: string, hindi: boolean) {
  const title = /^THIS SECTION: \S+ "([^"]*)"/m.exec(user)?.[1] ?? 'Section';
  const topics = (/^TOPICS: (.*)$/m.exec(user)?.[1] ?? title).split(' | ').map((t) => t.trim()).filter(Boolean);
  const more = /^Write (\d+) MORE classes/m.exec(user);
  const exact = /^Write EXACTLY (\d+) classes/m.exec(user);
  const total = Number(more?.[1] ?? exact?.[1] ?? topics.length);
  const review = /^PRACTICE: on/m.test(user);
  const lessons = Math.max(1, total - (review ? 1 : 0));
  const lines: object[] = [];
  for (let i = 0; i < lessons; i++) {
    const t = topics[i % topics.length];
    const round = Math.floor(i / topics.length);
    const name = round === 0 ? t : `${hindi ? 'अभ्यास' : 'Practice'} ${round}: ${t}`;
    lines.push({ t: 'class', id: `c${i + 1}`, title: name.slice(0, 110), objectives: [hindi ? `${t} समझाना और इस्तेमाल करना` : `Explain and use ${t.toLowerCase()}`.slice(0, 190)], concepts: [t.slice(0, 60)], prereq: i ? [`c${i}`] : [], kind: 'lesson' });
  }
  if (review) lines.push({ t: 'class', id: `c${lessons + 1}`, title: `${hindi ? 'दोहराव' : 'Review'}: ${title}`.slice(0, 110), objectives: [hindi ? 'इस सेक्शन की बातें जाँचना' : 'Check the section stuck'], concepts: [], prereq: [`c${lessons}`], kind: 'review' });
  lines.push({ t: 'section_end' });
  return lines.map((l) => JSON.stringify(l)).join('\n');
}

/** A small but real lesson built from the class prompt: title, objectives, a note and a check. */
function classScript(user: string, hindi: boolean) {
  const title = (/^CLASS_TITLE: (.*)$/m.exec(user)?.[1] ?? 'Class').trim().slice(0, 110);
  const objectives = (/^OBJECTIVES: (.*)$/m.exec(user)?.[1] ?? title).split(' | ').map((o) => o.trim().slice(0, 110)).filter(Boolean).slice(0, 5);
  const course = /^COURSE: "([^"]*)"/m.exec(user)?.[1] ?? '';
  const review = /REVIEW class/.test(user);
  const j = JSON.stringify;
  const items = objectives.map((o, i) => ({ id: `o${i + 1}`, text: o }));
  const say = (en: string, hi: string) => (hindi ? hi : en);
  const lines: object[] = [
    { t: 'intent', kind: 'lesson', topic: title },
    { t: 'lesson_start', title, level: 'beginner', outline: [say('Today\'s goals', 'आज के लक्ष्य'), say('The key idea', 'मुख्य बात'), say('Quick check', 'छोटा सवाल')], language: hindi ? 'hi' : 'en' },
    { t: 'scene', id: 's1', layout: 'board', title: say("Today's goals", 'आज के लक्ष्य'), clear: true },
    { t: 'step', id: 'st1', scene: 's1', c: 'title', props: { text: title, subtitle: course || undefined }, narration: say(`Welcome to this class: ${title}.`, `इस क्लास में स्वागत है: ${title}।`) },
    { t: 'step', id: 'st2', scene: 's1', c: 'bullets', props: { items }, narration: say(`By the end you will be able to: ${items.map((i, n) => `[[reveal:${i.id}]] ${n ? 'and ' : ''}${i.text.toLowerCase()}`).join(', ')}.`, `आख़िर तक आप ये कर पाएँगे: ${items.map((i) => `[[reveal:${i.id}]] ${i.text}`).join(', ')}।`) },
    { t: 'scene', id: 's2', layout: 'board', title: say('The key idea', 'मुख्य बात'), clear: true },
    { t: 'step', id: 'st3', scene: 's2', c: 'analogy', props: { concept: title, like: say('learning to ride a bicycle', 'साइकिल चलाना सीखना'), because: say('it feels hard at first, then it becomes natural with a little practice', 'शुरू में मुश्किल लगता है, फिर थोड़े अभ्यास से आसान हो जाता है') }, narration: say('Think of it like learning to ride a bicycle: hard at first, natural with a little practice.', 'इसे साइकिल चलाना सीखने जैसा समझिए: शुरू में मुश्किल, फिर अभ्यास से आसान।') },
    { t: 'step', id: 'st4', scene: 's2', c: 'note', props: { text: say('This is the offline mock teacher. Switch to a real AI provider in Settings for a full class.', 'ये ऑफ़लाइन mock टीचर है। पूरी क्लास के लिए Settings में असली AI provider चुनें।'), tone: 'tip' }, narration: say('This class was written by the mock teacher; a real provider writes the full class.', 'ये क्लास mock टीचर ने लिखी है; असली provider पूरी क्लास लिखेगा।') },
  ];
  const checks = review ? items.slice(0, 3) : items.slice(0, 1);
  checks.forEach((it, i) =>
    lines.push({ t: 'check', id: `k${i + 1}`, question: say(`Ready for this: ${it.text}?`, `क्या आप तैयार हैं: ${it.text}?`), options: [say('Yes', 'हाँ'), say('Not yet', 'अभी नहीं')], answer: say('Yes', 'हाँ'), explain: say('Great. You can always ask me to go over it again.', 'बढ़िया। आप कभी भी दोबारा समझाने को कह सकते हैं।') }),
  );
  lines.push({ t: 'lesson_end', summary: objectives.slice(0, 4) });
  return lines.map((l) => j(l)).join('\n');
}
