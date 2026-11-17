import fc from 'fast-check';
import { atmosphereFor } from './atmosphere';

// Mirrors how atmosphereFor sanitizes input: non-finite becomes 0, then clamp to [0, 1].
function sanitize(x: number): number {
  const f = Number.isFinite(x) ? x : 0;
  return Math.min(1, Math.max(0, f));
}

const dreadArb = fc.oneof(
  fc.double({ min: 0, max: 1, noNaN: true }),
  fc.double({ min: -1e6, max: 1e6, noNaN: true }),
  fc.constantFrom(NaN, Infinity, -Infinity, 0, 1, -0),
);

describe('atmosphereFor properties', () => {
  // Feature: haunted-house, Property 7: Atmosphere is monotonic in Dread
  // **Validates: Requirements 2.10**
  it('is monotonic in Dread and stays within [0, 1]', () => {
    fc.assert(
      fc.property(dreadArb, dreadArb, (x, y) => {
        // Order on sanitized values so non-finite inputs compare as their effective Dread.
        const [a, b] = sanitize(x) <= sanitize(y) ? [x, y] : [y, x];
        const lo = atmosphereFor(a);
        const hi = atmosphereFor(b);

        expect(lo.darkness).toBeLessThanOrEqual(hi.darkness);
        expect(lo.flicker).toBeLessThanOrEqual(hi.flicker);
        expect(lo.fog).toBeLessThanOrEqual(hi.fog);

        for (const v of [lo.darkness, lo.flicker, lo.fog, hi.darkness, hi.flicker, hi.fog]) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 200 },
    );
  });
});
