import * as fc from 'fast-check';
import { touchEntry, withEntry, type CacheEntry, type NarrationCache } from './narration-cache';
import { narrationFactsArb } from './test-support';

const NUM_RUNS = 100;

type Op =
  | { kind: 'with'; key: string; storedAtMs: number; facts: CacheEntry['facts'] }
  | { kind: 'touch'; key: string };

// A small key space makes replacements, touches of present keys and evictions frequent.
const keyArb = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g');

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('with' as const),
    key: keyArb,
    storedAtMs: fc.integer({ min: 0, max: 1_000_000 }),
    facts: narrationFactsArb,
  }),
  fc.record({ kind: fc.constant('touch' as const), key: keyArb }),
);

describe('narration cache LRU properties', () => {
  // Feature: ghost-narrator, Property 8: Cache size invariant and LRU eviction
  // **Validates: Requirements R5.5**
  it('Property 8: size never exceeds maxEntries and evictions remove the least recently used key', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.array(opArb, { minLength: 0, maxLength: 60 }),
        (maxEntries, ops) => {
          let cache: NarrationCache = new Map();
          // Model: keys ordered from least to most recently used.
          let recency: string[] = [];

          for (const op of ops) {
            const before = cache;
            const beforeKeys = [...before.keys()];

            if (op.kind === 'with') {
              const entry: CacheEntry = { text: op.key, facts: op.facts, storedAtMs: op.storedAtMs };
              cache = withEntry(before, op.key, entry, maxEntries);
              recency = recency.filter((k) => k !== op.key);
              recency.push(op.key);
              const evicted: string[] = [];
              while (recency.length > maxEntries) evicted.push(recency.shift() as string);

              // Evicted keys are exactly the model's LRU keys.
              const removed = beforeKeys.filter((k) => !cache.has(k));
              expect(removed).toEqual(evicted);
              expect(cache.get(op.key)).toBe(entry);
            } else {
              cache = touchEntry(before, op.key);
              if (recency.includes(op.key)) {
                recency = recency.filter((k) => k !== op.key);
                recency.push(op.key);
              }
              // touch never evicts or adds
              expect(cache.size).toBe(before.size);
            }

            expect(cache.size).toBeLessThanOrEqual(maxEntries);
            expect([...cache.keys()]).toEqual(recency);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
