import fc from 'fast-check';
import type { ChaosAction, ServiceName } from '@haunted-cluster/shared';
import { classifyStatus, sendChaos, type ChaosButton, type ChaosDeps, type ChaosOutcome } from './chaos-client';

const serviceArb = fc.constantFrom<ServiceName>('gateway', 'orders', 'payments');
const buttonArb = fc.constantFrom<ChaosButton>('latency', 'errors', 'memory-leak', 'crash', 'reset');
const actionArb = fc.constantFrom<ChaosAction>('latency', 'error-rate', 'memory-leak', 'crash', 'reset');
const statusArb = fc.integer({ min: 100, max: 599 });
const retryAfterArb = fc.option(fc.string(), { nil: null });
const anyBodyArb = fc.anything();

// Bodies whose `message` is a non-empty string or a non-empty list of strings.
const messageArb = fc.oneof(
  fc.string({ minLength: 1 }).map((m) => ({ body: { message: m }, expected: m })),
  fc
    .array(fc.string(), { minLength: 1, maxLength: 6 })
    .map((list) => ({ body: { message: list }, expected: list.join(', ') })),
);

const expectedKind = (status: number): ChaosOutcome['kind'] => {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 429) return 'rate-limited';
  if (status === 502 || status === 504) return 'service-unreachable';
  if (status >= 400 && status < 500) return 'rejected';
  return 'engine-error';
};

function deps(fetchImpl: unknown): ChaosDeps {
  return { fetchImpl: fetchImpl as typeof fetch, engineUrl: 'http://engine.test', timeoutMs: 5000 };
}

// Minimal structural fake of the Response members the client reads.
function fakeResponse(status: number, body: unknown, retryAfter: string | null): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (): string | null => retryAfter },
    json: async (): Promise<unknown> => body,
  } as unknown as Response;
}

describe('chaos-client status mapping', () => {
  // Feature: haunted-house, Property 29: Every response status maps to exactly one outcome
  // **Validates: Requirements 8.6, 8.7, 8.8, 8.9**
  it('classifyStatus maps every status to exactly the expected outcome kind', () => {
    fc.assert(
      fc.property(statusArb, anyBodyArb, retryAfterArb, serviceArb, actionArb, (status, body, ra, service, action) => {
        const outcome = classifyStatus(status, body, ra, service, action);
        expect(outcome.kind).toBe(expectedKind(status));
        if (outcome.kind === 'ok') expect(outcome).toEqual({ kind: 'ok', service, action });
        if (outcome.kind === 'engine-error') expect(outcome.status).toBe(status);
      }),
      { numRuns: 300 },
    );
  });

  // Feature: haunted-house, Property 29: Every response status maps to exactly one outcome
  // **Validates: Requirements 8.6, 8.7, 8.8, 8.9**
  it('classifyStatus gives rejected 4xx the body message, string or list joined with ", "', () => {
    const rejectedStatus = statusArb.filter((s) => s >= 400 && s < 500 && s !== 429);
    fc.assert(
      fc.property(rejectedStatus, messageArb, serviceArb, actionArb, (status, { body, expected }, service, action) => {
        expect(classifyStatus(status, body, null, service, action)).toEqual({ kind: 'rejected', message: expected });
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 29: Every response status maps to exactly one outcome
  // **Validates: Requirements 8.6, 8.7, 8.8, 8.9**
  it('sendChaos maps the status of a real response through the same table', async () => {
    await fc.assert(
      fc.asyncProperty(statusArb, messageArb, serviceArb, buttonArb, async (status, { body, expected }, service, button) => {
        const outcome = await sendChaos(deps(async () => fakeResponse(status, body, null)), service, button);
        expect(outcome.kind).toBe(expectedKind(status));
        if (outcome.kind === 'rejected') expect(outcome.message).toBe(expected);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 29: Every response status maps to exactly one outcome
  // **Validates: Requirements 8.6, 8.7, 8.8, 8.9**
  it('sendChaos maps a thrown error or abort to engine-unreachable', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), serviceArb, buttonArb, async (text, service, button) => {
        const outcome = await sendChaos(
          deps(async () => {
            throw new Error(text);
          }),
          service,
          button,
        );
        expect(outcome).toEqual({ kind: 'engine-unreachable' });
      }),
      { numRuns: 100 },
    );
  });
});
