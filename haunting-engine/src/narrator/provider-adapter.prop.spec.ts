import * as fc from 'fast-check';
import { loadEngineConfig } from '../config/engine-config';
import { ProviderAdapterService } from './provider-adapter.service';

// Feature: ghost-narrator, Property 15: The provider adapter never puts the API key anywhere but the Authorization header
// **Validates: Requirements 8.10**

const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
const lower = 'abcdefghijklmnopqrstuvwxyz'.split('');

/** Unique-prefixed, upper-case/digit key: cannot collide with lower-case URL, model or body text. */
const keyArb = fc
  .array(fc.constantFrom(...upper), { minLength: 8, maxLength: 40 })
  .map((chars) => `ZQK${chars.join('')}`);

const modelArb = fc
  .array(fc.constantFrom(...lower, '-', '.'), { minLength: 1, maxLength: 20 })
  .map((chars) => `m-${chars.join('')}`);

const labelArb = fc.array(fc.constantFrom(...lower), { minLength: 1, maxLength: 10 }).map((c) => c.join(''));

const baseUrlArb = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    labelArb,
    labelArb,
    fc.array(labelArb, { maxLength: 3 }),
  )
  .map(([scheme, host, tld, path]) => `${scheme}://${host}.${tld}${path.map((p) => `/${p}`).join('')}`);

describe('ProviderAdapterService property: API key placement', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('puts the key once in the Authorization header and nowhere else', async () => {
    await fc.assert(
      fc.asyncProperty(keyArb, modelArb, baseUrlArb, async (apiKey, model, baseUrl) => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue(
          new Response(JSON.stringify({ choices: [{ message: { content: 'boo' } }] }), { status: 200 }),
        );
        const config = loadEngineConfig({
          PROMETHEUS_URL: 'http://prometheus:9090',
          SERVICE_CHAIN: 'orders',
          ORDERS_URL: 'http://orders:3001',
          NARRATOR_API_KEY: apiKey,
          NARRATOR_BASE_URL: baseUrl,
        });
        await new ProviderAdapterService(config).complete({
          system: 'system text',
          user: 'user text',
          model,
          timeoutMs: 1000,
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        const headers = init.headers as Record<string, string>;
        const count = (haystack: string): number => haystack.split(apiKey).length - 1;

        expect(headers.Authorization).toBe(`Bearer ${apiKey}`);
        expect(count(headers.Authorization)).toBe(1);
        expect(count(url)).toBe(0);
        expect(count(new URL(url).search)).toBe(0);
        expect(count(String(init.body))).toBe(0);
        for (const [name, value] of Object.entries(headers)) {
          if (name !== 'Authorization') {
            expect(count(name)).toBe(0);
            expect(count(value)).toBe(0);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
