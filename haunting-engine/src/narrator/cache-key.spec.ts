import { cacheKey } from './cache-key';
import { buildForecast, buildIncident, buildResolvedIncident } from './test-support';

describe('cacheKey', () => {
  it('uses fingerprint and kind for opened', () => {
    const incident = buildIncident({ fingerprint: 'orders:latency' });
    expect(cacheKey({ kind: 'opened', incident })).toBe('orders:latency:opened');
  });

  it('uses fingerprint and kind for resolved', () => {
    const incident = buildResolvedIncident({ fingerprint: 'orders:latency' });
    expect(cacheKey({ kind: 'resolved', incident })).toBe('orders:latency:resolved');
  });

  it('uses the service for forecast', () => {
    const forecast = buildForecast({ service: 'payments' });
    expect(cacheKey({ kind: 'forecast', forecast })).toBe('memory:payments:forecast');
  });

  it('gives opened and resolved of the same incident different keys', () => {
    const incident = buildIncident();
    expect(cacheKey({ kind: 'opened', incident })).not.toBe(cacheKey({ kind: 'resolved', incident }));
  });
});
