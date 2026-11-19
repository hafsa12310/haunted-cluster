import type { ReactElement } from 'react';

export interface ChaosMarkProps {
  service: string;
  /** The chaos action, e.g. "crash". */
  action: string;
}

/** Marks a Room that was just hit by chaos, naming the action. The parent hides it after CHAOS_MARK_VISIBLE_MS. */
export function ChaosMark({ service, action }: ChaosMarkProps): ReactElement {
  return (
    <p
      className="badge chaos-mark"
      aria-label={`Chaos action ${action} was triggered on ${service}`}
      style={{ color: 'var(--ghost-fg)', backgroundColor: 'var(--ghost-bg)', borderColor: 'var(--ghost-fg)' }}
    >
      chaos: {action}
    </p>
  );
}
