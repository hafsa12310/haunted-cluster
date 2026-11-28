/**
 * Ghost narrator configuration, read from environment variables by
 * `loadEngineConfig` (see `config/engine-config.ts`).
 *
 * Requirements: ghost-narrator 1.2, 6.10, 8.2-8.7, 11.1
 */

/** Hard upper bound for NARRATOR_MAX_CHARS. */
export const NARRATOR_MAX_CHARS_CEILING = 600;

export interface NarratorConfig {
  /** NARRATOR_ENABLED, default true. */
  enabled: boolean;
  /** NARRATOR_PROVIDER, default 'openai'. Must be 'openai' while active. */
  provider: 'openai';
  /** NARRATOR_MODEL, default 'gpt-4o-mini'. */
  model: string;
  /** NARRATOR_BASE_URL, default 'https://api.openai.com/v1'. */
  baseUrl: string;
  /** NARRATOR_API_KEY, default '' (empty means inactive). Never logged. */
  apiKey: string;
  /** NARRATOR_TIMEOUT_MS, default 4000. */
  timeoutMs: number;
  /** NARRATOR_MAX_CALLS_PER_MINUTE, default 10. */
  maxCallsPerMinute: number;
  /** NARRATOR_MAX_CALLS_PER_DAY, default 200. */
  maxCallsPerDay: number;
  /** NARRATOR_MAX_CHARS, default 400, at most NARRATOR_MAX_CHARS_CEILING. */
  maxChars: number;
  /** NARRATOR_CACHE_MAX_ENTRIES, default 200. */
  cacheMaxEntries: number;
  /** NARRATOR_CACHE_TTL_SECONDS, default 600. */
  cacheTtlSeconds: number;
  /** Derived: enabled and the key is non-empty after trimming. */
  active: boolean;
}
