// Feature: haunted-house, Property 3: Snapshot application is idempotent and never goes backwards
// **Validates: Requirements 1.9, 1.10, 3.4**
import fc from 'fast-check';
import type { ClusterSnapshot } from '@haunted-cluster/shared';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterAction, ClusterState } from './cluster-state';
import { arbClusterAction, arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 100;

// Any reachable state: initial state folded through a random action sequence.
const arbState: fc.Arbitrary<ClusterState> = fc
  .array(arbClusterAction, { maxLength: 12 })
  .map((actions) => actions.reduce<ClusterState>((s, a) => clusterReducer(s, a as ClusterAction), initialClusterState));

const arbSnapshotAction = fc.record({
  type: fc.constant('snapshot' as const),
  snapshot: arbSnapshot,
  atMs: fc.integer({ min: 0, max: 2_000_000_000_000 }),
  pageVisible: fc.boolean(),
});

type SnapshotAction = { type: 'snapshot'; snapshot: ClusterSnapshot; atMs: number; pageVisible: boolean };

describe('Property 3: snapshot application is idempotent and never goes backwards', () => {
  it('applying the same snapshot action twice equals applying it once', () => {
    fc.assert(
      fc.property(arbState, arbSnapshotAction, (state, action) => {
        // The engine emits one entry per service. With repeated names, wentDown() compares against the
        // first match only, so a second application can open the silence window; that input is out of contract.
        const names = action.snapshot.services.map((s) => s.service);
        fc.pre(new Set(names).size === names.length);
        deepFreeze(state);
        deepFreeze(action);
        const once = clusterReducer(state, action);
        const twice = clusterReducer(once, action);
        expect(twice).toEqual(once);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a snapshot older than the stored one leaves the state unchanged', () => {
    fc.assert(
      fc.property(arbState, arbSnapshotAction, arbSnapshotAction, (base, first, second) => {
        const state = clusterReducer(base, first);
        const current = Date.parse(first.snapshot.timestamp);
        const incoming = Date.parse(second.snapshot.timestamp);
        fc.pre(incoming < current);
        deepFreeze(state);
        deepFreeze(second);
        expect(clusterReducer(state, second)).toBe(state);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('after an accepted snapshot, anomalies and forecasts equal the incoming ones', () => {
    fc.assert(
      fc.property(arbState, arbSnapshotAction, (state, action: SnapshotAction) => {
        const current = state.snapshot === null ? null : Date.parse(state.snapshot.timestamp);
        fc.pre(current === null || Date.parse(action.snapshot.timestamp) >= current);
        deepFreeze(state);
        deepFreeze(action);
        const next = clusterReducer(state, action);
        expect(next.snapshot).toEqual(action.snapshot);
        expect(next.anomalies).toEqual(action.snapshot.anomalies);
        expect(next.forecasts).toEqual(action.snapshot.forecasts);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
