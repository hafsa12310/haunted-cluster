import fc from 'fast-check';
import { BLIND_AMBIENT } from '../lib/constants';
import { arbAudioInput } from '../state/test-support';
import { mapAudio } from './mapping';
import type { AudioInput } from './types';

const arbDread = fc.double({ noNaN: true, min: 0, max: 1 });

describe('mapAudio overrides', () => {
  // Feature: haunted-house, Property 25: Lost contact, blindness and silence override the layers
  // **Validates: Requirements 1.8, 6.11, 6.12, 6.13**
  it('Property 25: Lost contact, blindness and silence override the layers', () => {
    fc.assert(
      fc.property(arbAudioInput, arbDread, fc.integer({ min: 0, max: 1_000_000_000 }), (generated, dread, nowFinite) => {
        const base = { ...(generated as unknown as AudioInput), nowMs: nowFinite };
        const noSilence: AudioInput = { ...base, silenceUntilMs: null };

        // Lost contact: tone on, every other layer off.
        const lost = mapAudio({ ...noSilence, connection: 'lost_contact' });
        expect(lost.lostContactTone).toBeGreaterThan(0);
        expect(lost.ambient).toBe(0);
        expect(lost.whispers).toBe(0);
        expect(lost.screams).toBe(0);
        expect(lost.heartbeat.level).toBe(0);

        // Blind snapshot (not lost contact): constant ambient regardless of Dread.
        if (base.snapshot !== null) {
          const blind = mapAudio({
            ...noSilence,
            connection: 'connected',
            snapshot: { ...base.snapshot, metricsAvailable: false, dread },
          });
          expect(blind.ambient).toBe(BLIND_AMBIENT);
          expect(blind.whispers).toBe(0);
          expect(blind.screams).toBe(0);
          expect(blind.heartbeat.level).toBe(0);
        }

        // Active silence: every layer is 0 and silence is flagged.
        const silenced = mapAudio({ ...base, silenceUntilMs: base.nowMs + 1 });
        expect(silenced.silence).toBe(true);
        expect(silenced.ambient).toBe(0);
        expect(silenced.whispers).toBe(0);
        expect(silenced.screams).toBe(0);
        expect(silenced.heartbeat.level).toBe(0);
        expect(silenced.lostContactTone).toBe(0);

        // Expired silence equals the output computed without a silence.
        const expired = mapAudio({ ...base, silenceUntilMs: base.nowMs });
        expect(expired).toEqual(mapAudio(noSilence));
      }),
      { numRuns: 200 },
    );
  });
});
