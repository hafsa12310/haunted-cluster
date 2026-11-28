// Pure cache key. No I/O. Requirements: 5.1
import type { TriggerEvent } from './narrator.types';

/**
 * opened/resolved: `<fingerprint>:<kind>`; forecast: `memory:<service>:forecast`.
 */
export function cacheKey(event: TriggerEvent): string {
  if (event.kind === 'forecast') return `memory:${event.forecast.service}:forecast`;
  return `${event.incident.fingerprint}:${event.kind}`;
}
