// Feature: haunted-house, Property 31: Control gating follows connection, cooldown, in-flight and rate limit
// **Validates: Requirements 1.8, 8.5, 8.12, 8.16, 10.3, 10.4, 10.5, 10.6**
import fc from 'fast-check';
import { CHAOS_COOLDOWN_MS } from '../lib/constants';
import type { ChaosOutcome, ResetAllOutcome } from '../lib/chaos-client';
import {
  chaosUiReducer,
  INITIAL_CHAOS_UI,
  isResetAllDisabled,
  isResultVisible,
  isServiceDisabled,
  rateLimitRemainingSeconds,
  type ChaosUiState,
} from './chaos-ui';
import type { ConnectionState } from './connection';

const NUM_RUNS = 100;
const SERVICES = ['gateway', 'orders', 'payments'];

const connArb = fc.constantFrom<ConnectionState>('connecting', 'connected', 'lost_contact');
const serviceArb = fc.constantFrom(...SERVICES);
const timeArb = fc.integer({ min: 0, max: 1_000_000 });
const waitArb = fc.integer({ min: 1, max: 3600 });

const uiArb: fc.Arbitrary<ChaosUiState> = fc.record({
  services: fc.record(
    {
      gateway: fc.record({ inFlight: fc.boolean(), cooldownUntilMs: timeArb, result: fc.constant(null) }),
      orders: fc.record({ inFlight: fc.boolean(), cooldownUntilMs: timeArb, result: fc.constant(null) }),
      payments: fc.record({ inFlight: fc.boolean(), cooldownUntilMs: timeArb, result: fc.constant(null) }),
    },
    { requiredKeys: [] },
  ),
  resetAll: fc.record({ inFlight: fc.boolean(), cooldownUntilMs: timeArb, result: fc.constant(null) }),
  rateLimit: fc.option(fc.record({ untilMs: timeArb, waitKnown: fc.boolean() }), { nil: null }),
});

const rateLimited = (waitSeconds: number, waitKnown = true): ChaosOutcome & ResetAllOutcome => ({
  kind: 'rate-limited',
  waitSeconds,
  waitKnown,
});

describe('Property 31: control gating', () => {
  it('service control is disabled iff offline, in flight, cooling down or locked', () => {
    fc.assert(
      fc.property(uiArb, serviceArb, connArb, timeArb, (ui, service, conn, now) => {
        const s = ui.services[service] ?? { inFlight: false, cooldownUntilMs: 0 };
        const locked = ui.rateLimit !== null && now < ui.rateLimit.untilMs;
        const expected = conn !== 'connected' || s.inFlight || now < s.cooldownUntilMs || locked;
        expect(isServiceDisabled(ui, service, conn, now)).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('reset-all follows the same rule with its own state', () => {
    fc.assert(
      fc.property(uiArb, connArb, timeArb, (ui, conn, now) => {
        const locked = ui.rateLimit !== null && now < ui.rateLimit.untilMs;
        const expected = conn !== 'connected' || ui.resetAll.inFlight || now < ui.resetAll.cooldownUntilMs || locked;
        expect(isResetAllDisabled(ui, conn, now)).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a 429 disables every control until t + w*1000 and re-enables after (service and reset-all paths)', () => {
    fc.assert(
      fc.property(serviceArb, timeArb, waitArb, fc.boolean(), (service, t, w, viaResetAll) => {
        const sent = viaResetAll
          ? chaosUiReducer(INITIAL_CHAOS_UI, { type: 'reset-all-sent', atMs: t })
          : chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service, atMs: t });
        const done = viaResetAll
          ? chaosUiReducer(sent, { type: 'reset-all-completed', outcome: rateLimited(w), atMs: t })
          : chaosUiReducer(sent, { type: 'completed', service, outcome: rateLimited(w), atMs: t });
        const end = t + w * 1000;
        // The send cooldown is a separate cause; re-enablement is checked once it has also passed.
        const afterAll = Math.max(end, t + CHAOS_COOLDOWN_MS);
        for (const s of SERVICES) {
          expect(isServiceDisabled(done, s, 'connected', end - 1)).toBe(true);
          expect(isServiceDisabled(done, s, 'connected', afterAll)).toBe(false);
        }
        expect(isResetAllDisabled(done, 'connected', end - 1)).toBe(true);
        expect(isResetAllDisabled(done, 'connected', afterAll)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a newer 429 replaces the lock with its own end time', () => {
    fc.assert(
      fc.property(serviceArb, timeArb, waitArb, timeArb, waitArb, (service, t1, w1, dt, w2) => {
        const t2 = t1 + dt;
        const first = chaosUiReducer(INITIAL_CHAOS_UI, {
          type: 'completed',
          service,
          outcome: rateLimited(w1),
          atMs: t1,
        });
        const second = chaosUiReducer(first, {
          type: 'reset-all-completed',
          outcome: rateLimited(w2),
          atMs: t2,
        });
        expect(second.rateLimit).toEqual({ untilMs: t2 + w2 * 1000, waitKnown: true });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('non-429 completions leave an existing lock untouched', () => {
    fc.assert(
      fc.property(serviceArb, timeArb, waitArb, timeArb, (service, t, w, dt) => {
        const locked = chaosUiReducer(INITIAL_CHAOS_UI, {
          type: 'completed',
          service,
          outcome: rateLimited(w),
          atMs: t,
        });
        const after = chaosUiReducer(locked, {
          type: 'completed',
          service,
          outcome: { kind: 'engine-unreachable' },
          atMs: t + dt,
        });
        expect(after.rateLimit).toEqual(locked.rateLimit);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('remaining seconds equal ceil((until - now)/1000) while locked with known wait, else null', () => {
    fc.assert(
      fc.property(uiArb, timeArb, (ui, now) => {
        const result = rateLimitRemainingSeconds(ui, now);
        const rl = ui.rateLimit;
        if (rl !== null && rl.waitKnown && now < rl.untilMs) {
          expect(result).toBe(Math.ceil((rl.untilMs - now) / 1000));
        } else {
          expect(result).toBeNull();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a result is visible exactly while now < expiresAtMs', () => {
    fc.assert(
      fc.property(timeArb, timeArb, (expiresAtMs, now) => {
        expect(isResultVisible({ expiresAtMs }, now)).toBe(now < expiresAtMs);
      }),
      { numRuns: NUM_RUNS },
    );
    expect(isResultVisible(null, 0)).toBe(false);
  });

  it('sent marks in flight and cooling down; completed clears in flight and keeps the cooldown', () => {
    fc.assert(
      fc.property(serviceArb, timeArb, timeArb, (service, t, dt) => {
        const sent = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service, atMs: t });
        expect(isServiceDisabled(sent, service, 'connected', t)).toBe(true);
        const done = chaosUiReducer(sent, {
          type: 'completed',
          service,
          outcome: { kind: 'engine-unreachable' },
          atMs: t + dt,
        });
        expect(done.services[service]?.inFlight).toBe(false);
        expect(done.services[service]?.cooldownUntilMs).toBe(sent.services[service]?.cooldownUntilMs);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
