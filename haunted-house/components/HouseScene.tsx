'use client';

import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { atmosphereFor } from '../state/atmosphere';

export interface HouseSceneProps {
  /** Dread from 0 to 1. */
  dread: number;
  /** Overrides the reduced-motion hook (used by tests and by parents that already know). */
  reducedMotion?: boolean;
  children?: ReactNode;
}

const BAT_FLICKER_THRESHOLD = 0.5;

/** Decorative haunted house. Atmosphere is applied as --darkness, --flicker and --fog. */
export function HouseScene({ dread, reducedMotion, children }: HouseSceneProps): ReactElement {
  const hookReduced = useReducedMotion();
  const reduced = reducedMotion ?? hookReduced;
  const { darkness, flicker, fog } = atmosphereFor(dread);
  const showBats = flicker > BAT_FLICKER_THRESHOLD;
  const style = {
    '--darkness': String(darkness),
    '--flicker': String(flicker),
    '--fog': String(fog),
  } as CSSProperties;

  return (
    <div className="house-scene" data-motion={reduced ? 'static' : 'animated'} style={style}>
      <style>{`
        .house-scene[data-motion='animated'] .scene-fog-layer { animation: scene-drift 20s linear infinite alternate; }
        .house-scene[data-motion='animated'] .scene-bats { animation: scene-flutter 4s ease-in-out infinite; }
        .house-scene[data-motion='animated'] .scene-flicker { animation: scene-flick 2s steps(4) infinite; }
        @keyframes scene-drift { from { transform: translateX(-20px); } to { transform: translateX(20px); } }
        @keyframes scene-flutter { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
        @keyframes scene-flick { 0%, 100% { opacity: 0; } 50% { opacity: calc(var(--flicker) * 0.4); } }
      `}</style>
      <svg viewBox="0 0 400 300" role="presentation" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="scene-sky-gradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--scene-sky)" />
            <stop offset="1" stopColor="var(--scene-sky-low)" />
          </linearGradient>
          <pattern id="scene-wall-pattern" width="20" height="10" patternUnits="userSpaceOnUse">
            <rect width="20" height="10" fill="var(--scene-wall)" />
            <path d="M0 10 H20 M10 0 V10" stroke="var(--scene-ground)" strokeWidth="0.6" opacity="0.4" fill="none" />
          </pattern>
        </defs>
        <rect className="scene-sky" width="400" height="300" fill="url(#scene-sky-gradient)" />
        <rect className="scene-wall" x="60" y="110" width="280" height="150" fill="url(#scene-wall-pattern)" />
        <rect className="scene-flicker" x="60" y="110" width="280" height="150" fill="var(--scene-sky-low)" opacity="0" />
        <g className="scene-roof" fill="var(--scene-roof)">
          <polygon points="40,115 200,30 360,115" />
          <rect x="280" y="35" width="26" height="55" />
        </g>
        <rect className="scene-ground" x="0" y="260" width="400" height="40" fill="var(--scene-ground)" />
        {showBats && (
          <g className="scene-bats" fill="var(--scene-roof)">
            <path d="M60 50 q8 -10 16 0 q8 -10 16 0 q-8 4 -16 10 q-8 -6 -16 -10z" />
            <path d="M310 20 q6 -8 12 0 q6 -8 12 0 q-6 3 -12 8 q-6 -5 -12 -8z" />
          </g>
        )}
        <rect
          className="scene-fog scene-fog-layer"
          x="-20"
          y="200"
          width="440"
          height="80"
          fill="var(--scene-fog)"
          opacity={fog * 0.6}
        />
        <rect className="scene-darkness" width="400" height="300" fill="var(--scene-ground)" opacity={darkness * 0.5} />
      </svg>
      {children}
    </div>
  );
}
