import fc from 'fast-check';
import { arbAudioInput } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

const arbBadness = fc.double({ noNaN: true, min: -0.5, max: 1.5 });

function live(base: AudioInput, errors: readonly number[]): AudioInput {
  const snapshot = base.snapshot!;
  return {
    ...base,
    connection: 'connected',
    silenceUntilMs: null,
    snapshot: {
      ...snapshot,
      metricsAvailable: true,
      services: snapshot.services.map((s, i) => ({ ...s, badness: { ...s.badness, errors: errors[i] } })),
    },
  };
}

describe('mapAudio screams', () => {
  // Feature: haunted-house, Property 22: Screams are monotonic in the highest error badness
  // **Validates: Requirements 6.8**
  it('Property 22: Screams are monotonic in the highest error badness', () => {
    fc.assert(
      fc.property(
        arbAudioInput,
        fc.array(fc.tuple(arbBadness, arbBadness), { minLength: 1, maxLength: 8 }),
        (generated, pairs) => {
          const base = generated as unknown as AudioInput;
          if (base.snapshot === null) return;
          const template = base.snapshot.services;
          if (template.length === 0) return;
          const n = Math.min(pairs.length, template.length);
          const services = template.slice(0, n);
          const withServices = { ...base, snapshot: { ...base.snapshot, services } };
          const lows = pairs.slice(0, n).map(([a, b]) => Math.min(a, b));
          const highs = pairs.slice(0, n).map(([a, b]) => Math.max(a, b));
          const low = mapAudio(live(withServices, lows));
          const high = mapAudio(live(withServices, highs));
          expect(low.state).toBe('live');
          expect(low.screams).toBeGreaterThanOrEqual(0);
          expect(high.screams).toBeLessThanOrEqual(1);
          expect(low.screams).toBeLessThanOrEqual(high.screams);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('maps an empty service list to screams 0', () => {
    fc.assert(
      fc.property(arbAudioInput, (generated) => {
        const base = generated as unknown as AudioInput;
        if (base.snapshot === null) return;
        const out = mapAudio(live({ ...base, snapshot: { ...base.snapshot, services: [] } }, []));
        expect(out.state).toBe('live');
        expect(out.screams).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
