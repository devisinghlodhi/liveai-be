import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// the service keeps its files under DATA_DIR: point it at a temporary folder before it loads
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'images-spec-'));
type Mod = typeof import('./image.service.js');
let mod: Mod;
beforeAll(async () => {
  mod = await import('./image.service.js');
});

const info = (title: string, extra: Record<string, unknown> = {}) => ({
  title: `File:${title}.jpg`,
  imageinfo: [
    {
      thumburl: `https://upload.example/${encodeURIComponent(title)}.jpg`,
      width: 1600,
      height: 1000,
      mime: 'image/jpeg',
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}.jpg`,
      extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'Someone' } },
      ...extra,
    },
  ],
});

/** A fake Wikipedia and Commons: routes by host and the parameters the service sends. */
function fakeWeb(opts: { article?: Record<string, unknown> | null; lead?: string; depicts?: string[]; search?: Record<string, string[]>; busy?: boolean; openverse?: Record<string, unknown>[] }) {
  const calls: string[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: URL | string) => {
    const url = new URL(String(input));
    const p = url.searchParams;
    calls.push(`${url.host} ${p.get('titles') ?? p.get('gsrsearch') ?? url.pathname}`);
    if (url.host === 'api.openverse.org') return json({ results: opts.openverse ?? [] });
    if (opts.busy) return json({ error: { code: 'cirrussearch-too-busy-error' } });
    if (url.host === 'en.wikipedia.org') return json({ query: { pages: opts.article ? [opts.article] : [{ title: p.get('titles'), missing: true }] } });
    if (p.get('titles')) return json({ query: { pages: opts.lead ? [info(opts.lead)] : [] } });
    const search = p.get('gsrsearch') ?? '';
    if (search.startsWith('haswbstatement')) return json({ query: { pages: (opts.depicts ?? []).map((t, i) => ({ ...info(t), index: i + 1 })) } });
    const hits = Object.entries(opts.search ?? {}).find(([k]) => search.includes(k))?.[1] ?? [];
    return json({ query: { pages: hits.map((t, i) => ({ ...info(t), index: i + 1 })) } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('subjectWords', () => {
  it('keeps what a picture is of, not how it looks', () => {
    expect(mod.subjectWords('whole round pizza top view')).toEqual(['pizza']);
    expect(mod.subjectWords('Taj Mahal, Agra')).toEqual(['taj', 'mahal', 'agra']);
    expect(mod.subjectWords('diagram of the human heart')).toEqual(['human', 'heart']);
  });
});

describe('ImageService', () => {
  it('uses the picture Wikipedia chose for the subject', async () => {
    fakeWeb({ article: { title: 'Steam locomotive', pageprops: { page_image_free: 'Mallard.jpg', wikibase_item: 'Q171043' } }, lead: 'Mallard' });
    const img = await new mod.ImageService().resolve('steam locomotive india', 'Steam locomotive');
    expect(img[0]?.title).toBe('Mallard');
  });

  it('answers with the public address, without downloading the picture, and remembers it', async () => {
    const calls = fakeWeb({ article: { title: 'Red panda', pageprops: { page_image_free: 'Panda.jpg' } }, lead: 'Panda' });
    expect((await new mod.ImageService().resolve('red panda', 'Red panda'))[0]?.url).toBe('https://upload.example/Panda.jpg');
    expect(calls.some((c) => c.startsWith('upload.example'))).toBe(false);
    const asked = calls.length;
    expect((await new mod.ImageService().resolve('red panda', 'Red panda'))[0]?.title).toBe('Panda');
    expect(calls.length).toBe(asked); // another copy of the server reads the saved answer
  });

  it('skips an unsuitable lead picture and takes one tagged as depicting the subject', async () => {
    fakeWeb({ article: { title: 'Human brain', pageprops: { page_image_free: 'Brain autopsy lateral view.jpg', wikibase_item: 'Q492038' } }, lead: 'Brain autopsy lateral view', depicts: ['Human brain illustration'] });
    const img = await new mod.ImageService().resolve('human brain', 'Human brain');
    expect(img[0]?.title).toBe('Human brain illustration');
  });

  it('rejects a keyword match that shares only a few words (a motorcycle for a steam locomotive)', async () => {
    fakeWeb({ search: { railway: ['Early Indian motorcycle at Quail Motorcycle Gathering 2015'] } });
    const img = await new mod.ImageService().resolve('early indian railway steam locomotive 19th century');
    expect(img).toEqual([]);
  });

  it('keeps a keyword match that names most of the subject', async () => {
    fakeWeb({ search: { pizza: ['Vegetarian Pizza'] } });
    expect((await new mod.ImageService().resolve('whole round pizza top view'))[0]?.title).toBe('Vegetarian Pizza');
  });

  it('never uses a picture flagged as wrong for that subject again', async () => {
    fakeWeb({ article: { title: 'Western honey bee', pageprops: { page_image_free: 'Bee A.jpg', wikibase_item: 'Q30034' } }, lead: 'Bee A', depicts: ['Bee A', 'Bee B'] });
    const service = new mod.ImageService();
    const [first] = await service.resolve('honey bee', 'Western honey bee');
    expect(first?.title).toBe('Bee A');
    const [next] = await service.report('honey bee', 'Western honey bee', first.source);
    expect(next?.title).toBe('Bee B');
    expect((await service.resolve('honey bee', 'Western honey bee'))[0]?.title).toBe('Bee B');
  });

  it('does not remember a failed search as "no picture"', async () => {
    fakeWeb({ busy: true });
    const service = new mod.ImageService();
    expect(await service.resolve('qutub minar', 'Qutub Minar')).toEqual([]);
    const calls = fakeWeb({ article: { title: 'Qutb Minar', pageprops: { page_image_free: 'Qutb.jpg' } }, lead: 'Qutb' });
    expect((await service.resolve('qutub minar', 'Qutub Minar'))[0]?.title).toBe('Qutb');
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('ImageService and rate limits', () => {
  it('stops asking after a 429 and does not remember it as "no picture"', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('slow down', { status: 429, headers: { 'retry-after': '30' } });
    });
    const service = new mod.ImageService();
    expect(await service.resolve('red fort', 'Red Fort')).toEqual([]);
    const after = calls;
    expect(await service.resolve('gateway of india', 'Gateway of India')).toEqual([]);
    expect(calls).toBe(after); // cooling down: nothing sent
  });
});

describe('ImageService licences', () => {
  it('accepts government open licences such as GODL-India', async () => {
    fakeWeb({ article: { title: 'Parliament House, New Delhi', pageprops: { page_image_free: 'Parliament.jpg' } }, lead: 'Parliament' });
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: URL | string) => {
      const res = await original(input);
      const url = new URL(String(input));
      if (url.host !== 'commons.wikimedia.org') return res;
      const body = (await res.json()) as { query: { pages: { imageinfo: { extmetadata: Record<string, { value: string }> }[] }[] } };
      for (const p of body.query.pages) p.imageinfo[0].extmetadata.LicenseShortName = { value: 'GODL-India' };
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    });
    expect((await new mod.ImageService().resolve('indian parliament building', 'Parliament House, New Delhi'))[0]?.credit).toMatch(/GODL-India$/);
  });
});

describe('ImageService with several sources', () => {
  const flickr = (title: string, extra: Record<string, unknown> = {}) => ({ title, url: `https://flickr.example/${title.length}.jpg`, creator: 'A photographer', license: 'by-sa', license_version: '2.0', source: 'flickr', foreign_landing_url: `https://flickr.example/page/${title.length}`, width: 1024, height: 700, tags: [], ...extra });

  it('answers with up to three pictures, so the browser has others to try', async () => {
    fakeWeb({ article: { title: 'Snow leopard', pageprops: { page_image_free: 'Leo A.jpg', wikibase_item: 'Q1' } }, lead: 'Leo A', depicts: ['Leo A', 'Leo B', 'Leo C', 'Leo D'] });
    expect((await new mod.ImageService().resolve('snow leopard', 'Snow leopard')).map((i) => i.title)).toEqual(['Leo A', 'Leo B', 'Leo C']);
  });

  it('asks Openverse only when Wikimedia has nothing, with the same checks', async () => {
    const calls = fakeWeb({
      openverse: [flickr('Holiday snapshot'), flickr('Copper kettle, http only', { url: 'http://old.example/a.jpg' }), flickr('A copper kettle'), flickr('Huge copper kettle scan', { width: 9000, height: 6000, thumbnail: 'https://api.openverse.org/thumb' })],
    });
    const images = await new mod.ImageService().resolve('copper kettle', 'Copper kettle');
    expect(images.map((i) => i.title)).toEqual(['A copper kettle', 'Huge copper kettle scan']);
    expect(images[0].credit).toBe('A photographer · CC BY-SA 2.0');
    expect(images[1].url).toBe('https://api.openverse.org/thumb');
    expect(calls.filter((c) => c.startsWith('api.openverse.org'))).toHaveLength(1);

    const found = fakeWeb({ article: { title: 'Teapot', pageprops: { page_image_free: 'Teapot.jpg' } }, lead: 'Teapot', openverse: [flickr('A teapot')] });
    await new mod.ImageService().resolve('teapot', 'Teapot');
    expect(found.some((c) => c.startsWith('api.openverse.org'))).toBe(false);
  });

  it('uses Openverse while Wikimedia is busy, and asks Wikimedia again the next day', async () => {
    fakeWeb({ busy: true, openverse: [flickr('Lighthouse')] });
    const service = new mod.ImageService();
    expect((await service.resolve('lighthouse', 'Lighthouse'))[0]?.title).toBe('Lighthouse');
    fakeWeb({ article: { title: 'Lighthouse', pageprops: { page_image_free: 'Better.jpg' } }, lead: 'Better' });
    expect((await service.resolve('lighthouse', 'Lighthouse'))[0]?.title).toBe('Lighthouse');
    vi.useFakeTimers({ now: Date.now() + 25 * 3600_000, toFake: ['Date'] });
    try {
      expect((await service.resolve('lighthouse', 'Lighthouse'))[0]?.title).toBe('Better');
    } finally {
      vi.useRealTimers();
    }
  });
});
