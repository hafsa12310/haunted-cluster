// Test-only generators and helpers. Never imported by production code (enforced by scripts/check-structure.mjs).
import fc from 'fast-check';
import type {
  AnomalyReading,
  ChaosAction,
  ChaosEvent,
  ClusterSnapshot,
  Incident,
  MemoryForecast,
  MonitoredSignal,
  ServiceHealth,
  ServiceName,
  ServiceStatus,
  SignalKind,
} from '@haunted-cluster/shared';

// ClusterAction and AudioInput are defined in design.md for state/cluster-state.ts (task 9.4) and
// audio/types.ts (task 14.1), which do not exist yet. These local structural types mirror the design
// exactly so the generators compile now; once those modules exist, replace them with `import type`.
type GeneratedConnectionState = 'connecting' | 'connected' | 'lost_contact';

export type GeneratedClusterAction =
  | { type: 'connection'; event: 'connect' | 'connect_error' | 'disconnect'; atMs: number }
  | { type: 'snapshot'; snapshot: ClusterSnapshot; atMs: number; pageVisible: boolean }
  | { type: 'incident:list'; open: Incident[] }
  | { type: 'incident:opened' | 'incident:updated' | 'incident:resolved'; incident: Incident }
  | { type: 'chaos:triggered'; event: ChaosEvent; atMs: number }
  | { type: 'anomaly:detected'; reading: AnomalyReading }
  | { type: 'anomaly:cleared'; service: ServiceName; signal: MonitoredSignal }
  | { type: 'forecast:warning'; forecast: MemoryForecast }
  | { type: 'forecast:cleared'; service: ServiceName };

export interface GeneratedAudioInput {
  connection: GeneratedConnectionState;
  snapshot: ClusterSnapshot | null;
  forecasts: MemoryForecast[];
  silenceUntilMs: number | null;
  nowMs: number;
}

const SERVICE_NAMES = ['gateway', 'orders', 'payments', 'inventory', 'billing', 'search'] as const;
const VALID_STATUSES: readonly ServiceStatus[] = ['healthy', 'degraded', 'critical', 'down', 'unknown'];
const SIGNAL_KINDS: readonly SignalKind[] = ['latency', 'errors', 'memory', 'down'];
const MONITORED: readonly MonitoredSignal[] = ['latencyP95Ms', 'errorRatio', 'rssMb'];
const CHAOS_ACTIONS: readonly ChaosAction[] = ['latency', 'error-rate', 'memory-leak', 'crash', 'reset'];

/** Recursively freezes a value so any mutation throws in strict mode. Returns the same reference. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    // Justified: walking arbitrary object graphs; every child is passed back through deepFreeze.
    deepFreeze((value as Record<string | symbol, unknown>)[key]);
  }
  return Object.freeze(value);
}

const arbServiceName: fc.Arbitrary<ServiceName> = fc.constantFrom(...SERVICE_NAMES);
const arbIso: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) })
  .map((ms) => new Date(ms).toISOString());
const arbNullable = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | null> => fc.option(arb, { nil: null });
const arbUnit: fc.Arbitrary<number> = fc.double({ min: 0, max: 1, noNaN: true });
const arbSignalKinds: fc.Arbitrary<SignalKind[]> = fc.uniqueArray(fc.constantFrom(...SIGNAL_KINDS), { maxLength: 4 });

/** Valid statuses most of the time, arbitrary strings (including empty) otherwise. */
const arbStatus: fc.Arbitrary<ServiceStatus> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...VALID_STATUSES) },
  // Justified: deliberately invalid status strings to exercise validation and fallbacks.
  { weight: 1, arbitrary: fc.string({ maxLength: 12 }) as fc.Arbitrary<ServiceStatus> },
);

export const arbService: fc.Arbitrary<ServiceHealth> = fc.record({
  service: arbServiceName,
  status: arbStatus,
  score: arbNullable(fc.double({ min: 0, max: 100, noNaN: true })),
  signals: fc.record({
    requestRate: arbNullable(fc.double({ min: 0, max: 1000, noNaN: true })),
    errorRatio: arbNullable(arbUnit),
    latencyP95Ms: arbNullable(fc.double({ min: 0, max: 10000, noNaN: true })),
    rssMb: arbNullable(fc.double({ min: 0, max: 1024, noNaN: true })),
    up: arbNullable(fc.boolean()),
  }),
  badness: fc.record({ latency: arbUnit, errors: arbUnit, memory: arbUnit }),
  breachedKinds: arbSignalKinds,
});

export const arbAnomaly: fc.Arbitrary<AnomalyReading> = fc.record({
  service: arbServiceName,
  signal: fc.constantFrom(...MONITORED),
  value: fc.double({ min: 0, max: 10000, noNaN: true }),
  baselineMean: fc.double({ min: 0, max: 10000, noNaN: true }),
  baselineStdDev: fc.double({ min: 0, max: 1000, noNaN: true }),
  zScore: arbNullable(fc.double({ min: -50, max: 50, noNaN: true })),
  method: fc.constantFrom('learned' as const, 'fixed' as const),
});

export const arbForecast: fc.Arbitrary<MemoryForecast> = fc.record({
  service: arbServiceName,
  slopeMbPerSecond: fc.double({ min: -5, max: 5, noNaN: true }),
  r2: arbUnit,
  latestRssMb: fc.double({ min: 0, max: 1024, noNaN: true }),
  timeToLimitSeconds: arbNullable(fc.double({ min: 0, max: 3600, noNaN: true })),
  warning: fc.boolean(),
});

