// Feature: haunted-house, Property 5: Lost contact and blind snapshots make every Room unknown
// **Validates: Requirements 1.7, 2.8**
import fc from 'fast-check';
import { initialClusterState } from './cluster-state';
import type { ClusterState, ConnectionState } from './cluster-state';
import { selectRooms } from './selectors';
import { arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const arbNow = fc.integer({ min: 0, max: 2_000_000_000_000 });
const arbConnection = fc.constantFrom<ConnectionState>('connecting', 'connected', 'lost_contact');

function stateWith(connection: ConnectionState, snapshot: ClusterState['snapshot']): ClusterState {
  return { ...initialClusterState, connection, snapshot };
}

describe('selectRooms unknown statuses (Property 5)', () => {
  it('makes every Room unknown on lost_contact, regardless of the snapshot', () => {
    fc.assert(
      fc.property(arbSnapshot, arbNow, (snapshot, nowMs) => {
        const rooms = selectRooms(deepFreeze(stateWith('lost_contact', snapshot)), nowMs);
        for (const room of rooms) expect(room.status).toBe('unknown');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('makes every Room unknown when the snapshot is blind, in any connection state', () => {
    fc.assert(
      fc.property(arbSnapshot, arbConnection, arbNow, (snapshot, connection, nowMs) => {
        const blind = { ...snapshot, metricsAvailable: false };
        const rooms = selectRooms(deepFreeze(stateWith(connection, blind)), nowMs);
        for (const room of rooms) expect(room.status).toBe('unknown');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
