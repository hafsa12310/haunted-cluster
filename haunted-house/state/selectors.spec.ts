// Unit tests for state/selectors.ts. Requirements: 2.7, 2.9, 2.12, 4.6, 4.12, 4.13, 11.10, 15.1.
import type { ClusterSnapshot, Incident, ServiceHealth, ServiceName, SignalKind } from '@haunted-cluster/shared';
import { MAX_ROOMS } from '../lib/constants';
import { initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { DASH } from './format';
import { RESTART_CAVEAT, selectIncidentRows, selectRooms } from './selectors';

const NOW = Date.parse('2030-01-01T00:10:00.000Z');

function health(service: string, status: string = 'healthy'): ServiceHealth {
  return {
    service: service as ServiceName,
    // Justified: tests deliberately pass statuses outside the known union.
    status: status as ServiceHealth['status'],
    score: 90,
    signals: { requestRate: 5, errorRatio: 0.01, latencyP95Ms: 120, rssMb: 100, up: true },
    badness: { latency: 0, errors: 0, memory: 0 },
    breachedKinds: [],
  };
}

function snapshot(services: ServiceHealth[]): ClusterSnapshot {
  return {
    timestamp: '2030-01-01T00:09:59.000Z',
    metricsAvailable: true,
    services,
    dread: 0.1,
    anomalies: [],
    forecasts: [],
  };
}

function stateWith(services: ServiceHealth[], extra: Partial<ClusterState> = {}): ClusterState {
  return { ...initialClusterState, connection: 'connected', snapshot: snapshot(services), ...extra };
}

function incident(kinds: SignalKind[], affectedKinds: SignalKind[] = kinds): Incident {
  return {
    id: 'inc-1',
    status: 'open',
    rootService: 'payments' as ServiceName,
    kinds,
    affected: [{ service: 'orders' as ServiceName, kinds: affectedKinds }],
    fingerprint: 'fp',
    openedAt: '2030-01-01T00:05:00.000Z',
    resolvedAt: null,
    durationMs: null,
    peak: { latencyP95Ms: null, errorRatio: null, rssMb: null, minScore: null },
    recurrence: null,
    relatedChaos: [],
    similar: null,
  };
}

describe('selectRooms', () => {
  it('shows eight Rooms for nine services', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
    const rooms = selectRooms(stateWith(names.map((n) => health(n))), NOW);
    expect(rooms).toHaveLength(MAX_ROOMS);
    expect(rooms.map((r) => r.service)).toEqual(names.slice(0, MAX_ROOMS));
  });

  it('returns no Rooms before the first snapshot', () => {
    expect(selectRooms(initialClusterState, NOW)).toEqual([]);
  });

  it('turns a bad status into unknown for that Room only', () => {
    const rooms = selectRooms(
      stateWith([health('gateway', 'healthy'), health('orders', 'on-fire'), health('payments', 'critical')]),
      NOW,
    );
    expect(rooms.map((r) => r.status)).toEqual(['healthy', 'unknown', 'critical']);
  });

  it('shows dashes for missing metrics', () => {
    const missing = health('gateway');
    missing.score = null;
    // Justified: the wire format may deliver null or undefined signal values.
    missing.signals = { requestRate: null, errorRatio: null, latencyP95Ms: undefined, rssMb: null, up: null } as unknown as ServiceHealth['signals'];
    const [room] = selectRooms(stateWith([missing]), NOW);
    expect(room?.metrics).toEqual({
      latency: DASH,
      errorRate: DASH,
      rss: DASH,
      requestRate: DASH,
      score: DASH,
    });
  });
});

describe('selectIncidentRows', () => {
  it('yields no rows for empty open and recent lists', () => {
    const state = stateWith([health('gateway')], { openIncidents: [], recentIncidents: [] });
    expect(selectIncidentRows(state, NOW)).toEqual([]);
  });

  it('words the root as a suspicion, never as a fact', () => {
    const state = stateWith([health('gateway')], {
      openIncidents: [incident(['latency'])],
      recentIncidents: [{ ...incident(['errors']), id: 'inc-2', status: 'resolved', resolvedAt: '2030-01-01T00:08:00.000Z', durationMs: 1000 }],
    });
    const rows = selectIncidentRows(state, NOW);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.rootLabel).toBe(`suspected root: ${row.rootService}`);
      expect(row.rootLabel).not.toMatch(/root cause|caused by|is the cause/i);
    }
  });

  it('shows the restart caveat when a down kind is present', () => {
    const top = selectIncidentRows(stateWith([], { openIncidents: [incident(['down'], [])] }), NOW);
    expect(top[0]?.restartCaveat).toBe(RESTART_CAVEAT);
    const nested = selectIncidentRows(stateWith([], { openIncidents: [incident(['errors'], ['down'])] }), NOW);
    expect(nested[0]?.restartCaveat).toBe(RESTART_CAVEAT);
  });

  it('shows no restart caveat without a down kind', () => {
    const rows = selectIncidentRows(stateWith([], { openIncidents: [incident(['latency', 'errors', 'memory'])] }), NOW);
    expect(rows[0]?.restartCaveat).toBeNull();
  });
});
