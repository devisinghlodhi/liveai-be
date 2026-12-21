import { mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { env } from '../config/env.js';
import type { PrismaService } from './prisma.service.js';

/** Where voice clips and pictures are kept: files in the data dir, or database rows when hosted. */
export interface FileStore {
  read(name: string): Promise<Buffer | null>;
  write(name: string, bytes: Buffer): Promise<void>;
}
export const FILE_STORE = Symbol('FileStore');

export class DiskFileStore implements FileStore {
  read(name: string) {
    return readFile(join(env.dataDir, name)).catch(() => null);
  }
  async write(name: string, bytes: Buffer) {
    const file = join(env.dataDir, name);
    mkdirSync(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
}

export class DbFileStore implements FileStore {
  constructor(private readonly db: PrismaService) {}
  async read(name: string) {
    const row = await this.db.storedFile.findUnique({ where: { name } });
    return row ? Buffer.from(row.bytes) : null;
  }
  async write(name: string, bytes: Buffer) {
    const data = { bytes: new Uint8Array(bytes), usedAt: new Date() };
    await this.db.storedFile.upsert({ where: { name }, create: { name, ...data }, update: data });
  }
}
