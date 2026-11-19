import { render, screen } from '@testing-library/react';
import { HouseScene } from './HouseScene';
import { RoomFacade } from './RoomFacade';
import type { RoomStatus } from '../state/selectors';

describe('HouseScene', () => {
  it('draws the scene layers and sets atmosphere custom properties', () => {
    const { container } = render(<HouseScene dread={0.5} reducedMotion={false} />);
    for (const c of ['scene-sky', 'scene-roof', 'scene-wall', 'scene-fog', 'scene-ground']) {
      expect(container.querySelector(`.${c}`)).not.toBeNull();
    }
    const root = container.querySelector<HTMLElement>('.house-scene');
    expect(Number(root?.style.getPropertyValue('--darkness'))).toBeCloseTo(0.45);
    expect(Number(root?.style.getPropertyValue('--fog'))).toBeCloseTo(0.45);
    expect(root?.style.getPropertyValue('--flicker')).not.toBe('');
  });

  it('shows bats only when flicker exceeds 0.5', () => {
    const low = render(<HouseScene dread={0.5} reducedMotion={false} />);
    expect(low.container.querySelector('.scene-bats')).toBeNull();
    low.unmount();
    const high = render(<HouseScene dread={1} reducedMotion={false} />);
    expect(high.container.querySelector('.scene-bats')).not.toBeNull();
  });

  it('marks the scene static under reduced motion', () => {
    const { container } = render(<HouseScene dread={1} reducedMotion />);
    expect(container.querySelector('.house-scene')?.getAttribute('data-motion')).toBe('static');
  });
});

describe('RoomFacade', () => {
  const expected: Record<RoomStatus, string> = {
    healthy: 'lit',
    degraded: 'cracked',
    critical: 'boarded',
    down: 'dark',
    unknown: 'fogged',
  };

  it.each(Object.keys(expected) as RoomStatus[])('draws a distinct window and text for %s', (status) => {
    const { container } = render(<RoomFacade service="orders" status={status} reducedMotion={false} />);
    expect(container.querySelector(`[data-window="${expected[status]}"]`)).not.toBeNull();
    expect(screen.getByText(status, { exact: false })).not.toBeNull();
  });

  it('shows "?" for unknown and does not animate down rooms', () => {
    const unknown = render(<RoomFacade service="gateway" status="unknown" />);
    expect(unknown.container.textContent).toContain('?');
    unknown.unmount();
    const down = render(<RoomFacade service="gateway" status="down" reducedMotion={false} />);
    expect(down.container.querySelector('svg')?.getAttribute('data-animated')).toBe('false');
  });

  it('is static for a healthy room under reduced motion', () => {
    const { container } = render(<RoomFacade service="payments" status="healthy" reducedMotion />);
    expect(container.querySelector('svg')?.getAttribute('data-animated')).toBe('false');
  });
});
