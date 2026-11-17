import fc from 'fast-check';
import { arbAudioInput, deepFreeze } from '../state/test-support';
import { deriveCues, mapAudio } from './mapping';
import type { AudioInput, AudioMapping, AudioState } from './types';

const rooms = ['gateway', 'orders', 'payments'] as const;
const level = fc.oneof(fc.constant(0), fc.double({ min: 0, max: 1, noNaN: true }));
const room = fc.constantFrom(...rooms, null);
const state = fc.constantFrom<AudioState>('live', 'blind', 'lost-contact', 'unavailable');

const arbMapping: fc.Arbitrary<AudioMapping> = fc.record({
  ambient: level,
  whispers: level,
  screams: level,
  heartbeat: fc.record({ level, bpm: fc.integer({ min: 0, max: 200 }) }),
  lostContactTone: level,
  silence: fc.boolean(),
  whisperRoom: room,
  screamRoom: room,
  state,
});

describe('deriveCues', () => {
  // Feature: haunted-house, Property 27: Cues are a function of the mapping output alone
  // **Validates: Requirements 6.11, 7.1, 7.2, 7.3, 7.4, 7.5, 7.7, 7.8**
  it('Property 27: Cues are a function of the mapping output alone', () => {
    fc.assert(
      fc.property(fc.clone(arbAudioInput, 2), ([a, b]) => {
        const out = mapAudio(a as unknown as AudioInput);
        const outCopy = mapAudio(b as unknown as AudioInput);

        // Same output gives equal cues, with no mutation, and deep-frozen output works.
        const before = JSON.parse(JSON.stringify(out)) as AudioMapping;
        const cues = deriveCues(out);
        expect(out).toEqual(before);
        expect(deriveCues(outCopy)).toEqual(cues);
        expect(deriveCues(deepFreeze(JSON.parse(JSON.stringify(out))))).toEqual(cues);

        // Each cue follows its mapping field.
        expect(cues.ambient.visible).toBe(out.ambient > 0);
        expect(cues.whispers.room).toBe(out.whispers > 0 ? out.whisperRoom : null);
        expect(cues.screams.room).toBe(out.screams > 0 ? out.screamRoom : null);
        expect(cues.heartbeat.visible).toBe(out.heartbeat.level > 0);
        expect(cues.heartbeat.bpm).toBe(out.heartbeat.bpm);
        expect(cues.silence).toBe(out.silence);
        expect(cues.lostContact).toBe(out.state === 'lost-contact');
        expect(cues.dataUnavailable).toBe(out.state === 'unavailable' || out.state === 'lost-contact');

        // Silence is active exactly when nowMs is before silenceUntilMs.
        const i = a as unknown as AudioInput;
        expect(cues.silence).toBe(i.silenceUntilMs !== null && i.nowMs < i.silenceUntilMs);
        if (cues.silence) expect(cues.ambient.visible).toBe(false);

        // Unavailable or lost contact: no room, heartbeat or ambient cue.
        if (cues.dataUnavailable) {
          expect(cues.ambient.visible).toBe(false);
          expect(cues.whispers.room).toBeNull();
          expect(cues.screams.room).toBeNull();
          expect(cues.heartbeat.visible).toBe(false);
        }

        // The cue room is the first service in order that reaches the maximum.
        const snap = i.snapshot;
        const clean = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
        if (out.state === 'live' && snap) {
          if (cues.whispers.room !== null) {
            const eligible = snap.services.filter((s) => s.status !== 'unknown' && s.status !== 'down');
            const max = Math.max(...eligible.map((s) => clean(s.badness.latency)));
            expect(cues.whispers.room).toBe(eligible.find((s) => clean(s.badness.latency) === max)?.service);
          }
          if (cues.screams.room !== null) {
            const max = Math.max(...snap.services.map((s) => clean(s.badness.errors)));
            expect(cues.screams.room).toBe(snap.services.find((s) => clean(s.badness.errors) === max)?.service);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('Property 27: cue fields derive from arbitrary mapping outputs alone', () => {
    fc.assert(
      fc.property(arbMapping, level, level, (m, x, y) => {
        const cues = deriveCues(m);
        expect(cues.whispers.room).toBe(m.whispers > 0 ? m.whisperRoom : null);
        expect(cues.screams.room).toBe(m.screams > 0 ? m.screamRoom : null);
        expect(cues.heartbeat).toEqual({ visible: m.heartbeat.level > 0, bpm: m.heartbeat.bpm });
        expect(cues.silence).toBe(m.silence);

        // Ambient intensity is non-decreasing, in [0, 1], and separates levels 0.05 apart.
        const lo = deriveCues({ ...m, ambient: Math.min(x, y) }).ambient;
        const hi = deriveCues({ ...m, ambient: Math.max(x, y) }).ambient;
        expect(hi.intensity).toBeGreaterThanOrEqual(lo.intensity);
        expect(hi.intensity).toBeLessThanOrEqual(1);
        if (Math.max(x, y) - Math.min(x, y) >= 0.05) {
          expect(hi.intensity).not.toBe(lo.intensity);
        }
      }),
      { numRuns: 200 },
    );
  });
});
