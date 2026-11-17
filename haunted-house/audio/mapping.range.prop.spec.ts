import fc from 'fast-check';
import { HEARTBEAT_MAX_BPM, HEARTBEAT_MIN_BPM } from '../lib/constants';
import { arbAudioInput } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

const inRange = (n: number): boolean => Number.isFinite(n) && n >= 0 && n <= 1;

describe('mapAudio ranges', () => {
  // Feature: haunted-house, Property 19: Audio output is always finite and in range
  // **Validates: Requirements 6.10, 6.14**
  it('Property 19: Audio output is always finite and in range', () => {
    fc.assert(
      fc.property(arbAudioInput, (input) => {
        const out = mapAudio(input as unknown as AudioInput);
        expect(inRange(out.ambient)).toBe(true);
        expect(inRange(out.whispers)).toBe(true);
        expect(inRange(out.screams)).toBe(true);
        expect(inRange(out.heartbeat.level)).toBe(true);
        expect(inRange(out.lostContactTone)).toBe(true);
        if (out.heartbeat.level > 0) {
          expect(Number.isFinite(out.heartbeat.bpm)).toBe(true);
          expect(out.heartbeat.bpm).toBeGreaterThanOrEqual(HEARTBEAT_MIN_BPM);
          expect(out.heartbeat.bpm).toBeLessThanOrEqual(HEARTBEAT_MAX_BPM);
        }
      }),
      { numRuns: 200 },
    );
  });
});