/** Snapshot with 0 to 10 services; services may repeat names and carry invalid statuses. */
export const arbSnapshot: fc.Arbitrary<ClusterSnapshot> = fc.record({
  timestamp: arbIso,
  metricsAvailable: fc.boolean(),
  services: fc.array(arbService, { maxLength: 10 }),
  dread: arbUnit,
  anomalies: fc.array(arbAnomaly, { maxLength: 4 }),
  forecasts: fc.array(arbForecast, { maxLength: 4 }),
});

const arbChaosEvent: fc.Arbitrary<ChaosEvent> = fc.record({
  id: fc.uuid(),
  service: arbServiceName,
  action: fc.constantFrom(...CHAOS_ACTIONS),
  params: fc.dictionary(
    fc.constantFrom('delayMs', 'rate', 'mbPerSecond', 'ttlSeconds', 'enabled'),
    fc.oneof(fc.integer({ min: 0, max: 5000 }), fc.boolean()),
  ),
  at: arbIso,
});

export const arbIncident: fc.Arbitrary<Incident> = fc
  .record({
    id: fc.uuid(),
    status: fc.constantFrom('open' as const, 'resolved' as const),
    rootService: arbServiceName,
    kinds: arbSignalKinds,
    affected: fc.array(fc.record({ service: arbServiceName, kinds: arbSignalKinds }), { maxLength: 3 }),
    fingerprint: fc.string({ maxLength: 20 }),
    openedAt: arbIso,
    resolvedAt: arbNullable(arbIso),
    durationMs: arbNullable(fc.integer({ min: 0, max: 3_600_000 })),
    peak: fc.record({
      latencyP95Ms: arbNullable(fc.double({ min: 0, max: 10000, noNaN: true })),
      errorRatio: arbNullable(arbUnit),
      rssMb: arbNullable(fc.double({ min: 0, max: 1024, noNaN: true })),
      minScore: arbNullable(fc.double({ min: 0, max: 100, noNaN: true })),
    }),
    recurrence: arbNullable(
      fc.record({
        count: fc.integer({ min: 1, max: 20 }),
        lastIncidentId: fc.uuid(),
        lastResolvedAt: arbIso,
        lastDurationMs: fc.integer({ min: 0, max: 3_600_000 }),
      }),
    ),
    relatedChaos: fc.array(arbChaosEvent, { maxLength: 2 }),
    similar: arbNullable(
      fc.record({
        id: fc.uuid(),
        fingerprint: fc.string({ maxLength: 20 }),
        resolvedAt: arbIso,
        durationSeconds: fc.integer({ min: 0, max: 3600 }),
        similarity: arbUnit,
      }),
    ),
  });

const arbAtMs: fc.Arbitrary<number> = fc.integer({ min: 0, max: 2_000_000_000_000 });

export const arbClusterAction: fc.Arbitrary<GeneratedClusterAction> = fc.oneof(
  fc.record({
    type: fc.constant('connection' as const),
    event: fc.constantFrom('connect' as const, 'connect_error' as const, 'disconnect' as const),
    atMs: arbAtMs,
  }),
  fc.record({
    type: fc.constant('snapshot' as const),
    snapshot: arbSnapshot,
    atMs: arbAtMs,
    pageVisible: fc.boolean(),
  }),
  fc.record({ type: fc.constant('incident:list' as const), open: fc.array(arbIncident, { maxLength: 5 }) }),
  fc.record({
    type: fc.constantFrom('incident:opened' as const, 'incident:updated' as const, 'incident:resolved' as const),
    incident: arbIncident,
  }),
  fc.record({ type: fc.constant('chaos:triggered' as const), event: arbChaosEvent, atMs: arbAtMs }),
  fc.record({ type: fc.constant('anomaly:detected' as const), reading: arbAnomaly }),
  fc.record({
    type: fc.constant('anomaly:cleared' as const),
    service: arbServiceName,
    signal: fc.constantFrom(...MONITORED),
  }),
  fc.record({ type: fc.constant('forecast:warning' as const), forecast: arbForecast }),
  fc.record({ type: fc.constant('forecast:cleared' as const), service: arbServiceName }),
);

/** Doubles including NaN, the infinities, negatives and values far outside [0, 1]. */
const arbHostileNumber: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: arbUnit },
  { weight: 3, arbitrary: fc.double({ min: -1e6, max: 1e6 }) },
  { weight: 2, arbitrary: fc.constantFrom(NaN, Infinity, -Infinity, -0, Number.MAX_VALUE, -Number.MAX_VALUE) },
);

const arbHostileService: fc.Arbitrary<ServiceHealth> = fc
  .tuple(arbService, arbHostileNumber, arbHostileNumber, arbHostileNumber)
  .map(([service, latency, errors, memory]) => ({ ...service, badness: { latency, errors, memory } }));

const arbHostileSnapshot: fc.Arbitrary<ClusterSnapshot> = fc
  .tuple(arbSnapshot, fc.array(arbHostileService, { maxLength: 10 }), arbHostileNumber)
  .map(([snapshot, services, dread]) => ({ ...snapshot, services, dread }));

const arbHostileForecast: fc.Arbitrary<MemoryForecast> = fc
  .tuple(arbForecast, arbHostileNumber, arbNullable(arbHostileNumber))
  .map(([forecast, slope, time]) => ({ ...forecast, slopeMbPerSecond: slope, timeToLimitSeconds: time }));

export const arbAudioInput: fc.Arbitrary<GeneratedAudioInput> = fc.record({
  connection: fc.constantFrom<GeneratedConnectionState>('connecting', 'connected', 'lost_contact'),
  snapshot: arbNullable(arbHostileSnapshot),
  forecasts: fc.array(arbHostileForecast, { maxLength: 4 }),
  silenceUntilMs: arbNullable(fc.oneof(arbAtMs, arbHostileNumber)),
  nowMs: fc.oneof(arbAtMs, arbHostileNumber),
});
