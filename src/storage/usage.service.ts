import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

export interface UsageEntry {
  provider: string;
  model?: string | null;
  kind: string;
  ttftMs?: number;
  firstLineMs?: number;
  totalMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  promptChars?: number;
  validLines?: number;
  droppedLines?: number;
  error?: string;
}

@Injectable()
export class UsageService {
  private readonly log = new Logger('Usage');
  constructor(private readonly db: PrismaService) {}

  async record(e: UsageEntry) {
    this.log.log(`${e.kind} ${e.provider}/${e.model ?? '-'} ttft=${e.ttftMs ?? '-'}ms firstLine=${e.firstLineMs ?? '-'}ms total=${e.totalMs ?? '-'}ms lines=${e.validLines ?? 0}/${(e.validLines ?? 0) + (e.droppedLines ?? 0)}${e.error ? ` error=${e.error}` : ''}`);
    try {
      await this.db.usageLog.create({ data: { ...e, model: e.model ?? null } });
    } catch (err) {
      this.log.warn(`usage log failed: ${(err as Error).message}`);
    }
  }

  recent(limit = 50) {
    return this.db.usageLog.findMany({ orderBy: { id: 'desc' }, take: limit });
  }
}
