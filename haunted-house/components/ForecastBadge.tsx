import type { ReactElement } from 'react';
import type { CountdownView } from '../state/forecast-format';

export interface ForecastBadgeProps {
  countdown: CountdownView;
}

/** Countdown badge. The text always carries "~" and "est." so it reads as an estimate. */
export function ForecastBadge({ countdown }: ForecastBadgeProps): ReactElement {
  return (
    <p
      className="badge forecast-badge"
      aria-label={countdown.ariaLabel}
      style={{ color: 'var(--anomaly-memory)', borderColor: 'var(--anomaly-memory)' }}
    >
      {countdown.text}
    </p>
  );
}
