import { type MiddlewareConsumer, Module, type NestModule, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { LocalTokenGuard } from './auth/auth.js';
import { AuthController } from './auth/auth.controller.js';
import { CourseController } from './course/course.controller.js';
import { CourseService } from './course/course.service.js';
import { ApiController } from './http/api.controller.js';
import { ImageController } from './image/image.controller.js';
import { ImageService } from './image/image.service.js';
import { KeysController } from './keys/keys.controller.js';
import { KeysService } from './keys/keys.service.js';
import { learnerMiddleware } from './learner/learner.js';
import { LessonService } from './lesson/lesson.service.js';
import { SessionService } from './lesson/session.service.js';
import { LlmRegistry } from './llm/llm.registry.js';
import { PromptBuilder } from './llm/prompt.builder.js';
import { StorageModule } from './storage/storage.module.js';
import { SttController } from './stt/stt.controller.js';
import { TtsController } from './tts/tts.controller.js';
import { TtsService } from './tts/tts.service.js';
import { TutorController } from './tutor/tutor.controller.js';
import { TutorService } from './tutor/tutor.service.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'liveai-be',
    }),
    StorageModule,
  ],
  controllers: [ApiController, CourseController, TtsController, SttController, ImageController, KeysController, TutorController, AuthController],
  providers: [
    { provide: APP_GUARD, useClass: LocalTokenGuard },
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
    LlmRegistry,
    PromptBuilder,
    SessionService,
    LessonService,
    CourseService,
    TtsService,
    ImageService,
    KeysService,
    TutorService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(learnerMiddleware).forRoutes('{*path}');
  }
}
