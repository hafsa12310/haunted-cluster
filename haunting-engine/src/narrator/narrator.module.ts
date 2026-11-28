import { Module } from '@nestjs/common';
import { AI_CLIENT } from './ai-client';
import { NarratorMetricsService } from './narrator-metrics.service';
import { NarratorController } from './narrator.controller';
import { NarratorService } from './narrator.service';
import { ProviderAdapterService } from './provider-adapter.service';

/**
 * Ghost narrator feature module.
 *
 * Needs only `ENGINE_CONFIG` and `CLOCK` (global, from ConfigModule). It does
 * not import EngineModule or EventsGateway; the engine reaches the narrator
 * through the exported `NarratorService`.
 *
 * Requirements: R1.1, R8.1, R8.9
 */
@Module({
  controllers: [NarratorController],
  providers: [
    NarratorService,
    NarratorMetricsService,
    { provide: AI_CLIENT, useClass: ProviderAdapterService },
  ],
  exports: [NarratorService],
})
export class NarratorModule {}
