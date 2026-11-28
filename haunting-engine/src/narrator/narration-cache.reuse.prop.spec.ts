import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import { deepFreeze } from '../intelligence/test-support';
import { lookupCache, type CacheEntry, type NarrationCache } from './narration-cache';
import type { NarrationFacts } from './narrator.types';
import { narrationFactsArb } from './test-support';

const NUM_RUNS = 100;

/** Returns a copy of facts with exactly one present field changed to a different value. */
function mutateField(facts: NarrationFacts, index: number): NarrationFacts {
  const copy = structuredClone(facts) as unknown as Record<string, unknown>;
  const keys = Object.keys(copy);
  const key = keys[index % keys.length];
  const value = copy[key];
  if (typeof value === 'number') copy[key] = value + 1;
  else if (typeof value === 'string') copy[key] = `${value}-changed`;
  else if (Array.isArray(value)) copy[key] = [...value, 'extra'];
  else copy[key] = 'changed';
  return copy as unknown as NarrationFacts;
}

describe('narration cache reuse properties', () => {
  // Feature: ghost-narrator, Property 7: Cache reuse never serves stale facts
  // **Validates: Requirements 5.2, 5.3, 11.4**
  it('Property 7: unexpired entries hit only when facts are deeply equal', () => {
    fc.assert(
      fc.property(
        narrationFactsArb,
        fc.nat(),
        fc.integer({ min: 1, max: 3600 }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (facts, fieldIndex, ttlSeconds, storedAtMs, ageFraction) => {
          const nowMs = storedAtMs + Math.floor(ageFraction * ttlSeconds * 1000);
          const entry: CacheEntry = { text: 'boo', facts: structuredClone(facts), storedAtMs };
          const cache: NarrationCache = new Map([['k', entry]]);
          const cacheBefore = structuredClone(entry);

          // (a) equal facts (deep-equal copy) -> hit
          const equalCopy = structuredClone(facts);
          const hit = lookupCache(cache, 'k', nowMs, ttlSeconds, equalCopy);
          expect(hit.kind).toBe('hit');
          expect(hit.entry).toBe(entry);

          // (b) any single differing field -> stale-facts
          const changed = mutateField(facts, fieldIndex);
          expect(isDeepStrictEqual(changed, facts)).toBe(false);
          const changedBefore = structuredClone(changed);
          const stale = lookupCache(cache, 'k', nowMs, ttlSeconds, changed);
          expect(stale.kind).toBe('stale-facts');
          expect(stale.entry).toBe(entry);

          // inputs are not mutated
          expect(entry).toEqual(cacheBefore);
          expect(cache.size).toBe(1);
          expect(changed).toEqual(changedBefore);
          expect(equalCopy).toEqual(facts);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 7: lookup does not mutate frozen inputs', () => {
    fc.assert(
      fc.property(narrationFactsArb, (facts) => {
        const entry = deepFreeze({ text: 't', facts: structuredClone(facts), storedAtMs: 0 });
        const cache: NarrationCache = new Map([['k', entry]]);
        const frozenFacts = deepFreeze(structuredClone(facts));
        expect(() => lookupCache(cache, 'k', 1000, 10, frozenFacts)).not.toThrow();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
