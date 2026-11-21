import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ClusterSnapshot, Incident, ServiceHealth, ServiceName, ServiceStatus } from '@haunted-cluster/shared';
import type { EngineSocketLike } from '../lib/socket-client';
import { HauntedHouse } from './HauntedHouse';

// Page-level behaviour: lost contact, reconnect, incident wording, ghost live region, Room buttons,
// the 429 lock, the sound gate and accessibility of every control.
// Requirements: 1.6, 1.7, 1.8, 4.12, 4.13, 4.15, 5.12, 6.1, 6.3, 8.1, 8.16, 8.17, 10.3, 10.5, 11.7, 11.8.

// A fake Tone module. Loading it is counted, so a test can prove nothing loads before the click.
// The factory runs on the first require of 'tone' only (the engine imports it inside start()).
const mockTone = { loads: 0 };
jest.mock('tone', () => {
  mockTone.loads += 1;
  class FakeParam {
    value = 0;
    rampTo(): void {}
  }
  class FakeNode {
    Q = new FakeParam();
    frequency = new FakeParam();
    gain = new FakeParam();
    connect(): this {
      return this;
    }
    toDestination(): this {
      return this;
    }
    start(): this {
      return this;
    }
    stop(): this {
      return this;
    }
    dispose(): void {}
    triggerAttackRelease(): void {}
  }
  return {
    start: () => Promise.resolve(),
    Transport: { bpm: new FakeParam(), start: () => undefined, stop: () => undefined },
    Time: () => ({ toSeconds: () => 0.25 }),
    Gain: FakeNode,
    Limiter: FakeNode,
    Filter: FakeNode,
    Noise: FakeNode,
    FatOscillator: FakeNode,
    Tremolo: FakeNode,
    Distortion: FakeNode,
    Oscillator: FakeNode,
    MembraneSynth: FakeNode,
    Loop: FakeNode,
  };
});

type Handler = (...args: unknown[]) => void;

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

const NAMES: ServiceName[] = ['gateway', 'orders', 'payments'];

function service(name: ServiceName, status: ServiceStatus = 'healthy'): ServiceHealth {
  return {
    service: name,
    status,
    score: status === 'down' ? 0 : 95,
    signals: { requestRate: 10, errorRatio: 0, latencyP95Ms: 20, rssMb: 100, up: status !== 'down' },
    badness: { latency: 0.3, errors: 0.2, memory: 0.1 },
    breachedKinds: [],
  };
}

function snapshot(): ClusterSnapshot {
  return {
    timestamp: '2026-01-01T00:00:00.000Z',
    metricsAvailable: true,
    services: NAMES.map((n) => service(n)),
    dread: 0.6,
    anomalies: [],
    forecasts: [],
  };
}

function incident(status: 'open' | 'resolved'): Incident {
  return {
    id: 'inc-1',
    status,
    rootService: 'payments',
    kinds: ['down'],
    affected: [{ service: 'payments', kinds: ['down'] }],
    fingerprint: 'payments:down',
    openedAt: '2026-01-01T00:00:00.000Z',
    resolvedAt: status === 'resolved' ? '2026-01-01T00:01:00.000Z' : null,
    durationMs: status === 'resolved' ? 60000 : null,
    peak: { latencyP95Ms: null, errorRatio: null, rssMb: null, minScore: 0 },
    recurrence: null,
    relatedChaos: [],
    similar: null,
  };
}

/** jsdom has no Response; the client reads only status, ok, headers.get and json(). */
function fakeFetch(chaosStatus: number, chaosHeaders: Record<string, string> = {}): typeof fetch {
  const impl = async (input: RequestInfo | URL): Promise<Response> => {
    const isChaos = String(input).includes('/api/chaos');
    const status = isChaos ? chaosStatus : 503;
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (name: string): string | null => (isChaos ? chaosHeaders[name.toLowerCase()] ?? null : null) },
      json: async () => ({}),
    } as unknown as Response;
  };
  return impl as typeof fetch;
}

function setup(fetchImpl: typeof fetch = fakeFetch(200)): FakeSocket {
  const socket = new FakeSocket();
  render(<HauntedHouse engineUrl="http://engine.test" socketFactory={() => socket} fetchImpl={fetchImpl} />);
  return socket;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

async function connectWithSnapshot(socket: FakeSocket): Promise<void> {
  await act(async () => {
    socket.emit('connect');
    socket.emit('cluster:snapshot', snapshot());
  });
}

function chaosButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-chaos]'));
}

function rooms(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('section.room'));
}

