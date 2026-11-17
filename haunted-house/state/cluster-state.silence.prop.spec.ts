// Feature: haunted-house, Property 26: Silence is triggered by newly down services, restarts and respects page visibility
// **Validates: Requirements 6.11, 6.19**
import fc from 'fast-check';
import type { ClusterSnapshot, ServiceHealth, ServiceStatus } from '@haunted-cluster/shared';
import { nextSilenceUntil } from '../audio/mapping';
import { SILENCE_MS } from '../lib/constants';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 100;

const PREV_TIMESTAMP = '2030-01-01T00:00:00.000Z';
const NEXT_TIMESTAMP = '2030-01-01T00:00:05.000Z';

const STATUSES: ServiceStatus[] = ['healthy', 'degraded', 'critical', 'down', 'unknown'];
const NAMES = ['gateway', 'orders', 'payments', 'inventory'] as const;

type Statuses = Record<string, ServiceStatus>;

// Unique service names (the lookup in the reducer uses the first match) with chosen statuses.
const arbStatusMap: fc.Arbitrary<Statuses> = fc
  .uniqueArray(fc.constantFrom(...NAMES), { maxLength: NAMES.length })
  .chain((names) =>
    fc
      .array(fc.constantFrom(...STATUSES), { minLength: names.length, maxLength: names.length })
      .map((statuses) => Object.fromEntries(names.map((n, i) => [n, statuses[i]]))),
  );

const arbPair: fc.Arbitrary<{ prev: Statuses; next: Statuses }> = fc.record({
  prev: arbStatusMap,
  next: arbStatusMap,
});

const arbAtMs = fc.integer({ min: 0, max: 2_000_000_000_000 });
const arbSilence = fc.option(arbAtMs, { nil: null });

function build(base: ClusterSnapshot, timestamp: string, statuses: Statuses): ClusterSnapshot {
  return {
    ...base,
    timestamp,
    services: Object.entries(statuses).map(([name, status]): ServiceHealth => ({ ...TEMPLATE, service: name, status })),
  };
}

// A fixed service shape; only name and status matter to the reducer.
const TEMPLATE: Omit<ServiceHealth, 'service' | 'status'> = {
  score: 50,
  signals: { requestRate: 1, errorRatio: 0, latencyP95Ms: 10, rssMb: 100, up: true },
  badness: { latency: 0, errors: 0, memory: 0 },
  breachedKinds: [],
};

// Independent oracle: some service is down now and was not down in the previous snapshot.
function newlyDown(prev: Statuses, next: Statuses): boolean {
  return Object.entries(next).some(([name, status]) => status === 'down' && prev[name] !== 'down');
}

const arbScenario = fc.record({
  base: arbSnapshot,
  pair: arbPair,
  atMs: arbAtMs,
  earlier: arbSilence,
});

function prepare(s: {
  base: ClusterSnapshot;
  pair: { prev: Statuses; next: Statuses };
  earlier: number | null;
}): { state: ClusterState; next: ClusterSnapshot } {
  const prevSnapshot = build(s.base, PREV_TIMESTAMP, s.pair.prev);
  const next = build(s.base, NEXT_TIMESTAMP, s.pair.next);
  const state: ClusterState = { ...initialClusterState, snapshot: prevSnapshot, silenceUntilMs: s.earlier };
  return { state: deepFreeze(state), next: deepFreeze(next) };
}

describe('Property 26: silence trigger', () => {
  it('a newly down service with the page visible sets the deadline to atMs + SILENCE_MS, replacing any earlier one', () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        fc.pre(newlyDown(s.pair.prev, s.pair.next));
        const { state, next } = prepare(s);
        const result = clusterReducer(state, { type: 'snapshot', snapshot: next, atMs: s.atMs, pageVisible: true });
        expect(result.silenceUntilMs).toBe(s.atMs + SILENCE_MS);
        expect(result.silenceUntilMs).toBe(nextSilenceUntil(s.atMs));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a second newly down snapshot during a silence restarts the window rather than extending it', () => {
    fc.assert(
      fc.property(arbSnapshot, arbAtMs, fc.integer({ min: 0, max: SILENCE_MS - 1 }), (base, t0, gap) => {
        const healthy = deepFreeze(build(base, PREV_TIMESTAMP, { gateway: 'healthy' }));
        const down1 = deepFreeze(build(base, NEXT_TIMESTAMP, { gateway: 'down' }));
        const up = deepFreeze(build(base, '2030-01-01T00:00:10.000Z', { gateway: 'healthy' }));
        const down2 = deepFreeze(build(base, '2030-01-01T00:00:15.000Z', { gateway: 'down' }));
        let state: ClusterState = deepFreeze({ ...initialClusterState, snapshot: healthy });
        state = clusterReducer(state, { type: 'snapshot', snapshot: down1, atMs: t0, pageVisible: true });
        expect(state.silenceUntilMs).toBe(t0 + SILENCE_MS);
        state = clusterReducer(state, { type: 'snapshot', snapshot: up, atMs: t0 + gap, pageVisible: true });
        expect(state.silenceUntilMs).toBe(t0 + SILENCE_MS);
        state = clusterReducer(state, { type: 'snapshot', snapshot: down2, atMs: t0 + gap, pageVisible: true });
        expect(state.silenceUntilMs).toBe(t0 + gap + SILENCE_MS);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a hidden page never sets or changes the deadline', () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        const { state, next } = prepare(s);
        const result = clusterReducer(state, { type: 'snapshot', snapshot: next, atMs: s.atMs, pageVisible: false });
        expect(result.silenceUntilMs).toBe(s.earlier);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a first snapshot (no previous) never triggers silence', () => {
    fc.assert(
      fc.property(arbScenario, fc.boolean(), (s, pageVisible) => {
        const next = deepFreeze(build(s.base, NEXT_TIMESTAMP, s.pair.next));
        const state = deepFreeze({ ...initialClusterState, silenceUntilMs: s.earlier });
        const result = clusterReducer(state, { type: 'snapshot', snapshot: next, atMs: s.atMs, pageVisible });
        expect(result.silenceUntilMs).toBe(s.earlier);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('with no newly down service the deadline is unchanged, visible or not', () => {
    fc.assert(
      fc.property(arbScenario, fc.boolean(), (s, pageVisible) => {
        fc.pre(!newlyDown(s.pair.prev, s.pair.next));
        const { state, next } = prepare(s);
        const result = clusterReducer(state, { type: 'snapshot', snapshot: next, atMs: s.atMs, pageVisible });
        expect(result.silenceUntilMs).toBe(s.earlier);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
