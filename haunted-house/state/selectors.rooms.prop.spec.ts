// Feature: haunted-house, Property 4: Rooms map one to one onto services, capped at eight
// **Validates: Requirements 2.1, 2.2, 2.12, 11.9, 11.10**
import fc from 'fast-check';
import type { ClusterSnapshot, ServiceHealth } from '@haunted-cluster/shared';
import { MAX_ROOMS } from '../lib/constants';
import { initialClusterState } from './cluster-state';
import type { ClusterState } from './cluster-state';
import { normalizeStatus, selectRooms } from './selectors';
import { arbService, arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const KNOWN = ['healthy', 'degraded', 'critical', 'down', 'unknown'];

/** Snapshot with 0 to 12 services, each with a distinct arbitrary name (names are not hardcoded). */
const arbDistinctSnapshot: fc.Arbitrary<ClusterSnapshot> = fc
  .tuple(
    arbSnapshot,
    fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), { maxLength: 12 }),
    fc.array(arbService, { minLength: 12, maxLength: 12 }),
  )
  .map(([snapshot, names, pool]) => ({
    ...snapshot,
    metricsAvailable: true,
    // Justified: ServiceName is a string alias at runtime; arbitrary names prove nothing is hardcoded.
    services: names.map((name, i) => ({ ...pool[i], service: name }) as ServiceHealth),
  }));

function connected(snapshot: ClusterSnapshot | null): ClusterState {
  return { ...initialClusterState, connection: 'connected', snapshot };
}

describe('selectRooms (Property 4)', () => {
  it('maps min(n, MAX_ROOMS) rooms in snapshot order with the snapshot names', () => {
    fc.assert(
      fc.property(arbDistinctSnapshot, fc.integer({ min: 0, max: 1_000_000 }), (snapshot, nowMs) => {
        const rooms = selectRooms(deepFreeze(connected(snapshot)), nowMs);
        const expected = snapshot.services.slice(0, MAX_ROOMS).map((s) => s.service);
        expect(rooms).toHaveLength(Math.min(snapshot.services.length, MAX_ROOMS));
        expect(rooms.map((r) => r.service)).toEqual(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('turns only an invalid status into unknown; other rooms keep their normalized status', () => {
    fc.assert(
      fc.property(
        arbDistinctSnapshot,
        fc.string({ maxLength: 12 }),
        fc.nat(),
        (snapshot, badStatus, pick) => {
          fc.pre(snapshot.services.length > 0);
          const index = pick % snapshot.services.length;
          const services = snapshot.services.map((s, i) =>
            // Justified: deliberately arbitrary status string.
            i === index ? ({ ...s, status: badStatus } as unknown as ServiceHealth) : s,
          );
          const rooms = selectRooms(connected({ ...snapshot, services }), 0);
          rooms.forEach((room, i) => {
            const raw = services[i].status;
            expect(room.status).toBe(normalizeStatus(raw));
            if (i === index && !KNOWN.includes(badStatus)) expect(room.status).toBe('unknown');
            if (i !== index) expect(room.status).toBe(normalizeStatus(snapshot.services[i].status));
          });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns an empty list when there is no snapshot', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), (nowMs) => {
        expect(selectRooms(connected(null), nowMs)).toEqual([]);
        expect(selectRooms(initialClusterState, nowMs)).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
