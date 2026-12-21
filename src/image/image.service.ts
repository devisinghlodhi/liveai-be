import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { BoardImage } from '@liveai/protocol';
import { DiskFileStore, FILE_STORE, type FileStore } from '../storage/file-store.js';

/** Bump when the way pictures are chosen or saved changes: older answers are looked up again. */
const ANSWER_VERSION = 4;
/** Wikimedia asks automated clients for a descriptive User-Agent; a generic one, no personal details. */
const UA = 'AIVisualTutor/0.1 (local learning app; images from Wikimedia Commons)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
/** Openly licensed pictures from Flickr, museums and many other sites. Without a key it allows about 10 searches a day. */
const OPENVERSE = 'https://api.openverse.org/v1/images/';
/** How many pictures to answer with: the browser tries the next one when a site does not deliver. */
const MAX_IMAGES = 3;
/**
 * Freely reusable licences only; anything else is skipped. Besides public domain and Creative Commons BY/BY-SA:
 * government open licences (GODL-India, used for most Indian government photos; UK OGL), GFDL, the Free Art
 * licence and Commons' plain "Attribution" tag, all of which allow reuse with credit.
 */
const LICENSE_OK = /^(public domain|pd|cc0|cc[ -]by(-sa)?([ -]\d(\.\d)?)?|godl|ogl|gfdl|fal|free art|attribution)/i;
const MIME_OK = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);
/** Pictures a learner should not meet unasked: graphic, medical-gore or adult content, judged by the title. */
const UNSUITABLE = /autops|dissect|cadaver|corpse|dead body|gore|wound|injur|surgery|surgical|blood|lesion|necrop|execution|nude|naked|nsfw|sexual|porn|erotic|lingerie/i;
const MISS_RETRY_MS = 24 * 3600 * 1000;
/** Pictures on Commons are sometimes renamed or deleted: look an answer up again after a month. */
const HIT_RETRY_MS = 30 * 24 * 3600 * 1000;
/** Wikimedia rate-limits anonymous clients: send one request at a time, at least this far apart. */
const REQUEST_GAP_MS = 250;
/** In a plain keyword search, this share of the subject words must appear in the picture's title or description. */
const KEYWORD_MATCH = 0.6;

/** What was found for one subject and phrase, and the pictures flagged as wrong for it. */
type Answer = { v: number; at: number; images: BoardImage[]; blocked: string[] };
type Candidate = { page: CommonsPage; info: NonNullable<CommonsPage['imageinfo']>[number] };

/**
 * Pictures for the board. The teacher names the thing (its Wikipedia article) and a search phrase, never a URL.
 * In order of trust:
 *   1. the picture Wikipedia's editors chose for that article,
 *   2. Commons pictures tagged as depicting it (structured data, P180),
 *   3. a keyword search, kept only when most of the subject's words are in the picture's title or description.
 *   4. only if all of that finds nothing: Openverse, which searches many other sites, with the same strict match.
 * Otherwise no picture: the board shows the teacher's icon, since no picture beats a wrong one. A picture the
 * learner flags as wrong is never used again for that subject. Only the answer is kept, so Commons is asked once
 * per subject; the browser loads the picture itself from its public address.
 */
@Injectable()
export class ImageService {
  private readonly log = new Logger(ImageService.name);
  private inflight = new Map<string, Promise<BoardImage[]>>();
  /** Requests queue here, one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Per site: after a 429, no requests until this time (Retry-After). */
  private coolUntil = new Map<string, number>();

  constructor(@Optional() @Inject(FILE_STORE) private readonly store: FileStore = new DiskFileStore()) {}

