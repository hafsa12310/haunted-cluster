import fc from 'fast-check';
import { arbAudioInput } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

// Finite Dread values including out-of-range ones. Non-finite Dread is sanitised to 0
// by the mapping (6.10), so it is deliberately outside the ordered domain.
const arbDreadWide = fc.oneof(fc.double({ noNaN: true, min: -1e6, max: 1e6 }), fc.constantFrom(0, 1, -0));

describe('mapAudio ambient', () => {
  // Feature: haunted-house, Property 20: Ambient intensity is monotonic in Dread
  // **Validates: Requirements 6.6**
  it('Property 20: Ambient intensity is monotonic in Dread', () => {
    fc.assert(
      fc.property(arbAudioInput, fc.tuple(arbDreadWide, arbDreadWide), (generated, pair) => {
        const [a, b] = pair[0] <= pair[1] ? pair : [pair[1], pair[0]];
        const base = generated as unknown as AudioInput;
        if (base.snapshot === null) return; // no snapshot: nothing live to compare
        // Live state: connected, metrics available, no silence.
        const live = (dread: number): AudioInput => ({
          ...base,
          connection: 'connected',
          silenceUntilMs: null,
          snapshot: { ...base.snapshot!, metricsAvailable: true, dread },
        });
        const low = mapAudio(live(a));
        const high = mapAudio(live(b));
        expect(low.state).toBe('live');
        expect(high.state).toBe('live');
        expect(low.ambient).toBeLessThanOrEqual(high.ambient);
      }),
      { numRuns: 200 },
    );
  });
});
