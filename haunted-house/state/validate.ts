// Runtime guards for Socket.IO / REST payloads. Each parseX returns the value typed, or null when
// a required field is missing or mistyped. Requirements: 1.11, 2.12.
import type {
  AnomalyClearedPayload,
  AnomalyReading,
  ChaosEvent,
  ClusterSnapshot,
  ForecastClearedPayload,
  Incident,
  MemoryForecast,
  NarrationPayload,
} from '@haunted-cluster/shared';

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNumOrNull = (v: unknown): boolean => v === null || isNum(v);
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function allValid<T>(v: unknown, guard: (x: unknown) => x is T): v is T[] {
  return Array.isArray(v) && v.every(guard);
}

function isServiceHealth(v: unknown): boolean {
  if (!isObj(v)) return false;
  // status is deliberately checked only as a string (Requirement 2.12).
  if (!isStr(v.service) || !isStr(v.status) || !isNumOrNull(v.score)) return false;
  const s = v.signals;
  if (!isObj(s)) return false;
  if (!isNumOrNull(s.requestRate) || !isNumOrNull(s.errorRatio)) return false;
  if (!isNumOrNull(s.latencyP95Ms) || !isNumOrNull(s.rssMb)) return false;
  if (s.up !== null && !isBool(s.up)) return false;
  const b = v.badness;
  if (!isObj(b) || !isNum(b.latency) || !isNum(b.errors) || !isNum(b.memory)) return false;
  return isStrArray(v.breachedKinds);
}

function isAnomalyReading(v: unknown): v is AnomalyReading {
  return (
    isObj(v) &&
    isStr(v.service) &&
    isStr(v.signal) &&
    isNum(v.value) &&
    isNum(v.baselineMean) &&
    isNum(v.baselineStdDev) &&
    isNumOrNull(v.zScore) &&
    isStr(v.method)
  );
}

function isForecast(v: unknown): v is MemoryForecast {
  return (
    isObj(v) &&
    isStr(v.service) &&
    isNum(v.slopeMbPerSecond) &&
    isNum(v.r2) &&
    isNum(v.latestRssMb) &&
    isNumOrNull(v.timeToLimitSeconds) &&
    isBool(v.warning)
  );
}

function isChaosEvent(v: unknown): v is ChaosEvent {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.service) || !isStr(v.action) || !isStr(v.at)) {
    return false;
  }
  return isObj(v.params) && Object.values(v.params).every((p) => isNum(p) || isBool(p));
}

function isIncident(v: unknown): v is Incident {
  if (!isObj(v)) return false;
  if (!isStr(v.id) || (v.status !== 'open' && v.status !== 'resolved')) return false;
  if (!isStr(v.rootService) || !isStrArray(v.kinds) || !isStr(v.fingerprint)) return false;
  if (!isStr(v.openedAt)) return false;
  if (!(v.resolvedAt === null || isStr(v.resolvedAt)) || !isNumOrNull(v.durationMs)) return false;
  const affectedOk =
    Array.isArray(v.affected) && v.affected.every((a) => isObj(a) && isStr(a.service) && isStrArray(a.kinds));
  if (!affectedOk || !isObj(v.peak)) return false;
  if (v.recurrence !== null && !(isObj(v.recurrence) && isNum(v.recurrence.count))) return false;
  if (v.similar !== null && !(isObj(v.similar) && isStr(v.similar.id) && isNum(v.similar.similarity))) {
    return false;
  }
  return allValid(v.relatedChaos, isChaosEvent);
}

export function parseSnapshot(raw: unknown): ClusterSnapshot | null {
  if (!isObj(raw)) return null;
  if (!isStr(raw.timestamp) || !isBool(raw.metricsAvailable) || !isNum(raw.dread)) return null;
  if (!Array.isArray(raw.services) || !raw.services.every(isServiceHealth)) return null;
  if (!allValid(raw.anomalies, isAnomalyReading) || !allValid(raw.forecasts, isForecast)) return null;
  return raw as unknown as ClusterSnapshot; // Justified: every required field was checked above.
}

export function parseIncident(raw: unknown): Incident | null {
  return isIncident(raw) ? raw : null;
}

export function parseIncidentList(raw: unknown): Incident[] | null {
  return allValid(raw, isIncident) ? raw : null;
}

export function parseChaosEvent(raw: unknown): ChaosEvent | null {
  return isChaosEvent(raw) ? raw : null;
}

export function parseAnomalyReading(raw: unknown): AnomalyReading | null {
  return isAnomalyReading(raw) ? raw : null;
}

export function parseAnomalyCleared(raw: unknown): AnomalyClearedPayload | null {
  if (!isObj(raw) || !isStr(raw.service) || !isStr(raw.signal)) return null;
  return raw as unknown as AnomalyClearedPayload; // Justified: fields checked above.
}

export function parseForecast(raw: unknown): MemoryForecast | null {
  return isForecast(raw) ? raw : null;
}

export function parseForecastCleared(raw: unknown): ForecastClearedPayload | null {
  if (!isObj(raw) || !isStr(raw.service) || !isStr(raw.reason)) return null;
  return raw as unknown as ForecastClearedPayload; // Justified: fields checked above.
}

const NARRATION_KINDS: readonly string[] = ['opened', 'resolved', 'forecast'];
const NARRATION_SEVERITIES: readonly string[] = ['info', 'warning', 'alarm'];
const NARRATION_SOURCES: readonly string[] = ['ai', 'fallback'];
const NARRATION_TEXT_MAX = 600;

const isNonEmptyStr = (v: unknown): v is string => isStr(v) && v.length > 0;

/** Requirements: 7.8, 11.6. */
export function parseNarration(raw: unknown): NarrationPayload | null {
  if (!isObj(raw)) return null;
  if (!isNonEmptyStr(raw.id) || !isNonEmptyStr(raw.ref)) return null;
  if (!isStr(raw.kind) || !NARRATION_KINDS.includes(raw.kind)) return null;
  if (!isStr(raw.severity) || !NARRATION_SEVERITIES.includes(raw.severity)) return null;
  if (!isStr(raw.source) || !NARRATION_SOURCES.includes(raw.source)) return null;
  if (!isStr(raw.text) || raw.text.length < 1 || raw.text.length > NARRATION_TEXT_MAX) return null;
  if (!isStr(raw.at) || Number.isNaN(Date.parse(raw.at))) return null;
  return raw as unknown as NarrationPayload; // Justified: every field was checked above.
}