  /** Pictures for a subject, best first. */
  resolve(query: string, subject?: string): Promise<BoardImage[]> {
    const key = keyOf(query, subject);
    let p = this.inflight.get(key);
    if (!p) {
      p = this.answer(key, query, subject).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  private async answer(key: string, query: string, subject?: string): Promise<BoardImage[]> {
    const saved = await this.read(key);
    if (saved && Date.now() - saved.at < (saved.images.length ? HIT_RETRY_MS : MISS_RETRY_MS)) return saved.images;
    const blocked = saved?.blocked ?? [];
    try {
      const { images, sure } = await this.find(query.trim(), subject?.trim(), new Set(blocked));
      await this.write(key, { v: ANSWER_VERSION, at: sure ? Date.now() : Date.now() - HIT_RETRY_MS + MISS_RETRY_MS, images, blocked });
      return images;
    } catch (e) {
      // only a real answer is remembered: a failed search (Commons busy, offline) is tried again next time
      this.log.warn(`image search failed for "${key}": ${(e as Error).message}`);
      return saved?.images ?? [];
    }
  }

  /** The learner says this picture is wrong for this subject: never use it for it again, and find the next best. */
  async report(query: string, subject: string | undefined, source: string): Promise<BoardImage[]> {
    const key = keyOf(query, subject);
    const blocked = new Set((await this.read(key))?.blocked);
    blocked.add(source);
    await this.write(key, { v: ANSWER_VERSION, at: 0, images: [], blocked: [...blocked].slice(-50) });
    this.log.log(`picture flagged as wrong for "${key}": ${source}`);
    return this.resolve(query, subject);
  }

  private async read(key: string): Promise<Answer | null> {
    try {
      const saved = JSON.parse((await this.store.read(answerFile(key)))?.toString('utf8') ?? 'null') as Answer | null;
      return saved?.v === ANSWER_VERSION ? saved : null;
    } catch {
      return null;
    }
  }

  private write(key: string, answer: Answer) {
    return this.store.write(answerFile(key), Buffer.from(JSON.stringify(answer)));
  }

  private async find(query: string, subject: string | undefined, blocked: Set<string>): Promise<{ images: BoardImage[]; sure: boolean }> {
    const found: BoardImage[] = [];
    const add = (list: Candidate[] | null) => {
      for (const img of this.pick(list ?? [], blocked)) if (found.length < MAX_IMAGES && !found.some((f) => f.source === img.source)) found.push(img);
    };
    let failed: Error | null = null;
    const attempt = async <T>(what: string, run: () => Promise<T | null>): Promise<T | null> =>
      run().catch((e: Error) => {
        this.log.warn(`${what}: ${e.message}`);
        failed = e;
        return null;
      });

    // 1 and 2: the thing itself, through its Wikipedia article
    const article = subject ? await attempt(`wikipedia "${subject}"`, () => this.article(subject)) : null;
    if (article?.image) add(await attempt(`lead picture of "${article.title}"`, () => this.files([`File:${article.image}`])));
    if (article?.qid) {
      const depicts = await attempt(`depicts ${article.qid}`, () => this.searchFiles(`haswbstatement:P180=${article.qid}`));
      // among pictures that show the thing, prefer one whose title also names what the phrase asks for
      const words = subjectWords(query);
      add(depicts && depicts.sort((a, b) => overlap(words, b) - overlap(words, a) || (a.page.index ?? 99) - (b.page.index ?? 99)));
    }
    if (found.length) return { images: found, sure: true };

    // 3: keyword search, strict: the phrase, the subject, then the first subject words alone
    const words = subjectWords(subject ? `${subject} ${query}` : query);
    const need = Math.max(1, Math.ceil(subjectWords(subject ?? query).length * KEYWORD_MATCH));
    const core = subjectWords(subject ?? query).slice(0, 2).join(' ');
    const phrases = [...new Set([query, ...(subject ? [subject] : []), ...(core ? [core] : [])].map((q) => q.toLowerCase()))];
    const relevant = (list: Candidate[] | null) => (list ?? []).filter((c) => overlap(words, c) >= need).sort((a, b) => overlap(words, b) - overlap(words, a) || (a.page.index ?? 99) - (b.page.index ?? 99));
    for (const phrase of phrases) {
      add(relevant(await attempt(`commons search "${phrase}"`, () => this.searchFiles(phrase))));
      if (found.length) return { images: found, sure: true };
    }

    // 4: everywhere else. If Wikimedia itself failed, this answer is only kept for a day
    const sure = !failed;
    add(relevant(await attempt(`openverse "${subject ?? query}"`, () => this.searchOpenverse(subject ?? query))));
    if (!found.length && failed) throw failed; // not "no picture": a search itself failed, so try again next time
    return { images: found, sure };
  }

  /** The English Wikipedia article for a subject (following redirects; a disambiguation page falls back to search). */
  private async article(subject: string): Promise<{ title: string; image?: string; qid?: string } | null> {
    type Page = { title: string; missing?: boolean; index?: number; pageprops?: { page_image_free?: string; wikibase_item?: string; disambiguation?: string } };
    const props = { prop: 'pageprops', ppprop: 'page_image_free|wikibase_item|disambiguation', redirects: '1' };
    const usable = (p: Page | undefined) => (p && !p.missing && p.pageprops && p.pageprops.disambiguation === undefined ? p : null);
    const exact = usable((await this.api<{ query?: { pages?: Page[] } }>(WIKIPEDIA, { ...props, titles: subject })).query?.pages?.[0]);
    const words = subjectWords(subject);
    const page =
      exact ??
      ((await this.api<{ query?: { pages?: Page[] } }>(WIKIPEDIA, { ...props, generator: 'search', gsrsearch: subject, gsrlimit: '3' })).query?.pages ?? [])
        .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
        .map(usable)
        .find((p) => p && words.some((w) => p.title.toLowerCase().includes(w))) ??
      null;
    return page ? { title: page.title, image: page.pageprops?.page_image_free, qid: page.pageprops?.wikibase_item } : null;
  }

  /** Commons files by title, with what we need to judge them. */
  private async files(titles: string[]): Promise<Candidate[]> {
    const json = await this.api<{ query?: { pages?: CommonsPage[] } }>(COMMONS, { titles: titles.join('|'), ...IMAGE_INFO });
    return candidates(json.query?.pages ?? []);
  }

  /** A Commons file search (namespace 6), in search order. */
  private async searchFiles(search: string): Promise<Candidate[]> {
    const json = await this.api<{ query?: { pages?: CommonsPage[] } }>(COMMONS, { generator: 'search', gsrsearch: search, gsrnamespace: '6', gsrlimit: '12', ...IMAGE_INFO });
    return candidates(json.query?.pages ?? []).sort((a, b) => (a.page.index ?? 99) - (b.page.index ?? 99));
  }

  /** An Openverse search, in the shape of Commons candidates so the same checks apply. */
  private async searchOpenverse(search: string): Promise<Candidate[]> {
    const url = new URL(OPENVERSE);
    for (const [k, v] of Object.entries({ q: search, license: 'by,by-sa,cc0,pdm', page_size: '12', mature: 'false', excluded_source: 'wikimedia' })) url.searchParams.set(k, v);
    const res = await this.polite(url, 8000);
    if (!res.ok) throw new Error(`${url.host} ${res.status}`);
    const { results = [] } = (await res.json()) as { results?: OpenverseImage[] };
    return results.map((r, i) => {
      // originals from museums can be huge: take Openverse's smaller copy of those
      const huge = (r.width ?? 0) > 2600 || (r.height ?? 0) > 2600;
      const license = r.license === 'pdm' ? 'Public domain' : r.license === 'cc0' ? 'CC0' : `CC ${r.license.toUpperCase()} ${r.license_version ?? ''}`.trim();
      return {
        page: { title: r.title ?? '', index: i + 1 },
        info: {
          thumburl: huge ? r.thumbnail : r.url,
          width: r.width,
          height: r.height,
          mime: 'image/jpeg', // Openverse lists only web pictures, mostly without saying which kind
          descriptionurl: r.foreign_landing_url ?? r.url,
          extmetadata: { LicenseShortName: { value: license }, Artist: { value: r.creator ?? '' }, Credit: { value: r.source ?? 'Openverse' }, ImageDescription: { value: (r.tags ?? []).map((t) => t.name).join(' ') } },
        },
      };
    });
  }

  /** One request to Wikimedia or Openverse, queued behind the others and spaced out; a 429 pauses all of them for its Retry-After. */
  private polite(url: URL, timeoutMs: number): Promise<Response> {
    const run = async () => {
      if (Date.now() < (this.coolUntil.get(url.host) ?? 0)) throw new Error(`${url.host} rate limited, retry later`);
      const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429) {
        this.coolUntil.set(url.host, Date.now() + Math.min(24 * 3600, Number(res.headers.get('retry-after')) || 60) * 1000);
        throw new Error(`${url.host} 429 rate limited`);
      }
      return res;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined).then(() => new Promise((r) => setTimeout(r, REQUEST_GAP_MS)));
    return p;
  }

  private async api<T>(base: string, params: Record<string, string>): Promise<T> {
    const url = new URL(base);
    for (const [k, v] of Object.entries({ action: 'query', format: 'json', formatversion: '2', ...params })) url.searchParams.set(k, v);
    const res = await this.polite(url, 8000);
    if (!res.ok) throw new Error(`${url.host} ${res.status}`);
    const json = (await res.json()) as T & { error?: { code?: string } };
    if (json.error) throw new Error(`${url.host} ${json.error.code ?? 'error'}`); // e.g. cirrussearch-too-busy-error, sent with status 200
    return json;
  }

  /** The suitable candidates, with their public address and credit. */
  private pick(list: Candidate[], blocked: Set<string>): BoardImage[] {
    const out: BoardImage[] = [];
    for (const { page, info } of list) {
      if (!suitable(page, info) || blocked.has(info.descriptionurl ?? page.title)) continue;
      const license = plain(info.extmetadata?.LicenseShortName?.value);
      const named = [plain(info.extmetadata?.Artist?.value), plain(info.extmetadata?.Credit?.value)].find((x) => /\p{L}{2}/u.test(x));
      out.push({
        url: info.thumburl!,
        width: info.thumbwidth ?? info.width ?? 0,
        height: info.thumbheight ?? info.height ?? 0,
        title: page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
        credit: `${(named ?? 'Wikimedia Commons').slice(0, 80)} · ${license}`,
        source: info.descriptionurl ?? page.title,
      });
    }
    return out;
  }
}

const answerFile = (key: string) => `images/answers/${createHash('sha1').update(key).digest('hex')}.json`;

const IMAGE_INFO = {
  prop: 'imageinfo',
  iiprop: 'url|mime|size|extmetadata',
  iiurlwidth: '1280',
  iiextmetadatafilter: 'LicenseShortName|Artist|Credit|ImageDescription|ObjectName',
};

interface OpenverseImage {
  title?: string;
  url: string;
  thumbnail?: string;
  creator?: string;
  license: string;
  license_version?: string;
  source?: string;
  foreign_landing_url?: string;
  width?: number;
  height?: number;
  tags?: { name: string }[] | null;
}

interface CommonsPage {
  title: string;
  index?: number;
  imageinfo?: {
    thumburl?: string;
    thumbwidth?: number;
    thumbheight?: number;
    width?: number;
    height?: number;
    mime: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string }>;
  }[];
}

