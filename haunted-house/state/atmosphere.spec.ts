import { atmosphereFor } from './atmosphere';

describe('atmosphereFor', () => {
  it('returns the calm baseline at 0', () => {
    expect(atmosphereFor(0)).toEqual({ darkness: 0.15, flicker: 0, fog: 0.1 });
  });

  it('interpolates at 0.5', () => {
    const a = atmosphereFor(0.5);
    expect(a.darkness).toBeCloseTo(0.45, 10);
    expect(a.flicker).toBeCloseTo(0.2 / 0.7, 10);
    expect(a.fog).toBeCloseTo(0.45, 10);
  });

  it('returns the maximum at 1', () => {
    const a = atmosphereFor(1);
    expect(a.darkness).toBeCloseTo(0.75, 10);
    expect(a.flicker).toBe(1);
    expect(a.fog).toBeCloseTo(0.8, 10);
  });

  it('treats NaN and infinities as 0 dread', () => {
    const calm = atmosphereFor(0);
    expect(atmosphereFor(NaN)).toEqual(calm);
    expect(atmosphereFor(Infinity)).toEqual(calm);
    expect(atmosphereFor(-Infinity)).toEqual(calm);
  });

  it('clamps out-of-range dread', () => {
    expect(atmosphereFor(-5)).toEqual(atmosphereFor(0));
    expect(atmosphereFor(7)).toEqual(atmosphereFor(1));
  });
});
