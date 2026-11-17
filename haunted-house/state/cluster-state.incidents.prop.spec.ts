// Feature: haunted-house, Property 11: Incident lists stay consistent
// **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
import fc from 'fast-check';
import type { Incident } from '@haunted-cluster/shared';
import { RECENT_INCIDENTS_LIMIT } from '../lib/constants';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterAction, ClusterState } from './cluster-state';
import { arbClusterAction, arbIncident, deepFreeze } from './test-support';

const NUM_RUNS = 100;

// Small id pool so upserts and repeated resolves collide often.
const ID_POOL = ['a', 'b', 'c', 'd', 'e'];
const arbPooledIncident: fc.Arbitrary<Incident> = fc
  .tuple(arbIncident, fc.constantFrom(...ID_POOL))
  .map(([incident, id]) => ({ ...incident, id }));

// Contract: the engine's incident:list carries unique ids.
const arbUniqueList: fc.Arbitrary<Incident[]> = fc.uniqueArray(arbIncident, {
  maxLength: 6,
  selector: (i) => i.id,
});

const arbIncidentAction: fc.Arbitrary<ClusterAction> = fc.oneof(
  arbUniqueList.map((open): ClusterAction => ({ type: 'incident:list', open })),
  fc.record({
    type: fc.constantFrom('incident:opened' as const, 'incident:updated' as const, 'incident:resolved' as const),
    incident: arbPooledIncident,
  }),
);

const ids = (list: Incident[]): string[] => list.map((i) => i.id);
const isUnique = (list: string[]): boolean => new Set(list).size === list.length;

// Any reachable state: initial state folded through a random action sequence.
const arbState: fc.Arbitrary<ClusterState> = fc
  .array(arbIncidentAction, { maxLength: 15 })
  .map((actions) => actions.reduce<ClusterState>(clusterReducer, initialClusterState));

describe('Property 11: incident lists stay consistent', () => {
  it('incident:list replaces openIncidents exactly with the received list', () => {
    fc.assert(
      fc.property(arbState, arbUniqueList, (state, open) => {
        deepFreeze(state);
        deepFreeze(open);
        const next = clusterReducer(state, { type: 'incident:list', open });
        expect(next.openIncidents).toEqual(open);
        expect(next.recentIncidents).toEqual(state.recentIncidents);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:opened and incident:updated upsert by id without duplicates', () => {
    fc.assert(
      fc.property(
        arbState,
        arbPooledIncident,
        fc.constantFrom('incident:opened' as const, 'incident:updated' as const),
        (state, incident, type) => {
          deepFreeze(state);
          deepFreeze(incident);
          const next = clusterReducer(state, { type, incident });
          expect(isUnique(ids(next.openIncidents))).toBe(true);
          expect(next.openIncidents.filter((i) => i.id === incident.id)).toEqual([incident]);
          const had = state.openIncidents.some((i) => i.id === incident.id);
          expect(next.openIncidents).toHaveLength(state.openIncidents.length + (had ? 0 : 1));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:resolved removes from open, puts first in recent, caps recent, one entry per id', () => {
    fc.assert(
      fc.property(arbState, arbPooledIncident, (state, incident) => {
        deepFreeze(state);
        deepFreeze(incident);
        const once = clusterReducer(state, { type: 'incident:resolved', incident });
        expect(once.openIncidents.some((i) => i.id === incident.id)).toBe(false);
        expect(once.recentIncidents[0]).toEqual(incident);
        expect(once.recentIncidents.length).toBeLessThanOrEqual(RECENT_INCIDENTS_LIMIT);
        expect(isUnique(ids(once.recentIncidents))).toBe(true);

        const twice = clusterReducer(once, { type: 'incident:resolved', incident });
        expect(twice.recentIncidents.filter((i) => i.id === incident.id)).toHaveLength(1);
        expect(twice.recentIncidents).toEqual(once.recentIncidents);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('keeps ids unique and recent bounded over arbitrary action sequences, without mutating input', () => {
    const arbAnyAction = fc.oneof(arbIncidentAction, arbClusterAction as fc.Arbitrary<ClusterAction>);
    fc.assert(
      fc.property(fc.array(arbAnyAction, { maxLength: 25 }), (actions) => {
        let state = deepFreeze(initialClusterState);
        for (const action of actions) {
          // Generic actions may carry non-unique incident:list payloads; only the unique-id contract is in scope.
          if (action.type === 'incident:list' && !isUnique(ids(action.open))) continue;
          deepFreeze(action);
          state = deepFreeze(clusterReducer(state, action));
          expect(isUnique(ids(state.openIncidents))).toBe(true);
          expect(isUnique(ids(state.recentIncidents))).toBe(true);
          expect(state.recentIncidents.length).toBeLessThanOrEqual(RECENT_INCIDENTS_LIMIT);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
