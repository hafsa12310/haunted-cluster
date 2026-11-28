import * as fc from 'fast-check';
import { decideCallAllowed, pruneCallTimestamps } from './call-budget';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

// A start time that is either near a UTC midnight boundary or anywhere in a wide range.
const startArb = fc.oneof(
  fc
    .tuple(fc.integer({ min: 1, max: 50_000 }), fc.integer({ min: -180_000, max: 180_000 }))
    .map(([day, offset]) => day * DAY_MS + offset),
  fc.integer({ min: DAY_MS, max: 50_000 * DAY_MS }),
);

// Strictly increasing gaps: mostly small (dense bursts), sometimes large.
const gapArb = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: 1, max: 5_000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 90_000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 2 * DAY_MS }) },
);

const scenarioArb = fc.record({
  start: startArb,
  gaps: fc.array(gapArb, { minLength: 1, maxLength: 150 }),
  maxPerMinute: fc.integer({ min: 1, max: 12 }),
  maxPerDay: fc.integer({ min: 1, max: 40 }),
});

describe('call-budget properties', () => {
  // Feature: ghost-narrator, Property 11: Call-limit invariant and bounded call history
  it('Property 11: Call-limit invariant and bounded call history', () => {
    // **Validates: Requirements R6.9, R11.4**
    fc.assert(
      fc.property(scenarioArb, ({ start, gaps, maxPerMinute, maxPerDay }) => {
        let now = start;
        let retained: number[] = [];
        const allowedAll: number[] = [];

        for (const gap of gaps) {
          now += gap;

          const pruned = pruneCallTimestamps(now, retained);
          const decision = decideCallAllowed(now, pruned, maxPerMinute, maxPerDay);

          // Decision on pruned list equals decision on the unpruned full history.
          expect(decision).toBe(decideCallAllowed(now, allowedAll, maxPerMinute, maxPerDay));

          retained = pruned;
          if (decision === 'allowed') {
            retained.push(now);
            allowedAll.push(now);
          }

          // Bounded history.
          const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
          const bound =
            now - dayStart < MINUTE_MS ? maxPerDay + maxPerMinute : maxPerDay;
          expect(retained.length).toBeLessThanOrEqual(bound);
        }

        // At most maxPerMinute allowed calls in any 60-second window.
        for (let i = 0; i < allowedAll.length; i += 1) {
          const end = allowedAll[i];
          const inWindow = allowedAll.filter((t) => t <= end && t > end - MINUTE_MS).length;
          expect(inWindow).toBeLessThanOrEqual(maxPerMinute);
        }

        // At most maxPerDay allowed calls in any UTC day.
        const perDay = new Map<number, number>();
        for (const t of allowedAll) {
          const day = Math.floor(t / DAY_MS);
          perDay.set(day, (perDay.get(day) ?? 0) + 1);
        }
        for (const count of perDay.values()) {
          expect(count).toBeLessThanOrEqual(maxPerDay);
        }
      }),
      { numRuns: 200 },
    );
  });
});
