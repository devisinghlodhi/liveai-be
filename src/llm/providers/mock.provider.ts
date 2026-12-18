import { fixtures, type FixtureId } from '@liveai/fixtures';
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
    const hindi = /^LANGUAGE: Hindi/m.test(user);
    if (/mock-fail/.test(question)) throw new LlmError('unavailable', 'mock provider failure (requested)');
    if (/mock-limit/.test(question)) throw new LlmError('usage_limit', 'Claude usage limit reached (mock)');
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
