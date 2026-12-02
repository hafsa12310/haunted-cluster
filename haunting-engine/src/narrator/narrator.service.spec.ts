import { Logger } from '@nestjs/common';
import type { Clock } from '../config/config.module';
import type { EngineConfig } from '../config/engine-config';
import { FakeAiClient, ProviderError } from './ai-client';
import type { NarrationCache } from './narration-cache';
import type { NarratorConfig } from './narrator-config';
import { NarratorMetricsService } from './narrator-metrics.service';
import { buildNarrationId, NarratorService } from './narrator.service';
import { OUTCOMES, type NarrationOutcome, type TriggerEvent } from './narrator.types';
import {
  buildForecast,
  buildIncident,
  buildResolvedIncident,
  corruptedTriggerEventArb,
} from './test-support';
import * as fc from 'fast-check';

// Feature: ghost-narrator, unit tests for NarratorService (task 6.6)

const KEY = 'sk-test-secret-key-abcdef';
const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);
const DAY_MS = 86_400_000;

const OPENED_TEXT = 'The orders room may be haunted by latency.';
const RESOLVED_TEXT = 'I suspect orders was the source, and it calmed after 90 seconds.';
const FORECAST_TEXT = 'Payments may run out of memory in about 100 seconds.';

function narratorConfig(overrides: Partial<NarratorConfig> = {}): NarratorConfig {
  const merged: NarratorConfig = {
    enabled: true,
    provider: 'openai',
    model: 'test-model',
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: KEY,
    timeoutMs: 4000,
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

interface Harness {
  service: NarratorService;
  metrics: NarratorMetricsService;
  clock: { nowMs: number } & Clock;
  logs: string[];
}

let logs: string[] = [];
let fetchSpy: jest.SpyInstance | undefined;

function make(
  client: FakeAiClient,
  overrides: Partial<NarratorConfig> = {},
  startMs = T0,
): Harness {
  const clock = {
    nowMs: startMs,
    now(): number {
      return this.nowMs;
    },
  };
  const metrics = new NarratorMetricsService();
  // Justified: only the `narrator` section is read by the service.
  const config = { narrator: narratorConfig(overrides) } as unknown as EngineConfig;
  const service = new NarratorService(config, clock, client, metrics);
  return { service, metrics, clock, logs };
}

async function counts(metrics: NarratorMetricsService): Promise<Record<NarrationOutcome, number>> {
  const result = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<NarrationOutcome, number>;
  for (const line of (await metrics.getMetrics()).split('\n')) {
    const m = /^narrator_requests_total\{outcome="([^"]+)"\} (\S+)$/.exec(line);
    if (m) result[m[1] as NarrationOutcome] = Number(m[2]);
  }
  return result;
}

const opened = (overrides: Parameters<typeof buildIncident>[0] = {}): TriggerEvent => ({
  kind: 'opened',
  incident: buildIncident(overrides),
});
const resolved = (overrides: Parameters<typeof buildResolvedIncident>[0] = {}): TriggerEvent => ({
  kind: 'resolved',
  incident: buildResolvedIncident(overrides),
});
const forecast: TriggerEvent = { kind: 'forecast', forecast: buildForecast() };

/** Opened trigger with its own id and fingerprint, so it never hits another trigger's cache entry. */
const uniqueOpened = (i: number): TriggerEvent =>
  opened({ id: `incident-${i}`, fingerprint: `fp-${i}` });

beforeEach(() => {
  logs = [];
  const capture = (message: unknown): void => {
    logs.push(String(message));
  };
  jest.spyOn(Logger.prototype, 'log').mockImplementation(capture);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(capture);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(capture);
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('outbound network is not allowed in narrator.service.spec');
  });
});

