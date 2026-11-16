import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { loadEngineConfig } from '../config/engine-config';
import { LabelKey, PrometheusClient, Vector } from '../metrics/prometheus.client';
import { ChaosLogService } from './chaos-log.service';

/**
 * Over real HTTP: the third chaos POST in a window is refused with 429, a
 * `{ message }` body and a whole-second `Retry-After`, and never reaches the victim.
 *
 * Requirements: haunted-house 9.2, 9.3, 15.6
 */

const MAX = 2;
const WINDOW_SECONDS = 60;

const CONFIG = loadEngineConfig({
  PROMETHEUS_URL: 'http://prometheus:9090',
  GATEWAY_URL: 'http://gateway:3000',
  ORDERS_URL: 'http://orders:3001',
  PAYMENTS_URL: 'http://payments:3002',
  CHAOS_RATE_LIMIT_MAX: String(MAX),
  CHAOS_RATE_LIMIT_WINDOW_SECONDS: String(WINDOW_SECONDS),
});

async function fakeQuery(_promql: string, _labelKey: LabelKey): Promise<Vector> {
  return new Map(CONFIG.serviceChain.map((s) => [s, 0]));
}

describe('chaos rate limit over HTTP', () => {
  let app: NestExpressApplication;
  let chaosLog: ChaosLogService;
  let fetchMock: jest.SpyInstance;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(CONFIG)] })
      .overrideProvider(PrometheusClient)
      .useValue({ query: jest.fn(fakeQuery) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, CONFIG);
    chaosLog = moduleRef.get(ChaosLogService);

    // Only the victim is faked: supertest talks over http, not fetch.
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ message: 'crashing' })));

    // Fake timers only while starting, so the poller's timers never fire.
    jest.useFakeTimers();
    // 127.0.0.1 explicitly: see app.module.spec.ts.
    await app.listen(0, '127.0.0.1');
    await jest.advanceTimersByTimeAsync(0);
    jest.useRealTimers();
    // The first Poll may have used fetch-free paths only; count victim calls from here.
    fetchMock.mockClear();
  });

  afterEach(async () => {
    fetchMock.mockRestore();
    await app.close();
  });

  it('refuses the third crash with 429, a message and an in-window Retry-After', async () => {
    const server = app.getHttpServer();

    for (let i = 0; i < MAX; i++) {
      const ok = await request(server).post('/api/chaos/orders/crash');
      expect(ok.status).toBe(200);
    }
    expect(chaosLog.recent()).toHaveLength(MAX);

    const limited = await request(server).post('/api/chaos/orders/crash');

    expect(limited.status).toBe(429);
    expect(typeof limited.body.message).toBe('string');
    expect(limited.body.message.length).toBeGreaterThan(0);

    const retryAfter = limited.headers['retry-after'];
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    expect(Number(retryAfter)).toBeLessThanOrEqual(WINDOW_SECONDS);

    expect(fetchMock).toHaveBeenCalledTimes(MAX);
    expect(chaosLog.recent()).toHaveLength(MAX);
  });
});
