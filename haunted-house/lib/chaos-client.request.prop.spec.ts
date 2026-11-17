import fc from 'fast-check';
import type { ServiceName } from '@haunted-cluster/shared';
import { CHAOS_PRESETS, sendChaos, sendResetAll, type ChaosButton, type ChaosDeps } from './chaos-client';

interface Captured {
  url: string;
  init: RequestInit;
}

// Fake fetch that records the call and answers 200 with no body.
function makeFake(): { deps: (engineUrl: string) => ChaosDeps; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const fake = {
      status: 200,
      ok: true,
      headers: { get: (): string | null => null },
      json: async (): Promise<unknown> => {
        throw new Error('no body');
      },
    };
    // Minimal structural fake of the Response members the client reads.
    return fake as unknown as Response;
  };
  return {
    calls,
    deps: (engineUrl) => ({ fetchImpl: fetchImpl as unknown as typeof fetch, engineUrl, timeoutMs: 5000 }),
  };
}

const serviceArb = fc.constantFrom<ServiceName>('gateway', 'orders', 'payments');
const buttonArb = fc.constantFrom<ChaosButton>('latency', 'errors', 'memory-leak', 'crash', 'reset');
const engineUrlArb = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    fc.domain(),
    fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
    fc.nat({ max: 4 }),
  )
  .map(([scheme, host, port, slashes]) => `${scheme}://${host}${port === undefined ? '' : `:${port}`}${'/'.repeat(slashes)}`);

const stripSlashes = (s: string): string => s.replace(/\/+$/, '');

function headerNames(init: RequestInit): string[] {
  return Object.keys((init.headers ?? {}) as Record<string, string>).map((h) => h.toLowerCase());
}

function hasChaosOutsideApi(url: string): boolean {
  return /(?<!\/api)\/chaos\//.test(url);
}

describe('chaos-client request shape', () => {
  // Feature: haunted-house, Property 28: Chaos requests go only to the proxy with the right shape
  // **Validates: Requirements 8.2, 8.3, 8.4**
  it('sendChaos posts only to the proxy with the preset body', async () => {
    await fc.assert(
      fc.asyncProperty(engineUrlArb, serviceArb, buttonArb, async (engineUrl, service, button) => {
        const fake = makeFake();
        await sendChaos(fake.deps(engineUrl), service, button);
        expect(fake.calls).toHaveLength(1);
        const { url, init } = fake.calls[0];
        const preset = CHAOS_PRESETS[button];
        expect(url).toBe(`${stripSlashes(engineUrl)}/api/chaos/${service}/${preset.path}`);
        expect(init.method).toBe('POST');
        expect(hasChaosOutsideApi(url)).toBe(false);
        if ('body' in preset) {
          expect(headerNames(init)).toEqual(['content-type']);
          expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
          expect(JSON.parse(init.body as string)).toEqual(preset.body);
        } else {
          expect(init.body).toBeUndefined();
          expect(headerNames(init)).toEqual([]);
        }
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 28: Chaos requests go only to the proxy with the right shape
  // **Validates: Requirements 8.2, 8.3, 8.4**
  it('sendResetAll posts to /api/chaos/reset-all with no body and no content-type', async () => {
    await fc.assert(
      fc.asyncProperty(engineUrlArb, async (engineUrl) => {
        const fake = makeFake();
        await sendResetAll(fake.deps(engineUrl));
        expect(fake.calls).toHaveLength(1);
        const { url, init } = fake.calls[0];
        expect(url).toBe(`${stripSlashes(engineUrl)}/api/chaos/reset-all`);
        expect(init.method).toBe('POST');
        expect(hasChaosOutsideApi(url)).toBe(false);
        expect(init.body).toBeUndefined();
        expect(headerNames(init)).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
