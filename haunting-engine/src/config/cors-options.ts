import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/**
 * CORS options shared by the HTTP app (`enableCors`) and the Socket.IO adapter,
 * so the two never drift. `Retry-After` is exposed so the browser can read it
 * on a 429 from the chaos proxy.
 *
 * Requirements: 14.8
 */
export function buildCorsOptions(origin: string): CorsOptions {
  return { origin, methods: ['GET', 'POST', 'OPTIONS'], exposedHeaders: ['Retry-After'] };
}
