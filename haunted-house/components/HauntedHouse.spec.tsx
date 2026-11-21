import { act, render, screen } from '@testing-library/react';
import type { ClusterSnapshot, ServiceHealth, ServiceName, ServiceStatus } from '@haunted-cluster/shared';
import type { EngineSocketLike } from '../lib/socket-client';
import { HauntedHouse } from './HauntedHouse';

// Requirements: 2.5, 2.8, 2.9, 15.7.

type Handler = (...args: unknown[]) => void;

/** Emitter-style fake socket: tests push engine events with emit(). */
class FakeSocket implements EngineSocketLike {
  private readonly handlers = new Map<string, Set<Handler>>();
  on(event: string, handler: Handler): void {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
  }
  off(event: string, handler: Handler): void {
    this.handlers.get(event)?.delete(handler);
  }
  disconnect(): void {
    this.handlers.clear();
  }
  emit(event: string, ...args: unknown[]): void {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(...args);
  }
}

function service(name: ServiceName, status: ServiceStatus): ServiceHealth {
  return {
    service: name,
    status,
    score: status === 'down' ? 0 : 95,
    signals: { requestRate: 10, errorRatio: 0, latencyP95Ms: 20, rssMb: 100, up: status !== 'down' },
    badness: { latency: 0, errors: 0, memory: 0 },
    breachedKinds: [],
  };
}

function snapshot(services: ServiceHealth[], metricsAvailable = true): ClusterSnapshot {
  return {
    timestamp: '2026-01-01T00:00:00.000Z',
    metricsAvailable,
    services,
    dread: 0.2,
    anomalies: [],
    forecasts: [],
  };
}

/** jsdom has no Response; the client reads only status, ok and json(). */
function fakeFetch(status: number, body: unknown = {}): typeof fetch {
  const impl = async (): Promise<Response> =>
    ({ status, ok: status >= 200 && status < 300, headers: { get: () => null }, json: async () => body }) as unknown as Response;
  return impl as typeof fetch;
}

function setup(): { socket: FakeSocket; fetchImpl: typeof fetch } {
  const socket = new FakeSocket();
  const fetchImpl = fakeFetch(503);
  render(<HauntedHouse engineUrl="http://engine.test" socketFactory={() => socket} fetchImpl={fetchImpl} />);
  return { socket, fetchImpl };
}

function rooms(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('section.room'));
}

describe('<HauntedHouse />', () => {
  it('(a) darkens only the down room', async () => {
    const { socket } = setup();
    await act(async () => {
      socket.emit(
        'cluster:snapshot',
        snapshot([service('gateway', 'healthy'), service('orders', 'healthy'), service('payments', 'down')]),
      );
    });
    expect(rooms()).toHaveLength(3);
    for (const room of rooms()) {
      const isDown = room.dataset.service === 'payments';
      expect(room.dataset.dark).toBe(isDown ? 'true' : 'false');
    }
    expect(screen.queryByTestId('blind-notice')).toBeNull();
    expect(screen.queryByTestId('waiting-notice')).toBeNull();
  });

  it('(b) shows every room unknown and the blind notice for a blind snapshot', async () => {
    const { socket } = setup();
    await act(async () => {
      socket.emit(
        'cluster:snapshot',
        snapshot([service('gateway', 'healthy'), service('orders', 'degraded'), service('payments', 'down')], false),
      );
    });
    expect(rooms()).toHaveLength(3);
    for (const room of rooms()) expect(room.dataset.status).toBe('unknown');
    expect(screen.getByTestId('blind-notice').textContent).toMatch(/the ghost cannot see/i);
  });

  it('(c) shows the waiting notice and no rooms before any snapshot', async () => {
    setup();
    await act(async () => {
      await Promise.resolve();
    });
    expect(rooms()).toHaveLength(0);
    expect(screen.getByTestId('waiting-notice').textContent).toMatch(/waiting for the first poll/i);
  });
});
