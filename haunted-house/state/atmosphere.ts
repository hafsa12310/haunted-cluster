export interface Atmosphere {
  darkness: number;
  flicker: number;
  fog: number;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Maps Dread (0 to 1) to house atmosphere; each value is non-decreasing in Dread. */
export function atmosphereFor(dread: number): Atmosphere {
  const d = clamp01(Number.isFinite(dread) ? dread : 0);
  return {
    darkness: 0.15 + 0.6 * d,
    flicker: clamp01((d - 0.3) / 0.7),
    fog: 0.1 + 0.7 * d,
  };
}
