// Chaos UI state: in-flight, cooldown, result visibility and the global rate-limit lock.
// Pure: time and connection state are always arguments. Requirements: 8.5, 8.12, 8.16, 10.3 to 10.6.
import type { ServiceName } from '@haunted-cluster/shared';
import type { ChaosOutcome, ResetAllOutcome } from '../lib/chaos-client';
import { CHAOS_COOLDOWN_MS, RESULT_VISIBLE_MS } from '../lib/constants';
import type { ConnectionState } from './connection';

export interface ServiceChaosUi {
  inFlight: boolean;
  cooldownUntilMs: number;
  result: { outcome: ChaosOutcome; expiresAtMs: number } | null;
}

export interface ResetAllChaosUi {
  inFlight: boolean;
  cooldownUntilMs: number;
  result: { outcome: ResetAllOutcome; expiresAtMs: number } | null;
}

export interface ChaosUiState {
  /** Services without an entry are idle. */
  services: Record<ServiceName, ServiceChaosUi>;
  resetAll: ResetAllChaosUi;
  /** Global lock after a 429. */
  rateLimit: { untilMs: number; waitKnown: boolean } | null;
}

export type ChaosUiAction =
  | { type: 'sent'; service: ServiceName; atMs: number }
  | { type: 'completed'; service: ServiceName; outcome: ChaosOutcome; atMs: number }
  | { type: 'reset-all-sent'; atMs: number }
  | { type: 'reset-all-completed'; outcome: ResetAllOutcome; atMs: number };

const IDLE_SERVICE: ServiceChaosUi = { inFlight: false, cooldownUntilMs: 0, result: null };

export const INITIAL_CHAOS_UI: ChaosUiState = {
  services: {},
  resetAll: { inFlight: false, cooldownUntilMs: 0, result: null },
  rateLimit: null,
};

function serviceUi(state: ChaosUiState, service: ServiceName): ServiceChaosUi {
  return state.services[service] ?? IDLE_SERVICE;
}

/** The newest 429 replaces any existing lock (10.6). Other outcomes leave it alone. */
function nextRateLimit(
  current: ChaosUiState['rateLimit'],
  outcome: ChaosOutcome | ResetAllOutcome,
  atMs: number,
): ChaosUiState['rateLimit'] {
  if (outcome.kind !== 'rate-limited') return current;
  return { untilMs: atMs + outcome.waitSeconds * 1000, waitKnown: outcome.waitKnown };
}

export function chaosUiReducer(state: ChaosUiState, action: ChaosUiAction): ChaosUiState {
  switch (action.type) {
    case 'sent':
      return {
        ...state,
        services: {
          ...state.services,
          [action.service]: { inFlight: true, cooldownUntilMs: action.atMs + CHAOS_COOLDOWN_MS, result: null },
        },
      };
    case 'completed': {
      const current = serviceUi(state, action.service);
      return {
        ...state,
        services: {
          ...state.services,
          [action.service]: {
            ...current,
            inFlight: false,
            result: { outcome: action.outcome, expiresAtMs: action.atMs + RESULT_VISIBLE_MS },
          },
        },
        rateLimit: nextRateLimit(state.rateLimit, action.outcome, action.atMs),
      };
    }
    case 'reset-all-sent':
      return {
        ...state,
        resetAll: { inFlight: true, cooldownUntilMs: action.atMs + CHAOS_COOLDOWN_MS, result: null },
      };
    case 'reset-all-completed':
      return {
        ...state,
        resetAll: {
          ...state.resetAll,
          inFlight: false,
          result: { outcome: action.outcome, expiresAtMs: action.atMs + RESULT_VISIBLE_MS },
        },
        rateLimit: nextRateLimit(state.rateLimit, action.outcome, action.atMs),
      };
    default:
      return state;
  }
}

function lockActive(ui: ChaosUiState, nowMs: number): boolean {
  return ui.rateLimit !== null && nowMs < ui.rateLimit.untilMs;
}

export function isServiceDisabled(
  ui: ChaosUiState,
  service: ServiceName,
  conn: ConnectionState,
  nowMs: number,
): boolean {
  const s = serviceUi(ui, service);
  return conn !== 'connected' || s.inFlight || nowMs < s.cooldownUntilMs || lockActive(ui, nowMs);
}

export function isResetAllDisabled(ui: ChaosUiState, conn: ConnectionState, nowMs: number): boolean {
  return conn !== 'connected' || ui.resetAll.inFlight || nowMs < ui.resetAll.cooldownUntilMs || lockActive(ui, nowMs);
}

/** Whole seconds left (rounded up) while a known-wait lock is active, else null. */
export function rateLimitRemainingSeconds(ui: ChaosUiState, nowMs: number): number | null {
  if (ui.rateLimit === null || !ui.rateLimit.waitKnown || !lockActive(ui, nowMs)) return null;
  return Math.ceil((ui.rateLimit.untilMs - nowMs) / 1000);
}

/** A result is visible exactly while now is before its expiry (8.12). */
export function isResultVisible(result: { expiresAtMs: number } | null, nowMs: number): boolean {
  return result !== null && nowMs < result.expiresAtMs;
}
