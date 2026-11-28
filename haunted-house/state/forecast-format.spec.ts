import type { MemoryForecast } from '@haunted-cluster/shared';
import { roundCountdown, selectCountdown } from './forecast-format';

const fc = (over: Partial<MemoryForecast>): MemoryForecast => ({
  service: 'payments',
  slopeMbPerSecond: 1,
  r2: 0.9,
  latestRssMb: 100,
  timeToLimitSeconds: 47,
  warning: true,
  ...over,
});

describe('roundCountdown', () => {
  it('rounds to 5 s with a floor of 5', () => {
    expect(roundCountdown(2)).toBe(5);
    expect(roundCountdown(47)).toBe(45);
    expect(roundCountdown(48)).toBe(50);
  });
});

// Keep identical to ROUNDING_TABLE in haunting-engine/src/narrator/narration-facts.spec.ts.
const ROUNDING_TABLE: readonly (readonly [number, number])[] = [
  [0, 5],
  [1, 5],
  [2, 5],
  [2.4, 5],
  [2.5, 5],
  [7.4, 5],
  [7.5, 10],
  [12, 10],
  [12.5, 15],
  [47, 45],
  [48, 50],
  [100, 100],
  [102.4, 100],
  [102.5, 105],
  [599, 600],
];

describe('roundCountdown table', () => {
  it.each(ROUNDING_TABLE)('roundCountdown(%s) = %s', (input, expected) => {
    expect(roundCountdown(input)).toBe(expected);
  });
});

describe('selectCountdown', () => {
  it('formats a warning with a positive time', () => {
    const v = selectCountdown(fc({}));
    expect(v?.text).toBe('payments dies in ~45 s (est.)');
    expect(v?.ariaLabel).toContain('payments');
    expect(v?.ariaLabel).toContain('45');
  });

  it('formats zero as about to die', () => {
    const v = selectCountdown(fc({ timeToLimitSeconds: 0 }));
    expect(v?.text).toBe('payments is about to die (~0 s, est.)');
    expect(v?.ariaLabel.length).toBeGreaterThan(0);
  });

  it('returns null without a warning', () => {
    expect(selectCountdown(fc({ warning: false }))).toBeNull();
  });

  it('returns null for null, negative or non-finite time', () => {
    expect(selectCountdown(fc({ timeToLimitSeconds: null }))).toBeNull();
    expect(selectCountdown(fc({ timeToLimitSeconds: -1 }))).toBeNull();
    expect(selectCountdown(fc({ timeToLimitSeconds: NaN }))).toBeNull();
    expect(selectCountdown(fc({ timeToLimitSeconds: Infinity }))).toBeNull();
  });
});
