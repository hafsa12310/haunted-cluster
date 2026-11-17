import fc from 'fast-check';
import {
  DASH,
  formatErrorRatio,
  formatLatency,
  formatMetric,
  formatRequestRate,
  formatRss,
  formatScore,
  formatSignalValue,
} from './format';

// Feature: haunted-house, Property 6: Metrics format with a dash for missing values
// **Validates: Requirements 2.7**

const NUM_RUNS = 200;

const finite = fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true });
const maybe = fc.oneof(finite, fc.constant(null), fc.constant(undefined));

interface Case {
  name: string;
  format: (v: number | null | undefined) => string;
  expected: (v: number) => string;
}

const cases: Case[] = [
  { name: 'score', format: formatScore, expected: (v) => v.toFixed(0) },
  { name: 'latencyP95Ms', format: formatLatency, expected: (v) => `${v.toFixed(0)} ms` },
  { name: 'errorRatio', format: formatErrorRatio, expected: (v) => `${(v * 100).toFixed(1)} %` },
  { name: 'rssMb', format: formatRss, expected: (v) => `${v.toFixed(0)} MB` },
  { name: 'requestRate', format: formatRequestRate, expected: (v) => `${v.toFixed(1)} req/s` },
];

describe('Property 6: metrics format with a dash for missing values', () => {
  for (const c of cases) {
    it(`${c.name}: dash exactly when null or undefined, otherwise the rounded value with its unit`, () => {
      fc.assert(
        fc.property(maybe, (value) => {
          const out = c.format(value);
          expect(out.length).toBeGreaterThan(0);
          if (value === null || value === undefined) {
            expect(out).toBe(DASH);
          } else {
            expect(out).not.toBe(DASH);
            expect(out).toBe(c.expected(value));
          }
        }),
        { numRuns: NUM_RUNS },
      );
    });
  }

  it('formatSignalValue: dash for missing values and a unit-bearing string for finite ones', () => {
    const signals = fc.constantFrom('latencyP95Ms', 'errorRatio', 'rssMb') as fc.Arbitrary<
      'latencyP95Ms' | 'errorRatio' | 'rssMb'
    >;
    const units = { latencyP95Ms: 'ms', errorRatio: '%', rssMb: 'MB' } as const;
    fc.assert(
      fc.property(signals, maybe, (signal, value) => {
        const out = formatSignalValue(signal, value);
        if (value === null || value === undefined) {
          expect(out).toBe(DASH);
        } else {
          expect(out).not.toBe(DASH);
          expect(out.endsWith(units[signal])).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('formatMetric: dash for null, undefined and non-finite; never a dash for finite numbers', () => {
    fc.assert(
      fc.property(maybe, fc.constantFrom('', 'ms', 'MB'), fc.integer({ min: 0, max: 3 }), (value, unit, digits) => {
        const out = formatMetric(value, unit, digits);
        if (value === null || value === undefined) expect(out).toBe(DASH);
        else expect(out).toBe(unit === '' ? value.toFixed(digits) : `${value.toFixed(digits)} ${unit}`);
      }),
      { numRuns: NUM_RUNS },
    );
    for (const bad of [NaN, Infinity, -Infinity]) expect(formatMetric(bad)).toBe(DASH);
  });
});
