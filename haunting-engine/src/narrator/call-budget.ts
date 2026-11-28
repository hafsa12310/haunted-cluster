// Pure call-budget logic for the narrator. No I/O, no mutation of inputs.

export type LimitDecision = 'allowed' | 'per-minute' | 'per-day';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Start (ms since epoch) of the UTC day containing `nowMs`. */
function startOfUtcDay(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS;
}

export function decideCallAllowed(
  nowMs: number,
  callTimestampsMs: readonly number[],
  maxPerMinute: number,
  maxPerDay: number,
): LimitDecision {
  const dayStart = startOfUtcDay(nowMs);
  const minuteStart = nowMs - MINUTE_MS;
  let perMinute = 0;
  let perDay = 0;
  for (const t of callTimestampsMs) {
    if (t > nowMs) continue;
    if (t >= dayStart) perDay += 1;
    if (t > minuteStart) perMinute += 1;
  }
  if (perDay >= maxPerDay) return 'per-day';
  if (perMinute >= maxPerMinute) return 'per-minute';
  return 'allowed';
}

export function pruneCallTimestamps(
  nowMs: number,
  timestamps: readonly number[],
): number[] {
  const cutoff = Math.min(startOfUtcDay(nowMs), nowMs - MINUTE_MS);
  return timestamps.filter((t) => t >= cutoff);
}
