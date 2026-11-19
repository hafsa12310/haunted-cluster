'use client';

// Thin React shell over the Audio_Engine. Requirements: 6.1, 6.2, 6.4, 6.18, 6.19.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createAudioEngine, type AudioEngine } from '../audio/audio-engine';
import type { AudioMapping } from '../audio/types';

export interface UseAudio {
  /** True once the engine started from the enable click. */
  enabled: boolean;
  muted: boolean;
  /** True when the engine failed to start; enable() stays callable to retry. */
  unavailable: boolean;
  /** Call only from the "enable sound" click handler. */
  enable: () => Promise<void>;
  toggleMute: () => void;
}

/**
 * @param mapping the AudioMapping that also drives deriveCues
 * @param createEngine engine factory; tests inject a fake. The default engine
 *   loads Tone.js only inside start(), so nothing loads before the click (6.1).
 */
export function useAudio(
  mapping: AudioMapping,
  createEngine: () => AudioEngine = createAudioEngine,
): UseAudio {
  const [enabled, setEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const engineRef = useRef<AudioEngine | null>(null);
  const mappingRef = useRef(mapping);
  const mutedRef = useRef(muted);
  const mountedRef = useRef(true);
  mappingRef.current = mapping;
  mutedRef.current = muted;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const enable = useCallback(async (): Promise<void> => {
    if (!engineRef.current) engineRef.current = createEngine();
    const engine = engineRef.current;
    try {
      await engine.start();
    } catch (error) {
      console.warn('useAudio: engine failed to start', error);
      if (mountedRef.current) setUnavailable(true);
      return;
    }
    if (!mountedRef.current) return;
    engine.setMuted(mutedRef.current);
    engine.apply(mappingRef.current);
    setUnavailable(false);
    setEnabled(true);
  }, [createEngine]);

  const toggleMute = useCallback((): void => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    engineRef.current?.setMuted(next);
  }, []);

  // Follow the mapping once enabled.
  useEffect(() => {
    if (enabled) engineRef.current?.apply(mapping);
  }, [enabled, mapping]);

  // Re-apply current levels when the page becomes visible. No event replay (6.19).
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;
    const onChange = (): void => {
      if (document.visibilityState === 'visible') engineRef.current?.apply(mappingRef.current);
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [enabled]);

  return { enabled, muted, unavailable, enable, toggleMute };
}
