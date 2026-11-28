import { deepFreeze } from '../intelligence/test-support';
import { buildNarrationFacts, roundForecastCountdown } from './narration-facts';
import type { TriggerEvent } from './narrator.types';
import {
  buildChaosEvent,
  buildForecast,
  buildIncident,
  buildResolvedIncident,
} from './test-support';

// Keep identical to ROUNDING_TABLE in haunted-house/state/forecast-format.spec.ts.
const ROUNDING_TABLE: readonly (readonly [number, number])[] = [
  [0, 5],
  [1, 5],
  [2, 5],
  [2.4, 5],
  [2.5, 5],
  [7.4, 5],
  [7.5, 10],
  [12, 10],
  [12.5, 15],
  [47, 45],
  [48, 50],
  [100, 100],
  [102.4, 100],
  [102.5, 105],
  [599, 600],
];

const recurrence = {
  count: 3,
  lastIncidentId: 'x',
  lastResolvedAt: '2025-12-31T00:00:00.000Z',
  lastDurationMs: 5_000,
};
const similar = {
  id: 'y',
  fingerprint: 'orders:latency',
  resolvedAt: '2025-12-31T00:00:00.000Z',
  durationSeconds: 42,
  similarity: 0.874,
};

describe('roundForecastCountdown', () => {
  it.each(ROUNDING_TABLE)('roundForecastCountdown(%s) = %s', (input, expected) => {
    expect(roundForecastCountdown(input)).toBe(expected);
  });
});

