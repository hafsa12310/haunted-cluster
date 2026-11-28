// TEST-ONLY helper for the narrator specs. No production file may import it
// (tsconfig.build.json excludes it from the build output).
import * as fc from 'fast-check';
import type {
  ChaosEvent,
  Incident,
  MemoryForecast,
  SignalKind,
} from '@haunted-cluster/shared';
import type { NarrationFacts, TriggerEvent } from './narrator.types';

const SERVICES = ['gateway', 'orders', 'payments'] as const;
const SIGNAL_KINDS: readonly SignalKind[] = ['latency', 'errors', 'memory', 'down'];
const CHAOS_ACTIONS: readonly ChaosEvent['action'][] = [
  'latency',
  'error-rate',
  'memory-leak',
  'crash',
  'reset',
];

// ---------------------------------------------------------------- fixtures

/** An open incident on `orders` with no recurrence, similar match or chaos. */
export function buildIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'open',
    rootService: 'orders',
    kinds: ['latency'],
    affected: [{ service: 'orders', kinds: ['latency'] }],
    fingerprint: 'orders:latency',
    openedAt: '2026-01-01T00:00:00.000Z',
    resolvedAt: null,
    durationMs: null,
    peak: { latencyP95Ms: null, errorRatio: null, rssMb: null, minScore: null },
    recurrence: null,
    relatedChaos: [],
    similar: null,
    ...overrides,
  };
}

/** A resolved incident, 90 s long. */
export function buildResolvedIncident(overrides: Partial<Incident> = {}): Incident {
  return buildIncident({
    status: 'resolved',
    resolvedAt: '2026-01-01T00:01:30.000Z',
    durationMs: 90_000,
    ...overrides,
  });
}

