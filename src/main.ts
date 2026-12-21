import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  app.enableCors({ origin: env.webOrigins, credentials: true, exposedHeaders: ['x-tts-cache'] });
  app.enableShutdownHooks();
  // on your own computer: localhost only, never a public interface
  if (env.hosted) await app.listen(env.port);
  else await app.listen(env.port, env.host);
  const log = new Logger('Bootstrap');
  log.log(`AI Visual Tutor API on http://${env.host}:${env.port} (data: ${env.dataDir})`);
  if (env.anthropicApiKeyInEnv) log.warn('ANTHROPIC_API_KEY is set. The claude-agent-sdk provider strips it so it uses your Claude login; use TUTOR_ANTHROPIC_API_KEY for the anthropic-api provider.');
}
await bootstrap();
