import { Injectable } from '@nestjs/common';
import { Counter, Registry } from 'prom-client';
import { OUTCOMES, type NarrationOutcome } from './narrator.types';

/**
 * Owns a private prom-client Registry (not the global default) holding the
 * narrator's single counter, `narrator_requests_total{outcome}`.
 *
 * Requirements: R10.1, R10.2, R10.3
 */
@Injectable()
export class NarratorMetricsService {
  private readonly registry = new Registry();

  private readonly requestsTotal = new Counter({
    name: 'narrator_requests_total',
    help: 'Narrator requests by outcome',
    labelNames: ['outcome'],
    registers: [this.registry],
  });

  constructor() {
    // R10.2: every outcome series exists at 0 before the first request.
    for (const outcome of OUTCOMES) {
      this.requestsTotal.inc({ outcome }, 0);
    }
  }

  /** Adds exactly 1 to the series for `outcome`. */
  increment(outcome: NarrationOutcome): void {
    this.requestsTotal.inc({ outcome }, 1);
  }

  /** Prometheus text exposition of this service's private registry. */
  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }
}
