// Feature: haunted-house, Property 2: Invalid payloads leave state unchanged
// **Validates: Requirements 1.11**
// clusterReducer does not exist yet (task 9.4), so the "store" here is a frozen state value that is
// only replaced when a parser returns non-null, which is exactly the hook's dispatch rule.
import fc from 'fast-check';
import {
  parseAnomalyCleared,
  parseAnomalyReading,
  parseChaosEvent,
  parseForecast,
  parseForecastCleared,
  parseIncident,
  parseIncidentList,
  parseSnapshot,
} from './validate';
import { arbAnomaly, arbForecast, arbIncident, arbSnapshot, deepFreeze } from './test-support';

const NUM_RUNS = 100;
// structuredClone is missing in the jsdom test environment; generated payloads are plain JSON data.
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

type Obj = Record<string, unknown>;

// A function is invalid for every field type the parsers check (string, number, boolean, array, object).
const MISTYPED = (): number => 0;

interface Case {
  name: string;
  arb: fc.Arbitrary<Obj>;
  parse: (raw: unknown) => unknown;
  required: string[];
}

// Justified: generators produce typed records; the property treats them as plain objects to corrupt them.
const asObj = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<Obj> => arb as unknown as fc.Arbitrary<Obj>;

const arbClearedAnomaly = fc.record({ service: fc.string(), signal: fc.string() });
const arbClearedForecast = fc.record({ service: fc.string(), reason: fc.string() });

const CASES: Case[] = [
  {
    name: 'snapshot',
    arb: asObj(arbSnapshot),
    parse: parseSnapshot,
    required: ['timestamp', 'metricsAvailable', 'services', 'dread', 'anomalies', 'forecasts'],
  },
  {
    name: 'incident',
    arb: asObj(arbIncident),
    parse: parseIncident,
    required: [
      'id', 'status', 'rootService', 'kinds', 'affected', 'fingerprint', 'openedAt', 'resolvedAt',
      'durationMs', 'peak', 'recurrence', 'relatedChaos', 'similar',
    ],
  },
  {
    name: 'anomaly',
    arb: asObj(arbAnomaly),
    parse: parseAnomalyReading,
    required: ['service', 'signal', 'value', 'baselineMean', 'baselineStdDev', 'zScore', 'method'],
  },
  {
    name: 'forecast',
    arb: asObj(arbForecast),
    parse: parseForecast,
    required: ['service', 'slopeMbPerSecond', 'r2', 'latestRssMb', 'timeToLimitSeconds', 'warning'],
  },
  { name: 'anomaly:cleared', arb: asObj(arbClearedAnomaly), parse: parseAnomalyCleared, required: ['service', 'signal'] },
  { name: 'forecast:cleared', arb: asObj(arbClearedForecast), parse: parseForecastCleared, required: ['service', 'reason'] },
];

// chaos events come from inside an incident (relatedChaos) or a standalone payload
const arbChaos = arbIncident
  .filter((i) => i.relatedChaos.length > 0)
  .map((i) => i.relatedChaos[0] as unknown as Obj);
CASES.push({
  name: 'chaos',
  arb: arbChaos,
  parse: parseChaosEvent,
  required: ['id', 'service', 'action', 'params', 'at'],
});

describe('Property 2: Invalid payloads leave state unchanged', () => {
  for (const c of CASES) {
    it(`${c.name}: missing or mistyped required field returns null, input untouched, state unchanged`, () => {
      fc.assert(
        fc.property(
          c.arb,
          fc.constantFrom(...c.required),
          fc.constantFrom('strip' as const, 'mistype' as const),
          (valid, field, mode) => {
            // Sanity: the unmodified payload is accepted.
            expect(c.parse(clone(valid))).not.toBeNull();

            const bad: Obj = { ...clone(valid) };
            if (mode === 'strip') delete bad[field];
            else bad[field] = MISTYPED;
            const frozen = deepFreeze(bad);
            const before = JSON.stringify(bad);

            const state = deepFreeze({ marker: 'previous', n: 1 });
            let current = state;
            const result = c.parse(frozen);
            if (result !== null) current = deepFreeze({ marker: 'replaced', n: 2 }); // dispatch only when non-null

            expect(result).toBeNull();
            expect(current).toBe(state);
            expect(current).toEqual({ marker: 'previous', n: 1 });
            expect(JSON.stringify(frozen)).toBe(before);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });
  }

  it('incident list: one corrupt element makes the whole list null without mutation', () => {
    fc.assert(
      fc.property(
        fc.array(arbIncident, { minLength: 1, maxLength: 5 }),
        fc.nat(),
        (list, idx) => {
          const copy = clone(list) as unknown as Obj[];
          delete copy[idx % copy.length].id;
          const frozen = deepFreeze(copy);
          const before = JSON.stringify(copy);
          expect(parseIncidentList(frozen)).toBeNull();
          expect(JSON.stringify(frozen)).toBe(before);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('non-object payloads are rejected by every parser', () => {
    const parsers = CASES.map((c) => c.parse).concat(parseIncidentList);
    fc.assert(
      fc.property(
        fc.oneof(fc.constant(null), fc.constant(undefined), fc.string(), fc.double(), fc.boolean()),
        (raw) => parsers.every((p) => p(raw) === null),
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
