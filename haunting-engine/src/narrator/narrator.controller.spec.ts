import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { NarratorController } from './narrator.controller';
import { NarratorMetricsService } from './narrator-metrics.service';

describe('NarratorController (Requirement 10.1)', () => {
  let app: INestApplication;
  let metrics: NarratorMetricsService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NarratorController],
      providers: [NarratorMetricsService],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    metrics = moduleRef.get(NarratorMetricsService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /metrics exposes the counter as text/plain; version=0.0.4', async () => {
    metrics.increment('cache_hit');
    const res = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(res.headers['content-type']).toBe('text/plain; version=0.0.4');
    expect(res.text).toContain('# TYPE narrator_requests_total counter');
    expect(res.text).toContain('narrator_requests_total{outcome="cache_hit"} 1');
    expect(res.text).toContain('narrator_requests_total{outcome="ai"} 0');
  });
});
