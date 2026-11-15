import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { EngineConfig, loadEngineConfig } from './config/engine-config';
import { PrometheusClient } from './metrics/prometheus.client';

/**
 * Builds the real AppModule and applies `configureApp`, then checks the
 * visible effects: trust proxy, CORS headers and body whitelisting.
 *
 * Requirements: haunted-house 9.8, 9.9, 9.10, 14.8
 */

const BASE_ENV = {
  PROMETHEUS_URL: 'http://prometheus:9090',
  GATEWAY_URL: 'http://gateway:3000',
  ORDERS_URL: 'http://orders:3001',
  PAYMENTS_URL: 'http://payments:3002',
  CORS_ORIGIN: 'http://haunted.example',
};

async function startApp(config: EngineConfig): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(PrometheusClient)
    .useValue({ query: async () => new Map<string, number>() })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app, config);
  jest.useFakeTimers();
  try {
    await app.listen(0, '127.0.0.1');
    await jest.advanceTimersByTimeAsync(0);
  } finally {
    jest.useRealTimers();
  }
  return app;
}

describe('configureApp', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('sets trust proxy to 1 when TRUST_PROXY=true', async () => {
    app = await startApp(loadEngineConfig({ ...BASE_ENV, TRUST_PROXY: 'true' }));
    expect(app.getHttpAdapter().getInstance().get('trust proxy')).toBe(1);
  });

  it('sets trust proxy to false by default', async () => {
    app = await startApp(loadEngineConfig(BASE_ENV));
    expect(app.getHttpAdapter().getInstance().get('trust proxy')).toBe(false);
  });

  it('applies CORS with the configured origin and exposes Retry-After', async () => {
    app = await startApp(loadEngineConfig(BASE_ENV));
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://haunted.example');

    expect(res.headers['access-control-allow-origin']).toBe('http://haunted.example');
    expect(res.headers['access-control-expose-headers']).toContain('Retry-After');
  });

  it('rejects an invalid chaos body through the global ValidationPipe', async () => {
    app = await startApp(loadEngineConfig(BASE_ENV));
    const res = await request(app.getHttpServer())
      .post('/api/chaos/orders/latency')
      .send({ ms: -1 });

    expect(res.status).toBe(400);
  });
});
