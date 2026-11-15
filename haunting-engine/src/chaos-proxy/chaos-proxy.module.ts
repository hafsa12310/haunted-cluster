import { Module } from '@nestjs/common';
import { ChaosLogService } from './chaos-log.service';
import { ChaosProxyController } from './chaos-proxy.controller';
import { ChaosProxyService } from './chaos-proxy.service';
import { KnownServicePipe } from './known-service.pipe';
import { ChaosRateLimitRefundInterceptor } from './rate-limit/chaos-rate-limit-refund.interceptor';
import { ChaosRateLimitGuard } from './rate-limit/chaos-rate-limit.guard';
import { ChaosRateLimitService } from './rate-limit/chaos-rate-limit.service';

/**
 * `/api/chaos/*` and the log of accepted chaos commands.
 *
 * Relies on the global ConfigModule for `ENGINE_CONFIG` and `CLOCK` (the rate-limit service uses both), and on a
 * globally provided `CHAOS_NOTIFIER` (the EventsGateway). The notifier isn't
 * imported here because the engine module, which owns the gateway, imports this
 * module for `ChaosLogService`; importing it back would make the two circular.
 *
 * Requirements: 7.1, 9.1
 */
@Module({
  controllers: [ChaosProxyController],
  providers: [
    ChaosLogService,
    ChaosProxyService,
    KnownServicePipe,
    ChaosRateLimitService,
    ChaosRateLimitGuard,
    ChaosRateLimitRefundInterceptor,
  ],
  exports: [ChaosLogService],
})
export class ChaosProxyModule {}
