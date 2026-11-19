import { act, renderHook } from '@testing-library/react';
import { useDeadlineClock } from './useDeadlineClock';
import { usePageVisible } from './usePageVisible';
import { useReducedMotion } from './useReducedMotion';

describe('useDeadlineClock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(10_000);
  });
  afterEach(() => jest.useRealTimers());

  it('updates once at the nearest future deadline and then at the next one', () => {
    const { result } = renderHook(() => useDeadlineClock([12_000, 11_000, null, 5_000]));
    expect(result.current).toBe(10_000);
    act(() => jest.advanceTimersByTime(999));
    expect(result.current).toBe(10_000);
    act(() => jest.advanceTimersByTime(1));
    expect(result.current).toBe(11_000);
    act(() => jest.advanceTimersByTime(1000));
    expect(result.current).toBe(12_000);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ticks every second only while tick is true', () => {
    const { result, rerender } = renderHook(({ tick }) => useDeadlineClock([], { tick }), {
      initialProps: { tick: true },
    });
    act(() => jest.advanceTimersByTime(3000));
    expect(result.current).toBe(13_000);
    rerender({ tick: false });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('useReducedMotion', () => {
  it('reads matchMedia and follows changes', () => {
    let listener: ((e: MediaQueryListEvent) => void) | undefined;
    window.matchMedia = jest.fn().mockImplementation(() => ({
      matches: true,
      addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => {
        listener = l;
      },
      removeEventListener: jest.fn(),
    }));
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);
    act(() => listener?.({ matches: false } as MediaQueryListEvent));
    expect(result.current).toBe(false);
  });
});

describe('usePageVisible', () => {
  it('follows visibilitychange', () => {
    let state: DocumentVisibilityState = 'visible';
    jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    const { result } = renderHook(() => usePageVisible());
    expect(result.current).toBe(true);
    state = 'hidden';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(false);
  });
});
