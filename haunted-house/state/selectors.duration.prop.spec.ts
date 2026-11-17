// Feature: haunted-house, Property 13: Open durations freeze at lost contact
// **Validates: Requirements 4.8, 4.15**
import fc from 'fast-check';
import type { Incident } from '@haunted-cluster/shared';
import { initialClusterState } from './cluster-state';
import type { ClusterState, ConnectionState } from './cluster-state';
import { formatDurationMs } from './format';
import { selectIncidentRows } from './selectors';
import { arbIncident, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const MIN_MS = Date.UTC(2020, 0, 1);
const MAX_MS = Date.UTC(2030, 0, 1);

function stateWith(
  incident: Incident,
  connection: ConnectionState,
  lostContactAtMs: number | null,
): ClusterState {
  return deepFreeze({
    ...initialClusterState,
    connection,
    lostContactAtMs,
    openIncidents: [incident],
    recentIncidents: [],
  });
}

const arbTimes = fc.record({
  openedMs: fc.integer({ min: MIN_MS, max: MAX_MS }),
  nowMs: fc.integer({ min: MIN_MS, max: MAX_MS + 10_000_000 }),
  // Fraction of the way from the start of the range to `now` at which contact was lost.
  lostFraction: fc.double({ min: 0, max: 1, noNaN: true }),
});

function openIncident(base: Incident, openedMs: number): Incident {
  return { ...base, openedAt: new Date(openedMs).toISOString() };
}

describe('Property 13: Open durations freeze at lost contact', () => {
  it('shows max(0, min(now, lostContactAtMs ?? now) - openedAt) while contact is lost', () => {
    fc.assert(
      fc.property(
        arbIncident,
        arbTimes,
        fc.boolean(),
        (base, { openedMs, nowMs, lostFraction }, hasLostAt) => {
          // Contact is lost in the past, so lostContactAtMs <= now.
          const lostAt = hasLostAt ? Math.floor(MIN_MS + (nowMs - MIN_MS) * lostFraction) : null;
          const incident = openIncident(base, openedMs);
          const [row] = selectIncidentRows(stateWith(incident, 'lost_contact', lostAt), nowMs);
          const end = Math.min(nowMs, lostAt ?? nowMs);
          expect(row.open).toBe(true);
          expect(row.durationText).toBe(formatDurationMs(Math.max(0, end - openedMs)));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('does not change with later `now` values once contact is lost', () => {
    fc.assert(
      fc.property(
        arbIncident,
        arbTimes,
        fc.integer({ min: 0, max: 10_000_000 }),
        (base, { openedMs, nowMs }, laterBy) => {
          const incident = openIncident(base, openedMs);
          const state = stateWith(incident, 'lost_contact', nowMs);
          const at = selectIncidentRows(state, nowMs)[0].durationText;
          const later = selectIncidentRows(state, nowMs + laterBy)[0].durationText;
          expect(later).toBe(at);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('keeps counting with `now` while connected, ignoring lostContactAtMs', () => {
    fc.assert(
      fc.property(arbIncident, arbTimes, (base, { openedMs, nowMs }) => {
        const incident = openIncident(base, openedMs);
        const [row] = selectIncidentRows(stateWith(incident, 'connected', null), nowMs);
        expect(row.durationText).toBe(formatDurationMs(Math.max(0, nowMs - openedMs)));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
