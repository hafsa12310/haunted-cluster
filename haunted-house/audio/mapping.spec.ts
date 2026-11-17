// Unit tests for the pure audio mapping. Requirements: 6.7, 6.8, 6.9, 6.11, 6.12, 6.13, 6.15, 15.1.
import type { ClusterSnapshot, MemoryForecast, ServiceHealth, ServiceName, ServiceStatus } from '@haunted-cluster/shared';
import {
  AMBIENT_BASE,
  BLIND_AMBIENT,
  HEARTBEAT_MAX_BPM,
  HEARTBEAT_MIN_BPM,
  LOST_CONTACT_TONE_LEVEL,
  SILENCE_MS,
} from '../lib/constants';
import { deepFreeze } from '../state/test-support';
import { deriveCues, mapAudio, nextSilenceUntil } from './mapping';
import type { AudioInput } from './types';

function service(
  name: ServiceName,
  badness: Partial<ServiceHealth['badness']> = {},
  status: ServiceStatus = 'healthy',
): ServiceHealth {
  return {
    service: name,
    status,
    score: 100,
    signals: { requestRate: 1, errorRatio: 0, latencyP95Ms: 10, rssMb: 100, up: true },
    badness: { latency: 0, errors: 0, memory: 0, ...badness },
    breachedKinds: [],
  };
}

function snapshot(services: ServiceHealth[], overrides: Partial<ClusterSnapshot> = {}): ClusterSnapshot {
  return {
    timestamp: '2026-01-01T00:00:00.000Z',
    metricsAvailable: true,
    services,
    dread: 0,
    anomalies: [],
    forecasts: [],
    ...overrides,
  };
}

function input(overrides: Partial<AudioInput> = {}): AudioInput {
  return {
    connection: 'connected',
    snapshot: snapshot([]),
    forecasts: [],
    silenceUntilMs: null,
    nowMs: 1000,
    ...overrides,
  };
}

function forecast(ttl: number | null, warning = true): MemoryForecast {
  return {
    service: 'payments',
    slopeMbPerSecond: 1,
    r2: 0.9,
    latestRssMb: 200,
    timeToLimitSeconds: ttl,
    warning,
  };
}

describe('mapAudio states', () => {
  it('is silent and unavailable before any snapshot', () => {
    const out = mapAudio(input({ connection: 'connecting', snapshot: null }));
    expect(out).toEqual({
      ambient: 0,
      whispers: 0,
      screams: 0,
      heartbeat: { level: 0, bpm: 0 },
      lostContactTone: 0,
      silence: false,
      whisperRoom: null,
      screamRoom: null,
      state: 'unavailable',
    });
  });

  it('plays only the lost-contact tone when contact is lost, even with a snapshot', () => {
    const snap = snapshot([service('gateway', { latency: 1, errors: 1, memory: 1 })], { dread: 1 });
    const out = mapAudio(input({ connection: 'lost_contact', snapshot: snap }));
    expect(out.state).toBe('lost-contact');
    expect(out.lostContactTone).toBe(LOST_CONTACT_TONE_LEVEL);
    expect(out.ambient).toBe(0);
    expect(out.whispers).toBe(0);
    expect(out.screams).toBe(0);
    expect(out.heartbeat).toEqual({ level: 0, bpm: 0 });
  });

  it('uses a fixed ambient level when metrics are unavailable', () => {
    const snap = snapshot([service('gateway', { errors: 1 })], { metricsAvailable: false, dread: 0.9 });
    const out = mapAudio(input({ snapshot: snap }));
    expect(out.state).toBe('blind');
    expect(out.ambient).toBe(BLIND_AMBIENT);
    expect(out.screams).toBe(0);
    expect(out.whispers).toBe(0);
    expect(out.lostContactTone).toBe(0);
  });

  it('maps a live snapshot to ambient, whispers, screams and rooms', () => {
    const snap = snapshot(
      [service('gateway', { latency: 0.2, errors: 0.1 }), service('orders', { latency: 0.6, errors: 0.8 })],
      { dread: 0.5 },
    );
    const out = mapAudio(input({ snapshot: snap }));
    expect(out.state).toBe('live');
    expect(out.ambient).toBeCloseTo(AMBIENT_BASE + (1 - AMBIENT_BASE) * 0.5, 10);
    expect(out.whispers).toBe(0.6);
    expect(out.whisperRoom).toBe('orders');
    expect(out.screams).toBe(0.8);
    expect(out.screamRoom).toBe('orders');
    expect(out.lostContactTone).toBe(0);
    expect(out.silence).toBe(false);
  });

  it('ignores unknown and down services for whispers and heartbeat but not for screams', () => {
    const snap = snapshot([
      service('gateway', { latency: 0.9, errors: 0.7, memory: 0.9 }, 'down'),
      service('orders', { latency: 0.9, memory: 0.9 }, 'unknown'),
      service('payments', { latency: 0.3, memory: 0.5 }),
    ]);
    const out = mapAudio(input({ snapshot: snap }));
    expect(out.whispers).toBe(0.3);
    expect(out.whisperRoom).toBe('payments');
    expect(out.screams).toBe(0.7);
    expect(out.screamRoom).toBe('gateway');
    expect(out.heartbeat.level).toBe(0.5);
  });

  it('zeroes everything and flags silence while the silence window is active', () => {
    const snap = snapshot([service('gateway', { latency: 1, errors: 1, memory: 1 })], { dread: 1 });
    const out = mapAudio(input({ snapshot: snap, silenceUntilMs: 2000, nowMs: 1999 }));
    expect(out.silence).toBe(true);
    expect(out.ambient).toBe(0);
    expect(out.whispers).toBe(0);
    expect(out.screams).toBe(0);
    expect(out.heartbeat).toEqual({ level: 0, bpm: 0 });
    expect(out.lostContactTone).toBe(0);
  });

  it('resumes sound once the silence window has expired (nowMs === silenceUntilMs)', () => {
    const snap = snapshot([service('gateway', { errors: 1 })], { dread: 1 });
    const out = mapAudio(input({ snapshot: snap, silenceUntilMs: 2000, nowMs: 2000 }));
    expect(out.silence).toBe(false);
    expect(out.ambient).toBe(1);
    expect(out.screams).toBe(1);
  });
});

