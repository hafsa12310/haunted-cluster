import fc from 'fast-check';
import { createEngineConnection } from '../lib/socket-client';
import type { EngineSocketLike } from '../lib/socket-client';
import type { ClusterAction } from './cluster-state';
import { parseNarration } from './validate';

// Feature: ghost-narrator, Property 13: Invalid narration payloads are always ignored by the frontend
// **Validates: Requirements 7.8**

const NUM_RUNS = 100;

const arbValidAt = fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).map((d) => d.toISOString());

const arbBase = fc.record({
  id: fc.string({ minLength: 1, maxLength: 30 }),
  ref: fc.string({ minLength: 1, maxLength: 30 }),
  kind: fc.constantFrom('opened', 'resolved', 'forecast'),
  source: fc.constantFrom('ai', 'fallback'),
  text: fc.string({ minLength: 1, maxLength: 600 }),
  severity: fc.constantFrom('info', 'warning', 'alarm'),
  at: arbValidAt,
});

const arbBadText = fc.oneof(
  fc.constant(''),
  fc.integer({ min: 601, max: 1500 }).map((n) => 'x'.repeat(n)),
);
const arbBadSeverity = fc.string().filter((s) => !['info', 'warning', 'alarm'].includes(s));
const arbBadAt = fc.oneof(
  fc.string().filter((s) => Number.isNaN(Date.parse(s))),
  fc.constantFrom('not-a-date', '', 'yesterday-ish'),
  fc.oneof(fc.integer(), fc.constant(null), fc.constant(undefined), fc.boolean(), fc.constant({}), fc.constant([])),
);

type Field = 'text' | 'severity' | 'at';

/** A payload where a non-empty subset of text/severity/at is invalid. */
const arbInvalidPayload: fc.Arbitrary<Record<string, unknown>> = fc
  .tuple(
    arbBase,
    fc.record({ text: fc.boolean(), severity: fc.boolean(), at: fc.boolean() }),
    arbBadText,
    arbBadSeverity,
    arbBadAt,
    fc.constantFrom<Field>('text', 'severity', 'at'),
  )
  .map(([base, flags, badText, badSeverity, badAt, forced]) => {
    const out: Record<string, unknown> = { ...base };
    if (flags.text || forced === 'text') out.text = badText;
    if (flags.severity || forced === 'severity') out.severity = badSeverity;
    if (flags.at || forced === 'at') out.at = badAt;
    return out;
  });

function fakeSocket(): { socket: EngineSocketLike; emit: (event: string, payload: unknown) => void } {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket: EngineSocketLike = {
    on: (event, handler) => {
      handlers.set(event, handler);
    },
    off: (event) => {
      handlers.delete(event);
    },
    disconnect: () => undefined,
  };
  return { socket, emit: (event, payload) => handlers.get(event)?.(payload) };
}

describe('Property 13: invalid narration payloads are always ignored by the frontend', () => {
  it('parseNarration returns null for any payload with an invalid text, severity or at', () => {
    fc.assert(
      fc.property(arbInvalidPayload, (payload) => {
        expect(parseNarration(payload)).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a narrator:message with an invalid payload dispatches nothing and throws nothing', () => {
    fc.assert(
      fc.property(arbInvalidPayload, (payload) => {
        const { socket, emit } = fakeSocket();
        const actions: ClusterAction[] = [];
        const onInvalid = jest.fn();
        const stop = createEngineConnection('http://engine', () => socket, {
          dispatch: (a) => actions.push(a),
          onInvalid,
        });
        expect(() => emit('narrator:message', payload)).not.toThrow();
        expect(actions).toEqual([]);
        stop();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
