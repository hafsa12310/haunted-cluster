// Feature: haunted-house, Property 15: Ghost messages carry the required content
// Validates: Requirements 3.9, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.14
import fc from 'fast-check';
import type { ForecastClearedPayload, Incident } from '@haunted-cluster/shared';
import { buildGhostMessage } from './ghost-messages';
import { formatSignalValue } from './format';
import { arbAnomaly, arbForecast, arbIncident } from './test-support';

const NUM_RUNS = 200;
const AT = '2024-01-01T00:00:00.000Z';
const SUSPICION = /\b(suspect|seems|may|might|possibly)\b/i;

/** An incident that has at least one kind and one affected service, so a message can be built. */
const arbValidIncident: fc.Arbitrary<Incident> = arbIncident.chain((incident) =>
  fc
    .record({
      kinds: fc.shuffledSubarray(['latency', 'errors', 'memory', 'down'] as const, { minLength: 1 }),
      affected: fc.array(fc.constantFrom('gateway', 'orders', 'payments'), { minLength: 1, maxLength: 3 }),
    })
    .map(({ kinds, affected }) => ({
      ...incident,
      // Justified: kind names come from the shared SignalKind union; narrowing literal tuples to it.
      kinds: kinds as unknown as Incident['kinds'],
      affected: affected.map((service) => ({
        service: service as Incident['rootService'],
        kinds: kinds as unknown as Incident['kinds'],
      })),
    })),
);

describe('Property 15: Ghost messages carry the required content', () => {
  it('incident:opened names the root, every kind and affected service, and hedges', () => {
    fc.assert(
      fc.property(arbValidIncident, (incident) => {
        const msg = buildGhostMessage({ type: 'incident:opened', incident }, AT);
        expect(msg).not.toBeNull();
        const text = msg?.text ?? '';
        expect(text).toContain(incident.rootService);
        for (const kind of incident.kinds) expect(text).toContain(kind);
        for (const a of incident.affected) expect(text).toContain(a.service);
        expect(text).toMatch(SUSPICION);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:opened mentions a seen pattern when recurrence or similar is set', () => {
    fc.assert(
      fc.property(arbValidIncident, (incident) => {
        const msg = buildGhostMessage({ type: 'incident:opened', incident }, AT);
        const seen = /seen this pattern before/i.test(msg?.text ?? '');
        expect(seen).toBe(incident.recurrence != null || incident.similar != null);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:opened includes the whole-number similarity percentage when similar is set', () => {
    fc.assert(
      fc.property(arbValidIncident, (incident) => {
        const msg = buildGhostMessage({ type: 'incident:opened', incident }, AT);
        if (incident.similar != null) {
          const pct = Math.round(incident.similar.similarity * 100);
          expect(msg?.text).toContain(`${pct}%`);
          expect(msg?.text).not.toMatch(/\d+\.\d+%/);
        } else {
          expect(msg?.text).not.toMatch(/\d%/);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('incident:resolved names the root and the whole-second duration', () => {
    fc.assert(
      fc.property(
        arbValidIncident,
        fc.integer({ min: 0, max: 3_600_000 }),
        (incident, durationMs) => {
          const resolved: Incident = { ...incident, status: 'resolved', durationMs };
          const msg = buildGhostMessage({ type: 'incident:resolved', incident: resolved }, AT);
          expect(msg).not.toBeNull();
          expect(msg?.text).toContain(incident.rootService);
          expect(msg?.text).toContain(`${Math.round(durationMs / 1000)} s`);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('forecast:warning has the service, a "~N" countdown and the word estimate', () => {
    fc.assert(
      fc.property(
        arbForecast,
        fc.double({ min: 0, max: 3600, noNaN: true }),
        (forecast, ttl) => {
          const msg = buildGhostMessage(
            { type: 'forecast:warning', forecast: { ...forecast, timeToLimitSeconds: ttl } },
            AT,
          );
          expect(msg).not.toBeNull();
          expect(msg?.text).toContain(forecast.service);
          expect(msg?.text).toMatch(/~\d+/);
          expect(msg?.text).toMatch(/estimate/i);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('forecast:cleared names the service and the reason', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('gateway', 'orders', 'payments'),
        fc.constantFrom('stopped-rising', 'memory-dropped'),
        (service, reason) => {
          const payload = { service, reason } as ForecastClearedPayload;
          const msg = buildGhostMessage({ type: 'forecast:cleared', payload }, AT);
          expect(msg).not.toBeNull();
          expect(msg?.text).toContain(service);
          expect(msg?.text).toContain(reason);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('anomaly:detected names the service, the signal and the value', () => {
    fc.assert(
      fc.property(arbAnomaly, (reading) => {
        const msg = buildGhostMessage({ type: 'anomaly:detected', reading }, AT);
        expect(msg).not.toBeNull();
        expect(msg?.text).toContain(reading.service);
        expect(msg?.text).toContain(reading.signal);
        expect(msg?.text).toContain(formatSignalValue(reading.signal, reading.value));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('chaos:triggered names the service and the action', () => {
    fc.assert(
      fc.property(
        arbIncident.filter((i) => i.relatedChaos.length > 0),
        (incident) => {
          for (const event of incident.relatedChaos) {
            const msg = buildGhostMessage({ type: 'chaos:triggered', event }, AT);
            expect(msg).not.toBeNull();
            expect(msg?.text).toContain(event.service);
            expect(msg?.text).toContain(event.action);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
