import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CLOCK, ENGINE_CONFIG, type Clock } from '../config/config.module';
import type { EngineConfig } from '../config/engine-config';
import { AI_CLIENT, FakeAiClient } from './ai-client';
import { NarratorMetricsService } from './narrator-metrics.service';
import { NarratorController } from './narrator.controller';
import { NarratorModule } from './narrator.module';
import { NarratorService } from './narrator.service';

// Feature: ghost-narrator, unit tests for NarratorModule (task 6.8)

// Justified: only the `narrator` section is read by the narrator providers.
const config = {
  narrator: {
    enabled: false,
    provider: 'openai',
    model: 'test-model',
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: '',
    timeoutMs: 4000,
    maxCallsPerMinute: 10,
    maxCallsPerDay: 200,
    maxChars: 400,
    cacheMaxEntries: 200,
    cacheTtlSeconds: 600,
    active: false,
  },
} as unknown as EngineConfig;

const clock: Clock = { now: () => 0 };

/** Stands in for the global ConfigModule. */
@Global()
@Module({
  providers: [
    { provide: ENGINE_CONFIG, useValue: config },
    { provide: CLOCK, useValue: clock },
  ],
  exports: [ENGINE_CONFIG, CLOCK],
})
class TestConfigModule {}

describe('NarratorModule', () => {
  it('compiles with only ENGINE_CONFIG and CLOCK provided and AI_CLIENT overridden', async () => {
    const fake = new FakeAiClient(async () => 'unused');
    const moduleRef = await Test.createTestingModule({
      imports: [TestConfigModule, NarratorModule],
    })
      .overrideProvider(AI_CLIENT)
      .useValue(fake)
      .compile();

    expect(moduleRef.get(NarratorService)).toBeInstanceOf(NarratorService);
    expect(moduleRef.get(NarratorMetricsService)).toBeInstanceOf(NarratorMetricsService);
    expect(moduleRef.get(NarratorController)).toBeInstanceOf(NarratorController);
    expect(moduleRef.get(AI_CLIENT)).toBe(fake);
    await moduleRef.close();
  });
});
