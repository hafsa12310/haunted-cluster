import { act, renderHook } from '@testing-library/react';
import type { AudioEngine } from '../audio/audio-engine';
import type { AudioMapping } from '../audio/types';
import { useAudio } from './useAudio';

const mapping = (ambient: number): AudioMapping => ({
  ambient,
  whispers: 0,
  screams: 0,
  heartbeat: { level: 0, bpm: 0 },
  lostContactTone: 0,
  silence: false,
  whisperRoom: null,
  screamRoom: null,
  state: 'live',
});

function fakeEngine(startImpl: () => Promise<void> = () => Promise.resolve()) {
  const engine = {
    start: jest.fn(startImpl),
    apply: jest.fn(),
    setMuted: jest.fn(),
    dispose: jest.fn(),
  };
  return engine satisfies AudioEngine;
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useAudio', () => {
  afterEach(() => setVisibility('visible'));

  it('does not create or start the engine before enable()', () => {
    const engine = fakeEngine();
    const factory = jest.fn(() => engine);
    const { result } = renderHook(() => useAudio(mapping(0.2), factory));
    expect(factory).not.toHaveBeenCalled();
    expect(engine.start).not.toHaveBeenCalled();
    expect(result.current.enabled).toBe(false);
  });

  it('starts on enable(), applies the mapping and follows changes', async () => {
    const engine = fakeEngine();
    const { result, rerender } = renderHook(({ m }) => useAudio(m, () => engine), {
      initialProps: { m: mapping(0.2) },
    });
    await act(async () => result.current.enable());
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(result.current.enabled).toBe(true);
    expect(result.current.unavailable).toBe(false);
    const next = mapping(0.8);
    rerender({ m: next });
    expect(engine.apply).toHaveBeenLastCalledWith(next);
  });

  it('sets unavailable on start failure and allows a retry', async () => {
    const engine = fakeEngine();
    engine.start.mockRejectedValueOnce(new Error('no audio'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { result } = renderHook(() => useAudio(mapping(0.2), () => engine));
    await act(async () => result.current.enable());
    expect(result.current.unavailable).toBe(true);
    expect(result.current.enabled).toBe(false);
    await act(async () => result.current.enable());
    expect(engine.start).toHaveBeenCalledTimes(2);
    expect(result.current.unavailable).toBe(false);
    expect(result.current.enabled).toBe(true);
    warn.mockRestore();
  });

  it('toggles mute on the engine', async () => {
    const engine = fakeEngine();
    const { result } = renderHook(() => useAudio(mapping(0.2), () => engine));
    await act(async () => result.current.enable());
    act(() => result.current.toggleMute());
    expect(result.current.muted).toBe(true);
    expect(engine.setMuted).toHaveBeenLastCalledWith(true);
    act(() => result.current.toggleMute());
    expect(result.current.muted).toBe(false);
    expect(engine.setMuted).toHaveBeenLastCalledWith(false);
  });

  it('re-applies the current mapping when the page becomes visible', async () => {
    const engine = fakeEngine();
    const current = mapping(0.5);
    const { result } = renderHook(() => useAudio(current, () => engine));
    await act(async () => result.current.enable());
    act(() => setVisibility('hidden'));
    engine.apply.mockClear();
    act(() => setVisibility('visible'));
    expect(engine.apply).toHaveBeenCalledTimes(1);
    expect(engine.apply).toHaveBeenCalledWith(current);
  });

  it('disposes the engine on unmount', async () => {
    const engine = fakeEngine();
    const { result, unmount } = renderHook(() => useAudio(mapping(0.2), () => engine));
    await act(async () => result.current.enable());
    unmount();
    expect(engine.dispose).toHaveBeenCalledTimes(1);
  });
});
