import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { buildCorsOptions } from './config/cors-options';
import type { EngineConfig } from './config/engine-config';
import { CorsIoAdapter } from './engine/cors-io.adapter';

/**
 * Applies all HTTP and WebSocket setup that `main.ts` and integration tests share.
 *
 * - Trusts exactly one proxy hop when `TRUST_PROXY=true`, so the chaos rate
 *   limit keys on the real client address.
 * - Global `ValidationPipe` with `whitelist: true` for the chaos proxy bodies.
 * - Same CORS options on REST and Socket.IO.
 * - Shutdown hooks run `onModuleDestroy` on SIGTERM (docker stop).
 *
 * Requirements: haunted-house 9.8, 9.9, 9.10, 14.8
 */
export function configureApp(app: NestExpressApplication, config: EngineConfig): void {
  app.set('trust proxy', config.trustProxy ? 1 : false);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
  app.enableCors(buildCorsOptions(config.corsOrigin));
  app.useWebSocketAdapter(new CorsIoAdapter(app));
  app.enableShutdownHooks();
}
