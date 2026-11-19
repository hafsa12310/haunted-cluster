import { act, renderHook } from '@testing-library/react';
import type { ClusterSnapshot } from '@haunted-cluster/shared';
import type { EngineSocketLike } from '../lib/socket-client';
import { useClusterStore } from './useClusterStore';

type Handler = (...args: unknown[]) => void;

class FakeSocket implements EngineSocketLike {
  handlers = new Map<string, Set<Handler>>();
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
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }
  listenerCount(): number {
    return [...this.handlers.values()].reduce((n, s) => n + s.size, 0);
  }
}

const snapshot: ClusterSnapshot = {
  timestamp: '2026-01-01T00:00:00.000Z',
  metricsAvailable: true,
  services: [],
  dread: 0.1,
  anomalies: [],
  forecasts: [],
};

const noSnapshot = jest.fn(async () => new Response(null, { status: 503 }));

describe('useClusterStore', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    noSnapshot.mockClear();
  });
  afterEach(() => warn.mockRestore());

  function setup(now: () => number = () => 1000) {
    const socket = new FakeSocket();
    const hook = renderHook(() =>
      useClusterStore({
        engineUrl: 'http://engine',
        socketFactory: () => socket,
        fetchImpl: noSnapshot as unknown as typeof fetch,
        now,
      }),
    );
    return { socket, ...hook };
  }

  it('fetches one snapshot at load and reduces connect events', async () => {
    const { socket, result } = setup();
    await act(async () => undefined);
    expect(noSnapshot).toHaveBeenCalledTimes(1);
    act(() => socket.emit('connect'));
    expect(result.current.state.connection).toBe('connected');
    act(() => socket.emit('cluster:snapshot', snapshot));
    expect(result.current.state.snapshot).toEqual(snapshot);
  });

  it('adds a ghost message for a chaos event, outside ClusterState', () => {
    const { socket, result } = setup();
    act(() =>
      socket.emit('chaos:triggered', {
        id: 'c1',
        service: 'payments',
        action: 'memory-leak',
        params: {},
        at: '2026-01-01T00:00:00.000Z',
      }),
    );
    expect(result.current.ghostMessages).toHaveLength(1);
    expect(result.current.ghostMessages[0].text).toContain('payments');
    expect(result.current.state).not.toHaveProperty('ghostMessages');
  });

  it('warns at most once per event name per second and drops invalid payloads', () => {
    let t = 0;
    const { socket, result } = setup(() => t);
    act(() => {
      socket.emit('incident:opened', { bad: true });
      t = 500;
      socket.emit('incident:opened', { bad: true });
      socket.emit('anomaly:detected', 42);
    });
    expect(warn).toHaveBeenCalledTimes(2);
    act(() => {
      t = 1500;
      socket.emit('incident:opened', { bad: true });
    });
    expect(warn).toHaveBeenCalledTimes(3);
    expect(result.current.state.openIncidents).toEqual([]);
    expect(result.current.ghostMessages).toEqual([]);
  });

  it('unsubscribes and disconnects on unmount', () => {
    const { socket, unmount } = setup();
    expect(socket.listenerCount()).toBeGreaterThan(0);
    unmount();
    expect(socket.listenerCount()).toBe(0);
    expect(socket.disconnected).toBe(true);
  });
});
