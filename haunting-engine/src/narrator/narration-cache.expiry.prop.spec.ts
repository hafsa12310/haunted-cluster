import * as fc from 'fast-check';
import {
  lookupCache,
  touchEntry,
  withEntry,
  type CacheEntry,
  type NarrationCache,
} from './narration-cache';
import { narrationFactsArb } from './test-support';

const NUM_RUNS = 100;

describe('narration cache expiry properties', () => {
  // Feature: ghost-narrator, Property 9: Cache entries expire by elapsed time, and reuse does not extend their age
  // **Validates: Requirements 5.6**
  it('Property 9: expired exactly when elapsed > ttl, regardless of touches', () => {
    fc.assert(
      fc.property(
        narrationFactsArb,
        fc.integer({ min: 1, max: 3600 }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 8_000_000 }),
        fc.array(fc.constantFrom('k', 'other', 'missing'), { maxLength: 10 }),
        (facts, ttlSeconds, storedAtMs, elapsedMs, touches) => {
          const entry: CacheEntry = { text: 'boo', facts: structuredClone(facts), storedAtMs };
          let cache: NarrationCache = withEntry(
            new Map(),
            'other',
            { text: 'x', facts: structuredClone(facts), storedAtMs },
            10,
          );
          cache = withEntry(cache, 'k', entry, 10);
          for (const key of touches) cache = touchEntry(cache, key);

          expect(cache.get('k')?.storedAtMs).toBe(storedAtMs);

          const nowMs = storedAtMs + elapsedMs;
          const result = lookupCache(cache, 'k', nowMs, ttlSeconds, structuredClone(facts));
          const shouldExpire = elapsedMs > ttlSeconds * 1000;
          expect(result.kind === 'expired').toBe(shouldExpire);
          expect(result.kind).toBe(shouldExpire ? 'expired' : 'hit');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 9: boundary, elapsed == ttl is not expired and ttl + 1ms is expired', () => {
    fc.assert(
      fc.property(
        narrationFactsArb,
        fc.integer({ min: 1, max: 3600 }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.nat({ max: 5 }),
        (facts, ttlSeconds, storedAtMs, touchCount) => {
          let cache: NarrationCache = new Map([
            ['k', { text: 'boo', facts: structuredClone(facts), storedAtMs }],
          ]);
          for (let i = 0; i < touchCount; i++) cache = touchEntry(cache, 'k');
          const ttlMs = ttlSeconds * 1000;

          expect(lookupCache(cache, 'k', storedAtMs + ttlMs, ttlSeconds, structuredClone(facts)).kind).toBe('hit');
          expect(lookupCache(cache, 'k', storedAtMs + ttlMs + 1, ttlSeconds, structuredClone(facts)).kind).toBe(
            'expired',
          );
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
