import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { EngineConfig, loadEngineConfig } from '../config/engine-config';
import { LabelKey, PrometheusClient, Vector } from '../metrics/prometheus.client';

/**
 * Scope, CORS and validation of the chaos rate limit over real HTTP: one shared
 * counter across all six POST routes, reads stay open, rejected requests are
 * refunded, clients are independent, and the browser can read the 429.
 *
 * Requirements: haunted-house 9.1, 9.4, 9.5, 9.6, 9.12, 14.8
 */

const ALLOWED_ORIGIN = 'http://localhost:3100';

const BASE_ENV: Record<string, string> = {
  PROMETHEUS_URL: 'http://prometheus:9090',
  GATEWAY_URL: 'http://gateway:3000',
  ORDERS_URL: 'http://orders:3001',
  PAYMENTS_URL: 'http://payments:3002',
  CHAOS_RATE_LIMIT_WINDOW_SECONDS: '60',
  TRUST_PROXY: 'true',
};

interface Route {
  path: string;
  body?: Record<string, unknown>;
}

const SIX_POST_ROUTES: Route[] = [
  { path: '/api/chaos/orders/latency', body: { ms: 100 } },
  { path: '/api/chaos/orders/error-rate', body: { percentage: 10 } },
  { path: '/api/chaos/orders/memory-leak', body: { enabled: true } },
  { path: '/api/chaos/orders/crash' },
  { path: '/api/chaos/orders/reset' },
  { path: '/api/chaos/reset-all' },
];

describe('chaos rate limit scope, CORS and validation', () => {
  let app: NestExpressApplication;
  let fetchMock: jest.SpyInstance;

  async function boot(max: number): Promise<EngineConfig> {
    const config = loadEngineConfig({ ...BASE_ENV, CHAOS_RATE_LIMIT_MAX: String(max) });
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
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true })));

    // Fake timers only while starting, so the poller's timers never fire.
    jest.useFakeTimers();
    await app.listen(0, '127.0.0.1');
    await jest.advanceTimersByTimeAsync(0);
    jest.useRealTimers();
    fetchMock.mockClear();
    return config;
  }

  afterEach(async () => {
    fetchMock.mockRestore();
    await app.close();
  });

  function post(route: Route, client = '192.0.2.1'): request.Test {
    const req = request(app.getHttpServer()).post(route.path).set('X-Forwarded-For', client);
    return route.body ? req.send(route.body) : req;
  }

  it('shares one counter across all six POST routes', async () => {
    await boot(SIX_POST_ROUTES.length);

    for (const route of SIX_POST_ROUTES) {
      expect((await post(route)).status).toBe(200);
    }
    // Any route is now refused.
    for (const route of SIX_POST_ROUTES) {
      expect((await post(route)).status).toBe(429);
    }
  });

  it('counts reset-all as exactly one slot', async () => {
    await boot(3);

    expect((await post({ path: '/api/chaos/reset-all' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(429);
  });

  it('keeps GET state, snapshot and health answering after the limit', async () => {
    await boot(1);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(429);

    const server = app.getHttpServer();
    const headers = { 'X-Forwarded-For': '192.0.2.1' };
    expect((await request(server).get('/api/chaos/orders/state').set(headers)).status).toBe(200);
    expect((await request(server).get('/api/snapshot').set(headers)).status).toBe(200);
    expect((await request(server).get('/health').set(headers)).status).toBe(200);
  });

  it('does not count invalid bodies or unknown services', async () => {
    await boot(2);

    const rejected: Array<[Route, number]> = [
      [{ path: '/api/chaos/orders/latency', body: { ms: -5 } }, 400],
      [{ path: '/api/chaos/orders/error-rate', body: { percentage: 101 } }, 400],
      [{ path: '/api/chaos/orders/memory-leak', body: { enabled: 'yes' } }, 400],
      [{ path: '/api/chaos/ghosts/crash' }, 404],
      [{ path: '/api/chaos/ghosts/reset' }, 404],
    ];
    // More rejected requests than the limit: none may consume a slot.
    for (const [route, status] of rejected) {
      expect((await post(route)).status).toBe(status);
    }

    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(429);
  });

  it('does not let a limited client block another client', async () => {
    await boot(1);
    const crash: Route = { path: '/api/chaos/orders/crash' };

    expect((await post(crash, '192.0.2.1')).status).toBe(200);
    expect((await post(crash, '192.0.2.1')).status).toBe(429);
    expect((await post(crash, '192.0.2.2')).status).toBe(200);
  });

  describe('CORS', () => {
    it('accepts a preflight for POST with content-type from the allowed origin', async () => {
      await boot(1);

      const res = await request(app.getHttpServer())
        .options('/api/chaos/orders/latency')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type');

      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      expect(res.headers['access-control-allow-methods']).toContain('POST');
      expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain('content-type');
      // A preflight never takes a slot.
      expect((await post({ path: '/api/chaos/orders/crash' })).status).toBe(200);
    });

    it('exposes Retry-After on the 429 response', async () => {
      await boot(1);
      const crash: Route = { path: '/api/chaos/orders/crash' };
      await post(crash).set('Origin', ALLOWED_ORIGIN);

      const limited = await post(crash).set('Origin', ALLOWED_ORIGIN);

      expect(limited.status).toBe(429);
      expect(limited.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      expect(limited.headers['access-control-expose-headers']).toMatch(/retry-after/i);
      expect(limited.headers['retry-after']).toMatch(/^\d+$/);
    });

    it('sends no Access-Control-Allow-Origin to another origin', async () => {
      await boot(1);

      const preflight = await request(app.getHttpServer())
        .options('/api/chaos/orders/latency')
        .set('Origin', 'http://evil.example')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type');
      const actual = await post({ path: '/api/chaos/orders/crash' }).set(
        'Origin',
        'http://evil.example',
      );

      // With a single configured origin the `cors` middleware answers with that fixed
      // origin instead of omitting the header. A browser then refuses the foreign page,
      // because the header never matches its origin and is never `*`.
      for (const res of [preflight, actual]) {
        const allowed = res.headers['access-control-allow-origin'];
        expect(allowed).not.toBe('http://evil.example');
        expect(allowed).not.toBe('*');
        expect(allowed === undefined || allowed === ALLOWED_ORIGIN).toBe(true);
      }
    });
  });
});
