import { Controller, Get, Res } from '@nestjs/common';
import type { ServerResponse } from 'http';
import { NarratorMetricsService } from './narrator-metrics.service';

/**
 * Exposes `GET /metrics` in the Prometheus text format. The header is set on
 * the raw response so it is exactly `text/plain; version=0.0.4` (no charset
 * suffix), the same as the victim-app's MetricsController.
 *
 * Requirements: R10.1
 */
@Controller()
export class NarratorController {
  constructor(private readonly metrics: NarratorMetricsService) {}

  @Get('metrics')
  async getMetrics(@Res() res: ServerResponse): Promise<void> {
    const body = await this.metrics.getMetrics();
    res.setHeader('Content-Type', 'text/plain; version=0.0.4');
    res.end(body);
  }
}
