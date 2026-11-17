import { sendChaos, sendResetAll, type ChaosDeps } from './chaos-client';
import { CHAOS_REQUEST_TIMEOUT_MS, RATE_LIMIT_DEFAULT_WAIT_S } from './constants';

const ENGINE = 'http://engine.test';

function makeDeps(impl: jest.Mock): ChaosDeps {
  return { fetchImpl: impl as unknown as typeof fetch, engineUrl: ENGINE, timeoutMs: CHAOS_REQUEST_TIMEOUT_MS };
}

function respond(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const fake = {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string): string | null => lower.get(name.toLowerCase()) ?? null },
    json: async (): Promise<unknown> => {
      if (body === undefined) throw new Error('no body');
      return body;
    },
  };
  // Minimal structural fake of the Response members the client reads.
  return fake as unknown as Response;
}

describe('chaos-client', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('429 with Retry-After: 37 gives waitSeconds 37 and waitKnown true', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(429, undefined, { 'retry-after': '37' }));
    const out = await sendChaos(makeDeps(fetchMock), 'orders', 'latency');
    expect(out).toEqual({ kind: 'rate-limited', waitSeconds: 37, waitKnown: true });
  });

  it('429 without the header gives the default wait and waitKnown false', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(429));
    const out = await sendChaos(makeDeps(fetchMock), 'orders', 'latency');
    expect(out).toEqual({ kind: 'rate-limited', waitSeconds: RATE_LIMIT_DEFAULT_WAIT_S, waitKnown: false });
    expect(RATE_LIMIT_DEFAULT_WAIT_S).toBe(10);
  });

  it('a never-resolving request aborts after 5000 ms and maps to engine-unreachable', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const promise = sendChaos(makeDeps(fetchMock as unknown as jest.Mock), 'payments', 'errors');
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await jest.advanceTimersByTimeAsync(CHAOS_REQUEST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await promise).toEqual({ kind: 'engine-unreachable' });
    expect(CHAOS_REQUEST_TIMEOUT_MS).toBe(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('crash carries no body and no content-type header', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(204));
    const out = await sendChaos(makeDeps(fetchMock), 'payments', 'crash');
    expect(out).toEqual({ kind: 'ok', service: 'payments', action: 'crash' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ENGINE}/api/chaos/payments/crash`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it('latency sends a JSON body with a content-type header', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(200));
    await sendChaos(makeDeps(fetchMock), 'gateway', 'latency');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(JSON.stringify({ ms: 1500 }));
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('sends one request only and does not retry on failure', async () => {
    const failing = jest.fn().mockRejectedValue(new Error('network down'));
    expect(await sendChaos(makeDeps(failing), 'orders', 'reset')).toEqual({ kind: 'engine-unreachable' });
    expect(failing).toHaveBeenCalledTimes(1);

    const limited = jest.fn().mockResolvedValue(respond(429, undefined, { 'retry-after': '5' }));
    await sendChaos(makeDeps(limited), 'orders', 'reset');
    expect(limited).toHaveBeenCalledTimes(1);

    const serverError = jest.fn().mockResolvedValue(respond(500));
    expect(await sendChaos(makeDeps(serverError), 'orders', 'reset')).toEqual({ kind: 'engine-error', status: 500 });
    expect(serverError).toHaveBeenCalledTimes(1);
  });

  it('joins a 4xx message list with ", "', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(400, { message: ['ms must be positive', 'ms must be a number'] }));
    const out = await sendChaos(makeDeps(fetchMock), 'orders', 'latency');
    expect(out).toEqual({ kind: 'rejected', message: 'ms must be positive, ms must be a number' });
  });

  it('reset-all failure names no service', async () => {
    const fetchMock = jest.fn().mockResolvedValue(respond(500));
    const out = await sendResetAll(makeDeps(fetchMock));
    expect(out).toEqual({ kind: 'failed' });
    expect(Object.keys(out)).toEqual(['kind']);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ENGINE}/api/chaos/reset-all`);
    expect(init.body).toBeUndefined();
  });

  it('reset-all network error maps to failed with a single request', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('down'));
    expect(await sendResetAll(makeDeps(fetchMock))).toEqual({ kind: 'failed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
