import { ConsoleLogger, INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NarrationPayload } from '@haunted-cluster/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../app.module';
import { ConfigError, loadEngineConfig } from '../config/engine-config';
import { EventsGateway } from '../engine/events.gateway';
import { LabelKey, PrometheusClient, Vector } from '../metrics/prometheus.client';
import { AI_CLIENT, FakeAiClient } from './ai-client';
import { NarratorService } from './narrator.service';
import type { TriggerEvent } from './narrator.types';
import { buildIncident } from './test-support';

/**
 * Secrecy: a distinctive API key never leaves the engine through a Socket.IO
 * payload, an HTTP response (body or headers, failed requests included) or a log
 * line (startup, runtime and config errors). The AI client fails and echoes the
 * key in its error message, the worst case for a leak.
 *
 * Requirements: ghost-narrator R1.3, R1.4, R1.7, R1.9, R8.7
 */

// Obviously fake, distinctive value; never a real key.
const KEY = 'FAKE-SECRET-KEY-zq81xv-do-not-use-0042';

const BASE_ENV = {
  PROMETHEUS_URL: 'http://prometheus:9090',
  GATEWAY_URL: 'http://gateway:3000',
  ORDERS_URL: 'http://orders:3001',
  PAYMENTS_URL: 'http://payments:3002',
};

const GOOD_TEXT = 'The orders room may be haunted by latency.';

async function healthyQuery(promql: string, _labelKey: LabelKey): Promise<Vector> {
  const value = promql.startsWith('up{') ? 1 : promql.includes('process_rss_bytes') ? 50 * 1_048_576 : 0.05;
  return new Map(['gateway', 'orders', 'payments'].map((s) => [s, value]));
}

/** Captures every log line from the Nest Logger, ConsoleLogger and console. */
function captureLogs(): { lines: string[] } {
  const lines: string[] = [];
  const capture = (...args: unknown[]): void => {
    lines.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : String(a))).join(' '));
  };
  for (const target of [Logger.prototype, ConsoleLogger.prototype] as const) {
    for (const method of ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] as const) {
      jest.spyOn(target, method).mockImplementation(capture);
    }
  }
  for (const method of ['log', 'error', 'warn', 'info', 'debug'] as const) {
    jest.spyOn(console, method).mockImplementation(capture);
  }
  return { lines };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('config-error output never contains the API key (R8.7)', () => {
  it('a bad Narrator variable with a key set gives a ConfigError without the key', () => {
    const logs = captureLogs();
    let error: unknown;
    try {
      loadEngineConfig({
        ...BASE_ENV,
        NARRATOR_API_KEY: KEY,
        NARRATOR_MAX_CHARS: '601',
        NARRATOR_TIMEOUT_MS: '0',
        NARRATOR_PROVIDER: 'other',
        NARRATOR_ENABLED: 'maybe',
      });
    } catch (e: unknown) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const configError = error as ConfigError;
    expect(configError.variables).toEqual(
      expect.arrayContaining(['NARRATOR_MAX_CHARS', 'NARRATOR_TIMEOUT_MS']),
    );
    // The message, the stack and every property of the error, as main.ts prints them.
    const printed = `[Bootstrap] ${configError.message}. Exiting.`;
    expect(printed).not.toContain(KEY);
    expect(configError.stack ?? '').not.toContain(KEY);
    expect(JSON.stringify({ ...configError, message: configError.message })).not.toContain(KEY);
    expect(logs.lines.join('\n')).not.toContain(KEY);
  });

  it('a bad existing variable with a key set gives a ConfigError without the key', () => {
    expect(() => loadEngineConfig({ ...BASE_ENV, NARRATOR_API_KEY: KEY, PORT: '-1' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(KEY) }),
    );
  });
});

