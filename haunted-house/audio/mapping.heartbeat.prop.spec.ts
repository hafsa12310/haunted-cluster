import fc from 'fast-check';
import type { MemoryForecast, ServiceHealth } from '@haunted-cluster/shared';
import { HEARTBEAT_MAX_BPM, HEARTBEAT_MIN_BPM } from '../lib/constants';
import { arbAudioInput, arbForecast, arbService } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

// Finite values, including out-of-range ones; the mapping clamps them to [0, 1].
const arbBadness = fc.oneof(fc.double({ noNaN: true, min: -10, max: 10 }), fc.constantFrom(0, 1, -0));
const arbTtl = fc.double({ noNaN: true, min: -10, max: 10_000 });
// Memory badness values that must count as "no memory trouble".
const arbNoBadness = fc.constantFrom(0, -0, -1, -1e6, NaN, -Infinity);

/** Live, unsilenced input built from a generated one; null when the generator gave no snapshot. */
function live(
  generated: AudioInput,
  services: ServiceHealth[],
  forecasts: MemoryForecast[],
): AudioInput | null {
  if (generated.snapshot === null) return null;
  return {
    ...generated,
    connection: 'connected',
    silenceUntilMs: null,
    forecasts,
    snapshot: { ...generated.snapshot, metricsAvailable: true, services },
  };
}

const eligible = (service: ServiceHealth, memory: number): ServiceHealth => ({
  ...service,
  status: 'healthy',
  badness: { ...service.badness, memory },
});

const activeForecast = (forecast: MemoryForecast, ttl: number): MemoryForecast => ({
  ...forecast,
  warning: true,
  timeToLimitSeconds: ttl,
});

describe('mapAudio heartbeat', () => {
  // Feature: haunted-house, Property 23: Heartbeat never slows as memory trouble grows
  // **Validates: Requirements 6.9**
  it('Property 23: higher memory badness never produces a slower heartbeat', () => {
    fc.assert(
      fc.property(arbAudioInput, arbService, fc.tuple(arbBadness, arbBadness), (generated, service, pair) => {
        const [a, b] = pair[0] <= pair[1] ? pair : [pair[1], pair[0]];
        const base = generated as unknown as AudioInput;
        const low = live(base, [eligible(service, a)], []);
        const high = live(base, [eligible(service, b)], []);
        if (low === null || high === null) return;
        const lo = mapAudio(low).heartbeat;
        const hi = mapAudio(high).heartbeat;
        expect(lo.level).toBeLessThanOrEqual(hi.level);
        expect(lo.bpm).toBeLessThanOrEqual(hi.bpm);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 23: Heartbeat never slows as memory trouble grows
  // **Validates: Requirements 6.9**
  it('Property 23: a shorter time to limit never produces a slower heartbeat', () => {
    fc.assert(
      fc.property(arbAudioInput, arbForecast, fc.tuple(arbTtl, arbTtl), (generated, forecast, pair) => {
        const [t2, t1] = pair[0] <= pair[1] ? pair : [pair[1], pair[0]]; // t1 >= t2
        const base = generated as unknown as AudioInput;
        const slow = live(base, [], [activeForecast(forecast, t1)]);
        const fast = live(base, [], [activeForecast(forecast, t2)]);
        if (slow === null || fast === null) return;
        const far = mapAudio(slow).heartbeat;
        const near = mapAudio(fast).heartbeat;
        expect(far.level).toBeLessThanOrEqual(near.level);
        expect(far.bpm).toBeLessThanOrEqual(near.bpm);
        expect(near.level).toBeGreaterThan(0);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 23: Heartbeat never slows as memory trouble grows
  // **Validates: Requirements 6.9**
  it('Property 23: the heartbeat level is 0 with no memory badness and no active forecast', () => {
    fc.assert(
      fc.property(
        arbAudioInput,
        fc.array(fc.tuple(arbService, arbNoBadness), { maxLength: 6 }),
        fc.array(arbForecast, { maxLength: 4 }),
        (generated, rooms, forecasts) => {
          const base = generated as unknown as AudioInput;
          // Make every forecast inactive: no warning, or no time to limit.
          const inactive = forecasts.map((f, i) =>
            i % 2 === 0 ? { ...f, warning: false } : { ...f, timeToLimitSeconds: null },
          );
          const input = live(base, rooms.map(([s, m]) => eligible(s, m)), inactive);
          if (input === null) return;
          expect(mapAudio(input).heartbeat).toEqual({ level: 0, bpm: 0 });
        },
      ),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 23: Heartbeat never slows as memory trouble grows
  // **Validates: Requirements 6.9, 6.10**
  it('Property 23: when the level is above 0, bpm stays within the heartbeat bounds', () => {
    fc.assert(
      fc.property(arbAudioInput, (generated) => {
        const { heartbeat } = mapAudio(generated as unknown as AudioInput);
        expect(heartbeat.level).toBeGreaterThanOrEqual(0);
        expect(heartbeat.level).toBeLessThanOrEqual(1);
        if (heartbeat.level > 0) {
          expect(heartbeat.bpm).toBeGreaterThanOrEqual(HEARTBEAT_MIN_BPM);
          expect(heartbeat.bpm).toBeLessThanOrEqual(HEARTBEAT_MAX_BPM);
        } else {
          expect(heartbeat.bpm).toBe(0);
        }
      }),
      { numRuns: 200 },
    );
  });
});
