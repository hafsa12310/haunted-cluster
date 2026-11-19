'use client';

import type { ReactElement } from 'react';

export interface SoundControlsProps {
  /** True once the engine started from the enable click. */
  enabled: boolean;
  muted: boolean;
  /** True when the engine failed to start. */
  unavailable: boolean;
  onEnable: () => void;
  onToggleMute: () => void;
}

const BUTTON_STYLE = { color: 'var(--text)', background: 'var(--surface)', border: '1px solid var(--border)' } as const;

/**
 * "Enable sound", Mute and the text status of the soundscape (6.3, 6.4, 6.5, 6.18).
 * Native buttons give Enter and Space activation and keyboard focus.
 */
export function SoundControls({ enabled, muted, unavailable, onEnable, onToggleMute }: SoundControlsProps): ReactElement {
  return (
    <div className="sound-controls">
      <style>{`.sound-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }`}</style>
      {!enabled && (
        <button type="button" className="sound-button" data-sound="enable" onClick={onEnable} style={BUTTON_STYLE}>
          {unavailable ? 'Retry enable sound' : 'Enable sound'}
        </button>
      )}
      {enabled && (
        <button
          type="button"
          className="sound-button"
          data-sound="mute"
          aria-pressed={muted}
          onClick={onToggleMute}
          style={BUTTON_STYLE}
        >
          Mute
        </button>
      )}
      <span className="sound-status" data-sound-status role="status">
        {unavailable && !enabled ? 'sound unavailable' : !enabled ? 'sound off' : muted ? 'muted' : 'sound on'}
      </span>
    </div>
  );
}
