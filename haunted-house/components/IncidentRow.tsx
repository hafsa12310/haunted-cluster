import type { ReactElement } from 'react';
import type { IncidentRowView } from '../state/selectors';

export interface IncidentRowProps {
  row: IncidentRowView;
}

/** One incident. The root is always worded as a suspicion, never as a fact. */
export function IncidentRow({ row }: IncidentRowProps): ReactElement {
  return (
    <li
      className="incident-row"
      data-testid="incident-row"
      data-open={row.open ? 'true' : 'false'}
      data-stale={row.stale ? 'true' : 'false'}
      style={{ borderBottom: '1px solid var(--border)', padding: '0.5rem 0' }}
    >
      <p className="incident-root">
        <strong>{row.rootLabel}</strong>
      </p>
      <p className="incident-status">
        status: {row.status}
        {row.stale && <span className="incident-stale"> (possibly out of date)</span>}
      </p>
      <p className="incident-duration">duration: {row.durationText}</p>
      <p className="incident-kinds">kinds: {row.kindsText}</p>
      <ul className="incident-affected" aria-label="affected services">
        {row.affected.map((a) => (
          <li key={a.service}>{a.text}</li>
        ))}
      </ul>
      {row.recurrenceText !== null && <p className="incident-recurrence">{row.recurrenceText}</p>}
      {row.similarText !== null && <p className="incident-similar">{row.similarText}</p>}
      {row.chaosText !== null && <p className="incident-chaos">{row.chaosText}</p>}
      {row.restartCaveat !== null && <p className="incident-caveat">{row.restartCaveat}</p>}
    </li>
  );
}
