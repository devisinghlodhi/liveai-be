import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { BoardImage } from '@liveai/protocol';
import { env } from '../config/env.js';
import { DiskFileStore, FILE_STORE, type FileStore } from '../storage/file-store.js';

const INDEX = 'images/index.json';
/** Bump when the way pictures are chosen changes: older answers are looked up again (files already saved are reused). */
const INDEX_VERSION = 2;
/** Wikimedia asks automated clients for a descriptive User-Agent; a generic one, no personal details. */
const UA = 'AIVisualTutor/0.1 (local learning app; images from Wikimedia Commons)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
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
const MAX_BYTES = 4 * 1024 * 1024;
/** Wikimedia rate-limits anonymous clients: send one request at a time, at least this far apart. */
const REQUEST_GAP_MS = 250;
/** In a plain keyword search, this share of the subject words must appear in the picture's title or description. */
const KEYWORD_MATCH = 0.6;
export const IMAGE_FILE_RE = /^[a-f0-9]{24}\.(jpg|png|webp)$/;

type IndexEntry = { at: number; image: BoardImage | null };
type IndexFile = { v: number; entries: Record<string, IndexEntry>; blocked: Record<string, string[]> };
type Candidate = { page: CommonsPage; info: NonNullable<CommonsPage['imageinfo']>[number] };

/**
 * Pictures for the board. The teacher names the thing (its Wikipedia article) and a search phrase, never a URL.
 * In order of trust:
 *   1. the picture Wikipedia's editors chose for that article,
 *   2. Commons pictures tagged as depicting it (structured data, P180),
 *   3. a keyword search, kept only when most of the subject's words are in the picture's title or description.
 * Otherwise no picture: the board shows the teacher's icon, since no picture beats a wrong one. A picture the
 * learner flags as wrong is never used again for that subject. Copies are kept in the data dir, so replays work
 * offline and Commons is asked once per subject.
 */
@Injectable()
export class ImageService {
  private readonly log = new Logger(ImageService.name);
  private index: IndexFile = { v: INDEX_VERSION, entries: {}, blocked: {} };
  private inflight = new Map<string, Promise<BoardImage | null>>();
  /** Requests to Wikimedia queue here, one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  /** After a 429, no requests until this time (Retry-After). */
  private coolUntil = 0;

  private loaded = false;

  constructor(@Optional() @Inject(FILE_STORE) private readonly store: FileStore = new DiskFileStore()) {}

  /** Read the index once; hosted, every time, since another copy of the server may have added to it. */
  private async load() {
    if (this.loaded && !env.remoteDb) return;
    this.loaded = true;
    try {
      const bytes = await this.store.read(INDEX);
      const saved = bytes ? (JSON.parse(bytes.toString('utf8')) as Partial<IndexFile>) : null;
      // an index from an older way of choosing is dropped (its answers may be wrong); flags are kept
      if (saved?.v === INDEX_VERSION) this.index = { v: INDEX_VERSION, entries: saved.entries ?? {}, blocked: saved.blocked ?? {} };
    } catch {
      /* start empty */
    }
  }

  async file(name: string): Promise<Buffer | null> {
    return IMAGE_FILE_RE.test(name) ? this.store.read(`images/${name}`) : null;
  }