describe('mapAudio edge cases', () => {
  it('handles an empty service list', () => {
    const out = mapAudio(input({ snapshot: snapshot([], { dread: 0 }) }));
    expect(out.state).toBe('live');
    expect(out.ambient).toBe(AMBIENT_BASE);
    expect(out.whispers).toBe(0);
    expect(out.screams).toBe(0);
    expect(out.whisperRoom).toBeNull();
    expect(out.screamRoom).toBeNull();
    expect(out.heartbeat).toEqual({ level: 0, bpm: 0 });
  });

  it('turns the heartbeat off when nothing triggers it', () => {
    const snap = snapshot([service('gateway'), service('orders')]);
    const out = mapAudio(input({ snapshot: snap, forecasts: [forecast(10, false), forecast(null, true)] }));
    expect(out.heartbeat).toEqual({ level: 0, bpm: 0 });
  });

  it('keeps the heartbeat bpm within the bounds', () => {
    const tiny = mapAudio(input({ snapshot: snapshot([service('gateway', { memory: 0.0001 })]) }));
    expect(tiny.heartbeat.level).toBeGreaterThan(0);
    expect(tiny.heartbeat.bpm).toBeGreaterThanOrEqual(HEARTBEAT_MIN_BPM);
    expect(tiny.heartbeat.bpm).toBeLessThanOrEqual(HEARTBEAT_MAX_BPM);

    const full = mapAudio(input({ snapshot: snapshot([service('gateway', { memory: 1 })]) }));
    expect(full.heartbeat).toEqual({ level: 1, bpm: HEARTBEAT_MAX_BPM });

    const imminent = mapAudio(input({ snapshot: snapshot([service('gateway')]), forecasts: [forecast(0)] }));
    expect(imminent.heartbeat).toEqual({ level: 1, bpm: HEARTBEAT_MAX_BPM });
  });

  it('speeds up the heartbeat from an active forecast', () => {
    const out = mapAudio(input({ snapshot: snapshot([service('gateway')]), forecasts: [forecast(45)] }));
    expect(out.heartbeat.level).toBeCloseTo(0.5, 10);
  });

  it('assigns whisper and scream rooms to the first service in order on ties', () => {
    const snap = snapshot([
      service('gateway', { latency: 0.4, errors: 0.4 }),
      service('orders', { latency: 0.4, errors: 0.4 }),
      service('payments', { latency: 0.4, errors: 0.4 }),
    ]);
    const out = mapAudio(input({ snapshot: snap }));
    expect(out.whisperRoom).toBe('gateway');
    expect(out.screamRoom).toBe('gateway');
  });

  it('does not mutate a deep-frozen input', () => {
    const frozen = deepFreeze(
      input({
        snapshot: snapshot([service('gateway', { latency: 0.5, errors: 0.5, memory: 0.5 })], { dread: 0.4 }),
        forecasts: [forecast(20)],
        silenceUntilMs: 500,
      }),
    );
    expect(() => mapAudio(frozen)).not.toThrow();
    expect(() => deriveCues(mapAudio(frozen))).not.toThrow();
  });
});

describe('nextSilenceUntil', () => {
  it('adds the default silence duration to now', () => {
    expect(nextSilenceUntil(1000)).toBe(1000 + SILENCE_MS);
  });

  it('accepts an explicit duration', () => {
    expect(nextSilenceUntil(1000, 200)).toBe(1200);
  });
});

describe('deriveCues', () => {
  it('shows cues for a live, loud mapping', () => {
    const snap = snapshot([service('orders', { latency: 0.5, errors: 0.5, memory: 0.5 })], { dread: 0.5 });
    const out = mapAudio(input({ snapshot: snap }));
    const cues = deriveCues(out);
    expect(cues.ambient.visible).toBe(true);
    expect(cues.ambient.intensity).toBeCloseTo(Math.round(out.ambient * 20) / 20, 10);
    expect(cues.whispers.room).toBe('orders');
    expect(cues.screams.room).toBe('orders');
    expect(cues.heartbeat).toEqual({ visible: true, bpm: out.heartbeat.bpm });
    expect(cues.silence).toBe(false);
    expect(cues.lostContact).toBe(false);
    expect(cues.dataUnavailable).toBe(false);
  });

  it('shows no room or heartbeat cues when levels are zero', () => {
    const cues = deriveCues(mapAudio(input({ snapshot: snapshot([service('gateway')]) })));
    expect(cues.whispers.room).toBeNull();
    expect(cues.screams.room).toBeNull();
    expect(cues.heartbeat.visible).toBe(false);
  });

  it('flags lost contact and data unavailable', () => {
    const lost = deriveCues(mapAudio(input({ connection: 'lost_contact' })));
    expect(lost.lostContact).toBe(true);
    expect(lost.dataUnavailable).toBe(true);
    const none = deriveCues(mapAudio(input({ connection: 'connecting', snapshot: null })));
    expect(none.lostContact).toBe(false);
    expect(none.dataUnavailable).toBe(true);
  });

  it('flags silence', () => {
    const cues = deriveCues(mapAudio(input({ silenceUntilMs: 5000, nowMs: 1000 })));
    expect(cues.silence).toBe(true);
    expect(cues.ambient.visible).toBe(false);
  });
});
