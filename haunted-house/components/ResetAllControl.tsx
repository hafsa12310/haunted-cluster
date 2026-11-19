'use client';

import type { ReactElement } from 'react';
import type { ServiceName } from '@haunted-cluster/shared';
import type { ResetAllOutcome } from '../lib/chaos-client';
import { ActionResult, describeResetAllFailure } from './ActionResult';

export interface ResetAllControlProps {
  /** Services of the latest snapshot, in order. Results are listed for exactly these (8.14). */
  services: ReadonlyArray<ServiceName>;
  disabled: boolean;
  inFlight: boolean;
  /** The visible result, or null (8.12). */
  result: { outcome: ResetAllOutcome } | null;
  onResetAll: () => void;
}

/** The "Reset all" button with per-service results (8.14 to 8.17). */
export function ResetAllControl({ services, disabled, inFlight, result, onResetAll }: ResetAllControlProps): ReactElement {
  const outcome = result?.outcome ?? null;
  const failure = outcome !== null && outcome.kind !== 'ok' ? describeResetAllFailure(outcome) : null;
  const text = failure?.text ?? (outcome !== null ? 'Reset all finished. Results per service follow.' : null);
  // A service missing from the response counts as not reset; none is named reset on a failure (8.15).
  const perService =
    outcome !== null && outcome.kind === 'ok'
      ? services.map((service) => ({
          service,
          ok: outcome.results.some((r) => r.service === service && r.ok),
        }))
      : [];
  return (
    <div className="reset-all" aria-busy={inFlight}>
      <style>{`.reset-all-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; } .reset-all-button:disabled { opacity: 0.6; cursor: not-allowed; }`}</style>
      <button
        type="button"
        className="reset-all-button"
        disabled={disabled}
        data-chaos="reset-all"
        onClick={onResetAll}
        style={{ color: 'var(--text)', background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        Reset all
      </button>
      {inFlight && <span data-testid="busy-reset-all"> sending…</span>}
      <ActionResult id="result-reset-all" text={text} failed={failure !== null} />
      {perService.length > 0 && (
        <ul className="reset-all-results" aria-label="Reset all results">
          {perService.map(({ service, ok }) => (
            <li key={service} data-service={service} data-ok={ok ? 'true' : 'false'}>
              {service}: {ok ? 'reset succeeded' : 'reset failed'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
