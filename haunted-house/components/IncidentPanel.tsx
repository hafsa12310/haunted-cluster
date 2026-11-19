'use client';
import type { ReactElement } from 'react';
import { useDeadlineClock } from '../hooks/useDeadlineClock';
import type { ClusterState } from '../state/cluster-state';
import { selectIncidentRows } from '../state/selectors';
import { IncidentRow } from './IncidentRow';

export interface IncidentPanelProps {
  state: ClusterState;
  /** Overrides the clock (used by tests). */
  nowMs?: number;
}

/** Open and recent incidents. Open durations refresh every second while any incident is open. */
export function IncidentPanel({ state, nowMs }: IncidentPanelProps): ReactElement {
  const clockMs = useDeadlineClock([], { tick: state.openIncidents.length > 0 });
  const rows = selectIncidentRows(state, nowMs ?? clockMs);
  return (
    <section className="incident-panel" aria-label="Incidents" data-testid="incident-panel">
      <h2>Incidents</h2>
      {rows.length === 0 ? (
        <p className="incident-empty" data-testid="no-incidents">
          no incidents
        </p>
      ) : (
        <ul className="incident-list">
          {rows.map((row) => (
            <IncidentRow key={row.id} row={row} />
          ))}
        </ul>
      )}
    </section>
  );
}
