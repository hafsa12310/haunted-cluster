import fc from 'fast-check';
import { arbAudioInput } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

const arbBadness = fc.double({ noNaN: true, min: 0, max: 1 });

describe('mapAudio whispers', () => {
  // Feature: haunted-house, Property 21: Whispers are monotonic in the highest latency badness
  // **Validates: Requirements 6.7**
  it('Property 21: Whispers are monotonic in the highest latency badness', () => {
    fc.assert(
      fc.property(
        arbAudioInput,
        fc.array(fc.tuple(arbBadness, arbBadness), { minLength: 1, maxLength: 3 }),
        (generated, pairs) => {
          const base = generated as unknown as AudioInput;
          if (base.snapshot === null) return;
          const services = base.snapshot.services;
          const build = (pick: 0 | 1): AudioInput => ({
            ...base,
            connection: 'connected',
            silenceUntilMs: null,
            snapshot: {
              ...base.snapshot!,
              metricsAvailable: true,
              services: services.map((s, i) => {
                const pair = pairs[i % pairs.length];
                const [lo, hi] = pair[0] <= pair[1] ? pair : [pair[1], pair[0]];
                return { ...s, badness: { ...s.badness, latency: pick === 0 ? lo : hi } };
              }),
            },
          });
          const low = mapAudio(build(0));
          const high = mapAudio(build(1));
          expect(low.whispers).toBeLessThanOrEqual(high.whispers);
          expect(low.whispers).toBeGreaterThanOrEqual(0);
          expect(high.whispers).toBeLessThanOrEqual(1);

          // Level equals the highest latency badness among eligible services.
          const eligible = build(1).snapshot!.services.filter((s) => s.status !== 'unknown' && s.status !== 'down');
          const expected = eligible.length === 0 ? 0 : Math.max(0, ...eligible.map((s) => s.badness.latency));
          expect(high.whispers).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });
});
