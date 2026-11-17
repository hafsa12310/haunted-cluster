// Feature: haunted-house, Property 18: Incomplete events produce no message
// Validates: Requirements 5.15
import fc from 'fast-check';
import type { ForecastClearedPayload, Incident } from '@haunted-cluster/shared';
import { buildGhostMessage, ghostReducer, type GhostMessage, type GhostSourceEvent } from './ghost-messages';
import { arbAnomaly, arbForecast, arbIncident, deepFreeze } from './test-support';

const NUM_RUNS = 200;
const AT = '2026-01-01T00:00:00.000Z';

const arbIso: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) })
  .map((ms) => new Date(ms).toISOString());

/** Incident with every field the builders need present and valid. */
const arbCompleteIncident: fc.Arbitrary<Incident> = fc
  .tuple(arbIncident, fc.integer({ min: 0, max: 3_600_000 }))
  .map(([i, durationMs]) => ({
    ...i,
    kinds: i.kinds.length > 0 ? i.kinds : ['latency' as const],
    affected: i.affected.length > 0 ? i.affected : [{ service: i.rootService, kinds: ['latency' as const] }],
    durationMs,
  }));

const arbCleared: fc.Arbitrary<ForecastClearedPayload> = fc.record({
  service: fc.constantFrom('gateway', 'orders', 'payments'),
  reason: fc.constantFrom('stopped-rising', 'memory-dropped'),
}) as unknown as fc.Arbitrary<ForecastClearedPayload>;

const arbChaos = arbIncident
  .filter((i) => i.relatedChaos.length > 0)
  .map((i) => i.relatedChaos[0]);

/** Complete events of all six types. */
const arbCompleteEvent: fc.Arbitrary<GhostSourceEvent> = fc.oneof(
  arbCompleteIncident.map((incident): GhostSourceEvent => ({ type: 'incident:opened', incident })),
  arbCompleteIncident.map((incident): GhostSourceEvent => ({ type: 'incident:resolved', incident })),
  arbForecast
    .map((f) => ({ ...f, timeToLimitSeconds: f.timeToLimitSeconds ?? 30 }))
    .map((forecast): GhostSourceEvent => ({ type: 'forecast:warning', forecast })),
  arbCleared.map((payload): GhostSourceEvent => ({ type: 'forecast:cleared', payload })),
  arbAnomaly.map((reading): GhostSourceEvent => ({ type: 'anomaly:detected', reading })),
  arbChaos.map((event): GhostSourceEvent => ({ type: 'chaos:triggered', event })),
);

type Corruption = 'delete' | 'undefined' | 'nan' | 'infinity' | 'neg-infinity' | 'empty-string';

interface Target {
  /** Path from the event root to the required field. */
  path: string[];
  numeric: boolean;
}

/** Required fields per event type (what the builders actually read). */
const TARGETS: Record<GhostSourceEvent['type'], Target[]> = {
  'incident:opened': [
    { path: ['incident', 'id'], numeric: false },
    { path: ['incident', 'rootService'], numeric: false },
    { path: ['incident', 'kinds'], numeric: false },
    { path: ['incident', 'affected'], numeric: false },
    { path: ['incident'], numeric: false },
  ],
  'incident:resolved': [
    { path: ['incident', 'id'], numeric: false },
    { path: ['incident', 'rootService'], numeric: false },
    { path: ['incident', 'durationMs'], numeric: true },
    { path: ['incident'], numeric: false },
  ],
  'forecast:warning': [
    { path: ['forecast', 'service'], numeric: false },
    { path: ['forecast', 'timeToLimitSeconds'], numeric: true },
    { path: ['forecast'], numeric: false },
  ],
  'forecast:cleared': [
    { path: ['payload', 'service'], numeric: false },
    { path: ['payload', 'reason'], numeric: false },
    { path: ['payload'], numeric: false },
  ],
  'anomaly:detected': [
    { path: ['reading', 'service'], numeric: false },
    { path: ['reading', 'signal'], numeric: false },
    { path: ['reading', 'value'], numeric: true },
    { path: ['reading'], numeric: false },
  ],
  'chaos:triggered': [
    { path: ['event', 'id'], numeric: false },
    { path: ['event', 'service'], numeric: false },
    { path: ['event', 'action'], numeric: false },
    { path: ['event'], numeric: false },
  ],
};

