// Pure narrator types. No I/O. Requirements: 3.1, 3.2, 3.3, 10.1, 11.2
import type { Incident, MemoryForecast, NarrationKind } from '@haunted-cluster/shared';

// Defined once in shared/; re-exported so narrator code imports it from one place.
export type { NarrationKind };

export interface ChaosFact {
  service: string;
  action: string;
}

/** The only data the AI may see: values derived from the triggering event. */
export interface NarrationFacts {
  kind: NarrationKind;
  /** opened, resolved. */
  rootService?: string;
  /** forecast. */
  service?: string;
  /** opened, resolved: incident.kinds. */
  kinds?: string[];
  /** opened only. */
  affected?: { service: string; kinds: string[] }[];
  /** resolved only. */
  durationSeconds?: number;
  /** opened, resolved, when present. */
  recurrenceCount?: number;
  /** opened only, when present: rounded whole percent. */
  similarPercent?: number;
  /** opened only, when present. */
  similarDurationSeconds?: number;
  /** forecast only. */
  timeToLimitSeconds?: number;
  /** opened, resolved, only when incident.relatedChaos is non-empty. */
  chaos?: ChaosFact[];
}

/** Every way one narration attempt can end; used as the metric label. */
export const OUTCOMES = [
  'ai',
  'cache_hit',
  'fallback_inactive',
  'fallback_limit',
  'fallback_timeout',
  'fallback_error',
  'fallback_rejected',
] as const;

export type NarrationOutcome = (typeof OUTCOMES)[number];

export interface ValidationResult {
  accepted: boolean;
  /** Set when accepted is false; never includes the candidate text or the API key. */
  reason?: string;
}

/** The input to one narration attempt. */
export type TriggerEvent =
  | { kind: 'opened'; incident: Incident }
  | { kind: 'resolved'; incident: Incident }
  | { kind: 'forecast'; forecast: MemoryForecast };
