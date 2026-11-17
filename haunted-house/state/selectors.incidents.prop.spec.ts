// Feature: haunted-house, Property 12: Incident rows are ordered, worded and flagged correctly
// **Validates: Requirements 4.5, 4.7, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.17**
import fc from 'fast-check';
import type { Incident } from '@haunted-cluster/shared';
import { initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { DASH } from './format';
import { RESTART_CAVEAT, selectHighlightedServices, selectIncidentRows } from './selectors';
import type { IncidentRowView } from './selectors';
import { arbIncident, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const NOW_MS = Date.UTC(2030, 0, 1);

function stateWith(open: Incident[], recent: Incident[]): ClusterState {
  return deepFreeze({
    ...initialClusterState,
    connection: 'connected' as const,
    openIncidents: open,
    recentIncidents: recent,
  });
}

/** Everything a row shows, as one string. */
function rowText(row: IncidentRowView): string {
  return [
    row.rootLabel,
    row.kindsText,
    row.status,
    row.durationText,
    row.recurrenceText ?? '',
    row.similarText ?? '',
    row.chaosText ?? '',
    row.restartCaveat ?? '',
    ...row.affected.map((a) => a.text),
  ].join(' | ');
}

/** Incidents with unique ids and unique, distinct open times; recent ones resolve a fixed delay later. */
const arbIncidentLists = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) }), {
      minLength: 0,
      maxLength: 12,
    }),
    fc.array(arbIncident, { minLength: 12, maxLength: 12 }),
    fc.nat(12),
  )
  .map(([times, pool, split]) => {
    const all = times.map((t, i): Incident => {
      const base = pool[i];
      return {
        ...base,
        id: `${base.id}-${i}`,
        openedAt: new Date(t).toISOString(),
        resolvedAt: new Date(t + 5_000).toISOString(),
      };
    });
    const cut = Math.min(split, all.length);
    return { open: all.slice(0, cut), recent: all.slice(cut) };
  });

const byOpenedDesc = (a: Incident, b: Incident): number => Date.parse(b.openedAt) - Date.parse(a.openedAt);

describe('Property 12: Incident rows', () => {
  it('lists open incidents first, then recent ones, each newest first', () => {
    fc.assert(
      fc.property(arbIncidentLists, ({ open, recent }) => {
        const rows = selectIncidentRows(stateWith(open, recent), NOW_MS);
        const expected = [
          ...[...open].sort(byOpenedDesc).map((i) => i.id),
          ...[...recent].sort(byOpenedDesc).map((i) => i.id),
        ];
        expect(rows.map((r) => r.id)).toEqual(expected);
        expect(rows.map((r) => r.open)).toEqual([...open.map(() => true), ...recent.map(() => false)]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('words, flags and details every row from its incident', () => {
    fc.assert(
      fc.property(fc.array(arbIncident, { maxLength: 4 }), fc.array(arbIncident, { maxLength: 4 }), (open, recent) => {
        const openIds = open.map((i, n) => ({ ...i, id: `o${n}` }));
        const recentIds = recent.map((i, n) => ({ ...i, id: `r${n}` }));
        const rows = selectIncidentRows(stateWith(openIds, recentIds), NOW_MS);
        const all = [...openIds, ...recentIds];
        expect(rows).toHaveLength(all.length);

        for (const incident of all) {
          const row = rows.find((r) => r.id === incident.id);
          if (row === undefined) throw new Error(`missing row ${incident.id}`);
          const text = rowText(row);

          // Root is always a suspicion (4.12, 4.7).
          expect(row.rootLabel).toContain('suspected root');
          expect(row.rootLabel).toContain(incident.rootService);
          expect(text.toLowerCase()).not.toContain('root cause');

          // Affected services with kinds, incident kinds and status (4.7).
          expect(row.affected.map((a) => a.service)).toEqual(incident.affected.map((a) => a.service));
          incident.affected.forEach((a, idx) => {
            expect(row.affected[idx].kinds).toEqual(a.kinds);
            expect(row.affected[idx].text).toContain(a.service);
            for (const k of a.kinds) expect(row.affected[idx].text).toContain(k);
          });
          for (const k of incident.kinds) expect(row.kindsText).toContain(k);
          expect(row.status).toBe(incident.status);

          // Restart caveat iff `down` appears in kinds or affected kinds (4.13).
          const hasDown = incident.kinds.includes('down') || incident.affected.some((a) => a.kinds.includes('down'));
          expect(row.restartCaveat).toBe(hasDown ? RESTART_CAVEAT : null);
          expect(RESTART_CAVEAT).toBe('attribution may be wrong after a restart');

          // Resolved duration (4.9).
          if (!row.open) {
            const expected = incident.durationMs === null ? DASH : `${(incident.durationMs / 1000).toFixed(1)} s`;
            expect(row.durationText).toBe(expected);
          }

          // Recurrence (4.10).
          if (incident.recurrence === null) {
            expect(row.recurrenceText).toBeNull();
          } else {
            expect(row.recurrenceText).toContain(String(incident.recurrence.count));
            expect(row.recurrenceText).toContain(incident.recurrence.lastResolvedAt);
          }

          // Similar incident (4.11).
          if (incident.similar === null) {
            expect(row.similarText).toBeNull();
          } else {
            expect(row.similarText).toContain(incident.similar.fingerprint);
            expect(row.similarText).toContain(`${incident.similar.durationSeconds} s`);
            expect(row.similarText).toContain(`${Math.round(incident.similar.similarity * 100)}%`);
          }

          // Newest related chaos (4.14).
          if (incident.relatedChaos.length === 0) {
            expect(row.chaosText).toBeNull();
          } else {
            expect(row.chaosText).toContain(incident.relatedChaos[0].action);
            expect(row.chaosText).toContain(incident.relatedChaos[0].service);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('highlights exactly the suspected roots of the displayed incidents', () => {
    fc.assert(
      fc.property(fc.array(arbIncident, { maxLength: 5 }), fc.array(arbIncident, { maxLength: 5 }), (open, recent) => {
        const highlighted = selectHighlightedServices(stateWith(open, recent));
        const expected = new Set([...open, ...recent].map((i) => i.rootService));
        expect(new Set(highlighted)).toEqual(expected);
        expect(highlighted).toHaveLength(expected.size);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
