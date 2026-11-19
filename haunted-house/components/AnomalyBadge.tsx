import type { ReactElement } from 'react';
import type { AnomalyView } from '../state/selectors';

export interface AnomalyBadgeProps {
  anomaly: AnomalyView;
}

const SIGNAL_TOKEN: Record<AnomalyView['signal'], string> = {
  latencyP95Ms: 'var(--anomaly-latency)',
  errorRatio: 'var(--anomaly-errors)',
  rssMb: 'var(--anomaly-memory)',
};

/** Text badge for one confirmed anomaly: signal, value and method, never colour alone. */
export function AnomalyBadge({ anomaly }: AnomalyBadgeProps): ReactElement {
  const color = SIGNAL_TOKEN[anomaly.signal];
  return (
    <li
      className="badge anomaly-badge"
      data-signal={anomaly.signal}
      aria-label={anomaly.ariaLabel}
      style={{ color, borderColor: color }}
    >
      {anomaly.label}
    </li>
  );
}
