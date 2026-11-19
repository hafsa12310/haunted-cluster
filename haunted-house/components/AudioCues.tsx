'use client';

import type { ReactElement } from 'react';
import { deriveCues } from '../audio/mapping';
import type { AudioMapping } from '../audio/types';
import { useReducedMotion } from '../hooks/useReducedMotion';

export interface AudioCuesProps {
  /** The same mapping output that drives the engine (7.7). */
  output: AudioMapping;
  /** Overrides the reduced-motion hook (used by tests). */
  reducedMotion?: boolean;
}

/**
 * Visible counterparts of the sounds, from deriveCues(output). They render whether sound
 * is off, enabled or muted (7.6). When data is unavailable only one indicator shows (7.8).
 */
export function AudioCues({ output, reducedMotion }: AudioCuesProps): ReactElement {
  const hookReduced = useReducedMotion();
  const reduced = reducedMotion ?? hookReduced;
  const cues = deriveCues(output);

  if (cues.dataUnavailable) {
    return (
      <div className="audio-cues" data-cues="unavailable">
        <p data-cue="data-unavailable" data-lost-contact={cues.lostContact ? 'true' : 'false'} role="status">
          sound data unavailable
          {cues.lostContact ? ' (lost contact tone)' : ''}
        </p>
      </div>
    );
  }

  const bpm = cues.heartbeat.bpm;
  const pulseSeconds = bpm > 0 ? 60 / bpm : 0;
  return (
    <div className="audio-cues" data-cues="live">
      <style>{`@keyframes cue-pulse { 0%, 100% { transform: scale(1); opacity: 0.6; } 50% { transform: scale(1.4); opacity: 1; } }`}</style>
      {cues.ambient.visible && (
        <p data-cue="ambient" data-intensity={cues.ambient.intensity.toFixed(2)}>
          <span
            aria-hidden="true"
            style={{
              display: 'inline-block',
              height: '0.6em',
              width: `${Math.round(cues.ambient.intensity * 100)}px`,
              background: 'var(--text)',
            }}
          />{' '}
          ambient {Math.round(cues.ambient.intensity * 100)}%
        </p>
      )}
      {cues.whispers.room !== null && (
        <p data-cue="whispers" data-room={cues.whispers.room}>
          whispers in {cues.whispers.room}
        </p>
      )}
      {cues.screams.room !== null && (
        <p data-cue="screams" data-room={cues.screams.room}>
          screams in {cues.screams.room}
        </p>
      )}
      {cues.heartbeat.visible && (
        <p data-cue="heartbeat" data-bpm={bpm} data-motion={reduced ? 'static' : 'pulse'}>
          <span
            aria-hidden="true"
            data-heartbeat-dot
            style={{
              display: 'inline-block',
              width: '0.7em',
              height: '0.7em',
              borderRadius: '50%',
              background: 'var(--text)',
              animation: reduced ? 'none' : `cue-pulse ${pulseSeconds}s ease-in-out infinite`,
            }}
          />{' '}
          heartbeat{reduced ? ` ${Math.round(bpm)} bpm` : ''}
        </p>
      )}
      {cues.silence && (
        <p data-cue="silence" role="status">
          silence
        </p>
      )}
    </div>
  );
}