describe('<HauntedHouse /> behaviour', () => {
  beforeEach(() => {
    mockTone.loads = 0;
  });

  it('lost contact shows the banner, disables every button and shows only the lost-contact cue (1.6, 1.7, 1.8, 6.3)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    expect(screen.queryByTestId('connection-banner')).toBeNull();
    expect(document.querySelector('[data-cues]')?.getAttribute('data-cues')).toBe('live');
    expect(chaosButtons().every((b) => !b.disabled)).toBe(true);

    await act(async () => {
      socket.emit('disconnect');
    });
    expect(screen.getByTestId('connection-banner').textContent).toMatch(/lost contact/i);
    // 5 buttons in each of 3 rooms plus Reset all
    expect(chaosButtons()).toHaveLength(16);
    expect(chaosButtons().every((b) => b.disabled)).toBe(true);
    for (const room of rooms()) expect(room.dataset.status).toBe('unknown');

    const cues = document.querySelector('[data-cues]');
    expect(cues?.getAttribute('data-cues')).toBe('unavailable');
    const cueItems = Array.from(document.querySelectorAll('[data-cue]'));
    expect(cueItems).toHaveLength(1);
    expect(cueItems[0].getAttribute('data-cue')).toBe('data-unavailable');
    expect(cueItems[0].getAttribute('data-lost-contact')).toBe('true');
  });

  it('reconnect clears the banner and keeps recent incidents (4.15, 1.6)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    await act(async () => {
      socket.emit('incident:opened', incident('open'));
      socket.emit('incident:resolved', incident('resolved'));
    });
    expect(screen.getAllByTestId('incident-row')).toHaveLength(1);

    await act(async () => {
      socket.emit('disconnect');
    });
    expect(screen.getByTestId('connection-banner')).toBeTruthy();
    expect(screen.getByTestId('incident-row').getAttribute('data-stale')).toBe('true');

    await act(async () => {
      socket.emit('connect');
    });
    expect(screen.queryByTestId('connection-banner')).toBeNull();
    const rows = screen.getAllByTestId('incident-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-stale')).toBe('false');
  });

  it('incident rows show "suspected root" and the restart caveat, and the ghost area is polite (4.12, 4.13, 5.12)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    await act(async () => {
      socket.emit('incident:opened', incident('open'));
    });
    const row = screen.getByTestId('incident-row');
    expect(row.textContent).toMatch(/suspected root: payments/);
    expect(row.querySelector('.incident-caveat')?.textContent?.trim()).toBeTruthy();
    expect(document.querySelector('.room[data-service="payments"]')?.textContent).toMatch(/suspected root/);

    const log = screen.getByTestId('ghost-log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.querySelectorAll('li').length).toBeGreaterThan(0);
  });

  it('each Room has five labelled buttons (8.1)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    expect(rooms()).toHaveLength(3);
    for (const room of rooms()) {
      const name = room.dataset.service as ServiceName;
      const group = within(room).getByRole('group', { name: `Possess ${name}` });
      const labels = within(group)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual([
        `latency ${name}`,
        `errors ${name}`,
        `memory leak ${name}`,
        `crash ${name}`,
        `reset ${name}`,
      ]);
    }
  });

  it('a sound request loads nothing until the "enable sound" click (6.1)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    await act(async () => {
      socket.emit('incident:opened', incident('open'));
      socket.emit('disconnect');
      socket.emit('connect');
    });
    await flush();
    expect(mockTone.loads).toBe(0);
    expect(screen.getByText('sound off')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /enable sound/i }));
    });
    await flush();
    expect(mockTone.loads).toBe(1);
    expect(screen.queryByText('sound off')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
  });

  it('every control has an accessible name and is a keyboard-operable native button (11.7, 11.8, 6.3)', async () => {
    const socket = setup();
    await connectWithSnapshot(socket);
    const all = screen.getAllByRole('button');
    // 15 Room buttons, Reset all, enable sound
    expect(all).toHaveLength(17);
    expect(screen.getAllByRole('button', { name: /\S/ })).toHaveLength(all.length);
    for (const button of all) {
      expect(button.tagName).toBe('BUTTON');
      expect((button as HTMLButtonElement).disabled).toBe(false);
      expect(button.tabIndex).toBeGreaterThanOrEqual(0);
      button.focus();
      expect(document.activeElement).toBe(button);
    }
    expect(document.querySelectorAll('[role="button"]:not(button)')).toHaveLength(0);
    expect(document.querySelectorAll('[tabindex^="-"]')).toHaveLength(0);
    // Links and fields, if any ever appear, must be named too.
    for (const el of Array.from(document.querySelectorAll('a[href], input, select, textarea'))) {
      expect((el.getAttribute('aria-label') ?? el.textContent ?? '').trim()).not.toBe('');
    }
  });
});

describe('<HauntedHouse /> rate limit', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('a 429 disables every button, counts down, then re-enables (8.16, 8.17, 10.3, 10.5)', async () => {
    const socket = setup(fakeFetch(429, { 'retry-after': '4' }));
    await connectWithSnapshot(socket);
    expect(chaosButtons().every((b) => !b.disabled)).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'latency orders' }));
    });
    await flush();

    expect(chaosButtons().every((b) => b.disabled)).toBe(true);
    expect(screen.getByTestId('wait-orders').textContent).toMatch(/4 s left/);
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('wait-orders').textContent).toMatch(/2 s left/);
    expect(chaosButtons().every((b) => b.disabled)).toBe(true);

    // The clock re-arms after each deadline, so advance in steps.
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(screen.queryByTestId('wait-orders')).toBeNull();
    expect(chaosButtons().every((b) => !b.disabled)).toBe(true);
  });
});
