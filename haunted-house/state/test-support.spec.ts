import fc from 'fast-check';
import { arbAudioInput, arbClusterAction, arbIncident, arbSnapshot, deepFreeze } from './test-support';

describe('test-support generators', () => {
  it('arbSnapshot covers 0 to 10 services and invalid statuses', () => {
    const valid = new Set(['healthy', 'degraded', 'critical', 'down', 'unknown']);
    const samples = fc.sample(arbSnapshot, { numRuns: 300, seed: 1 });
    const sizes = samples.map((s) => s.services.length);
    expect(Math.min(...sizes)).toBe(0);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(10);
    expect(samples.some((s) => s.services.some((v) => !valid.has(v.status)))).toBe(true);
  });

  it('arbAudioInput produces NaN, Infinity and out-of-range values', () => {
    const nums = fc
      .sample(arbAudioInput, { numRuns: 500, seed: 2 })
      .flatMap((i) => [i.nowMs, ...(i.snapshot ? [i.snapshot.dread] : [])]);
    expect(nums.some(Number.isNaN)).toBe(true);
    expect(nums.some((n) => n === Infinity || n === -Infinity)).toBe(true);
    expect(nums.some((n) => Number.isFinite(n) && (n < 0 || n > 1))).toBe(true);
  });

  it('arbIncident and arbClusterAction generate values', () => {
    expect(fc.sample(arbIncident, 20)).toHaveLength(20);
    expect(new Set(fc.sample(arbClusterAction, 200).map((a) => a.type)).size).toBeGreaterThan(5);
  });

  it('deepFreeze freezes nested values and returns the same reference', () => {
    const value = { a: { b: [1, { c: 2 }] } };
    expect(deepFreeze(value)).toBe(value);
    expect(Object.isFrozen(value.a.b[1])).toBe(true);
    expect(() => {
      (value.a.b as number[]).push(3);
    }).toThrow(TypeError);
  });
});
