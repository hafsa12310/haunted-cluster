import { decideCallAllowed, pruneCallTimestamps } from './call-budget';

const MIDNIGHT = Date.UTC(2026, 0, 2, 0, 0, 0);

describe('decideCallAllowed', () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);

  it('allows when under both limits', () => {
    expect(decideCallAllowed(now, [now - 1000], 2, 10)).toBe('allowed');
  });

  it('blocks per-minute when the minute limit is reached', () => {
    expect(decideCallAllowed(now, [now - 1000, now - 2000], 2, 10)).toBe('per-minute');
  });

  it('minute window is (now-60s, now]: entry exactly 60 s old is outside', () => {
    expect(decideCallAllowed(now, [now - 60_000, now - 1000], 2, 10)).toBe('allowed');
    expect(decideCallAllowed(now, [now - 59_999, now - 1000], 2, 10)).toBe('per-minute');
  });

  it('blocks per-day when the day limit is reached', () => {
    const ts = [now - 3_600_000, now - 7_200_000, now - 10_800_000];
    expect(decideCallAllowed(now, ts, 5, 3)).toBe('per-day');
    expect(decideCallAllowed(now, ts, 5, 4)).toBe('allowed');
  });

  it('returns per-day when both limits are reached', () => {
    expect(decideCallAllowed(now, [now - 1000, now - 2000], 2, 2)).toBe('per-day');
  });

  it('resets only the daily count at a UTC date change', () => {
    const before = [MIDNIGHT - 30_000, MIDNIGHT - 20_000];
    const after = MIDNIGHT + 10_000;
    // Day count is 0 after midnight; minute window still sees both.
    expect(decideCallAllowed(after, before, 5, 2)).toBe('allowed');
    expect(decideCallAllowed(after, before, 2, 2)).toBe('per-minute');
    // Before midnight the same entries hit the day limit.
    expect(decideCallAllowed(MIDNIGHT - 10_000, before, 5, 2)).toBe('per-day');
  });

  it('does not mutate its input', () => {
    const ts = Object.freeze([now - 1000, now - 2000]);
    expect(() => decideCallAllowed(now, ts, 1, 1)).not.toThrow();
    expect(ts).toEqual([now - 1000, now - 2000]);
  });
});

describe('pruneCallTimestamps', () => {
  it('drops entries from earlier UTC days outside the minute window', () => {
    const now = MIDNIGHT + 3_600_000;
    const kept = MIDNIGHT + 1000;
    expect(pruneCallTimestamps(now, [MIDNIGHT - 5000, kept])).toEqual([kept]);
  });

  it('keeps pre-midnight entries still inside the 60 s window', () => {
    const now = MIDNIGHT + 10_000;
    const recent = MIDNIGHT - 30_000;
    const old = MIDNIGHT - 61_000;
    expect(pruneCallTimestamps(now, [old, recent])).toEqual([recent]);
  });

  it('returns a new array and leaves the input unchanged', () => {
    const now = MIDNIGHT + 3_600_000;
    const input = Object.freeze([MIDNIGHT - 5000, MIDNIGHT + 1]);
    const out = pruneCallTimestamps(now, input);
    expect(out).not.toBe(input);
    expect(input).toEqual([MIDNIGHT - 5000, MIDNIGHT + 1]);
  });
});