describe('buildNarrationFacts', () => {
  it('opened: exact field set with everything present', () => {
    const incident = buildIncident({
      kinds: ['latency', 'errors'],
      affected: [{ service: 'orders', kinds: ['latency'] }, { service: 'gateway', kinds: ['errors'] }],
      recurrence,
      similar,
      relatedChaos: [buildChaosEvent({ service: 'orders', action: 'latency' })],
    });
    expect(buildNarrationFacts({ kind: 'opened', incident })).toEqual({
      kind: 'opened',
      rootService: 'orders',
      kinds: ['latency', 'errors'],
      affected: [{ service: 'orders', kinds: ['latency'] }, { service: 'gateway', kinds: ['errors'] }],
      recurrenceCount: 3,
      similarPercent: 87,
      similarDurationSeconds: 42,
      chaos: [{ service: 'orders', action: 'latency' }],
    });
  });

  it('opened: optional fields absent leave no keys behind', () => {
    const facts = buildNarrationFacts({ kind: 'opened', incident: buildIncident() });
    expect(facts).toEqual({
      kind: 'opened',
      rootService: 'orders',
      kinds: ['latency'],
      affected: [{ service: 'orders', kinds: ['latency'] }],
    });
    expect(Object.keys(facts ?? {})).not.toContain('chaos');
  });

  it('opened: recurrence only, similar only', () => {
    const withRec = buildNarrationFacts({ kind: 'opened', incident: buildIncident({ recurrence }) });
    expect(withRec?.recurrenceCount).toBe(3);
    expect(withRec?.similarPercent).toBeUndefined();
    const withSim = buildNarrationFacts({ kind: 'opened', incident: buildIncident({ similar }) });
    expect(withSim?.similarPercent).toBe(87);
    expect(withSim?.similarDurationSeconds).toBe(42);
    expect(withSim?.recurrenceCount).toBeUndefined();
  });

  it('resolved: exact field set, duration in rounded seconds', () => {
    const incident = buildResolvedIncident({
      durationMs: 90_600,
      recurrence,
      relatedChaos: [buildChaosEvent({ service: 'payments', action: 'crash' })],
    });
    expect(buildNarrationFacts({ kind: 'resolved', incident })).toEqual({
      kind: 'resolved',
      rootService: 'orders',
      kinds: ['latency'],
      durationSeconds: 91,
      recurrenceCount: 3,
      chaos: [{ service: 'payments', action: 'crash' }],
    });
  });

  it('resolved: no recurrence and empty relatedChaos', () => {
    expect(buildNarrationFacts({ kind: 'resolved', incident: buildResolvedIncident() })).toEqual({
      kind: 'resolved',
      rootService: 'orders',
      kinds: ['latency'],
      durationSeconds: 90,
    });
  });

  it('chaos is omitted when relatedChaos is absent', () => {
    const incident = buildIncident();
    // Justified: simulates an event arriving without the field.
    delete (incident as unknown as Record<string, unknown>).relatedChaos;
    const facts = buildNarrationFacts({ kind: 'opened', incident });
    expect(facts).not.toBeNull();
    expect(facts).not.toHaveProperty('chaos');
  });

  it('forecast: exact field set with rounded countdown', () => {
    expect(
      buildNarrationFacts({ kind: 'forecast', forecast: buildForecast({ timeToLimitSeconds: 47 }) }),
    ).toEqual({ kind: 'forecast', service: 'payments', timeToLimitSeconds: 45 });
  });

  describe('returns null and leaves the event unchanged', () => {
    const drop = (event: TriggerEvent, path: string[]): TriggerEvent => {
      const copy = structuredClone(event);
      // Justified: walks a cloned event to break one field on purpose.
      let node = copy as unknown as Record<string, unknown>;
      for (const key of path.slice(0, -1)) node = node[key] as Record<string, unknown>;
      delete node[path[path.length - 1]];
      return copy;
    };
    const set = (event: TriggerEvent, path: string[], value: unknown): TriggerEvent => {
      const copy = structuredClone(event);
      let node = copy as unknown as Record<string, unknown>;
      for (const key of path.slice(0, -1)) node = node[key] as Record<string, unknown>;
      node[path[path.length - 1]] = value;
      return copy;
    };

    const opened: TriggerEvent = {
      kind: 'opened',
      incident: buildIncident({ recurrence, similar }),
    };
    const resolved: TriggerEvent = {
      kind: 'resolved',
      incident: buildResolvedIncident({ recurrence }),
    };
    const forecast: TriggerEvent = { kind: 'forecast', forecast: buildForecast() };

    const missing: [string, TriggerEvent, string[]][] = [
      ['opened rootService', opened, ['incident', 'rootService']],
      ['opened kinds', opened, ['incident', 'kinds']],
      ['opened affected', opened, ['incident', 'affected']],
      ['resolved rootService', resolved, ['incident', 'rootService']],
      ['resolved kinds', resolved, ['incident', 'kinds']],
      ['resolved durationMs', resolved, ['incident', 'durationMs']],
      ['forecast service', forecast, ['forecast', 'service']],
      ['forecast timeToLimitSeconds', forecast, ['forecast', 'timeToLimitSeconds']],
    ];
    it.each(missing)('missing %s', (_name, event, path) => {
      const broken = deepFreeze(drop(event, path));
      const before = structuredClone(broken);
      expect(buildNarrationFacts(broken)).toBeNull();
      expect(broken).toEqual(before);
    });

    const emptyOrBlank: [string, TriggerEvent, string[], unknown][] = [
      ['opened empty rootService', opened, ['incident', 'rootService'], ''],
      ['opened empty kinds', opened, ['incident', 'kinds'], []],
      ['opened empty affected', opened, ['incident', 'affected'], []],
      ['opened affected without service', opened, ['incident', 'affected'], [{ kinds: ['latency'] }]],
      ['forecast null timeToLimitSeconds', forecast, ['forecast', 'timeToLimitSeconds'], null],
    ];
    it.each(emptyOrBlank)('%s', (_name, event, path, value) => {
      const broken = deepFreeze(set(event, path, value));
      expect(buildNarrationFacts(broken)).toBeNull();
    });

    const numeric: [string, TriggerEvent, string[]][] = [
      ['opened recurrence.count', opened, ['incident', 'recurrence', 'count']],
      ['opened similar.similarity', opened, ['incident', 'similar', 'similarity']],
      ['opened similar.durationSeconds', opened, ['incident', 'similar', 'durationSeconds']],
      ['resolved durationMs', resolved, ['incident', 'durationMs']],
      ['resolved recurrence.count', resolved, ['incident', 'recurrence', 'count']],
      ['forecast timeToLimitSeconds', forecast, ['forecast', 'timeToLimitSeconds']],
    ];
    const bad = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const [name, event, path] of numeric) {
      it.each(bad)(`non-finite ${name} = %s`, (value) => {
        const broken = deepFreeze(set(event, path, value));
        const before = structuredClone(broken);
        expect(buildNarrationFacts(broken)).toBeNull();
        expect(broken).toEqual(before);
      });
    }
  });

  it('does not mutate a frozen valid event', () => {
    const event = deepFreeze<TriggerEvent>({
      kind: 'opened',
      incident: buildIncident({ recurrence, similar, relatedChaos: [buildChaosEvent()] }),
    });
    const before = structuredClone(event);
    expect(buildNarrationFacts(event)).not.toBeNull();
    expect(event).toEqual(before);
  });
});
