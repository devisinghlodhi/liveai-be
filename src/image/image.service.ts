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
      p = this.find(key)
        .catch((e: Error) => {
          this.log.warn(`image search failed for "${key}": ${e.message}`);
          return null;
        })
        .then((image) => {
          this.index[key] = { at: Date.now(), image };
          writeFileSync(INDEX, JSON.stringify(this.index));
          return image;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  private async find(query: string): Promise<BoardImage | null> {
    // Commons search sometimes returns nothing for a filtered query that has plenty of results: try both ways,
    // then relax a long, specific phrase ("volcano eruption lava fountain" -> "volcano eruption")
    const words = query.split(' ');
    const shorter = words.length > 2 ? [words.slice(0, 2).join(' ')] : [];
    for (const search of [`${query} filetype:bitmap|drawing`, query, ...shorter.flatMap((q) => [`${q} filetype:bitmap|drawing`, q])]) {
      const found = await this.search(search).catch((e: Error) => (this.log.warn(`commons search "${search}": ${e.message}`), null));
      if (found) return found;
    }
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
    const json = (await res.json()) as { query?: { pages?: CommonsPage[] } };
    const pages = json.query?.pages ?? [];
    // relevance: search order, but a title naming more of the phrase's words goes first
    const words = search
      .toLowerCase()
      .replace(/filetype:\S+/, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2);
    const overlap = (title: string) => words.filter((w) => title.toLowerCase().includes(w)).length;
    const usable = pages
      .map((page) => ({ page, info: page.imageinfo?.[0] }))
      .filter(({ page, info }) => {
        if (!info?.thumburl || !MIME_OK.has(info.mime)) return false;
        if (UNSUITABLE.test(page.title)) return false;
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
