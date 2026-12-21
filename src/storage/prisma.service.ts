import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { PrismaLibSql } from '@prisma/adapter-libsql';

// Only the driver in use is loaded: better-sqlite3 is a native module that isn't installed when hosted.
const localDriver = '@prisma/adapter-better-sqlite3';
const adapter = env.remoteDb
  ? new PrismaLibSql({ url: env.databaseUrl, authToken: env.databaseToken || undefined })
  : new ((await import(localDriver)) as { PrismaBetterSqlite3: new (o: { url: string }) => PrismaLibSql }).PrismaBetterSqlite3({ url: env.databaseUrl });

/** SQLite: a file on your own computer, or a hosted libSQL database (Turso) with the same schema and queries. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
