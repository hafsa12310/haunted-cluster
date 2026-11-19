'use client';

import { useEffect, useState } from 'react';

/** Interval used while a countdown or an open incident is visible, in milliseconds. */
const TICK_MS = 1000;

export interface DeadlineClockOptions {
  /** True while a known-wait countdown or an open incident is visible; enables the 1 s interval. */
  readonly tick?: boolean;
}

/**
 * Returns the current time in epoch milliseconds, updated only when needed:
 * once at the nearest future deadline (cooldown end, result expiry, rate-limit end,
 * silence end), and every second while `options.tick` is true.
 * Null, undefined, non-finite and past deadlines are ignored.
 */
export function useDeadlineClock(
  deadlines: ReadonlyArray<number | null | undefined>,
  options: DeadlineClockOptions = {},
): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const tick = options.tick === true;

  // Stable key so a new array with the same values does not reschedule the timer.
  const key = deadlines
    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d))
    .sort((a, b) => a - b)
    .join(',');

  useEffect(() => {
    const current = Date.now();
    const nearest = key === '' ? undefined : key.split(',').map(Number).find((d) => d > current);
    if (nearest === undefined) return undefined;
    // Re-runs after each firing (nowMs changes), which schedules the next deadline.
    const id = setTimeout(() => setNowMs(Date.now()), nearest - current);
    return () => clearTimeout(id);
  }, [key, nowMs]);

  useEffect(() => {
    if (!tick) return undefined;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [tick]);

  return nowMs;
}
