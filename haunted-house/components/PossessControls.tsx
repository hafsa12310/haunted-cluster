'use client';

import type { ReactElement } from 'react';
import type { ServiceName } from '@haunted-cluster/shared';
import type { ChaosButton, ChaosOutcome } from '../lib/chaos-client';
import { ActionResult, describeOutcome, rateLimitMessage } from './ActionResult';

export const POSSESS_BUTTONS: ReadonlyArray<{ button: ChaosButton; label: string }> = [
  { button: 'latency', label: 'latency' },
  { button: 'errors', label: 'errors' },
  { button: 'memory-leak', label: 'memory leak' },
  { button: 'crash', label: 'crash' },
  { button: 'reset', label: 'reset' },
];

// Focus ring: `focus` normally, `focus-inverse` inside a down Room (11.7). Colours come from tokens only.
const POSSESS_CSS = `
  .possess { margin-top: 8px; }
  .possess-buttons { display: flex; flex-wrap: wrap; gap: 4px; }
  .possess button { min-height: 32px; padding: 2px 8px; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
  .possess button:disabled { opacity: 0.6; cursor: not-allowed; }
  .possess button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
  .possess[data-dark='true'] button:focus-visible { outline-color: var(--focus-inverse); }
  .possess .possess-busy, .possess .possess-wait, .action-result { margin: 4px 0 0; min-height: 1.2em; overflow-wrap: anywhere; }
`;

export interface PossessControlsProps {
  service: ServiceName;
  /** The Room is `down`: use the inverse focus ring. */
  down: boolean;
  disabled: boolean;
  inFlight: boolean;
  /** The visible result of this service, or null (8.12). */
  result: { outcome: ChaosOutcome } | null;
  /** True while a 429 lock is active, with or without a known wait. */
  rateLimited: boolean;
  /** Whole seconds left when the wait is known (10.4). */
  rateLimitSeconds: number | null;
  onAction: (service: ServiceName, button: ChaosButton) => void;
}

/** The five chaos buttons of one Room, an in-progress indicator and the result region (8.1, 8.5, 8.12, 8.17). */
export function PossessControls({
  service,
  down,
  disabled,
  inFlight,
  result,
  rateLimited,
  rateLimitSeconds,
  onAction,
}: PossessControlsProps): ReactElement {
  const described = result === null ? null : describeOutcome(service, result.outcome);
  return (
    <div className="possess" data-service={service} data-dark={down ? 'true' : 'false'} aria-busy={inFlight}>
      <style>{POSSESS_CSS}</style>
      <div className="possess-buttons" role="group" aria-label={`Possess ${service}`}>
        {POSSESS_BUTTONS.map(({ button, label }) => (
          <button
            key={button}
            type="button"
            disabled={disabled}
            data-chaos={button}
            aria-label={`${label} ${service}`}
            onClick={() => onAction(service, button)}
          >
            {label}
          </button>
        ))}
      </div>
      {inFlight && (
        <p className="possess-busy" data-testid={`busy-${service}`}>
          sending…
        </p>
      )}
      {rateLimited && (
        <p className="possess-wait" data-testid={`wait-${service}`}>
          {rateLimitSeconds === null
            ? rateLimitMessage(0, false)
            : `The ghost needs rest. ${rateLimitSeconds} s left.`}
        </p>
      )}
      <ActionResult id={`result-${service}`} text={described?.text ?? null} failed={described?.failed ?? false} />
    </div>
  );
}