afterEach(() => {
  // Zero outbound network connections (R8.9, R11.3).
  expect(fetchSpy).not.toHaveBeenCalled();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('NarratorService valid narrations', () => {
  it('opened: returns an ai payload with alarm severity and a well-formed id', async () => {
    const h = make(FakeAiClient.text(OPENED_TEXT));
    const trigger = opened();
    const payload = await h.service.narrate(trigger);
    const at = new Date(T0).toISOString();
    expect(payload).toEqual({
      id: buildNarrationId('opened', buildIncident().id, at),
      kind: 'opened',
      at,
      severity: 'alarm',
      text: OPENED_TEXT,
      source: 'ai',
      ref: buildIncident().id,
    });
    expect(payload?.id).toMatch(/^narrator:opened:.+:\d{4}-\d{2}-\d{2}T/);
    expect((await counts(h.metrics)).ai).toBe(1);
  });

  it('resolved: returns an ai payload with info severity', async () => {
    const h = make(FakeAiClient.text(RESOLVED_TEXT));
    const payload = await h.service.narrate(resolved());
    expect(payload).toMatchObject({
      kind: 'resolved',
      severity: 'info',
      source: 'ai',
      text: RESOLVED_TEXT,
      ref: buildIncident().id,
    });
    expect(payload?.id).toMatch(/^narrator:resolved:/);
  });

  it('forecast: returns an ai payload with warning severity and the service as ref', async () => {
    const h = make(FakeAiClient.text(FORECAST_TEXT));
    const payload = await h.service.narrate(forecast);
    expect(payload).toMatchObject({
      kind: 'forecast',
      severity: 'warning',
      source: 'ai',
      text: FORECAST_TEXT,
      ref: 'payments',
    });
    expect(payload?.id).toMatch(/^narrator:forecast:payments:/);
  });

  it('records the call time before the call and keeps one log line per trigger', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    await h.service.narrate(opened());
    expect(internals(h.service).callTimestampsMs).toEqual([T0]);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]).toMatchObject({ model: 'test-model', timeoutMs: 4000 });
    expect(logs.filter((l) => l.includes('outcome=ai'))).toHaveLength(1);
  });
});

describe('NarratorService rejected narration', () => {
  it('returns null, stores no cache entry and logs neither the text nor the key', async () => {
    const badText = 'The orders room is certainly doomed beyond saving.';
    const client = FakeAiClient.text(badText);
    const h = make(client);
    expect(await h.service.narrate(opened())).toBeNull();
    expect(internals(h.service).cache.size).toBe(0);
    expect((await counts(h.metrics)).fallback_rejected).toBe(1);
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) {
      expect(line).not.toContain('doomed');
      expect(line).not.toContain(KEY);
    }
    expect(logs.join('\n')).toContain('kind=opened');
  });
});

describe('NarratorService timeout', () => {
  it('returns null, keeps the budget entry, ignores the late response and leaves no timer', async () => {
    jest.useFakeTimers();
    const client = FakeAiClient.delayed(10_000, OPENED_TEXT);
    const h = make(client, { timeoutMs: 4000 });
    const pending = h.service.narrate(opened());
    await jest.advanceTimersByTimeAsync(4000);
    expect(await pending).toBeNull();
    expect(internals(h.service).callTimestampsMs).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(10_000); // the late response arrives
    expect(internals(h.service).cache.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
    const c = await counts(h.metrics);
    expect(c.fallback_timeout).toBe(1);
    expect(c.ai).toBe(0);
    expect(client.calls).toHaveLength(1);
  });
});

describe('NarratorService provider errors and key redaction', () => {
  it('returns null and never logs the key from a provider error', async () => {
    const h = make(FakeAiClient.failing(new Error(`401 invalid key ${KEY}`)));
    expect(await h.service.narrate(opened())).toBeNull();
    expect((await counts(h.metrics)).fallback_error).toBe(1);
    expect(internals(h.service).callTimestampsMs).toHaveLength(1);
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) expect(line).not.toContain(KEY);
  });

  it('extends detail with safe provider diagnostics and nothing else', async () => {
    const error = new ProviderError(`HTTP 429 with ${KEY} and secret prompt words`, {
      status: 429,
      code: 'insufficient_quota',
      type: 'invalid_request_error',
    });
    const h = make(FakeAiClient.failing(error));
    expect(await h.service.narrate(opened())).toBeNull();
    const line = logs.find((l) => l.includes('outcome=fallback_error')) ?? '';
    expect(line).toContain(
      'detail=ProviderError status=429 code=insufficient_quota type=invalid_request_error',
    );
    expect(line).not.toContain('secret prompt words');
    expect(line).not.toContain(KEY);
  });

  it('reports an empty provider answer with its finish reason', async () => {
    const error = new ProviderError('empty', { status: 200, empty: true, finishReason: 'length' });
    const h = make(FakeAiClient.failing(error));
    await h.service.narrate(opened());
    const line = logs.find((l) => l.includes('outcome=fallback_error')) ?? '';
    expect(line).toContain('detail=ProviderError status=200 finish=length empty=true');
  });

  it('never logs the key when the provider response contains it', async () => {
    const h = make(FakeAiClient.text(`The orders room is certainly leaking ${KEY}`));
    expect(await h.service.narrate(opened())).toBeNull();
    for (const line of logs) expect(line).not.toContain(KEY);
  });
});

