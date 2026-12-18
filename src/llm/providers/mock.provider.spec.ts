import { fixtures } from '@liveai/fixtures';
import { MockProvider } from './mock.provider.js';

const req = (content: string) => ({ system: '', messages: [{ role: 'user' as const, content }], signal: new AbortController().signal });

describe('MockProvider', () => {
  const p = new MockProvider(() => 0);
  it('routes by request kind and topic', () => {
    expect(p.pick(req('KIND: lesson\nQUESTION: teach me binary search'))).toBe(fixtures['binary-search'].ndjson);
    expect(p.pick(req('KIND: followup\nQUESTION: why?'))).toBe(fixtures['aside-why'].ndjson);
    expect(p.pick(req('KIND: followup\nQUESTION: hello there'))).toBe(fixtures['chat-hello'].ndjson);
    expect(p.pick(req('KIND: followup\nQUESTION: explain it more simply'))).toMatch(/"kind":"redirect"/);
  });
  it('streams the whole fixture', async () => {
    let text = '';
    for await (const d of p.stream(req('KIND: lesson\nQUESTION: dns'))) text += d;
    expect(text.trim()).toBe(fixtures.dns.ndjson.trim());
  });
  it('stops when aborted', async () => {
    const ac = new AbortController();
    const it = p.stream({ ...req('KIND: lesson\nQUESTION: dns'), signal: ac.signal })[Symbol.asyncIterator]();
    await it.next();
    ac.abort();
    await expect(async () => {
      for (;;) if ((await it.next()).done) break;
    }).rejects.toThrow(/aborted/);
  });
});
