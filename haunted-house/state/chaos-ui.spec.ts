import {
  INITIAL_CHAOS_UI,
  chaosUiReducer,
  isResetAllDisabled,
  isResultVisible,
  isServiceDisabled,
  rateLimitRemainingSeconds,
} from './chaos-ui';
import type { ChaosUiState } from './chaos-ui';
import { CHAOS_COOLDOWN_MS, RESULT_VISIBLE_MS } from '../lib/constants';

const T = 100_000;
const ok = { kind: 'ok' as const, service: 'orders', action: 'latency' as const };

describe('chaos-ui', () => {
  it('sent sets in-flight and cooldown for that service only', () => {
    const s = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service: 'orders', atMs: T });
    expect(s.services.orders).toEqual({ inFlight: true, cooldownUntilMs: T + CHAOS_COOLDOWN_MS, result: null });
    expect(isServiceDisabled(s, 'orders', 'connected', T)).toBe(true);
    expect(isServiceDisabled(s, 'payments', 'connected', T)).toBe(false);
  });

  it('stays disabled until the later of cooldown and completion', () => {
    let s = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service: 'orders', atMs: T });
    s = chaosUiReducer(s, { type: 'completed', service: 'orders', outcome: ok, atMs: T + 500 });
    expect(isServiceDisabled(s, 'orders', 'connected', T + 500)).toBe(true);
    expect(isServiceDisabled(s, 'orders', 'connected', T + CHAOS_COOLDOWN_MS)).toBe(false);
    let slow = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service: 'orders', atMs: T });
    expect(isServiceDisabled(slow, 'orders', 'connected', T + CHAOS_COOLDOWN_MS + 1)).toBe(true);
    slow = chaosUiReducer(slow, { type: 'completed', service: 'orders', outcome: ok, atMs: T + 4000 });
    expect(isServiceDisabled(slow, 'orders', 'connected', T + 4000)).toBe(false);
  });

  it('result is visible for RESULT_VISIBLE_MS then expires', () => {
    let s = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'sent', service: 'orders', atMs: T });
    s = chaosUiReducer(s, { type: 'completed', service: 'orders', outcome: ok, atMs: T + 100 });
    const result = s.services.orders?.result ?? null;
    expect(result?.expiresAtMs).toBe(T + 100 + RESULT_VISIBLE_MS);
    expect(isResultVisible(result, T + 100 + RESULT_VISIBLE_MS - 1)).toBe(true);
    expect(isResultVisible(result, T + 100 + RESULT_VISIBLE_MS)).toBe(false);
    expect(isResultVisible(null, T)).toBe(false);
  });

  it('a new send clears the previous result', () => {
    let s = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'completed', service: 'orders', outcome: ok, atMs: T });
    s = chaosUiReducer(s, { type: 'sent', service: 'orders', atMs: T + 10_000 });
    expect(s.services.orders?.result).toBeNull();
  });

  describe('rate limit', () => {
    const limited = (waitSeconds: number, waitKnown: boolean, atMs: number, prev: ChaosUiState = INITIAL_CHAOS_UI) =>
      chaosUiReducer(prev, {
        type: 'completed',
        service: 'orders',
        outcome: { kind: 'rate-limited', waitSeconds, waitKnown },
        atMs,
      });

    it('locks every service and reset-all until now + wait, then re-enables', () => {
      const s = limited(30, true, T);
      const until = T + 30_000;
      expect(isServiceDisabled(s, 'payments', 'connected', until - 1)).toBe(true);
      expect(isResetAllDisabled(s, 'connected', until - 1)).toBe(true);
      expect(isServiceDisabled(s, 'payments', 'connected', until)).toBe(false);
      expect(isServiceDisabled(s, 'orders', 'connected', until)).toBe(false);
      expect(isResetAllDisabled(s, 'connected', until)).toBe(false);
    });

    it('counts down in whole seconds, rounded up, and ends at null', () => {
      const s = limited(30, true, T);
      expect(rateLimitRemainingSeconds(s, T)).toBe(30);
      expect(rateLimitRemainingSeconds(s, T + 1)).toBe(30);
      expect(rateLimitRemainingSeconds(s, T + 29_001)).toBe(1);
      expect(rateLimitRemainingSeconds(s, T + 30_000)).toBeNull();
    });

    it('has no countdown when the wait is unknown but still locks', () => {
      const s = limited(10, false, T);
      expect(rateLimitRemainingSeconds(s, T)).toBeNull();
      expect(isServiceDisabled(s, 'payments', 'connected', T + 9_999)).toBe(true);
      expect(isServiceDisabled(s, 'payments', 'connected', T + 10_000)).toBe(false);
    });

    it('a newer 429 replaces the lock, even with an earlier end', () => {
      const first = limited(60, true, T);
      const second = limited(5, true, T + 1000, first);
      expect(second.rateLimit).toEqual({ untilMs: T + 6000, waitKnown: true });
    });

    it('non-429 outcomes keep the lock; reset-all 429 sets it', () => {
      const s = chaosUiReducer(limited(60, true, T), { type: 'completed', service: 'orders', outcome: ok, atMs: T + 1 });
      expect(s.rateLimit).toEqual({ untilMs: T + 60_000, waitKnown: true });
      const r = chaosUiReducer(INITIAL_CHAOS_UI, {
        type: 'reset-all-completed',
        outcome: { kind: 'rate-limited', waitSeconds: 7, waitKnown: true },
        atMs: T,
      });
      expect(r.rateLimit).toEqual({ untilMs: T + 7000, waitKnown: true });
    });
  });

  it('disables everything unless the connection is connected', () => {
    for (const conn of ['connecting', 'lost_contact'] as const) {
      expect(isServiceDisabled(INITIAL_CHAOS_UI, 'orders', conn, T)).toBe(true);
      expect(isResetAllDisabled(INITIAL_CHAOS_UI, conn, T)).toBe(true);
    }
    expect(isServiceDisabled(INITIAL_CHAOS_UI, 'orders', 'connected', T)).toBe(false);
    expect(isResetAllDisabled(INITIAL_CHAOS_UI, 'connected', T)).toBe(false);
  });

  it('reset-all tracks its own in-flight, cooldown and result', () => {
    let s = chaosUiReducer(INITIAL_CHAOS_UI, { type: 'reset-all-sent', atMs: T });
    expect(isResetAllDisabled(s, 'connected', T)).toBe(true);
    expect(isServiceDisabled(s, 'orders', 'connected', T)).toBe(false);
    s = chaosUiReducer(s, { type: 'reset-all-completed', outcome: { kind: 'failed' }, atMs: T + 200 });
    expect(s.resetAll.inFlight).toBe(false);
    expect(s.resetAll.result?.expiresAtMs).toBe(T + 200 + RESULT_VISIBLE_MS);
    expect(isResetAllDisabled(s, 'connected', T + CHAOS_COOLDOWN_MS)).toBe(false);
  });
});
