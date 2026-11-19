import type { ReactElement } from 'react';
import type { ServiceName } from '@haunted-cluster/shared';
import type { ChaosOutcome, ResetAllOutcome } from '../lib/chaos-client';

/** Friendly rate-limit text; the number appears only when the wait is known (10.1, 10.2). */
export function rateLimitMessage(waitSeconds: number, waitKnown: boolean): string {
  return waitKnown
    ? `The ghost needs rest. Try again in ${waitSeconds} seconds.`
    : 'The ghost needs rest. Try again in a little while.';
}

export interface ResultText {
  text: string;
  failed: boolean;
}

/** One line per outcome (8.6 to 8.10). */
export function describeOutcome(service: ServiceName, outcome: ChaosOutcome): ResultText {
  switch (outcome.kind) {
    case 'ok':
      return { text: `${service}: ${outcome.action} succeeded`, failed: false };
    case 'rejected':
      return { text: `${service}: request failed. ${outcome.message}`, failed: true };
    case 'rate-limited':
      return { text: rateLimitMessage(outcome.waitSeconds, outcome.waitKnown), failed: true };
    case 'service-unreachable':
      return { text: `${service}: the service could not be reached or timed out`, failed: true };
    case 'engine-error':
      return { text: `${service}: the engine reported an error (${outcome.status})`, failed: true };
    case 'engine-unreachable':
      return { text: `${service}: the engine could not be reached`, failed: true };
  }
}

/** Reset-all text for the failure and rate-limit cases (8.15). Success is rendered per service. */
export function describeResetAllFailure(outcome: Exclude<ResetAllOutcome, { kind: 'ok' }>): ResultText {
  if (outcome.kind === 'rate-limited') {
    return { text: rateLimitMessage(outcome.waitSeconds, outcome.waitKnown), failed: true };
  }
  return { text: 'The reset did not complete.', failed: true };
}

export interface ActionResultProps {
  /** Element id, so the controls can reference the region. */
  id: string;
  /** Text to show; null while there is no visible result. */
  text: string | null;
  failed?: boolean;
}

/**
 * Result region. The polite live region is always mounted so assistive technology
 * announces text that appears in it (8.12). The parent removes the text after RESULT_VISIBLE_MS.
 */
export function ActionResult({ id, text, failed = false }: ActionResultProps): ReactElement {
  return (
    <p id={id} className="action-result" role="status" aria-live="polite" data-failed={failed ? 'true' : 'false'}>
      {text}
    </p>
  );
}
