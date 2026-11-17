import fc from 'fast-check';
import { arbAudioInput, deepFreeze } from '../state/test-support';
import { deriveCues, mapAudio } from './mapping';
import type { AudioInput } from './types';

describe('mapAudio purity', () => {
  // Feature: haunted-house, Property 24: Audio mapping is deterministic and does not mutate its input
  // **Validates: Requirements 6.15**
  it('Property 24: Audio mapping is deterministic and does not mutate its input', () => {
    fc.assert(
      fc.property(fc.clone(arbAudioInput, 3), ([a, b, c]) => {
        // a and b are deeply equal but separate objects.
        const first = mapAudio(a as unknown as AudioInput);
        const second = mapAudio(b as unknown as AudioInput);
        expect(second).toEqual(first);
        expect(deriveCues(second)).toEqual(deriveCues(first));

        // c is deep-frozen: no throw, and still equal to the untouched copy.
        const frozen = deepFreeze(c);
        const frozenOut = mapAudio(frozen as unknown as AudioInput);
        expect(frozenOut).toEqual(first);
        expect(frozen).toEqual(b);
        expect(a).toEqual(b);
      }),
      { numRuns: 200 },
    );
  });
});