  async resolve(query: string, subject?: string): Promise<BoardImage | null> {
    await this.load();
    const key = keyOf(query, subject);
    const hit = this.index.entries[key];
    if (hit && (hit.image ? await this.file(hit.image.file) : Date.now() - hit.at < MISS_RETRY_MS)) return hit.image;
    let p = this.inflight.get(key);
    if (!p) {
      // only a real answer is remembered: a failed search (Commons busy, offline) is tried again next time
      p = this.find(query.trim(), subject?.trim(), new Set(this.index.blocked[key] ?? []))
        .then(
          async (image) => {
            await this.load();
            this.index.entries[key] = { at: Date.now(), image };
            await this.save();
            return image;
          },
          (e: Error) => {
            this.log.warn(`image search failed for "${key}": ${e.message}`);
            return null;
          },
        )
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** The learner says this picture is wrong for this subject: never use it for it again, and find the next best. */
  async report(query: string, subject: string | undefined, source: string): Promise<BoardImage | null> {
    await this.load();
    const key = keyOf(query, subject);
    const blocked = new Set(this.index.blocked[key] ?? []);
    blocked.add(source);
    this.index.blocked[key] = [...blocked].slice(-50);
    delete this.index.entries[key];
    await this.save();
    this.log.log(`picture flagged as wrong for "${key}": ${source}`);
    return this.resolve(query, subject);
  }

  private save() {
    return this.store.write(INDEX, Buffer.from(JSON.stringify(this.index)));
  }

  private async find(query: string, subject: string | undefined, blocked: Set<string>): Promise<BoardImage | null> {
    let failed: Error | null = null;
    const attempt = async <T>(what: string, run: () => Promise<T | null>): Promise<T | null> =>
      run().catch((e: Error) => {
        this.log.warn(`${what}: ${e.message}`);
        failed = e;
        return null;
      });

    // 1 and 2: the thing itself, through its Wikipedia article
    const article = subject ? await attempt(`wikipedia "${subject}"`, () => this.article(subject)) : null;
    if (article?.image) {
      const found = await attempt(`lead picture of "${article.title}"`, async () => this.pick(await this.files([`File:${article.image}`]), blocked));
      if (found) return found;
    }
    if (article?.qid) {
      const depicts = await attempt(`depicts ${article.qid}`, () => this.searchFiles(`haswbstatement:P180=${article.qid}`));
      // among pictures that show the thing, prefer one whose title also names what the phrase asks for
      const words = subjectWords(query);
      const found = depicts && (await this.pick(depicts.sort((a, b) => overlap(words, b) - overlap(words, a) || (a.page.index ?? 99) - (b.page.index ?? 99)), blocked));
      if (found) return found;
    }

    // 3: keyword search, strict: the phrase, the subject, then the first subject words alone
    const words = subjectWords(subject ? `${subject} ${query}` : query);
    const need = Math.max(1, Math.ceil(subjectWords(subject ?? query).length * KEYWORD_MATCH));
    const core = subjectWords(subject ?? query).slice(0, 2).join(' ');
    const phrases = [...new Set([query, ...(subject ? [subject] : []), ...(core ? [core] : [])].map((q) => q.toLowerCase()))];
    for (const phrase of phrases) {
      const results = await attempt(`commons search "${phrase}"`, () => this.searchFiles(phrase));
      if (!results) continue;
      const relevant = results.filter((c) => overlap(words, c) >= need).sort((a, b) => overlap(words, b) - overlap(words, a) || (a.page.index ?? 99) - (b.page.index ?? 99));
      const found = await this.pick(relevant, blocked);
      if (found) return found;
    }
    if (failed) throw failed; // not "no picture": a search itself failed, so try again next time
    return null;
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

  /** One request to Wikimedia, queued behind the others and spaced out; a 429 pauses all of them for its Retry-After. */
  private polite(url: URL, timeoutMs: number): Promise<Response> {
    const run = async () => {
      if (Date.now() < this.coolUntil) throw new Error(`${url.host} rate limited, retry later`);
      const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429) {
        this.coolUntil = Date.now() + Math.min(600, Number(res.headers.get('retry-after')) || 60) * 1000;
        throw new Error(`${url.host} 429 rate limited`);
      }
      await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
      return res;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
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

  /** The first suitable candidate, downloaded and credited. */
  private async pick(list: Candidate[], blocked: Set<string>): Promise<BoardImage | null> {
    for (const { page, info } of list) {
      if (!suitable(page, info) || blocked.has(info.descriptionurl ?? page.title)) continue;
      const saved = await this.download(info.thumburl!).catch((e: Error) => {
        if (/429/.test(e.message)) throw e; // rate limited: a failure, not "no picture"
        return null;
      });
      if (!saved) continue;
      const license = plain(info.extmetadata?.LicenseShortName?.value);
      const named = [plain(info.extmetadata?.Artist?.value), plain(info.extmetadata?.Credit?.value)].find((x) => /\p{L}{2}/u.test(x));
      return {
        file: saved.file,
        width: info.thumbwidth ?? info.width ?? 0,
        height: info.thumbheight ?? info.height ?? 0,
        title: page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
        credit: `${(named ?? 'Wikimedia Commons').slice(0, 80)} · ${license}`,
        source: info.descriptionurl ?? page.title,
      };
    }
    return null;
  }

  private async download(src: string): Promise<{ file: string } | null> {
    const res = await this.polite(new URL(src), 12000);
    const type = res.headers.get('content-type') ?? '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('jpeg') ? 'jpg' : null;
    if (!res.ok || !ext) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) return null;
    const file = `${createHash('sha1').update(src).digest('hex').slice(0, 24)}.${ext}`;
    await this.store.write(`images/${file}`, bytes);
    return { file };
  }
}

const IMAGE_INFO = {
  prop: 'imageinfo',
  iiprop: 'url|mime|size|extmetadata',
  iiurlwidth: '1280',
  iiextmetadatafilter: 'LicenseShortName|Artist|Credit|ImageDescription|ObjectName',
};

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
  if (!info.thumburl || !MIME_OK.has(info.mime)) return false;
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