export function buildChaosEvent(overrides: Partial<ChaosEvent> = {}): ChaosEvent {
  return {
    id: 'chaos-1',
    service: 'orders',
    action: 'latency',
    params: { ms: 1500 },
    at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** A forecast warning on `payments` with about 100 s to the limit. */
export function buildForecast(overrides: Partial<MemoryForecast> = {}): MemoryForecast {
  return {
    service: 'payments',
    slopeMbPerSecond: 1.5,
    r2: 0.98,
    latestRssMb: 140,
    timeToLimitSeconds: 100,
    warning: true,
    ...overrides,
  };
}

// ------------------------------------------------------------- arbitraries

const serviceArb = fc.constantFrom(...SERVICES);
const kindsArb = fc.uniqueArray(fc.constantFrom(...SIGNAL_KINDS), { minLength: 1, maxLength: 4 });

const chaosEventArb: fc.Arbitrary<ChaosEvent> = fc.record({
  id: fc.uuid(),
  service: serviceArb,
  action: fc.constantFrom(...CHAOS_ACTIONS),
  params: fc.constant({}),
  at: fc.constant('2026-01-01T00:00:00.000Z'),
});

const affectedArb = fc.array(fc.record({ service: serviceArb, kinds: kindsArb }), {
  minLength: 1,
  maxLength: 3,
});

/** Incident whose optional parts (recurrence, similar, chaos) are each present or absent. */
function incidentArb(resolved: boolean): fc.Arbitrary<Incident> {
  return fc
    .record({
      rootService: serviceArb,
      kinds: kindsArb,
      affected: affectedArb,
      durationMs: fc.integer({ min: 1_000, max: 3_600_000 }),
      recurrence: fc.option(
        fc.record({
          count: fc.integer({ min: 1, max: 20 }),
          lastIncidentId: fc.uuid(),
          lastResolvedAt: fc.constant('2025-12-31T00:00:00.000Z'),
          lastDurationMs: fc.integer({ min: 1_000, max: 3_600_000 }),
        }),
        { nil: null },
      ),
      similar: fc.option(
        fc.record({
          id: fc.uuid(),
          fingerprint: fc.constant('orders:latency'),
          resolvedAt: fc.constant('2025-12-31T00:00:00.000Z'),
          durationSeconds: fc.integer({ min: 1, max: 3_600 }),
          similarity: fc.integer({ min: 500, max: 1000 }).map((n) => n / 1000),
        }),
        { nil: null },
      ),
      relatedChaos: fc.array(chaosEventArb, { maxLength: 3 }),
    })
    .map(({ durationMs, ...rest }) =>
      resolved
        ? buildResolvedIncident({ ...rest, durationMs, fingerprint: `${rest.rootService}:${rest.kinds[0]}` })
        : buildIncident({ ...rest, fingerprint: `${rest.rootService}:${rest.kinds[0]}` }),
    );
}

const forecastArb: fc.Arbitrary<MemoryForecast> = fc.record({
  service: serviceArb,
  slopeMbPerSecond: fc.double({ min: 0.1, max: 10, noNaN: true }),
  r2: fc.double({ min: 0.5, max: 1, noNaN: true }),
  latestRssMb: fc.integer({ min: 50, max: 290 }),
  timeToLimitSeconds: fc.integer({ min: 1, max: 600 }),
  warning: fc.constant(true),
});

/** Valid trigger events of all three kinds. */
export const validTriggerEventArb: fc.Arbitrary<TriggerEvent> = fc.oneof(
  incidentArb(false).map((incident): TriggerEvent => ({ kind: 'opened', incident })),
  incidentArb(true).map((incident): TriggerEvent => ({ kind: 'resolved', incident })),
  forecastArb.map((forecast): TriggerEvent => ({ kind: 'forecast', forecast })),
);

/** Where a corruption lands: a required field is removed, or a numeric field is replaced. */
type Corruption = { path: readonly string[]; mode: 'remove' | 'nan' | 'infinity' | 'string' };

const MODES = ['remove', 'nan', 'infinity', 'string'] as const;

const REQUIRED_PATHS: Record<TriggerEvent['kind'], readonly (readonly string[])[]> = {
  opened: [['incident', 'rootService'], ['incident', 'kinds'], ['incident', 'affected']],
  resolved: [['incident', 'rootService'], ['incident', 'kinds'], ['incident', 'durationMs']],
  forecast: [['forecast', 'service'], ['forecast', 'timeToLimitSeconds']],
};

const NUMERIC_PATHS: Record<TriggerEvent['kind'], readonly (readonly string[])[]> = {
  opened: [
    ['incident', 'recurrence', 'count'],
    ['incident', 'similar', 'similarity'],
    ['incident', 'similar', 'durationSeconds'],
  ],
  resolved: [['incident', 'durationMs'], ['incident', 'recurrence', 'count']],
  forecast: [['forecast', 'timeToLimitSeconds']],
};

/** Valid event with recurrence and similar present, so every numeric path exists. */
const fullTriggerEventArb: fc.Arbitrary<TriggerEvent> = fc.oneof(
  incidentArb(false).map((i): TriggerEvent => ({
    kind: 'opened',
    incident: {
      ...i,
      recurrence: i.recurrence ?? { count: 2, lastIncidentId: 'x', lastResolvedAt: '2025-12-31T00:00:00.000Z', lastDurationMs: 5_000 },
      similar: i.similar ?? { id: 'y', fingerprint: i.fingerprint, resolvedAt: '2025-12-31T00:00:00.000Z', durationSeconds: 40, similarity: 0.9 },
    },
  })),
  incidentArb(true).map((i): TriggerEvent => ({
    kind: 'resolved',
    incident: {
      ...i,
      recurrence: i.recurrence ?? { count: 2, lastIncidentId: 'x', lastResolvedAt: '2025-12-31T00:00:00.000Z', lastDurationMs: 5_000 },
    },
  })),
  forecastArb.map((forecast): TriggerEvent => ({ kind: 'forecast', forecast })),
);

function corruptionFor(kind: TriggerEvent['kind']): fc.Arbitrary<Corruption> {
  const required = fc.record({
    path: fc.constantFrom(...REQUIRED_PATHS[kind]),
    mode: fc.constant('remove' as const),
  });
  const numeric = fc.record({
    path: fc.constantFrom(...NUMERIC_PATHS[kind]),
    mode: fc.constantFrom(...MODES.filter((m) => m !== 'remove')),
  });
  return fc.oneof(required, numeric);
}

function applyCorruption(event: TriggerEvent, corruption: Corruption): TriggerEvent {
  const copy = structuredClone(event);
  // Justified: walks an arbitrary path inside a cloned event to break one field on purpose.
  let node = copy as unknown as Record<string, unknown>;
  for (const key of corruption.path.slice(0, -1)) node = node[key] as Record<string, unknown>;
  const last = corruption.path[corruption.path.length - 1];
  if (corruption.mode === 'remove') delete node[last];
  else if (corruption.mode === 'nan') node[last] = Number.NaN;
  else if (corruption.mode === 'infinity') node[last] = Number.POSITIVE_INFINITY;
  else node[last] = 'not-a-number';
  return copy;
}

/**
 * Trigger events with exactly one defect: a required field removed, or a numeric
 * field set to NaN, Infinity or a string.
 */
export const corruptedTriggerEventArb: fc.Arbitrary<TriggerEvent> = fullTriggerEventArb.chain(
  (event) => corruptionFor(event.kind).map((c) => applyCorruption(event, c)),
);

const wholeNumber = fc.integer({ min: 0, max: 100_000 });

const chaosFactArb = fc.record({
  service: serviceArb,
  action: fc.constantFrom(...CHAOS_ACTIONS),
});

/** Valid NarrationFacts for each kind, with optional parts present or absent. */
export const narrationFactsArb: fc.Arbitrary<NarrationFacts> = fc.oneof(
  fc.record(
    {
      kind: fc.constant('opened' as const),
      rootService: serviceArb,
      kinds: kindsArb,
      affected: affectedArb,
      recurrenceCount: fc.integer({ min: 1, max: 20 }),
      similarPercent: fc.integer({ min: 50, max: 100 }),
      similarDurationSeconds: wholeNumber,
      chaos: fc.array(chaosFactArb, { minLength: 1, maxLength: 3 }),
    },
    { requiredKeys: ['kind', 'rootService', 'kinds', 'affected'] },
  ),
  fc.record(
    {
      kind: fc.constant('resolved' as const),
      rootService: serviceArb,
      kinds: kindsArb,
      durationSeconds: wholeNumber,
      recurrenceCount: fc.integer({ min: 1, max: 20 }),
      chaos: fc.array(chaosFactArb, { minLength: 1, maxLength: 3 }),
    },
    { requiredKeys: ['kind', 'rootService', 'kinds', 'durationSeconds'] },
  ),
  fc.record({
    kind: fc.constant('forecast' as const),
    service: serviceArb,
    timeToLimitSeconds: fc.integer({ min: 1, max: 120 }).map((n) => Math.max(5, n * 5)),
  }),
);