function candidates(pages: CommonsPage[]): Candidate[] {
  return pages.flatMap((page) => (page.imageinfo?.[0] ? [{ page, info: page.imageinfo[0] }] : []));
}

/** Free licence, a format the board can show, a usable size and shape, and nothing a learner should not meet. */
function suitable(page: CommonsPage, info: Candidate['info']): boolean {
  if (!info.thumburl?.startsWith('https://') || !MIME_OK.has(info.mime)) return false;
  if (UNSUITABLE.test(page.title) || UNSUITABLE.test(plain(info.extmetadata?.ImageDescription?.value).slice(0, 300))) return false;
  if ((info.width ?? 0) < 400 || (info.height ?? 0) < 250) return false;
  const ratio = (info.width ?? 1) / (info.height ?? 1);
  if (ratio > 3.2 || ratio < 0.4) return false; // banners and strips read badly on a board
  return LICENSE_OK.test(plain(info.extmetadata?.LicenseShortName?.value));
}

/** How many of the words appear in a picture's title, name or description. */
function overlap(words: string[], { page, info }: Candidate): number {
  const text = `${page.title} ${plain(info.extmetadata?.ObjectName?.value)} ${plain(info.extmetadata?.ImageDescription?.value).slice(0, 400)}`.toLowerCase();
  return new Set(words.filter((w) => text.includes(w))).size;
}

function keyOf(query: string, subject?: string): string {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return subject ? `${norm(subject)} | ${norm(query)}` : norm(query);
}

/** Commons metadata is HTML; the board needs plain text. */
function plain(html: string | undefined): string {
  return (html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Words that say how a picture looks, not what it is of: they must not make an off-topic picture win on their own. */
const GENERIC = new Set('top side front back view close closeup up whole round large small big little photo photograph picture image illustration diagram drawing of the and with in on a an for from'.split(' '));

/** The words of a search phrase that name its subject (deduplicated). */
export function subjectWords(phrase: string): string[] {
  return [
    ...new Set(
      phrase
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2 && !GENERIC.has(w)),
    ),
  ];
}
