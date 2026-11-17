// Unit tests for the one-shot snapshot fetch. Requirements: 1.9, 1.10.
import type { ClusterSnapshot } from '@haunted-cluster/shared';
import { fetchSnapshot } from './engine-api';

const snapshot: ClusterSnapshot = {
  timestamp: '2026-01-01T00:00:00.000Z',
  metricsAvailable: true,
  services: [],
  dread: 0,
  anomalies: [],
  forecasts: [],
};

type FetchMock = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>;

function fakeFetch(status: number, body: unknown): FetchMock {
  // Justified: only status, ok and json() are read by fetchSnapshot.
  const response = { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
  return jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async () => response);
}

describe('fetchSnapshot', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('returns the snapshot on 200 and calls fetch exactly once', async () => {
    const fetchImpl = fakeFetch(200, snapshot);
    const result = await fetchSnapshot(fetchImpl, 'http://engine:3001/');
    expect(result).toEqual(snapshot);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('http://engine:3001/api/snapshot', { method: 'GET' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns null silently on 503', async () => {
    const fetchImpl = fakeFetch(503, {});
    expect(await fetchSnapshot(fetchImpl, 'http://engine:3001')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns null with exactly one warning on a network error', async () => {
    const fetchImpl = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async () => {
      throw new TypeError('network down');
    });
    expect(await fetchSnapshot(fetchImpl, 'http://engine:3001')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('warns once and returns null on another error status or an invalid body', async () => {
    expect(await fetchSnapshot(fakeFetch(500, {}), 'http://engine:3001')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await fetchSnapshot(fakeFetch(200, { nope: true }), 'http://engine:3001')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
