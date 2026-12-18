import { Global, Module } from '@nestjs/common';
import { LessonsRepository } from './lessons.repository.js';
import { PrismaService } from './prisma.service.js';
import { SettingsService } from './settings.service.js';
import { UsageService } from './usage.service.js';

@Global()
@Module({
  providers: [PrismaService, LessonsRepository, SettingsService, UsageService],
  exports: [PrismaService, LessonsRepository, SettingsService, UsageService],
})
export class StorageModule {}
