// Pure: TriggerEvent -> NarrationFacts | null. No I/O, no mutation of the input.
// Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 9.4, 9.5, 9.6
import type { Incident, MemoryForecast } from '@haunted-cluster/shared';
import type { ChaosFact, NarrationFacts, TriggerEvent } from './narrator.types';

/**
 * Rounds to the nearest 5 seconds, never below 5.
 * Same formula as `roundCountdown` in `haunted-house/state/forecast-format.ts`, which is
 * the source of truth for what the frontend countdown shows. shared/ is types-only, so
 * the formula is duplicated: if one changes, the other must change.
 */
export function roundForecastCountdown(t: number): number {
  return Math.max(5, Math.round(t / 5) * 5);
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Optional value: absent (null/undefined) is fine, present must be a finite number. */
type Optional<T> = { ok: true; value: T | undefined } | { ok: false };

function optionalFinite(v: unknown): Optional<number> {
  if (v === null || v === undefined) return { ok: true, value: undefined };
  return isFiniteNumber(v) ? { ok: true, value: v } : { ok: false };
}

function stringArray(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.every((k) => typeof k === 'string') ? [...(v as string[])] : null;
}

function chaosFacts(incident: Incident): ChaosFact[] | undefined | null {
  const related: unknown = incident.relatedChaos;
  if (related === null || related === undefined) return undefined;
  if (!Array.isArray(related)) return null;
  if (related.length === 0) return undefined;
  const facts: ChaosFact[] = [];
  for (const entry of related as { service?: unknown; action?: unknown }[]) {
    if (!isNonEmptyString(entry?.service) || !isNonEmptyString(entry?.action)) return null;
    facts.push({ service: entry.service, action: entry.action });
  }
  return facts;
}

function buildOpened(incident: Incident): NarrationFacts | null {
  if (!isNonEmptyString(incident.rootService)) return null;
  const kinds = stringArray(incident.kinds);
  if (!kinds) return null;
  const rawAffected: unknown = incident.affected;
  if (!Array.isArray(rawAffected) || rawAffected.length === 0) return null;
  const affected: { service: string; kinds: string[] }[] = [];
  for (const a of rawAffected as { service?: unknown; kinds?: unknown }[]) {
    if (!isNonEmptyString(a?.service)) return null;
    const aKinds = Array.isArray(a.kinds) && a.kinds.every((k) => typeof k === 'string')
      ? [...(a.kinds as string[])]
      : null;
    if (!aKinds) return null;
    affected.push({ service: a.service, kinds: aKinds });
  }

  const count = optionalFinite(incident.recurrence?.count);
  const similarity = optionalFinite(incident.similar?.similarity);
  const similarDuration = optionalFinite(incident.similar?.durationSeconds);
  if (!count.ok || !similarity.ok || !similarDuration.ok) return null;
  const chaos = chaosFacts(incident);
  if (chaos === null) return null;

  const facts: NarrationFacts = { kind: 'opened', rootService: incident.rootService, kinds, affected };
  if (count.value !== undefined) facts.recurrenceCount = count.value;
  if (similarity.value !== undefined) facts.similarPercent = Math.round(similarity.value * 100);
  if (similarDuration.value !== undefined) facts.similarDurationSeconds = similarDuration.value;
  if (chaos) facts.chaos = chaos;
  return facts;
}

function buildResolved(incident: Incident): NarrationFacts | null {
  if (!isNonEmptyString(incident.rootService)) return null;
  const kinds = stringArray(incident.kinds);
  if (!kinds) return null;
  if (!isFiniteNumber(incident.durationMs)) return null;
  const count = optionalFinite(incident.recurrence?.count);
  if (!count.ok) return null;
  const chaos = chaosFacts(incident);
  if (chaos === null) return null;

  const facts: NarrationFacts = {
    kind: 'resolved',
    rootService: incident.rootService,
    kinds,
    durationSeconds: Math.round(incident.durationMs / 1000),
  };
  if (count.value !== undefined) facts.recurrenceCount = count.value;
  if (chaos) facts.chaos = chaos;
  return facts;
}

function buildForecast(forecast: MemoryForecast): NarrationFacts | null {
  if (!isNonEmptyString(forecast.service)) return null;
  if (!isFiniteNumber(forecast.timeToLimitSeconds)) return null;
  return {
    kind: 'forecast',
    service: forecast.service,
    timeToLimitSeconds: roundForecastCountdown(forecast.timeToLimitSeconds),
  };
}

/** Returns null when a required field is missing or a numeric field is not finite (R3.5). */
export function buildNarrationFacts(event: TriggerEvent): NarrationFacts | null {
  switch (event.kind) {
    case 'opened':
      return buildOpened(event.incident);
    case 'resolved':
      return buildResolved(event.incident);
    case 'forecast':
      return buildForecast(event.forecast);
    default:
      return null;
  }
}
