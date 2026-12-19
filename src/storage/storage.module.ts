import { Global, Module } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service.js';
import { CoursesRepository } from './courses.repository.js';
import { LessonsRepository } from './lessons.repository.js';
import { PrismaService } from './prisma.service.js';
import { SettingsService } from './settings.service.js';
import { UsageService } from './usage.service.js';

@Global()
@Module({
  providers: [PrismaService, LessonsRepository, CoursesRepository, SettingsService, UsageService, ApiKeysService],
  exports: [PrismaService, LessonsRepository, CoursesRepository, SettingsService, UsageService, ApiKeysService],
})
export class StorageModule {}
