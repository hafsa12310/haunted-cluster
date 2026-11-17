// Feature: haunted-house, Property 14: Ghost list is bounded and newest first
// Validates: Requirements 5.1, 5.2
import fc from 'fast-check';
import { GHOST_MESSAGE_LIMIT } from '../lib/constants';
import { buildGhostMessage, ghostReducer, type GhostMessage } from './ghost-messages';

const NUM_RUNS = 200;

const messageArb: fc.Arbitrary<GhostMessage> = fc
  .record({
    n: fc.integer({ min: 0, max: 120 }),
    severity: fc.constantFrom<GhostMessage['severity']>('info', 'warning', 'alarm'),
    text: fc.string({ minLength: 1, maxLength: 20 }),
  })
  .map(({ n, severity, text }) => ({
    id: `chaos:triggered:c${n}:t`,
    at: new Date(1_700_000_000_000 + n).toISOString(),
    severity,
    source: 'chaos:triggered' as const,
    text,
  }));

/** A sequence with all-distinct ids. */
const distinctSeqArb = (min: number, max: number): fc.Arbitrary<GhostMessage[]> =>
  fc.uniqueArray(messageArb, { selector: (m) => m.id, minLength: min, maxLength: max });

function reduceAll(seq: GhostMessage[]): GhostMessage[] {
  return seq.reduce<GhostMessage[]>((list, m) => ghostReducer(list, m), []);
}

describe('Property 14: Ghost list is bounded and newest first', () => {
  it('stays bounded, has unique ids and puts the newest message first', () => {
    fc.assert(
      fc.property(fc.array(messageArb, { maxLength: 150 }), (seq) => {
        let list: GhostMessage[] = [];
        for (const m of seq) {
          list = ghostReducer(list, m);
          expect(list.length).toBeLessThanOrEqual(GHOST_MESSAGE_LIMIT);
          expect(list[0]).toEqual(m);
          expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('with distinct ids, keeps the newest GHOST_MESSAGE_LIMIT in reverse arrival order', () => {
    fc.assert(
      fc.property(distinctSeqArb(0, 120), (seq) => {
        const list = reduceAll(seq);
        const expected = [...seq].reverse().slice(0, GHOST_MESSAGE_LIMIT);
        expect(list).toEqual(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('keeps exactly 50 after the 51st message and drops the oldest', () => {
    fc.assert(
      fc.property(
        distinctSeqArb(GHOST_MESSAGE_LIMIT + 1, GHOST_MESSAGE_LIMIT + 1),
        (seq) => {
          const full = reduceAll(seq.slice(0, GHOST_MESSAGE_LIMIT));
          expect(full).toHaveLength(GHOST_MESSAGE_LIMIT);
          const next = ghostReducer(full, seq[GHOST_MESSAGE_LIMIT]);
          expect(next).toHaveLength(GHOST_MESSAGE_LIMIT);
          expect(next[0]).toEqual(seq[GHOST_MESSAGE_LIMIT]);
          expect(next.map((m) => m.id)).not.toContain(seq[0].id);
          expect(next.slice(1)).toEqual(full.slice(0, GHOST_MESSAGE_LIMIT - 1));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('does not mutate the input list', () => {
    fc.assert(
      fc.property(distinctSeqArb(0, 60), messageArb, (seq, extra) => {
        const list = reduceAll(seq);
        const snapshot = JSON.stringify(list);
        ghostReducer(list, extra);
        expect(JSON.stringify(list)).toBe(snapshot);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('works with messages built by buildGhostMessage', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 500 }), { minLength: 1, maxLength: 80 }),
        (ids) => {
          const built: GhostMessage[] = [];
          for (const n of ids) {
            const m = buildGhostMessage(
              {
                type: 'chaos:triggered',
                event: { id: `e${n}`, service: 'payments', action: 'latency' },
              } as never, // minimal ChaosEvent; only id, service and action are read
              new Date(1_700_000_000_000 + n).toISOString(),
            );
            expect(m).not.toBeNull();
            built.push(m as GhostMessage);
          }
          const list = reduceAll(built);
          expect(list).toEqual([...built].reverse().slice(0, GHOST_MESSAGE_LIMIT));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