/** Returns a copy of the event with one required field removed or corrupted. */
function corrupt(event: GhostSourceEvent, target: Target, how: Corruption): GhostSourceEvent {
  // Generated events are JSON-safe, and the jest environment has no structuredClone.
  const copy = JSON.parse(JSON.stringify(event)) as Record<string, unknown>;
  let parent = copy;
  for (const key of target.path.slice(0, -1)) parent = parent[key] as Record<string, unknown>;
  const last = target.path[target.path.length - 1];
  switch (how) {
    case 'delete':
      delete parent[last];
      break;
    case 'undefined':
      parent[last] = undefined;
      break;
    case 'nan':
      parent[last] = NaN;
      break;
    case 'infinity':
      parent[last] = Infinity;
      break;
    case 'neg-infinity':
      parent[last] = -Infinity;
      break;
    case 'empty-string':
      parent[last] = '';
      break;
  }
  return copy as unknown as GhostSourceEvent;
}

const CORRUPTIONS_ANY: Corruption[] = ['delete', 'undefined'];
const CORRUPTIONS_NUMERIC: Corruption[] = ['delete', 'undefined', 'nan', 'infinity', 'neg-infinity'];
const CORRUPTIONS_TEXT: Corruption[] = ['delete', 'undefined', 'empty-string'];

/** A complete event paired with a corrupted copy of it. */
const arbBroken: fc.Arbitrary<GhostSourceEvent> = arbCompleteEvent.chain((event) =>
  fc.constantFrom(...TARGETS[event.type]).chain((target) => {
    const options = target.numeric ? CORRUPTIONS_NUMERIC : target.path.length === 1 ? CORRUPTIONS_ANY : CORRUPTIONS_TEXT;
    return fc.constantFrom(...options).map((how) => corrupt(event, target, how));
  }),
);

/** Incident:opened with a similar match whose similarity is not finite. */
const arbBadSimilarity: fc.Arbitrary<GhostSourceEvent> = fc
  .tuple(arbCompleteIncident, fc.constantFrom(NaN, Infinity, -Infinity))
  .map(([incident, similarity]): GhostSourceEvent => ({
    type: 'incident:opened',
    incident: {
      ...incident,
      similar: { id: 'x', fingerprint: 'f', resolvedAt: AT, durationSeconds: 1, similarity },
    },
  }));

const arbMessage: fc.Arbitrary<GhostMessage> = fc.record({
  id: fc.uuid(),
  at: arbIso,
  severity: fc.constantFrom('info' as const, 'warning' as const, 'alarm' as const),
  source: fc.constantFrom('incident:opened' as const, 'narrator' as const),
  text: fc.string({ minLength: 1, maxLength: 20 }),
});

describe('Property 18: Incomplete events produce no message', () => {
  it('complete generated events do produce a message (the corruption is what removes it)', () => {
    fc.assert(
      fc.property(arbCompleteEvent, (event) => {
        expect(buildGhostMessage(event, AT)).not.toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns null when a required field is missing or non-finite', () => {
    fc.assert(
      fc.property(fc.oneof(arbBroken, arbBadSimilarity), (event) => {
        expect(buildGhostMessage(deepFreeze(event), AT)).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('leaves the list unchanged when no message is produced, and later complete events still work', () => {
    fc.assert(
      fc.property(
        fc.array(arbMessage, { maxLength: 10 }),
        arbBroken,
        arbCompleteEvent,
        (list, broken, complete) => {
          const before = JSON.parse(JSON.stringify(list)) as GhostMessage[];
          const none = buildGhostMessage(broken, AT);
          expect(none).toBeNull();
          // Mirrors the hook: the reducer is only called with a non-null message.
          const afterBroken = none === null ? list : ghostReducer(list, none);
          expect(afterBroken).toEqual(before);

          const message = buildGhostMessage(complete, AT);
          expect(message).not.toBeNull();
          const afterComplete = ghostReducer(afterBroken, message as GhostMessage);
          expect(afterComplete[0]).toEqual(message);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
