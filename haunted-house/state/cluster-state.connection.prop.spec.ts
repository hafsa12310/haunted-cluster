// Feature: haunted-house, Property 1: Connection loss and reconnect transitions
// **Validates: Requirements 1.4, 1.5, 1.6, 3.11, 4.15**
import fc from 'fast-check';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterAction, ClusterState } from './cluster-state';
import { arbClusterAction, deepFreeze } from './test-support';

const NUM_RUNS = 100;
const arbAtMs = fc.integer({ min: 0, max: 2_000_000_000_000 });

/** Reaches an arbitrary reachable state by folding generated actions over the initial state. */
const arbState: fc.Arbitrary<ClusterState> = fc
  .array(arbClusterAction, { maxLength: 25 })
  .map((actions) =>
    actions.reduce<ClusterState>(
      (s, a) => clusterReducer(s, a as ClusterAction),
      initialClusterState,
    ),
  );

const arbFailure = fc.record({
  type: fc.constant('connection' as const),
  event: fc.constantFrom('connect_error' as const, 'disconnect' as const),
  atMs: arbAtMs,
});
const arbConnect = fc.record({
  type: fc.constant('connection' as const),
  event: fc.constant('connect' as const),
  atMs: arbAtMs,
});

describe('Property 1: Connection loss and reconnect transitions', () => {
  it('connect sets connected, clears lostContactAtMs and resets derived state but keeps recentIncidents', () => {
    fc.assert(
      fc.property(arbState, arbConnect, (state, action) => {
        deepFreeze(state);
        deepFreeze(action);
        const next = clusterReducer(state, action);
        expect(next.connection).toBe('connected');
        expect(next.lostContactAtMs).toBeNull();
        expect(next.snapshot).toBeNull();
        expect(next.anomalies).toEqual([]);
        expect(next.forecasts).toEqual([]);
        expect(next.chaosMarks).toEqual({});
        expect(next.openIncidents).toEqual([]);
        expect(next.silenceUntilMs).toBeNull();
        expect(next.recentIncidents).toEqual(state.recentIncidents);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('connect_error/disconnect lose contact, clear anomalies and forecasts, keep incidents', () => {
    fc.assert(
      fc.property(arbState, arbFailure, (state, action) => {
        deepFreeze(state);
        deepFreeze(action);
        const next = clusterReducer(state, action);
        expect(next.connection).toBe('lost_contact');
        expect(next.anomalies).toEqual([]);
        expect(next.forecasts).toEqual([]);
        expect(next.openIncidents).toEqual(state.openIncidents);
        expect(next.recentIncidents).toEqual(state.recentIncidents);
        expect(next.snapshot).toEqual(state.snapshot);
        expect(next.lostContactAtMs).toBe(state.lostContactAtMs ?? action.atMs);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('lostContactAtMs is set once and not overwritten by repeated failures', () => {
    fc.assert(
      fc.property(arbState, fc.array(arbFailure, { minLength: 2, maxLength: 6 }), (state, failures) => {
        deepFreeze(state);
        const afterFirst = clusterReducer(state, failures[0]);
        const expected = afterFirst.lostContactAtMs;
        expect(expected).not.toBeNull();
        const last = failures.slice(1).reduce((s, f) => clusterReducer(s, f), afterFirst);
        expect(last.lostContactAtMs).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('connection never returns to connecting after a failure', () => {
    fc.assert(
      fc.property(arbState, arbFailure, fc.array(arbClusterAction, { maxLength: 25 }), (state, failure, rest) => {
        let current = clusterReducer(state, failure);
        for (const action of rest) {
          current = clusterReducer(current, action as ClusterAction);
          expect(current.connection).not.toBe('connecting');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a failure followed by a reconnect yields a fresh connected state keeping recentIncidents', () => {
    fc.assert(
      fc.property(arbState, arbFailure, arbConnect, (state, failure, connect) => {
        deepFreeze(state);
        const lost = clusterReducer(state, failure);
        const back = clusterReducer(lost, connect);
        expect(back).toEqual({
          ...initialClusterState,
          connection: 'connected',
          recentIncidents: state.recentIncidents,
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
