import { Global, Module } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service.js';
import { env } from '../config/env.js';
import { DbFileStore, DiskFileStore, FILE_STORE } from './file-store.js';
import { GenerationsRepository } from './generations.repository.js';
import { CoursesRepository } from './courses.repository.js';
import { LessonsRepository } from './lessons.repository.js';
import { PrismaService } from './prisma.service.js';
import { ReuseService } from './reuse.service.js';
import { SettingsService } from './settings.service.js';
import { UsageService } from './usage.service.js';

@Global()
@Module({
  providers: [
    { provide: FILE_STORE, inject: [PrismaService], useFactory: (db: PrismaService) => (env.remoteDb ? new DbFileStore(db) : new DiskFileStore()) },
    GenerationsRepository,
    PrismaService, LessonsRepository, CoursesRepository, SettingsService, UsageService, ApiKeysService, ReuseService],
  exports: [FILE_STORE, GenerationsRepository, PrismaService, LessonsRepository, CoursesRepository, SettingsService, UsageService, ApiKeysService, ReuseService],
})
export class StorageModule {}
