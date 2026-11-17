// Action-by-action examples for clusterReducer and connectionReducer.
// Requirements: 1.5, 1.6, 4.3, 4.4, 6.11, 6.19, 15.1.
import fc from 'fast-check';
import type { ClusterSnapshot, Incident, ServiceHealth } from '@haunted-cluster/shared';
import { SILENCE_MS } from '../lib/constants';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { connectionReducer } from './connection';
import type { ConnectionEvent, ConnectionState } from './connection';
import { arbAnomaly, arbForecast, arbIncident, arbService, arbSnapshot, deepFreeze } from './test-support';

function sample<T>(arb: fc.Arbitrary<T>, seed: number): T {
  return fc.sample(arb, { numRuns: 1, seed })[0];
}

function service(name: string, status: ServiceHealth['status']): ServiceHealth {
  // Justified: the generated service name is replaced with a fixed string for readable fixtures.
  return { ...sample(arbService, 1), service: name as ServiceHealth['service'], status };
}

function snapshotAt(iso: string, services: ServiceHealth[] = []): ClusterSnapshot {
  return { ...sample(arbSnapshot, 2), timestamp: iso, services, anomalies: [], forecasts: [] };
}

function incident(id: string): Incident {
  return { ...sample(arbIncident, 3), id };
}

function step(state: ClusterState, action: Parameters<typeof clusterReducer>[1]): ClusterState {
  return clusterReducer(deepFreeze(state), deepFreeze(action));
}

describe('clusterReducer', () => {
  it('connect clears derived state, keeps recentIncidents', () => {
    const recent = [incident('r1')];
    const dirty: ClusterState = {
      ...initialClusterState,
      connection: 'lost_contact',
      snapshot: snapshotAt('2025-01-01T00:00:00.000Z'),
      anomalies: [sample(arbAnomaly, 4)],
      forecasts: [sample(arbForecast, 5)],
      chaosMarks: {
        gateway: {
          event: { id: 'e', service: 'gateway', action: 'crash', params: {}, at: '2025-01-01T00:00:00.000Z' },
          receivedAtMs: 1,
        },
      },
      openIncidents: [incident('o1')],
      recentIncidents: recent,
      silenceUntilMs: 5000,
      lostContactAtMs: 10,
    };
    const next = step(dirty, { type: 'connection', event: 'connect', atMs: 100 });
    expect(next.connection).toBe('connected');
    expect(next.snapshot).toBeNull();
    expect(next.anomalies).toEqual([]);
    expect(next.forecasts).toEqual([]);
    expect(next.chaosMarks).toEqual({});
    expect(next.openIncidents).toEqual([]);
    expect(next.silenceUntilMs).toBeNull();
    expect(next.lostContactAtMs).toBeNull();
    expect(next.recentIncidents).toEqual(recent);
  });

  it('ignores a late snapshot older than the current one', () => {
    const newer = snapshotAt('2025-01-01T00:00:10.000Z');
    const older = snapshotAt('2025-01-01T00:00:05.000Z');
    const withNewer = step(initialClusterState, { type: 'snapshot', snapshot: newer, atMs: 1, pageVisible: true });
    const after = step(withNewer, { type: 'snapshot', snapshot: older, atMs: 2, pageVisible: true });
    expect(after).toBe(withNewer);
    expect(after.snapshot).toBe(newer);
  });

  it('stays empty when no snapshot arrives (503 path)', () => {
    // A failed REST fetch dispatches no snapshot action; the state is simply never touched.
    const state = deepFreeze(initialClusterState);
    expect(state.snapshot).toBeNull();
    expect(state.anomalies).toEqual([]);
    expect(state.forecasts).toEqual([]);
    expect(state.openIncidents).toEqual([]);
    expect(step(state, { type: 'incident:list', open: [] }).snapshot).toBeNull();
  });

  it('keeps exactly one recentIncidents entry when resolved twice', () => {
    const inc = incident('same');
    const once = step(initialClusterState, { type: 'incident:resolved', incident: inc });
    const twice = step(once, { type: 'incident:resolved', incident: inc });
    expect(twice.recentIncidents.filter((i) => i.id === 'same')).toHaveLength(1);
    expect(twice.recentIncidents).toHaveLength(1);
  });

  describe('silence', () => {
    const healthy = snapshotAt('2025-01-01T00:00:00.000Z', [service('payments', 'healthy')]);
    const down1 = snapshotAt('2025-01-01T00:00:05.000Z', [service('payments', 'down')]);
    const healthyAgain = snapshotAt('2025-01-01T00:00:10.000Z', [service('payments', 'healthy')]);
    const down2 = snapshotAt('2025-01-01T00:00:15.000Z', [service('payments', 'down')]);

    it('restart replaces the deadline instead of extending it', () => {
      let s = step(initialClusterState, { type: 'snapshot', snapshot: healthy, atMs: 0, pageVisible: true });
      s = step(s, { type: 'snapshot', snapshot: down1, atMs: 1000, pageVisible: true });
      expect(s.silenceUntilMs).toBe(1000 + SILENCE_MS);
      s = step(s, { type: 'snapshot', snapshot: healthyAgain, atMs: 1500, pageVisible: true });
      s = step(s, { type: 'snapshot', snapshot: down2, atMs: 2000, pageVisible: true });
      expect(s.silenceUntilMs).toBe(2000 + SILENCE_MS);
    });

    it('sets no silence while the page is hidden', () => {
      let s = step(initialClusterState, { type: 'snapshot', snapshot: healthy, atMs: 0, pageVisible: false });
      s = step(s, { type: 'snapshot', snapshot: down1, atMs: 1000, pageVisible: false });
      expect(s.silenceUntilMs).toBeNull();
    });
  });
});

describe('connectionReducer', () => {
  it('never returns to connecting after a failure', () => {
    const events: ConnectionEvent[] = ['page-load', 'connect', 'connect_error', 'disconnect'];
    const failures: ConnectionEvent[] = ['connect_error', 'disconnect'];
    const starts: ConnectionState[] = ['connecting', 'connected', 'lost_contact'];
    for (const start of starts) {
      for (const failure of failures) {
        let state = connectionReducer(start, failure);
        expect(state).toBe('lost_contact');
        for (const e of events) {
          state = connectionReducer(state, e);
          expect(state).not.toBe('connecting');
          if (e === 'connect') break;
        }
      }
    }
  });
});
