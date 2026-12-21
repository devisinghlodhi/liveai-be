import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { env } from './config/env.js';

const app = await NestFactory.create(AppModule, {
  instrument: ObserveInstrument,
});
app.enableCors({ origin: env.webOrigins, credentials: true, exposedHeaders: ['x-tts-cache'] });
app.enableShutdownHooks();
await app.init();

// listen() is not awaited: Vercel replaces it to pick up the server, so it never reports back there, and requests only
// start once this file has finished loading. The slow part (init) is awaited above, as Vercel waits only a moment for
// listen() after that.
// On your own computer: localhost only, never a public interface.
const listening = env.hosted ? app.listen(env.port) : app.listen(env.port, env.host);
listening.then(
  () => {
    const log = new Logger('Bootstrap');
    log.log(`AI Visual Tutor API on http://${env.host}:${env.port} (data: ${env.dataDir})`);
    if (env.anthropicApiKeyInEnv) log.warn('ANTHROPIC_API_KEY is set. The claude-agent-sdk provider strips it so it uses your Claude login; use TUTOR_ANTHROPIC_API_KEY for the anthropic-api provider.');
  },
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
