// Display formatting helpers. Pure: no clock reads, no locale-dependent output.
// Requirements: 2.7, 3.1, 4.9, 4.11.
import type { MonitoredSignal } from '@haunted-cluster/shared';

/** Shown in place of a missing value. */
export const DASH = '—';

/** Formats a number with fixed decimals and an optional unit; a dash for null, undefined or non-finite. */
export function formatMetric(
  value: number | null | undefined,
  unit = '',
  digits = 0,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  const text = value.toFixed(Math.max(0, digits));
  return unit === '' ? text : `${text} ${unit}`;
}

/** Latency in milliseconds. */
export function formatLatency(ms: number | null | undefined): string {
  return formatMetric(ms, 'ms', 0);
}

/** Error ratio (0 to 1) as a percentage. */
export function formatErrorRatio(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return DASH;
  return formatMetric(ratio * 100, '%', 1);
}

/** Resident memory in megabytes. */
export function formatRss(mb: number | null | undefined): string {
  return formatMetric(mb, 'MB', 0);
}

/** Requests per second. */
export function formatRequestRate(rate: number | null | undefined): string {
  return formatMetric(rate, 'req/s', 1);
}

/** Health score, 0 to 100. */
export function formatScore(score: number | null | undefined): string {
  return formatMetric(score, '', 0);
}

/** Formats a monitored signal's value with the unit of that signal. */
export function formatSignalValue(signal: MonitoredSignal, value: number | null | undefined): string {
  switch (signal) {
    case 'latencyP95Ms':
      return formatLatency(value);
    case 'errorRatio':
      return formatErrorRatio(value);
    case 'rssMb':
      return formatRss(value);
    default:
      return formatMetric(value);
  }
}

/** Milliseconds as seconds with one decimal and the unit "s". */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return DASH;
  return formatMetric(Math.max(0, ms) / 1000, 's', 1);
}

/** A 0 to 1 similarity as a whole-number percentage. */
export function formatPercent(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return DASH;
  return `${Math.round(fraction * 100)}%`;
}
