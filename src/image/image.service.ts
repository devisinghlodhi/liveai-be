import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import type { BoardImage } from '@liveai/protocol';
import { env } from '../config/env.js';

const DIR = join(env.dataDir, 'images');
const INDEX = join(DIR, 'index.json');
/** Wikimedia asks automated clients for a descriptive User-Agent; a generic one, no personal details. */
const UA = 'AIVisualTutor/0.1 (local learning app; images from Wikimedia Commons)';
const API = 'https://commons.wikimedia.org/w/api.php';
/** Freely reusable licences only; anything else is skipped. */
const LICENSE_OK = /^(public domain|pd|cc0|cc[ -]by(-sa)?([ -]\d(\.\d)?)?)/i;
const MIME_OK = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);
/** Pictures a learner should not meet unasked: graphic, medical-gore or adult content, judged by the title. */
const UNSUITABLE = /autops|dissect|cadaver|corpse|dead body|gore|wound|injur|surgery|surgical|blood|lesion|necrop|execution|nude|naked|nsfw|sexual|porn|erotic|lingerie/i;
const MISS_RETRY_MS = 24 * 3600 * 1000;
const MAX_BYTES = 4 * 1024 * 1024;
export const IMAGE_FILE_RE = /^[a-f0-9]{24}\.(jpg|png|webp)$/;

type IndexEntry = { at: number; image: BoardImage | null };

/**
 * Pictures for the board. The teacher names a search phrase, never a URL; this finds a freely licensed picture
 * on Wikimedia Commons, keeps a copy in the data dir (so replays work offline and Commons is asked once per
 * phrase), and returns it with its credit line. A phrase with no suitable picture is remembered as a miss for
 * a day, and the board shows an icon instead.
 */
@Injectable()
export class ImageService {
  private readonly log = new Logger(ImageService.name);
  private index: Record<string, IndexEntry> = {};
  private inflight = new Map<string, Promise<BoardImage | null>>();

  constructor() {
    mkdirSync(DIR, { recursive: true });
    try {
      if (existsSync(INDEX)) this.index = JSON.parse(readFileSync(INDEX, 'utf8')) as Record<string, IndexEntry>;
    } catch {
      this.index = {};
    }
  }

  filePath(name: string): string | null {
    return IMAGE_FILE_RE.test(name) && existsSync(join(DIR, name)) ? join(DIR, name) : null;
  }

  resolve(query: string): Promise<BoardImage | null> {
    const key = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const hit = this.index[key];
    if (hit && (hit.image ? this.filePath(hit.image.file) : Date.now() - hit.at < MISS_RETRY_MS)) return Promise.resolve(hit.image);
    let p = this.inflight.get(key);
    if (!p) {
      // only a real answer is remembered: a failed search (Commons busy, offline) is tried again next time
      p = this.find(key)
        .then(
          (image) => {
            this.index[key] = { at: Date.now(), image };
            writeFileSync(INDEX, JSON.stringify(this.index));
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

  private async find(query: string): Promise<BoardImage | null> {
    // Commons search sometimes returns nothing for a filtered query that has plenty of results: try both ways,
    // then relax to the first subject words ("whole round pizza top view" -> "pizza", "volcano eruption lava fountain" -> "volcano eruption")
    const core = subjectWords(query).slice(0, 2).join(' ');
    const shorter = core && core !== query.toLowerCase() ? [core] : [];
    let failed: Error | null = null;
    for (const search of [`${query} filetype:bitmap|drawing`, query, ...shorter.flatMap((q) => [`${q} filetype:bitmap|drawing`, q])]) {
      const found = await this.search(search).catch((e: Error) => ((failed = e), null));
      if (found) return found;
    }
    if (failed) throw failed; // not "no picture": the search itself failed
    return null;
  }

  private async search(search: string): Promise<BoardImage | null> {
    const url = new URL(API);
    for (const [k, v] of Object.entries({
      action: 'query',
      format: 'json',
      formatversion: '2',
      generator: 'search',
      gsrsearch: search,
      gsrnamespace: '6',
      gsrlimit: '12',
      prop: 'imageinfo',
      iiprop: 'url|mime|size|extmetadata',
      iiurlwidth: '1280',
      iiextmetadatafilter: 'LicenseShortName|Artist|Credit|ImageDescription',
    }))
      url.searchParams.set(k, v);
    const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`commons ${res.status}`);
    const json = (await res.json()) as { query?: { pages?: CommonsPage[] }; error?: { code?: string } };
    if (json.error) throw new Error(`commons ${json.error.code ?? 'error'}`); // e.g. cirrussearch-too-busy-error, sent with status 200
    const pages = json.query?.pages ?? [];
    // relevance: the title must name the subject ("pizza", not just "whole round"); more subject words first, then search order
    const words = subjectWords(search.replace(/filetype:\S+/, ''));
    const overlap = (title: string) => words.filter((w) => title.toLowerCase().includes(w)).length;
    const usable = pages
      .map((page) => ({ page, info: page.imageinfo?.[0] }))
      .filter(({ page, info }) => {
        if (!info?.thumburl || !MIME_OK.has(info.mime)) return false;
        if (UNSUITABLE.test(page.title)) return false;
        if (words.length && !overlap(page.title)) return false; // off-topic: a cake for "pizza top view"
        if ((info.width ?? 0) < 400 || (info.height ?? 0) < 250) return false;
        const ratio = (info.width ?? 1) / (info.height ?? 1);
        if (ratio > 3.2 || ratio < 0.4) return false; // banners and strips read badly on a board
        return LICENSE_OK.test(plain(info.extmetadata?.LicenseShortName?.value));
      })
      .sort((a, b) => overlap(b.page.title) - overlap(a.page.title) || (a.page.index ?? 99) - (b.page.index ?? 99));
    for (const { page, info } of usable) {
      if (!info?.thumburl) continue;
      const saved = await this.download(info.thumburl);
      if (!saved) continue;
      const license = plain(info.extmetadata?.LicenseShortName?.value);
      const named = [plain(info.extmetadata?.Artist?.value), plain(info.extmetadata?.Credit?.value)].find((x) => /\p{L}{2}/u.test(x));
      return {
        file: saved.file,
        width: info.thumbwidth ?? info.width ?? 0,
        height: info.thumbheight ?? info.height ?? 0,
        title: page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
        credit: `${(named ?? 'Wikimedia Commons').slice(0, 80)} · ${license}`,
        source: info.descriptionurl ?? '',
      };
    }
    return null;
  }

  private async download(src: string): Promise<{ file: string } | null> {
    const res = await fetch(src, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(12000) });
    const type = res.headers.get('content-type') ?? '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('jpeg') ? 'jpg' : null;
    if (!res.ok || !ext) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) return null;
    const file = `${createHash('sha1').update(src).digest('hex').slice(0, 24)}.${ext}`;
    writeFileSync(join(DIR, file), bytes);
    return { file };
  }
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

/** The words of a search phrase that name its subject. */
export function subjectWords(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !GENERIC.has(w));
}
