/**
 * `@RateLimitedChaos()`: rate-limits a chaos POST handler and refunds the slot when
 * the request is rejected as invalid (400/404).
 * Requirements: 9.1, 9.2, 9.3
 */

import { applyDecorators, UseGuards, UseInterceptors } from '@nestjs/common';
import { ChaosRateLimitGuard } from './chaos-rate-limit.guard';
import { ChaosRateLimitRefundInterceptor } from './chaos-rate-limit-refund.interceptor';

export const RateLimitedChaos = (): MethodDecorator & ClassDecorator =>
  applyDecorators(
    UseGuards(ChaosRateLimitGuard),
    UseInterceptors(ChaosRateLimitRefundInterceptor),
  );
