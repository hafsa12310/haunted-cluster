import { render, screen, within } from '@testing-library/react';
import { GhostArea } from './GhostArea';
import type { GhostMessage } from '../state/ghost-messages';

const msg = (id: string, text: string, over: Partial<GhostMessage> = {}): GhostMessage => ({
  id,
  at: '2026-01-01T00:00:00.000Z',
  severity: 'info',
  source: 'chaos:triggered',
  text,
  ...over,
});

describe('GhostArea', () => {
  it('renders messages in the given order', () => {
    render(<GhostArea messages={[msg('a', 'first'), msg('b', 'second')]} />);
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('first'),
      expect.stringContaining('second'),
    ]);
  });

  it('wraps the list in an aria-live polite region', () => {
    render(<GhostArea messages={[msg('a', 'hi')]} />);
    const log = screen.getByTestId('ghost-log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(within(log).getByRole('list')).toBeTruthy();
  });

  it('shows severity as text', () => {
    render(<GhostArea messages={[msg('a', 'boo', { severity: 'alarm' })]} />);
    expect(screen.getByRole('listitem').textContent).toMatch(/alarm/i);
  });

  it('renders a narrator message in the same list', () => {
    render(
      <GhostArea
        messages={[msg('n', 'narrated', { source: 'narrator' }), msg('a', 'engine')]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute('data-source')).toBe('narrator');
    expect(items[0].parentElement).toBe(items[1].parentElement);
  });

  it('shows an empty state and keeps the live region', () => {
    render(<GhostArea messages={[]} />);
    expect(screen.getByTestId('no-ghost-messages')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByTestId('ghost-log').getAttribute('aria-live')).toBe('polite');
  });
});
