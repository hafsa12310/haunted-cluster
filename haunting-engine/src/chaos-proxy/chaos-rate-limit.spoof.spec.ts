import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { EngineConfig, loadEngineConfig } from '../config/engine-config';
import { LabelKey, PrometheusClient, Vector } from '../metrics/prometheus.client';

/**
 * A client-supplied X-Forwarded-For header must not let a caller dodge the
 * chaos rate limit. Without TRUST_PROXY the header is ignored; with it, only
 * the rightmost entry (added by the one trusted proxy) identifies the client.
 *
 * Requirements: haunted-house 9.9, 9.10, 15.11
 */

const MAX = 2;

const BASE_ENV: Record<string, string> = {
  PROMETHEUS_URL: 'http://prometheus:9090',
  GATEWAY_URL: 'http://gateway:3000',
  ORDERS_URL: 'http://orders:3001',
  PAYMENTS_URL: 'http://payments:3002',
  CHAOS_RATE_LIMIT_MAX: String(MAX),
  CHAOS_RATE_LIMIT_WINDOW_SECONDS: '60',
};

describe('chaos rate limit and X-Forwarded-For spoofing', () => {
  let app: NestExpressApplication;
  let fetchMock: jest.SpyInstance;

  async function boot(config: EngineConfig): Promise<void> {
    const fakeQuery = async (_promql: string, _labelKey: LabelKey): Promise<Vector> =>
      new Map(config.serviceChain.map((s) => [s, 0]));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(PrometheusClient)
      .useValue({ query: jest.fn(fakeQuery) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, config);

    // Only the victim is faked: supertest talks over http, not fetch.
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ message: 'crashing' })));

    // Fake timers only while starting, so the poller's timers never fire.
    jest.useFakeTimers();
    await app.listen(0, '127.0.0.1');
    await jest.advanceTimersByTimeAsync(0);
    jest.useRealTimers();
    fetchMock.mockClear();
  }

  afterEach(async () => {
    fetchMock.mockRestore();
    await app.close();
  });

  async function post(xff: string): Promise<number> {
    const res = await request(app.getHttpServer())
      .post('/api/chaos/orders/crash')
      .set('X-Forwarded-For', xff);
    return res.status;
  }

  it('(a) ignores X-Forwarded-For when TRUST_PROXY is unset', async () => {
    const config = loadEngineConfig({ ...BASE_ENV });
    expect(config.trustProxy).toBe(false);
    await boot(config);

    const statuses: number[] = [];
    for (let i = 0; i <= MAX; i++) {
      statuses.push(await post(`203.0.113.${i + 1}`));
    }

    expect(statuses.slice(0, MAX)).toEqual(Array(MAX).fill(200));
    expect(statuses[MAX]).toBe(429);
  });

  it('(b) keys on the rightmost X-Forwarded-For entry when TRUST_PROXY=true', async () => {
    const config = loadEngineConfig({ ...BASE_ENV, TRUST_PROXY: 'true' });
    expect(config.trustProxy).toBe(true);
    await boot(config);

    const statuses: number[] = [];
    for (let i = 0; i <= MAX; i++) {
      // Different spoofed left-hand entries, same real client on the right.
      statuses.push(await post(`198.51.100.${i + 1}, 192.0.2.10`));
    }
    expect(statuses.slice(0, MAX)).toEqual(Array(MAX).fill(200));
    expect(statuses[MAX]).toBe(429);

    // A different rightmost entry is a different client with its own allowance.
    expect(await post('198.51.100.1, 192.0.2.99')).toBe(200);
  });
});
