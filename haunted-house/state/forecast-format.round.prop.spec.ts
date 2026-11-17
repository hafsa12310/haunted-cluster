import * as fc from 'fast-check';
import type { MemoryForecast } from '@haunted-cluster/shared';
import { roundCountdown, selectCountdown } from './forecast-format';

const NUM_RUNS = 100;

const timeArb = fc.double({ min: 0, max: 1_000_000, noNaN: true });
const positiveTimeArb = fc.double({ min: 0.001, max: 1_000_000, noNaN: true });
const serviceArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);

const forecastFor = (service: string, timeToLimitSeconds: number): MemoryForecast => ({
  service,
  slopeMbPerSecond: 1,
  r2: 0.9,
  latestRssMb: 100,
  timeToLimitSeconds,
  warning: true,
});

// Feature: haunted-house, Property 9: Countdown rounding
// **Validates: Requirements 3.5, 3.6, 3.7**
describe('Property 9: Countdown rounding', () => {
  it('is a multiple of 5 and at least 5', () => {
    fc.assert(
      fc.property(timeArb, (t) => {
        const r = roundCountdown(t);
        expect(r % 5).toBe(0);
        expect(r).toBeGreaterThanOrEqual(5);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('is within 2.5 of t when t >= 2.5, and exactly 5 for small t', () => {
    fc.assert(
      fc.property(fc.double({ min: 2.5, max: 1_000_000, noNaN: true }), (t) => {
        expect(Math.abs(roundCountdown(t) - t)).toBeLessThanOrEqual(2.5);
      }),
      { numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(fc.double({ min: 0, max: 7.49, noNaN: true }), (t) => {
        expect(roundCountdown(t)).toBe(5);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('is non-decreasing in t', () => {
    fc.assert(
      fc.property(timeArb, timeArb, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(roundCountdown(lo)).toBeLessThanOrEqual(roundCountdown(hi));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('countdown text contains "~", "est." and the rounded N', () => {
    fc.assert(
      fc.property(serviceArb, positiveTimeArb, (service, t) => {
        const view = selectCountdown(forecastFor(service, t));
        expect(view).not.toBeNull();
        const text = view?.text ?? '';
        expect(text).toContain('~');
        expect(text).toContain('est.');
        expect(text).toContain(`~${roundCountdown(t)} s`);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
