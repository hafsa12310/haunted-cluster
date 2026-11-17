import {
  parseAnomalyCleared,
  parseAnomalyReading,
  parseChaosEvent,
  parseForecast,
  parseForecastCleared,
  parseIncident,
  parseIncidentList,
  parseSnapshot,
} from './validate';

const chaos = { id: 'c1', service: 'orders', action: 'latency', params: { ms: 1500 }, at: '2025-01-01T00:00:00.000Z' };
const anomaly = {
  service: 'orders', signal: 'latencyP95Ms', value: 900, baselineMean: 100, baselineStdDev: 20, zScore: 40, method: 'learned',
};
const forecast = {
  service: 'payments', slopeMbPerSecond: 1.2, r2: 0.99, latestRssMb: 200, timeToLimitSeconds: 60, warning: true,
};
const service = {
  service: 'orders', status: 'healthy', score: 95,
  signals: { requestRate: 5, errorRatio: 0, latencyP95Ms: 40, rssMb: 100, up: true },
  badness: { latency: 0, errors: 0, memory: 0 }, breachedKinds: [],
};
const snapshot = {
  timestamp: '2025-01-01T00:00:00.000Z', metricsAvailable: true, services: [service], dread: 0.2,
  anomalies: [anomaly], forecasts: [forecast],
};
const incident = {
  id: 'i1', status: 'open', rootService: 'payments', kinds: ['down'],
  affected: [{ service: 'orders', kinds: ['errors'] }], fingerprint: 'payments:down',
  openedAt: '2025-01-01T00:00:00.000Z', resolvedAt: null, durationMs: null,
  peak: { latencyP95Ms: null, errorRatio: null, rssMb: null, minScore: null },
  recurrence: null, relatedChaos: [chaos], similar: null,
};

function without(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  const { [key]: _omitted, ...rest } = obj;
  return rest;
}

describe('validate: valid payloads pass through', () => {
  it('accepts well-formed payloads', () => {
    expect(parseSnapshot(snapshot)).toEqual(snapshot);
    expect(parseIncident(incident)).toEqual(incident);
    expect(parseIncidentList([incident])).toEqual([incident]);
    expect(parseChaosEvent(chaos)).toEqual(chaos);
    expect(parseAnomalyReading(anomaly)).toEqual(anomaly);
    expect(parseAnomalyCleared({ service: 'orders', signal: 'rssMb' })).toEqual({ service: 'orders', signal: 'rssMb' });
    expect(parseForecast(forecast)).toEqual(forecast);
    expect(parseForecastCleared({ service: 'payments', reason: 'stopped-rising' })).toEqual({
      service: 'payments', reason: 'stopped-rising',
    });
  });

  it('accepts an unknown service status string (degrades one Room, Requirement 2.12)', () => {
    const odd = { ...snapshot, services: [{ ...service, status: 'haunted' }] };
    expect(parseSnapshot(odd)).not.toBeNull();
  });
});

describe('validate: one missing field per event type returns null', () => {
  it('snapshot: missing dread', () => expect(parseSnapshot(without(snapshot, 'dread'))).toBeNull());
  it('snapshot: service missing badness', () =>
    expect(parseSnapshot({ ...snapshot, services: [without(service, 'badness')] })).toBeNull());
  it('snapshot: non-finite dread', () => expect(parseSnapshot({ ...snapshot, dread: NaN })).toBeNull());
  it('incident: missing rootService', () => expect(parseIncident(without(incident, 'rootService'))).toBeNull());
  it('incident: wrong status', () => expect(parseIncident({ ...incident, status: 'weird' })).toBeNull());
  it('incident list: one bad element', () =>
    expect(parseIncidentList([incident, without(incident, 'id')])).toBeNull());
  it('incident list: not an array', () => expect(parseIncidentList({})).toBeNull());
  it('chaos event: missing action', () => expect(parseChaosEvent(without(chaos, 'action'))).toBeNull());
  it('anomaly reading: missing value', () => expect(parseAnomalyReading(without(anomaly, 'value'))).toBeNull());
  it('anomaly cleared: missing signal', () => expect(parseAnomalyCleared({ service: 'orders' })).toBeNull());
  it('forecast: missing warning', () => expect(parseForecast(without(forecast, 'warning'))).toBeNull());
  it('forecast cleared: missing reason', () => expect(parseForecastCleared({ service: 'payments' })).toBeNull());
  it('non-objects are rejected', () => {
    for (const bad of [null, undefined, 5, 'x', []]) {
      expect(parseSnapshot(bad)).toBeNull();
      expect(parseForecast(bad)).toBeNull();
    }
  });
});