describe('a running engine with a key and a failing AI client', () => {
  let app: INestApplication;
  let socket: Socket;
  let logs: { lines: string[] };
  const received: unknown[] = [];
  const returned: Array<NarrationPayload | null> = [];
  const responses: string[] = [];
  let aiCalls: () => number;

  /** Request and response text of every HTTP exchange: body plus all headers. */
  function record(res: request.Response): void {
    responses.push(`${res.status}\n${JSON.stringify(res.headers)}\n${res.text}\n${JSON.stringify(res.body)}`);
  }

  beforeAll(async () => {
    logs = captureLogs(); // before init, so startup output is captured
    const config = loadEngineConfig({ ...BASE_ENV, NARRATOR_API_KEY: KEY });
    let call = 0;
    // First two narrations fail and echo the key; the third succeeds, so a real payload is emitted.
    const ai = new FakeAiClient(() => {
      call += 1;
      return call <= 2
        ? Promise.reject(new Error(`401 Incorrect API key provided: ${KEY}`))
        : Promise.resolve(GOOD_TEXT);
    });
    aiCalls = () => ai.calls.length;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(PrometheusClient)
      .useValue({ query: jest.fn(healthyQuery) })
      .overrideProvider(AI_CLIENT)
      .useValue(ai)
      .compile();
    app = moduleRef.createNestApplication();

    // Fake timers only while starting, so the first Poll runs once and later timers never fire.
    jest.useFakeTimers();
    try {
      await app.init();
      await jest.advanceTimersByTimeAsync(0);
    } finally {
      jest.useRealTimers();
    }
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };

    socket = io(`http://127.0.0.1:${address.port}`, { transports: ['websocket'] });
    socket.on('narrator:message', (payload: unknown) => received.push(payload));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });

    // Drive the narrator the way the poller does: narrate, then emit what it returns.
    const narrator = moduleRef.get(NarratorService);
    const gateway = moduleRef.get(EventsGateway);
    const triggers: TriggerEvent[] = [1, 2, 3].map((i) => ({
      kind: 'opened',
      incident: buildIncident({ id: `incident-${i}`, fingerprint: `fp-${i}` }),
    }));
    for (const trigger of triggers) {
      const payload = await narrator.narrate(trigger);
      returned.push(payload);
      if (payload) gateway.emitNarration(payload);
    }
    await new Promise((resolve) => setTimeout(resolve, 100)); // let the socket deliver
  });

  afterAll(async () => {
    socket?.close();
    await app?.close();
  });

  it('the AI client failed with the key in its error, and the narrator fell back', () => {
    expect(aiCalls()).toBe(3);
    expect(returned.map((p) => p === null)).toEqual([true, true, false]);
  });

  it('no narrator:message payload contains the key', () => {
    expect(received).toHaveLength(1);
    expect(JSON.stringify(received)).not.toContain(KEY);
    expect(JSON.stringify(returned)).not.toContain(KEY);
  });

  it('/health, /metrics and /api/snapshot bodies and headers do not contain the key', async () => {
    const server = app.getHttpServer();
    for (const path of ['/health', '/metrics', '/api/snapshot', '/api/incidents']) {
      const res = await request(server).get(path);
      expect(res.status).toBe(200);
      record(res);
    }
    expect(responses.join('\n')).not.toContain(KEY);
  });

  it('failed requests (404 and upstream failure) do not contain the key', async () => {
    const server = app.getHttpServer();
    const notFound = await request(server).get('/no-such-route').set('Authorization', 'Bearer x');
    expect(notFound.status).toBe(404);
    // No victim-app is running, so the chaos proxy fails (502): an upstream error path.
    const invalid = await request(server).post('/api/chaos/orders/latency').send({ ms: 100 });
    expect(invalid.status).toBeGreaterThanOrEqual(400);
    const unknown = await request(server).post('/api/chaos/billing/crash');
    expect(unknown.status).toBe(404);
    const exchanges = [notFound, invalid, unknown].map((res) => {
      record(res);
      return `${JSON.stringify(res.headers)}\n${res.text}`;
    });
    expect(exchanges.join('\n')).not.toContain(KEY);
  });

  it('the exported metrics count the fallbacks and still hide the key', async () => {
    const res = await request(app.getHttpServer()).get('/metrics');
    expect(res.text).toMatch(/narrator_requests_total\{outcome="fallback_error"\} 2/);
    expect(res.text).toMatch(/narrator_requests_total\{outcome="ai"\} 1/);
    expect(res.text).not.toContain(KEY);
  });

  it('no captured log line, startup included, contains the key', () => {
    expect(logs.lines.length).toBeGreaterThan(0);
    // The failures were logged, so the check is not vacuous.
    expect(logs.lines.some((l) => l.includes('outcome=fallback_error'))).toBe(true);
    expect(logs.lines.filter((l) => l.includes(KEY))).toEqual([]);
  });
});
