// Feature: haunted-house, Property 16: Every number in a ghost message comes from its event
// Validates: Requirements 5.10
import fc from 'fast-check';
import type { Incident } from '@haunted-cluster/shared';
import { buildGhostMessage } from './ghost-messages';
import { formatSignalValue } from './format';
import { roundCountdown } from './forecast-format';
import { arbAnomaly, arbForecast, arbIncident } from './test-support';

const NUM_RUNS = 200;
const AT = '2024-01-01T00:00:00.000Z';
const NUMBER_TOKEN = /\d+(?:\.\d+)?/g;

/** Every unsigned number token in the text, as a number. */
function numbersIn(text: string): number[] {
  return (text.match(NUMBER_TOKEN) ?? []).map(Number);
}

/** Unsigned values of the number tokens in a derived value's text form. */
function allowedFrom(...derived: Array<number | string>): Set<number> {
  const allowed = new Set<number>();
  for (const d of derived) for (const n of numbersIn(String(d))) allowed.add(n);
  return allowed;
}

function expectOnlyAllowed(text: string, allowed: Set<number>): void {
  for (const n of numbersIn(text)) expect(allowed.has(n)).toBe(true);
}

describe('Property 16: Every number in a ghost message comes from its event', () => {
  it('incident:opened carries no number except the rounded similarity percentage', () => {
    fc.assert(
      fc.property(arbIncident, (incident) => {
        const msg = buildGhostMessage({ type: 'incident:opened', incident }, AT);
        if (msg === null) return;
        const allowed =
          incident.similar != null ? allowedFrom(Math.round(incident.similar.similarity * 100)) : new Set<number>();
        expectOnlyAllowed(msg.text, allowed);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:resolved carries no number except the whole-second duration', () => {
    fc.assert(
      fc.property(arbIncident, fc.integer({ min: 0, max: 86_400_000 }), (incident, durationMs) => {
        const resolved: Incident = { ...incident, status: 'resolved', durationMs };
        const msg = buildGhostMessage({ type: 'incident:resolved', incident: resolved }, AT);
        expect(msg).not.toBeNull();
        expectOnlyAllowed(msg?.text ?? '', allowedFrom(Math.round(durationMs / 1000)));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('forecast:warning carries no number except the rounded countdown', () => {
    fc.assert(
      fc.property(arbForecast, fc.double({ min: 0, max: 86_400, noNaN: true }), (forecast, ttl) => {
        const msg = buildGhostMessage(
          { type: 'forecast:warning', forecast: { ...forecast, timeToLimitSeconds: ttl } },
          AT,
        );
        expect(msg).not.toBeNull();
        expectOnlyAllowed(msg?.text ?? '', allowedFrom(roundCountdown(ttl)));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('anomaly:detected carries no number except the formatted signal value', () => {
    fc.assert(
      fc.property(arbAnomaly, (reading) => {
        const msg = buildGhostMessage({ type: 'anomaly:detected', reading }, AT);
        expect(msg).not.toBeNull();
        // The signal identifier (e.g. latencyP95Ms) is a name, not a number, so remove it first.
        const text = (msg?.text ?? '').split(reading.signal).join('');
        expectOnlyAllowed(text, allowedFrom(formatSignalValue(reading.signal, reading.value)));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('chaos:triggered and forecast:cleared carry no numbers', () => {
    fc.assert(
      fc.property(
        arbIncident.filter((i) => i.relatedChaos.length > 0),
        fc.constantFrom('gateway', 'orders', 'payments'),
        fc.constantFrom('stopped-rising', 'memory-dropped'),
        (incident, service, reason) => {
          for (const event of incident.relatedChaos) {
            const msg = buildGhostMessage({ type: 'chaos:triggered', event }, AT);
            expect(msg).not.toBeNull();
            expectOnlyAllowed(msg?.text ?? '', new Set<number>());
          }
          const payload = { service, reason } as Parameters<typeof buildGhostMessage>[0] extends infer E
            ? E extends { type: 'forecast:cleared'; payload: infer P }
              ? P
              : never
            : never;
          const cleared = buildGhostMessage({ type: 'forecast:cleared', payload }, AT);
          expect(cleared).not.toBeNull();
          expectOnlyAllowed(cleared?.text ?? '', new Set<number>());
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
