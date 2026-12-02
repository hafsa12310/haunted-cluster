// Unit tests for the Socket.IO wrapper. Requirements: 1.3, 1.4, 1.5, 1.11, 15.1.
import type { AnomalyReading, ChaosEvent, ClusterSnapshot, Incident, MemoryForecast } from '@haunted-cluster/shared';
import type { ClusterAction } from '../state/cluster-state';
import { createEngineConnection, defaultSocketFactory, SOCKET_OPTIONS } from './socket-client';
import type { EngineSocketLike } from './socket-client';

const mockIo = jest.fn();
jest.mock('socket.io-client', () => ({
  io: (...args: unknown[]): unknown => mockIo(...args),
}));

type Handler = (...args: unknown[]) => void;

class FakeSocket implements EngineSocketLike {
  readonly handlers = new Map<string, Set<Handler>>();
  disconnected = false;

  on(event: string, handler: Handler): void {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
  }

  off(event: string, handler: Handler): void {
    this.handlers.get(event)?.delete(handler);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  listenerCount(): number {
    let n = 0;
    for (const set of this.handlers.values()) n += set.size;
    return n;
  }
}

const snapshot: ClusterSnapshot = {
  timestamp: '2026-01-01T00:00:00.000Z',
  metricsAvailable: true,
  services: [
    {
      service: 'gateway',
      status: 'healthy',
      score: 98,
      signals: { requestRate: 5, errorRatio: 0, latencyP95Ms: 20, rssMb: 100, up: true },
      badness: { latency: 0, errors: 0, memory: 0 },
      breachedKinds: [],
    },
  ],
  dread: 0.1,
  anomalies: [],
  forecasts: [],
};

const chaos: ChaosEvent = {
  id: 'c1',
  service: 'payments',
  action: 'latency',
  params: { delayMs: 500 },
  at: '2026-01-01T00:00:00.000Z',
};

const incident: Incident = {
  id: 'i1',
  status: 'open',
  rootService: 'payments',
  kinds: ['latency'],
  affected: [{ service: 'payments', kinds: ['latency'] }],
  fingerprint: 'payments:latency',
  openedAt: '2026-01-01T00:00:00.000Z',
  resolvedAt: null,
  durationMs: null,
  peak: { latencyP95Ms: 500, errorRatio: null, rssMb: null, minScore: 40 },
  recurrence: null,
  relatedChaos: [chaos],
  similar: null,
};

const anomaly: AnomalyReading = {
  service: 'orders',
  signal: 'latencyP95Ms',
  value: 300,
  baselineMean: 50,
  baselineStdDev: 10,
  zScore: 25,
  method: 'learned',
};

const forecast: MemoryForecast = {
  service: 'payments',
  slopeMbPerSecond: 2,
  r2: 0.99,
  latestRssMb: 200,
  timeToLimitSeconds: 45,
  warning: true,
};

const EVENT_NAMES = [
  'cluster:snapshot',
  'incident:list',
  'incident:opened',
  'incident:updated',
  'incident:resolved',
  'chaos:triggered',
  'anomaly:detected',
  'anomaly:cleared',
  'forecast:warning',
  'forecast:cleared',
] as const;

function setup(): { socket: FakeSocket; actions: ClusterAction[]; stop: () => void } {
  const socket = new FakeSocket();
  const actions: ClusterAction[] = [];
  const stop = createEngineConnection('http://engine', () => socket, {
    dispatch: (a) => actions.push(a),
    now: () => 1234,
    pageVisible: () => true,
  });
  return { socket, actions, stop };
}

describe('createEngineConnection', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockIo.mockReset();
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('subscribes to all eleven server events and the three connection events', () => {
    const { socket } = setup();
    for (const name of EVENT_NAMES) expect(socket.handlers.get(name)?.size).toBe(1);
    for (const name of ['connect', 'connect_error', 'disconnect']) {
      expect(socket.handlers.get(name)?.size).toBe(1);
    }
    expect(socket.handlers.size).toBe(14);
  });

  it.each(['connect', 'connect_error', 'disconnect'] as const)('maps %s to a connection action', (event) => {
    const { socket, actions } = setup();
    socket.emit(event);
    expect(actions).toEqual([{ type: 'connection', event, atMs: 1234 }]);
  });

  it('dispatches an action for each valid payload', () => {
    const { socket, actions } = setup();
    socket.emit('cluster:snapshot', snapshot);
    socket.emit('incident:list', [incident]);
    socket.emit('incident:opened', incident);
    socket.emit('incident:updated', incident);
    socket.emit('incident:resolved', incident);
    socket.emit('chaos:triggered', chaos);
    socket.emit('anomaly:detected', anomaly);
    socket.emit('anomaly:cleared', { service: 'orders', signal: 'latencyP95Ms' });
    socket.emit('forecast:warning', forecast);
    socket.emit('forecast:cleared', { service: 'payments', reason: 'resolved' });
    expect(actions.map((a) => a.type)).toEqual([
      'snapshot',
      'incident:list',
      'incident:opened',
      'incident:updated',
      'incident:resolved',
      'chaos:triggered',
      'anomaly:detected',
      'anomaly:cleared',
      'forecast:warning',
      'forecast:cleared',
    ]);
    expect(actions[0]).toEqual({ type: 'snapshot', snapshot, atMs: 1234, pageVisible: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once naming the event and drops an invalid payload', () => {
    const { socket, actions } = setup();
    socket.emit('cluster:snapshot', { timestamp: 5 });
    expect(actions).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('cluster:snapshot');
  });

  it('removes every listener and disconnects on cleanup', () => {
    const { socket, actions, stop } = setup();
    stop();
    expect(socket.listenerCount()).toBe(0);
    expect(socket.disconnected).toBe(true);
    socket.emit('connect');
    expect(actions).toEqual([]);
  });
});

describe('defaultSocketFactory', () => {
  it('calls io with the documented reconnection options', () => {
    mockIo.mockReset();
    mockIo.mockReturnValue(new FakeSocket());
    defaultSocketFactory('http://engine:3001');
    expect(mockIo).toHaveBeenCalledTimes(1);
    expect(mockIo).toHaveBeenCalledWith('http://engine:3001', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      randomizationFactor: 0,
      timeout: 5000,
    });
    expect(SOCKET_OPTIONS.randomizationFactor).toBe(0);
  });
});
