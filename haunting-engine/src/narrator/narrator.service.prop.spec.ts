import { Logger } from '@nestjs/common';
import * as fc from 'fast-check';
import type { Clock } from '../config/config.module';
import type { EngineConfig } from '../config/engine-config';
import { FakeAiClient } from './ai-client';
import { withEntry, type NarrationCache } from './narration-cache';
import type { NarratorConfig } from './narrator-config';
import { NarratorMetricsService } from './narrator-metrics.service';
import { buildNarrationId, NarratorService } from './narrator.service';
import { OUTCOMES, type NarrationFacts, type NarrationKind, type NarrationOutcome } from './narrator.types';
import { buildIncident, corruptedTriggerEventArb } from './test-support';
import type { TriggerEvent } from './narrator.types';

const KEY = 'sk-test-secret-key-abcdef';
const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);
const REJECTED_TEXT = 'The orders room is certainly doomed beyond saving.';

function narratorConfig(overrides: Partial<NarratorConfig> = {}): NarratorConfig {
  const merged: NarratorConfig = {
    enabled: true,
    provider: 'openai',
    model: 'test-model',
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: KEY,
    timeoutMs: 1,
    maxCallsPerMinute: 10,
    maxCallsPerDay: 200,
    maxChars: 400,
    cacheMaxEntries: 200,
    cacheTtlSeconds: 600,
    active: false,
    ...overrides,
  };
  merged.active = merged.enabled && merged.apiKey.trim() !== '';
  return merged;
}

interface Internals {
  cache: NarrationCache;
  callTimestampsMs: number[];
}

/** Justified: the cache and the call list are private state; tests inspect them directly. */
function internals(service: NarratorService): Internals {
  return service as unknown as Internals;
}

const SEED_FACTS: NarrationFacts = {
  kind: 'opened',
  rootService: 'gateway',
  kinds: ['latency'],
  affected: [{ service: 'gateway', kinds: ['latency'] }],
};

function make(client: FakeAiClient, overrides: Partial<NarratorConfig> = {}) {
  const clock: Clock = { now: () => T0 };
  const metrics = new NarratorMetricsService();
  // Justified: only the `narrator` section is read by the service.
  const config = { narrator: narratorConfig(overrides) } as unknown as EngineConfig;
  const service = new NarratorService(config, clock, client, metrics);
  // Seed one entry on an unrelated key so "unchanged" is not trivially an empty map.
  internals(service).cache = withEntry(
    new Map(),
    'seed:opened',
    { text: 'The gateway room may be haunted.', facts: SEED_FACTS, storedAtMs: T0 },
    200,
  );
  return { service, metrics };
}

async function counts(metrics: NarratorMetricsService): Promise<Record<NarrationOutcome, number>> {
  const result = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<NarrationOutcome, number>;
  for (const line of (await metrics.getMetrics()).split('\n')) {
    const m = /^narrator_requests_total\{outcome="([^"]+)"\} (\S+)$/.exec(line);
    if (m) result[m[1] as NarrationOutcome] = Number(m[2]);
  }
  return result;
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('NarratorService properties', () => {
  // Feature: ghost-narrator, Property 4: Missing or non-finite required fields never reach the AI client
  it('Property 4 (service half): corrupted events resolve null with no AI call and only fallback_error', async () => {
    await fc.assert(
      fc.asyncProperty(corruptedTriggerEventArb, async (event) => {
        const client = FakeAiClient.text('The orders room may be haunted by latency.');
        const { service, metrics } = make(client);
        const cacheBefore = new Map(internals(service).cache);
        const timestampsBefore = [...internals(service).callTimestampsMs];

        const result = await service.narrate(event);

        expect(result).toBeNull();
        expect(client.calls).toHaveLength(0);
        expect(internals(service).cache).toEqual(cacheBefore);
        expect(internals(service).callTimestampsMs).toEqual(timestampsBefore);
        const c = await counts(metrics);
        for (const outcome of OUTCOMES) {
          expect(c[outcome]).toBe(outcome === 'fallback_error' ? 1 : 0);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: ghost-narrator, Property 10: Fallback and rejected outcomes never alter the cache
  it('Property 10: scripts of fallback, rejection and error outcomes leave the cache unchanged', async () => {
    const stepArb = fc.constantFrom('reject', 'error', 'timeout', 'limit', 'corrupt');
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepArb, { minLength: 1, maxLength: 8 }),
        fc.boolean(),
        corruptedTriggerEventArb,
        async (steps, inactive, corrupted) => {
          let mode: 'reject' | 'error' | 'timeout' = 'reject';
          const client = new FakeAiClient(() => {
            if (mode === 'reject') return Promise.resolve(REJECTED_TEXT);
            if (mode === 'error') return Promise.reject(new Error('boom'));
            return new Promise<string>(() => undefined); // never settles: the timeout fires
          });
          const { service, metrics } = make(client, inactive ? { apiKey: '' } : {});
          const cacheBefore = new Map(internals(service).cache);

          for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            const trigger: TriggerEvent =
              step === 'corrupt'
                ? corrupted
                : { kind: 'opened', incident: buildIncident({ id: `incident-${i}`, fingerprint: `fp-${i}` }) };
            if (step === 'limit') internals(service).callTimestampsMs = Array(10).fill(T0);
            else internals(service).callTimestampsMs = [];
            if (step === 'reject' || step === 'error' || step === 'timeout') mode = step;

            expect(await service.narrate(trigger)).toBeNull();
            expect(internals(service).cache).toEqual(cacheBefore);
          }

          const c = await counts(metrics);
          expect(c.ai).toBe(0);
          expect(c.cache_hit).toBe(0);
        },
      ),
      { numRuns: 100 },
    );
  });

  // Feature: ghost-narrator, Property 12: Narration ids are unique per production
  it('Property 12: buildNarrationId differs for different timestamps and is equal for the same triple', () => {
    const kindArb = fc.constantFrom<NarrationKind>('opened', 'resolved', 'forecast');
    const refArb = fc.string({ minLength: 1, maxLength: 40 });
    const atArb = fc
      .integer({ min: 0, max: 4_000_000_000_000 })
      .map((ms) => new Date(ms).toISOString());
    fc.assert(
      fc.property(kindArb, refArb, atArb, atArb, (kind, ref, at1, at2) => {
        expect(buildNarrationId(kind, ref, at1)).toBe(buildNarrationId(kind, ref, at1));
        if (at1 !== at2) {
          expect(buildNarrationId(kind, ref, at1)).not.toBe(buildNarrationId(kind, ref, at2));
        }
      }),
      { numRuns: 100 },
    );
  });
});
