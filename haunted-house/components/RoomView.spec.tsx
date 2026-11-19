import { render, screen } from '@testing-library/react';
import { RoomGrid, RoomView } from './RoomView';
import type { RoomView as RoomViewModel } from '../state/selectors';

function room(overrides: Partial<RoomViewModel> = {}): RoomViewModel {
  return {
    service: 'orders',
    status: 'healthy',
    score: 91,
    metrics: { latency: '120 ms', errorRate: '0.5 %', rss: '88 MB', requestRate: '4.0 req/s', score: '91' },
    anomalies: [],
    countdown: null,
    highlighted: false,
    chaosMark: null,
    stale: false,
    ...overrides,
  };
}

describe('RoomView', () => {
  it('shows name, status text, metrics and the status attributes', () => {
    const { container } = render(<RoomView room={room()} reducedMotion />);
    const el = container.querySelector('section.room');
    expect(el?.getAttribute('data-status')).toBe('healthy');
    expect(el?.getAttribute('data-dark')).toBe('false');
    expect(screen.getByRole('heading', { name: 'orders' })).not.toBeNull();
    expect(container.querySelector('.room-status-text')?.textContent).toBe('healthy');
    expect(container.querySelector('[data-metric="latency"]')?.textContent).toBe('120 ms');
    expect(container.querySelector('[data-metric="score"]')?.textContent).toBe('91');
  });

  it('marks a down room dark and shows dashes for missing metrics', () => {
    const dashes = { latency: '—', errorRate: '—', rss: '—', requestRate: '—', score: '—' };
    const { container } = render(<RoomView room={room({ status: 'down', metrics: dashes })} reducedMotion />);
    expect(container.querySelector('section.room')?.getAttribute('data-dark')).toBe('true');
    expect(container.querySelector('[data-metric="rss"]')?.textContent).toBe('—');
  });

  it('renders anomaly, forecast and chaos badges with aria-labels', () => {
    render(
      <RoomView
        reducedMotion
        room={room({
          anomalies: [{ signal: 'rssMb', label: 'rssMb 250 MB (ewma)', ariaLabel: 'orders rssMb anomaly' }],
          countdown: { text: 'orders dies in ~45 s (est.)', ariaLabel: 'orders estimated 45 seconds' },
          chaosMark: 'crash',
        })}
      />,
    );
    expect(screen.getByLabelText('orders rssMb anomaly').textContent).toBe('rssMb 250 MB (ewma)');
    expect(screen.getByLabelText('orders estimated 45 seconds').textContent).toContain('~45 s (est.)');
    expect(screen.getByText('chaos: crash')).not.toBeNull();
  });

  it('shows the suspected-root highlight and cue marks only when asked', () => {
    const plain = render(<RoomView room={room()} reducedMotion />);
    expect(plain.container.querySelector('[data-cue]')).toBeNull();
    expect(screen.queryByText('suspected root')).toBeNull();
    plain.unmount();
    const { container } = render(<RoomView room={room({ highlighted: true })} whispers screams reducedMotion />);
    expect(container.querySelector('section.room')?.getAttribute('data-highlighted')).toBe('true');
    expect(screen.getByText('suspected root')).not.toBeNull();
    expect(container.querySelector('[data-cue="whispers"]')).not.toBeNull();
    expect(container.querySelector('[data-cue="screams"]')).not.toBeNull();
  });
});

describe('RoomGrid', () => {
  it('sets --room-count and the minmax rule', () => {
    const { container } = render(<RoomGrid roomCount={3} />);
    expect(container.querySelector<HTMLElement>('.floors')?.style.getPropertyValue('--room-count')).toBe('3');
    expect(container.querySelector('style')?.textContent).toContain(
      'minmax(max(220px, calc(100% / var(--room-count) - 1px)), 1fr)',
    );
  });
});
