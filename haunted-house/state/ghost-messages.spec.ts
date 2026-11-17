// Unit tests for ghost message wording and the reducer cap.
// Requirements: 5.2, 5.3, 5.7, 5.15, 15.1.
import type {
  AnomalyReading,
  ChaosEvent,
  ForecastClearedPayload,
  Incident,
  MemoryForecast,
} from '@haunted-cluster/shared';
import { GHOST_MESSAGE_LIMIT } from '../lib/constants';
import { buildGhostMessage, ghostReducer, type GhostMessage, type GhostSourceEvent } from './ghost-messages';

const AT = '2026-01-01T00:00:00.000Z';

function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'inc-1',
    status: 'open',
    rootService: 'payments',
    kinds: ['latency', 'errors'],
    affected: [
      { service: 'orders', kinds: ['latency'] },
      { service: 'gateway', kinds: ['errors'] },
    ],
    fingerprint: 'payments:latency',
    openedAt: AT,
    resolvedAt: null,
    durationMs: null,
    peak: { latencyP95Ms: null, errorRatio: null, rssMb: null, minScore: null },
    recurrence: null,
    relatedChaos: [],
    similar: null,
    ...overrides,
  };
}

const forecast: MemoryForecast = {
  service: 'payments',
  slopeMbPerSecond: 2,
  r2: 0.99,
  latestRssMb: 200,
  timeToLimitSeconds: 47,
  warning: true,
};
const cleared: ForecastClearedPayload = { service: 'payments', reason: 'stopped-rising' };
const reading: AnomalyReading = {
  service: 'orders',
  signal: 'latencyP95Ms',
  value: 1500,
  baselineMean: 100,
  baselineStdDev: 10,
  zScore: 140,
  method: 'learned',
};
const chaos: ChaosEvent = { id: 'chaos-1', service: 'payments', action: 'crash', params: {}, at: AT };

describe('buildGhostMessage exact text', () => {
  it('incident:opened', () => {
    const msg = buildGhostMessage({ type: 'incident:opened', incident: incident() }, AT);
    expect(msg?.text).toBe(
      'I suspect payments may be haunted: latency, errors trouble reaching orders, gateway.',
    );
    expect(msg?.severity).toBe('alarm');
    expect(msg?.id).toBe(`incident:opened:inc-1:${AT}`);
  });

  it('incident:opened with a similar incident adds the recurrence line and rounded percentage', () => {
    const similar = { id: 's', fingerprint: 'f', resolvedAt: AT, durationSeconds: 5, similarity: 0.874 };
    const msg = buildGhostMessage({ type: 'incident:opened', incident: incident({ similar }) }, AT);
    expect(msg?.text).toBe(
      'I suspect payments may be haunted: latency, errors trouble reaching orders, gateway. ' +
        'I have seen this pattern before. It looks 87% like an earlier incident.',
    );
  });

  it('incident:resolved', () => {
    const resolved = incident({ status: 'resolved', durationMs: 12400 });
    expect(buildGhostMessage({ type: 'incident:resolved', incident: resolved }, AT)?.text).toBe(
      'The haunting at payments (suspected) faded after 12 s.',
    );
  });

  it('forecast:warning', () => {
    expect(buildGhostMessage({ type: 'forecast:warning', forecast }, AT)?.text).toBe(
      'payments may run out of memory in ~45 s (estimate).',
    );
  });

  it('forecast:cleared', () => {
    expect(buildGhostMessage({ type: 'forecast:cleared', payload: cleared }, AT)?.text).toBe(
      "payments's memory scare ended: stopped-rising.",
    );
  });

  it('anomaly:detected', () => {
    expect(buildGhostMessage({ type: 'anomaly:detected', reading }, AT)?.text).toBe(
      'orders feels strange: latencyP95Ms is 1500 ms.',
    );
  });

  it('chaos:triggered', () => {
    expect(buildGhostMessage({ type: 'chaos:triggered', event: chaos }, AT)?.text).toBe(
      'Someone possessed payments: crash.',
    );
  });
});

describe('buildGhostMessage incomplete payloads', () => {
  it('returns null when a needed field is missing or not finite', () => {
    const cases: GhostSourceEvent[] = [
      { type: 'incident:opened', incident: incident({ rootService: '' }) },
      { type: 'incident:opened', incident: incident({ affected: [] }) },
      { type: 'incident:resolved', incident: incident({ durationMs: null }) },
      { type: 'incident:resolved', incident: incident({ durationMs: Number.NaN }) },
      { type: 'forecast:warning', forecast: { ...forecast, timeToLimitSeconds: null } },
      { type: 'forecast:warning', forecast: { ...forecast, timeToLimitSeconds: Infinity } },
      { type: 'forecast:cleared', payload: { service: 'payments' } as ForecastClearedPayload },
      { type: 'anomaly:detected', reading: { ...reading, value: Number.NaN } },
      { type: 'chaos:triggered', event: { ...chaos, id: '' } },
    ];
    for (const event of cases) {
      expect(buildGhostMessage(event, AT)).toBeNull();
    }
  });
});

describe('ghostReducer', () => {
  it('drops the oldest message when the 51st arrives', () => {
    let list: GhostMessage[] = [];
    for (let i = 0; i < GHOST_MESSAGE_LIMIT + 1; i += 1) {
      list = ghostReducer(list, {
        id: `m${i}`,
        at: AT,
        severity: 'info',
        source: 'chaos:triggered',
        text: `message ${i}`,
      });
    }
    expect(GHOST_MESSAGE_LIMIT).toBe(50);
    expect(list).toHaveLength(50);
    expect(list[0].id).toBe('m50');
    expect(list.some((m) => m.id === 'm0')).toBe(false);
    expect(list[49].id).toBe('m1');
  });
});
