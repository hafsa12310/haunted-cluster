import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { ConfigError, EngineConfig, loadEngineConfig } from './config/engine-config';

/**
 * Haunting-engine entry point.
 *
 * - Validates the environment before the Nest app is created, so a
 *   misconfigured container exits immediately with a clear message.
 * - Applies the shared setup in `configureApp` (pipes, CORS, Socket.IO adapter,
 *   trust proxy, shutdown hooks).
 * - Listens on `PORT` (default 4000).
 *
 * Requirements: 9.1, 9.5, 13.1, 13.3, haunted-house 9.8, 9.9, 9.10, 14.8
 */
function loadConfigOrExit(): EngineConfig {
  try {
    return loadEngineConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[Bootstrap] ${error.message}. Exiting.`);
      process.exit(1);
    }
    throw error;
  }
}

async function bootstrap(): Promise<void> {
  const config = loadConfigOrExit();

  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config));
  configureApp(app, config);

  await app.listen(config.port);
}

bootstrap();
