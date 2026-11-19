'use client';
import { useCallback, useReducer, useRef } from 'react';
import type { ServiceName } from '@haunted-cluster/shared';
import { sendChaos, sendResetAll } from '../lib/chaos-client';
import type { ChaosButton, ChaosDeps } from '../lib/chaos-client';
import { CHAOS_REQUEST_TIMEOUT_MS } from '../lib/constants';
import { ENGINE_URL } from '../lib/env';
import {
  INITIAL_CHAOS_UI,
  chaosUiReducer,
  isResetAllDisabled,
  isResultVisible,
  isServiceDisabled,
  rateLimitRemainingSeconds,
} from '../state/chaos-ui';
import type { ChaosUiState, ResetAllChaosUi, ServiceChaosUi } from '../state/chaos-ui';
import type { ConnectionState } from '../state/connection';
import { useDeadlineClock } from './useDeadlineClock';

export interface ChaosControlsOptions {
  connection: ConnectionState;
  engineUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ChaosControls {
  ui: ChaosUiState;
  nowMs: number;
  /** Disabled for any reason: not connected, in flight, cooldown or rate-limit lock (8.5, 8.16, 10.3). */
  isDisabled: (service: ServiceName) => boolean;
  isResetAllDisabled: boolean;
  /** The service's result while it is within RESULT_VISIBLE_MS, else null (8.12). */
  serviceResult: (service: ServiceName) => ServiceChaosUi['result'];
  resetAllResult: ResetAllChaosUi['result'];
  /** Whole seconds left while a known-wait 429 lock is active, else null (10.4). */
  rateLimitSeconds: number | null;
  /** True while any 429 lock is active, with or without a known wait (10.2, 10.3). */
  rateLimited: boolean;
  send: (service: ServiceName, button: ChaosButton) => void;
  resetAll: () => void;
}

/** Wires the chaos client, the chaos UI reducer and the deadline clock. A 429 is never retried (10.7). */
export function useChaosControls(options: ChaosControlsOptions): ChaosControls {
  const { connection } = options;
  const [ui, dispatch] = useReducer(chaosUiReducer, INITIAL_CHAOS_UI);
  const serviceDeadlines = Object.values(ui.services).flatMap((s) => [s.cooldownUntilMs, s.result?.expiresAtMs]);
  const lockActiveAtRender = ui.rateLimit !== null && Date.now() < ui.rateLimit.untilMs;
  const nowMs = useDeadlineClock(
    [...serviceDeadlines, ui.resetAll.cooldownUntilMs, ui.resetAll.result?.expiresAtMs, ui.rateLimit?.untilMs],
    { tick: lockActiveAtRender && ui.rateLimit?.waitKnown === true },
  );

  // Latest values for handlers, so a double activation in one render cannot send twice.
  const latest = useRef({ ui, connection, options });
  latest.current = { ui, connection, options };

  const deps = useCallback((): ChaosDeps => {
    const o = latest.current.options;
    return {
      fetchImpl: o.fetchImpl ?? ((input, init) => fetch(input, init)),
      engineUrl: o.engineUrl ?? ENGINE_URL,
      timeoutMs: o.timeoutMs ?? CHAOS_REQUEST_TIMEOUT_MS,
    };
  }, []);

  const send = useCallback(
    (service: ServiceName, button: ChaosButton): void => {
      const at = Date.now();
      if (isServiceDisabled(latest.current.ui, service, latest.current.connection, at)) return;
      dispatch({ type: 'sent', service, atMs: at });
      // sendChaos maps every failure to an outcome, so this promise does not reject.
      void sendChaos(deps(), service, button).then((outcome) =>
        dispatch({ type: 'completed', service, outcome, atMs: Date.now() }),
      );
    },
    [deps],
  );

  const resetAll = useCallback((): void => {
    const at = Date.now();
    if (isResetAllDisabled(latest.current.ui, latest.current.connection, at)) return;
    dispatch({ type: 'reset-all-sent', atMs: at });
    void sendResetAll(deps()).then((outcome) =>
      dispatch({ type: 'reset-all-completed', outcome, atMs: Date.now() }),
    );
  }, [deps]);

  return {
    ui,
    nowMs,
    isDisabled: (service) => isServiceDisabled(ui, service, connection, nowMs),
    isResetAllDisabled: isResetAllDisabled(ui, connection, nowMs),
    serviceResult: (service) => {
      const result = ui.services[service]?.result ?? null;
      return isResultVisible(result, nowMs) ? result : null;
    },
    resetAllResult: isResultVisible(ui.resetAll.result, nowMs) ? ui.resetAll.result : null,
    rateLimitSeconds: rateLimitRemainingSeconds(ui, nowMs),
    rateLimited: ui.rateLimit !== null && nowMs < ui.rateLimit.untilMs,
    send,
    resetAll,
  };
}
