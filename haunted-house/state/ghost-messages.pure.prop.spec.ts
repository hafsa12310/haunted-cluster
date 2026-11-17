// Feature: haunted-house, Property 17: Ghost builder is deterministic and pure
// Validates: Requirements 5.11
import fc from 'fast-check';
import type { ForecastClearedPayload } from '@haunted-cluster/shared';
import { buildGhostMessage, type GhostSourceEvent } from './ghost-messages';
import { arbAnomaly, arbForecast, arbIncident, deepFreeze } from './test-support';

const NUM_RUNS = 200;

const arbIso: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) })
  .map((ms) => new Date(ms).toISOString());

const arbCleared: fc.Arbitrary<ForecastClearedPayload> = fc.record({
  service: fc.constantFrom('gateway', 'orders', 'payments'),
  reason: fc.constantFrom('stopped-rising', 'memory-dropped'),
}) as unknown as fc.Arbitrary<ForecastClearedPayload>;

/** Events of all six types. Chaos events come from generated incidents, with a fallback when none exist. */
const arbEvent: fc.Arbitrary<GhostSourceEvent> = fc.oneof(
  arbIncident.map((incident): GhostSourceEvent => ({ type: 'incident:opened', incident })),
  arbIncident.map((incident): GhostSourceEvent => ({ type: 'incident:resolved', incident })),
  arbForecast.map((forecast): GhostSourceEvent => ({ type: 'forecast:warning', forecast })),
  arbCleared.map((payload): GhostSourceEvent => ({ type: 'forecast:cleared', payload })),
  arbAnomaly.map((reading): GhostSourceEvent => ({ type: 'anomaly:detected', reading })),
  arbIncident
    .filter((i) => i.relatedChaos.length > 0)
    .map((i): GhostSourceEvent => ({ type: 'chaos:triggered', event: i.relatedChaos[0] })),
);

describe('Property 17: Ghost builder is deterministic and pure', () => {
  it('returns deeply equal output for the same event and timestamp', () => {
    fc.assert(
      fc.property(arbEvent, arbIso, (event, at) => {
        expect(buildGhostMessage(event, at)).toEqual(buildGhostMessage(event, at));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('does not mutate its input (a deep-frozen event causes no error)', () => {
    fc.assert(
      fc.property(arbEvent, arbIso, (event, at) => {
        const expected = buildGhostMessage(event, at);
        const before = JSON.stringify(event);
        const frozen = deepFreeze(event);
        expect(() => buildGhostMessage(frozen, at)).not.toThrow();
        expect(buildGhostMessage(frozen, at)).toEqual(expected);
        expect(JSON.stringify(frozen)).toBe(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
