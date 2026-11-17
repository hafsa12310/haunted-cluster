// Feature: haunted-house, Property 8: Anomaly effects follow the engine's confirmed set
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.12**
import fc from 'fast-check';
import type { AnomalyReading, ClusterSnapshot } from '@haunted-cluster/shared';
import { clusterReducer, initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { formatSignalValue } from './format';
import { selectRooms } from './selectors';
import { arbAnomaly, arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const NOW_MS = 1_000;

const keyOf = (a: { service: string; signal: string }): string => `${a.service}|${a.signal}`;

/** The engine guarantees one reading per (service, signal); keep the first of each key. */
function uniqueReadings(readings: AnomalyReading[]): AnomalyReading[] {
  const seen = new Set<string>();
  return readings.filter((r) => {
    const k = keyOf(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Snapshot with distinct service names, so each reading maps to exactly one room. */
const arbSnapshotUnique: fc.Arbitrary<ClusterSnapshot> = arbSnapshot.map((s) => {
  const names = new Set<string>();
  const services = s.services.filter((svc) => {
    if (names.has(svc.service)) return false;
    names.add(svc.service);
    return true;
  });
  return { ...s, services, anomalies: uniqueReadings(s.anomalies), metricsAvailable: true };
});

function withSnapshot(state: ClusterState, snapshot: ClusterSnapshot): ClusterState {
  return clusterReducer(state, { type: 'snapshot', snapshot, atMs: NOW_MS, pageVisible: true });
}

const connected = (state: ClusterState): ClusterState => ({ ...state, connection: 'connected' });

describe('anomaly views (Property 8)', () => {
  it('snapshot anomalies replace the set; each room shows one view per reading with label and alt text', () => {
    fc.assert(
      fc.property(
        fc.array(arbAnomaly, { maxLength: 5 }),
        arbSnapshotUnique,
        (prior, snapshot) => {
          // Prior anomalies arrive as events (no snapshot yet), so the snapshot is never stale.
          let before = initialClusterState;
          for (const reading of prior) before = clusterReducer(before, { type: 'anomaly:detected', reading });
          const after = withSnapshot(before, deepFreeze(snapshot));
          expect(after.anomalies).toEqual(snapshot.anomalies);

          const rooms = selectRooms(deepFreeze(connected(after)), NOW_MS);
          for (const room of rooms) {
            const expected = snapshot.anomalies.filter((a) => a.service === room.service);
            expect(room.anomalies).toHaveLength(expected.length);
            expected.forEach((reading, i) => {
              const view = room.anomalies[i];
              const value = formatSignalValue(reading.signal, reading.value);
              expect(view.signal).toBe(reading.signal);
              expect(view.label).toContain(reading.signal);
              expect(view.label).toContain(value);
              expect(view.label).toContain(reading.method);
              expect(view.ariaLabel.trim().length).toBeGreaterThan(0);
              expect(view.ariaLabel).toContain(room.service);
              expect(view.ariaLabel).toContain(reading.signal);
              expect(view.ariaLabel).toContain(value);
            });
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('detected then cleared for one (service, signal) leaves every other reading unchanged', () => {
    fc.assert(
      fc.property(arbSnapshotUnique, arbAnomaly, (snapshot, reading) => {
        const base = withSnapshot(initialClusterState, snapshot);
        const detected = clusterReducer(deepFreeze(base), { type: 'anomaly:detected', reading });

        // Upsert: exactly one reading for the key, equal to the new one (3.2).
        const forKey = detected.anomalies.filter((a) => keyOf(a) === keyOf(reading));
        expect(forKey).toEqual([reading]);

        const cleared = clusterReducer(deepFreeze(detected), {
          type: 'anomaly:cleared',
          service: reading.service,
          signal: reading.signal,
        });
        const others = base.anomalies.filter((a) => keyOf(a) !== keyOf(reading));
        expect(cleared.anomalies).toEqual(others);
        expect(cleared.anomalies.some((a) => keyOf(a) === keyOf(reading))).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a detected event appears on its room before any further snapshot', () => {
    fc.assert(
      fc.property(arbSnapshotUnique, arbAnomaly, (snapshot, reading) => {
        const base = withSnapshot(initialClusterState, snapshot);
        const after = clusterReducer(base, { type: 'anomaly:detected', reading });
        const room = selectRooms(connected(after), NOW_MS).find((r) => r.service === reading.service);
        if (room === undefined) return; // the service has no room in this snapshot
        const matching = room.anomalies.filter((v) => v.signal === reading.signal);
        expect(matching).toHaveLength(1);
        expect(matching[0].label).toContain(reading.method);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