describe('NarratorService cache', () => {
  it('serves a hit without a call or budget entry, with a fresh at and id', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    const first = await h.service.narrate(opened());
    h.clock.nowMs += 5000;
    const second = await h.service.narrate(opened());

    expect(client.calls).toHaveLength(1);
    expect(internals(h.service).callTimestampsMs).toEqual([T0]);
    expect(second?.text).toBe(first?.text);
    expect(second?.source).toBe('ai');
    expect(second?.at).toBe(new Date(T0 + 5000).toISOString());
    expect(second?.at).not.toBe(first?.at);
    expect(second?.id).not.toBe(first?.id);
    const c = await counts(h.metrics);
    expect(c.ai).toBe(1);
    expect(c.cache_hit).toBe(1);
  });

  it('makes a new call when the facts changed for the same cache key', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    await h.service.narrate(opened());
    const changed = opened({
      recurrence: {
        count: 2,
        lastIncidentId: 'x',
        lastResolvedAt: '2025-12-31T00:00:00.000Z',
        lastDurationMs: 5000,
      },
    });
    expect(await h.service.narrate(changed)).not.toBeNull();
    expect(client.calls).toHaveLength(2);
    expect(internals(h.service).callTimestampsMs).toHaveLength(2);
  });
});

describe('NarratorService call limits', () => {
  it('per-minute limit: no call and no budget entry past the limit', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client, { maxCallsPerMinute: 2 });
    expect(await h.service.narrate(uniqueOpened(1))).not.toBeNull();
    expect(await h.service.narrate(uniqueOpened(2))).not.toBeNull();
    expect(await h.service.narrate(uniqueOpened(3))).toBeNull();
    expect(client.calls).toHaveLength(2);
    expect(internals(h.service).callTimestampsMs).toHaveLength(2);
    expect((await counts(h.metrics)).fallback_limit).toBe(1);
  });

  it('per-day limit: no call and no budget entry past the limit', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client, { maxCallsPerMinute: 10, maxCallsPerDay: 2 });
    expect(await h.service.narrate(uniqueOpened(1))).not.toBeNull();
    h.clock.nowMs += 5 * 60_000;
    expect(await h.service.narrate(uniqueOpened(2))).not.toBeNull();
    h.clock.nowMs += 5 * 60_000;
    expect(await h.service.narrate(uniqueOpened(3))).toBeNull();
    expect(client.calls).toHaveLength(2);
    expect(internals(h.service).callTimestampsMs).toHaveLength(2);
    expect((await counts(h.metrics)).fallback_limit).toBe(1);
  });

  it('keeps the timestamp list inside the retention window and within the daily limit over several UTC days', async () => {
    const maxPerDay = 3;
    const callDays: number[] = [];
    const clockRef: { h?: Harness } = {};
    const client = new FakeAiClient(() => {
      callDays.push(Math.floor((clockRef.h?.clock.nowMs ?? 0) / DAY_MS));
      return Promise.resolve(OPENED_TEXT);
    });
    const start = Math.floor(T0 / DAY_MS) * DAY_MS + DAY_MS - 3 * 60 * 60_000;
    const h = make(client, { maxCallsPerMinute: 10, maxCallsPerDay: maxPerDay }, start);
    clockRef.h = h;

    for (let i = 0; i < 4 * 144; i += 1) {
      await h.service.narrate(uniqueOpened(i));
      const now = h.clock.nowMs;
      const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
      const cutoff = Math.min(dayStart, now - 60_000);
      const list = internals(h.service).callTimestampsMs;
      expect(list.length).toBeLessThanOrEqual(maxPerDay + 10);
      expect(list.every((t) => t >= cutoff)).toBe(true);
      expect(list.filter((t) => t >= dayStart).length).toBeLessThanOrEqual(maxPerDay);
      h.clock.nowMs += 10 * 60_000;
    }
    const perDay = new Map<number, number>();
    for (const d of callDays) perDay.set(d, (perDay.get(d) ?? 0) + 1);
    expect(perDay.size).toBeGreaterThanOrEqual(4);
    for (const n of perDay.values()) expect(n).toBeLessThanOrEqual(maxPerDay);
  });

  it('honors the per-minute limit across UTC midnight', async () => {
    const maxPerMinute = 3;
    const midnight = Math.floor(T0 / DAY_MS) * DAY_MS + DAY_MS;
    const callTimes: number[] = [];
    const clockRef: { h?: Harness } = {};
    const client = new FakeAiClient(() => {
      callTimes.push(clockRef.h?.clock.nowMs ?? 0);
      return Promise.resolve(OPENED_TEXT);
    });
    const h = make(client, { maxCallsPerMinute: maxPerMinute, maxCallsPerDay: 200 }, midnight - 30_000);
    clockRef.h = h;

    for (let i = 0; i < 24; i += 1) {
      await h.service.narrate(uniqueOpened(i));
      h.clock.nowMs += 5000;
    }
    expect(callTimes.length).toBeGreaterThan(0);
    for (const t of callTimes) {
      const inWindow = callTimes.filter((c) => c <= t && c > t - 60_000).length;
      expect(inWindow).toBeLessThanOrEqual(maxPerMinute);
    }
    expect(callTimes.some((t) => t < midnight)).toBe(true);
    expect(callTimes.some((t) => t >= midnight)).toBe(true);
  });
});

