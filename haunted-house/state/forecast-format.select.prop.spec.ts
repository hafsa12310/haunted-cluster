import * as fc from 'fast-check';
import type { MemoryForecast } from '@haunted-cluster/shared';
import { roundCountdown, selectCountdown } from './forecast-format';
import { arbForecast } from './test-support';

const NUM_RUNS = 100;

const serviceArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
const withFields = (
  base: MemoryForecast,
  warning: boolean,
  timeToLimitSeconds: number | null,
): MemoryForecast => ({ ...base, warning, timeToLimitSeconds });

// Feature: haunted-house, Property 10: Countdown shown only for usable warnings
// **Validates: Requirements 3.5, 3.8, 3.10, 3.12**
describe('Property 10: Countdown shown only for usable warnings', () => {
  it('is null when warning is false, whatever the time', () => {
    fc.assert(
      fc.property(
        arbForecast,
        fc.option(fc.double({ min: 0, max: 1_000_000, noNaN: true }), { nil: null }),
        (base, t) => {
          expect(selectCountdown(withFields(base, false, t))).toBeNull();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('is null when warning is true but timeToLimitSeconds is null', () => {
    fc.assert(
      fc.property(arbForecast, (base) => {
        expect(selectCountdown(withFields(base, true, null))).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows the "about to die" text when warning is true and time is 0', () => {
    fc.assert(
      fc.property(arbForecast, serviceArb, (base, service) => {
        const view = selectCountdown(withFields({ ...base, service }, true, 0));
        expect(view).not.toBeNull();
        expect(view?.text).toBe(`${service} is about to die (~0 s, est.)`);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows "dies in ~N s (est.)" when warning is true and time is positive', () => {
    fc.assert(
      fc.property(
        arbForecast,
        serviceArb,
        fc.double({ min: 0.001, max: 1_000_000, noNaN: true }),
        (base, service, t) => {
          const view = selectCountdown(withFields({ ...base, service }, true, t));
          expect(view?.text).toBe(`${service} dies in ~${roundCountdown(t)} s (est.)`);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('every non-null view has a non-empty ariaLabel naming the service and seconds', () => {
    fc.assert(
      fc.property(
        arbForecast,
        serviceArb,
        fc.double({ min: 0, max: 1_000_000, noNaN: true }),
        (base, service, t) => {
          const view = selectCountdown(withFields({ ...base, service }, true, t));
          expect(view).not.toBeNull();
          const label = view?.ariaLabel ?? '';
          expect(label.length).toBeGreaterThan(0);
          expect(label).toContain(service);
          const seconds = t === 0 ? 0 : roundCountdown(t);
          expect(label).toMatch(new RegExp(`\\b${seconds}\\b`));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
