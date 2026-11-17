// Countdown formatting for memory-exhaustion forecasts. Pure: no clock reads.
// Requirements: 3.5, 3.6, 3.7, 3.8, 3.10, 3.12.
import type { MemoryForecast } from '@haunted-cluster/shared';

export interface CountdownView {
  text: string;
  ariaLabel: string;
}

/** Rounds to the nearest 5 seconds, never below 5. */
export function roundCountdown(t: number): number {
  return Math.max(5, Math.round(t / 5) * 5);
}

export function selectCountdown(forecast: MemoryForecast): CountdownView | null {
  const ttl = forecast.timeToLimitSeconds;
  if (!forecast.warning) return null;
  if (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl < 0) return null;
  const service = forecast.service;
  if (ttl === 0) {
    return {
      text: `${service} is about to die (~0 s, est.)`,
      ariaLabel: `${service} is about to die, estimated 0 seconds to memory limit`,
    };
  }
  const n = roundCountdown(ttl);
  return {
    text: `${service} dies in ~${n} s (est.)`,
    ariaLabel: `${service} is estimated to reach its memory limit in about ${n} seconds`,
  };
}
