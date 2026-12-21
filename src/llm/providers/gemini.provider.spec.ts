import { firstLineTimeout } from '../llm.types.js';
import { GEMINI_FALLBACK, GeminiProvider, thinkingConfig } from './gemini.provider.js';

const sse = (chunks: object[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        // split mid-line to prove the parser buffers partial lines
        const text = chunks.map((x) => `data: ${JSON.stringify(x)}\r\n\r\n`).join('');
        const mid = Math.floor(text.length / 2);
        c.enqueue(new TextEncoder().encode(text.slice(0, mid)));
        c.enqueue(new TextEncoder().encode(text.slice(mid)));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );

describe('GeminiProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('streams the answer text, skips thoughts, sends the key in a header and reports usage', async () => {
    const fetchMock = vi.fn(async () =>
      sse([
        { candidates: [{ content: { parts: [{ text: 'planning…', thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] },
        { candidates: [{ content: { parts: [{ text: 'world' }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, thoughtsTokenCount: 5 } },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);
    const p = new GeminiProvider(() => 'g-key', () => 'gemini-3.8-flash');
    const usage: object[] = [];
    let text = '';
    for await (const t of p.stream({ system: 'sys', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }], signal: new AbortController().signal }, (u) => usage.push(u))) text += t;

    expect(text).toBe('Hello world');
    expect(usage.at(-1)).toEqual({ inputTokens: 12, outputTokens: 8 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
    expect(url).not.toContain('g-key');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-key');
    const body = JSON.parse(init.body as string);
    expect(body.systemInstruction.parts[0].text).toBe('sys');
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model']);
  });

  it('reports an invalid key as an auth error, and no key without calling out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 })));
    const p = new GeminiProvider(() => 'bad', () => 'gemini-3.8-flash');
    await expect(async () => {
      for await (const _ of p.stream({ system: '', messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal })) void _;
    }).rejects.toMatchObject({ code: 'auth' });

    const none = new GeminiProvider(() => '', () => 'gemini-3.8-flash');
    expect(await none.health()).toMatchObject({ ok: false, configured: false });
  });

  it('lists text models from the key, and checks the chosen model is among them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ models: [
      { name: 'models/gemini-3.7-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    ] })));
    const p = new GeminiProvider(() => 'k', () => 'gemini-3.8-flash');
    expect(await p.models()).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash']);
    expect(await p.health()).toMatchObject({ ok: true });
  });

  it('the fallback itself asks again when Google is overloaded, then streams the answer', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand.' } }), { status: 503 }))
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockResolvedValueOnce(sse([{ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }]));
      vi.stubGlobal('fetch', fetchMock);
      const p = new GeminiProvider(() => 'k', () => GEMINI_FALLBACK);
      const run = (async () => {
        let text = '';
        for await (const t of p.stream({ system: '', messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal })) text += t;
        return text;
      })();
      await vi.runAllTimersAsync();
      expect(await run).toBe('ok');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('thinks as little as the model allows and gets more time for its first line', () => {
    expect(thinkingConfig('gemini-3.8-flash')).toEqual({ thinkingLevel: 'LOW' });
    expect(thinkingConfig('gemini-2.5-flash')).toEqual({ thinkingBudget: 1024 });
    expect(thinkingConfig('gemini-flash-latest')).toBeUndefined();
    const p = new GeminiProvider(() => 'k', () => 'm');
    expect(firstLineTimeout(p, 20_000)).toBe(60_000);
    expect(firstLineTimeout(p, 90_000)).toBe(90_000);
  });

  describe('fallback to Flash-Lite', () => {
    const busy = () => new Response(JSON.stringify({ error: { code: 503, message: 'high demand' } }), { status: 503 });
    const answer = (text: string) => sse([{ candidates: [{ content: { parts: [{ text }] } }] }]);
    const isLite = (url: unknown) => String(url).includes(GEMINI_FALLBACK);
    async function ask(p: GeminiProvider, signal = new AbortController().signal) {
      let text = '';
      let model: string | undefined;
      for await (const t of p.stream({ system: '', messages: [{ role: 'user', content: 'x' }], signal }, (u) => (model = u.model ?? model))) text += t;
      return { text, model };
    }
    /** A request that never answers, until it is aborted. */
    const hang = (init: RequestInit) => new Promise<Response>((_, no) => init.signal!.addEventListener('abort', () => no(new DOMException('This operation was aborted', 'AbortError'))));
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('switches at once when the model is busy, stays switched for a while, then tries it again', async () => {
      let up = false;
      const fetchMock = vi.fn(async (url: string) => (isLite(url) ? answer('lite') : up ? answer('flash') : busy()));
      vi.stubGlobal('fetch', fetchMock);
      const p = new GeminiProvider(() => 'k', () => 'gemini-3.8-flash');
      expect(await ask(p)).toEqual({ text: 'lite', model: GEMINI_FALLBACK });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      up = true;
      expect((await ask(p)).text).toBe('lite');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(5 * 60_000);
      expect(await ask(p)).toEqual({ text: 'flash', model: undefined });
    });

    it('switches when the model stays silent', async () => {
      vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => (isLite(url) ? Promise.resolve(answer('lite')) : hang(init))));
      const run = ask(new GeminiProvider(() => 'k', () => 'gemini-3.8-flash'));
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await run).text).toBe('lite');
    });

    it('does not switch for a wrong key, or when the learner cancels', async () => {
      const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid' } }), { status: 400 }));
      vi.stubGlobal('fetch', fetchMock);
      await expect(ask(new GeminiProvider(() => 'k', () => 'gemini-3.8-flash'))).rejects.toMatchObject({ code: 'auth' });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const cancelled = vi.fn((_url: string, init: RequestInit) => hang(init));
      vi.stubGlobal('fetch', cancelled);
      const abort = new AbortController();
      const run = expect(ask(new GeminiProvider(() => 'k', () => 'gemini-3.8-flash'), abort.signal)).rejects.toMatchObject({ code: 'aborted' });
      await vi.advanceTimersByTimeAsync(10);
      abort.abort();
      await run;
      expect(cancelled).toHaveBeenCalledTimes(1);
    });

    it('does not switch in the middle of an answer', async () => {
      const fetchMock = vi.fn(async () => sse([{ candidates: [{ content: { parts: [{ text: 'half' }] } }] }, { error: { code: 503, message: 'overloaded' } }]));
      vi.stubGlobal('fetch', fetchMock);
      await expect(ask(new GeminiProvider(() => 'k', () => 'gemini-3.8-flash'))).rejects.toMatchObject({ code: 'unavailable' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
