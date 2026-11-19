import { render, screen } from '@testing-library/react';
import fc from 'fast-check';
import type { AudioMapping } from '../audio/types';
import { AudioCues } from './AudioCues';

function mapping(over: Partial<AudioMapping> = {}): AudioMapping {
  return {
    ambient: 0,
    whispers: 0,
    screams: 0,
    heartbeat: { level: 0, bpm: 0 },
    lostContactTone: 0,
    silence: false,
    whisperRoom: null,
    screamRoom: null,
    state: 'live',
    ...over,
  };
}

describe('AudioCues', () => {
  it('renders no cues for a silent live mapping', () => {
    const { container } = render(<AudioCues output={mapping()} reducedMotion={false} />);
    expect(container.querySelector('[data-cue]')).toBeNull();
  });

  it('renders ambient (quantised), whispers, screams and silence cues', () => {
    const { container } = render(
      <AudioCues
        output={mapping({ ambient: 0.62, whispers: 0.5, screams: 0.4, whisperRoom: 'orders', screamRoom: 'payments', silence: true })}
        reducedMotion={false}
      />,
    );
    expect(container.querySelector('[data-cue="ambient"]')?.getAttribute('data-intensity')).toBe('0.60');
    expect(container.querySelector('[data-cue="whispers"]')?.getAttribute('data-room')).toBe('orders');
    expect(container.querySelector('[data-cue="screams"]')?.getAttribute('data-room')).toBe('payments');
    expect(container.querySelector('[data-cue="silence"]')).not.toBeNull();
  });

  it('pulses the heartbeat at the bpm, or is static with bpm text under reduced motion', () => {
    const output = mapping({ heartbeat: { level: 0.5, bpm: 120 } });
    const live = render(<AudioCues output={output} reducedMotion={false} />);
    const dot = live.container.querySelector<HTMLElement>('[data-heartbeat-dot]');
    expect(dot?.style.animation).toContain('0.5s');
    expect(live.container.textContent).not.toContain('bpm');
    live.unmount();
    const reduced = render(<AudioCues output={output} reducedMotion />);
    expect(reduced.container.querySelector<HTMLElement>('[data-heartbeat-dot]')?.style.animation).toBe('none');
    expect(reduced.container.querySelector('[data-cue="heartbeat"]')?.getAttribute('data-motion')).toBe('static');
    expect(screen.getByText(/120 bpm/)).not.toBeNull();
  });

  it('shows only one "sound data unavailable" indicator when unavailable or lost contact', () => {
    const states = ['unavailable', 'lost-contact'] as const;
    for (const state of states) {
      const { container, unmount } = render(
        <AudioCues output={mapping({ state, ambient: 0.5, silence: true, lostContactTone: 0.3 })} reducedMotion={false} />,
      );
      const cues = container.querySelectorAll('[data-cue]');
      expect(cues).toHaveLength(1);
      expect(cues[0]?.textContent).toMatch(/sound data unavailable/);
      expect(cues[0]?.getAttribute('data-lost-contact')).toBe(state === 'lost-contact' ? 'true' : 'false');
      unmount();
    }
  });

  // Randomised check of requirement 7.1 (not a numbered design property).
  it('quantises ambient intensity to steps of 0.05 for any level', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.001, max: 1, noNaN: true }), (ambient) => {
        const { container, unmount } = render(<AudioCues output={mapping({ ambient })} reducedMotion />);
        const shown = Number(container.querySelector('[data-cue="ambient"]')?.getAttribute('data-intensity'));
        unmount();
        return Math.abs(shown * 20 - Math.round(shown * 20)) < 1e-9 && Math.abs(shown - ambient) <= 0.025 + 1e-9;
      }),
      { numRuns: 100 },
    );
  });
});
