// Pure LRU + TTL cache operations. No I/O, no timers, no input mutation.
// Requirements: 5.1-5.6
import { isDeepStrictEqual } from 'node:util';
import type { NarrationFacts } from './narrator.types';

export interface CacheEntry {
  text: string;
  facts: NarrationFacts;
  storedAtMs: number;
}

/** Insertion order is LRU order: first key = least recently used. */
export type NarrationCache = ReadonlyMap<string, CacheEntry>;

export interface CacheLookup {
  kind: 'hit' | 'miss' | 'stale-facts' | 'expired';
  entry?: CacheEntry;
}

export function lookupCache(
  cache: NarrationCache,
  key: string,
  nowMs: number,
  ttlSeconds: number,
  facts: NarrationFacts,
): CacheLookup {
  const entry = cache.get(key);
  if (entry === undefined) return { kind: 'miss' };
  // Expired entries are treated as absent: no entry is returned.
  if (nowMs - entry.storedAtMs > ttlSeconds * 1000) return { kind: 'expired' };
  if (isDeepStrictEqual(entry.facts, facts)) return { kind: 'hit', entry };
  return { kind: 'stale-facts', entry };
}

/** Insert or replace at the most recently used position; evict LRU entries above maxEntries. */
export function withEntry(
  cache: NarrationCache,
  key: string,
  entry: CacheEntry,
  maxEntries: number,
): NarrationCache {
  const next = new Map(cache);
  next.delete(key);
  next.set(key, entry);
  while (next.size > maxEntries) {
    const oldest = next.keys().next();
    if (oldest.done) break;
    next.delete(oldest.value);
  }
  return next;
}

/** Move an existing key to the most recently used position; storedAtMs is unchanged. */
export function touchEntry(cache: NarrationCache, key: string): NarrationCache {
  const next = new Map(cache);
  const entry = next.get(key);
  if (entry === undefined) return next;
  next.delete(key);
  next.set(key, entry);
  return next;
}