describe('NarratorService inactive mode', () => {
  it.each([
    ['key unset', { apiKey: '' }],
    ['whitespace key', { apiKey: '   ' }],
    ['NARRATOR_ENABLED=false', { enabled: false }],
  ] as [string, Partial<NarratorConfig>][])(
    '%s: one inactive log line and zero calls',
    async (_name, overrides) => {
      const client = FakeAiClient.text(OPENED_TEXT);
      const h = make(client, overrides);
      h.service.onModuleInit();
      expect(logs.filter((l) => l.includes('narrator inactive'))).toHaveLength(1);
      expect(await h.service.narrate(opened())).toBeNull();
      expect(await h.service.narrate(forecast)).toBeNull();
      expect(client.calls).toHaveLength(0);
      expect(internals(h.service).callTimestampsMs).toHaveLength(0);
      expect((await counts(h.metrics)).fallback_inactive).toBe(2);
      expect(logs.filter((l) => l.includes('narrator inactive'))).toHaveLength(1);
    },
  );

  it('active mode writes no inactive log line', () => {
    const h = make(FakeAiClient.text(OPENED_TEXT));
    h.service.onModuleInit();
    expect(logs).toHaveLength(0);
  });
});

describe('NarratorService robustness', () => {
  it('a trigger with missing facts resolves null with fallback_error, no call and no budget entry', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    const broken = opened();
    if (broken.kind === 'opened') {
      // Justified: removing a required field on purpose to build corrupted input.
      delete (broken.incident as unknown as Record<string, unknown>).rootService;
    }
    expect(await h.service.narrate(broken)).toBeNull();
    expect(client.calls).toHaveLength(0);
    expect(internals(h.service).callTimestampsMs).toHaveLength(0);
    expect((await counts(h.metrics)).fallback_error).toBe(1);
  });

  it('corrupted triggers from the arbitrary all resolve null without a call', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    await fc.assert(
      fc.asyncProperty(corruptedTriggerEventArb, async (event) => {
        expect(await h.service.narrate(event)).toBeNull();
      }),
      { numRuns: 100 },
    );
    expect(client.calls).toHaveLength(0);
    expect(internals(h.service).callTimestampsMs).toHaveLength(0);
  });

  it('a duplicate trigger while one is in progress starts one narration', async () => {
    jest.useFakeTimers();
    const client = FakeAiClient.delayed(1000, OPENED_TEXT);
    const h = make(client);
    const first = h.service.narrate(opened());
    const second = h.service.narrate(opened());
    expect(await second).toBeNull();
    await jest.advanceTimersByTimeAsync(1000);
    expect(await first).not.toBeNull();
    expect(client.calls).toHaveLength(1);
    const c = await counts(h.metrics);
    expect(c.ai).toBe(1);
    expect(OUTCOMES.reduce((sum, o) => sum + c[o], 0)).toBe(1);
  });

  it('two events with the same key and facts during a call each start a call and each count in the budget', async () => {
    jest.useFakeTimers();
    const client = FakeAiClient.delayed(1000, OPENED_TEXT);
    const h = make(client);
    const a = h.service.narrate(opened({ id: 'incident-a' }));
    const b = h.service.narrate(opened({ id: 'incident-b' }));
    await jest.advanceTimersByTimeAsync(1000);
    expect(await a).not.toBeNull();
    expect(await b).not.toBeNull();
    expect(client.calls).toHaveLength(2);
    expect(internals(h.service).callTimestampsMs).toHaveLength(2);
  });

  it('an injected throw resolves null and leaves the next trigger unaffected', async () => {
    const client = FakeAiClient.text(OPENED_TEXT);
    const h = make(client);
    let failNow = true;
    const realNow = h.clock.now.bind(h.clock);
    let calls = 0;
    // The first clock read (start time) works; the second (inside the pipeline) throws once.
    h.clock.now = (): number => {
      calls += 1;
      if (failNow && calls === 2) {
        failNow = false;
        throw new Error('injected clock failure');
      }
      return realNow();
    };
    expect(await h.service.narrate(opened())).toBeNull();
    expect(client.calls).toHaveLength(0);
    expect((await counts(h.metrics)).fallback_error).toBe(1);

    const next = await h.service.narrate(opened());
    expect(next).toMatchObject({ source: 'ai', text: OPENED_TEXT });
    expect(client.calls).toHaveLength(1);
  });

  it('a synchronous throw from the AI client resolves null and the next trigger still works', async () => {
    let first = true;
    const client = new FakeAiClient(() => {
      if (first) {
        first = false;
        throw new Error(`sync failure ${KEY}`);
      }
      return Promise.resolve(OPENED_TEXT);
    });
    const h = make(client);
    expect(await h.service.narrate(uniqueOpened(1))).toBeNull();
    expect(await h.service.narrate(uniqueOpened(2))).not.toBeNull();
    for (const line of logs) expect(line).not.toContain(KEY);
  });

  it('a failing metric write still returns the payload and logs the error', async () => {
    const h = make(FakeAiClient.text(OPENED_TEXT));
    jest.spyOn(h.metrics, 'increment').mockImplementation(() => {
      throw new Error(`metric store down ${KEY}`);
    });
    const payload = await h.service.narrate(opened());
    expect(payload).toMatchObject({ source: 'ai', text: OPENED_TEXT });
    expect(logs.some((l) => l.includes('metric update failed'))).toBe(true);
    for (const line of logs) expect(line).not.toContain(KEY);
  });

  it('a failing log write still returns the payload', async () => {
    const h = make(FakeAiClient.text(OPENED_TEXT));
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {
      throw new Error('log sink down');
    });
    const payload = await h.service.narrate(opened());
    expect(payload).toMatchObject({ source: 'ai', text: OPENED_TEXT });
    expect(logs.some((l) => l.includes('log write failed'))).toBe(true);
  });
});
