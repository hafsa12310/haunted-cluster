import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import type { NarrationPayload } from '@haunted-cluster/shared';
import type { EngineSocketLike } from '../lib/socket-client';
import { useClusterStore } from '../hooks/useClusterStore';

// Feature: ghost-narrator, Property 14: Duplicate narration ids are idempotent in the ghost list
// **Validates: Requirements 7.9**
// The dedup lives inside useClusterStore's dispatch (not a pure function), so this drives the
// real hook through a fake socket.

type Handler = (...args: unknown[]) => void;

class FakeSocket implements EngineSocketLike {
  private handlers = new Map<string, Set<Handler>>();
  on(event: string, handler: Handler): void {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
  }
  off(event: string, handler: Handler): void {
    this.handlers.get(event)?.delete(handler);
  }
  disconnect(): void {
    this.handlers.clear();
  }
  emit(event: string, ...args: unknown[]): void {
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }
}

const arbIso = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) })
  .map((ms) => new Date(ms).toISOString());

const arbNarration: fc.Arbitrary<NarrationPayload> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 30 }).map((s) => `narrator:${s}`),
  kind: fc.constantFrom('opened' as const, 'resolved' as const, 'forecast' as const),
  at: arbIso,
  severity: fc.constantFrom('info' as const, 'warning' as const, 'alarm' as const),
  text: fc.string({ minLength: 1, maxLength: 60 }),
  source: fc.constantFrom('ai' as const, 'fallback' as const),
  ref: fc.string({ minLength: 1, maxLength: 10 }),
}) as fc.Arbitrary<NarrationPayload>;

function setup() {
  const socket = new FakeSocket();
  const hook = renderHook(() =>
    useClusterStore({
      engineUrl: 'http://engine',
      socketFactory: () => socket,
      fetchImpl: (async () => new Response(null, { status: 503 })) as unknown as typeof fetch,
      now: () => 1000,
    }),
  );
  return { socket, ...hook };
}

describe('Property 14: duplicate narration ids are idempotent in the ghost list', () => {
  it('a repeated id, with any other fields, leaves the list unchanged', () => {
    // The hook's snapshot fetch logs a warning on the stubbed 503; keep the output quiet.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
    fc.assert(
      fc.property(
        arbNarration,
        arbNarration,
        fc.array(arbNarration, { maxLength: 3 }),
        (first, other, between) => {
          const { socket, result, unmount } = setup();
          act(() => socket.emit('narrator:message', first));
          const afterOnce = result.current.ghostMessages;

          // Messages with other ids may arrive between the two copies; the duplicate must
          // still not change the list.
          for (const m of between) {
            if (m.id !== first.id) act(() => socket.emit('narrator:message', m));
          }
          const beforeDuplicate = result.current.ghostMessages;
          act(() => socket.emit('narrator:message', { ...other, id: first.id }));
          const afterTwice = result.current.ghostMessages;
          unmount();

          expect(afterTwice).toEqual(beforeDuplicate);
          expect(afterOnce.filter((m) => m.id === first.id)).toHaveLength(1);
          expect(afterTwice.filter((m) => m.id === first.id)).toHaveLength(1);
          expect(afterTwice.find((m) => m.id === first.id)?.text).toBe(first.text);
        },
      ),
      { numRuns: 100 },
    );
    } finally {
      warn.mockRestore();
    }
  });
});
