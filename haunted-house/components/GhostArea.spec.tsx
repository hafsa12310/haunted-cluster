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

  it('renders narrator and rule-based messages with identical structure in one live region', () => {
    render(
      <GhostArea
        messages={[
          msg('n', 'narrated text', { source: 'narrator' }),
          msg('r', 'rule text', { source: 'incident:opened' }),
        ]}
      />,
    );
    const [narrator, rule] = screen.getAllByRole('listitem');
    const log = screen.getByTestId('ghost-log');
    expect(log.contains(narrator)).toBe(true);
    expect(log.contains(rule)).toBe(true);
    expect(narrator.parentElement).toBe(rule.parentElement);

    // Normalise the only two permitted differences, then compare the markup.
    const normalise = (li: Element): string => {
      const clone = li.cloneNode(true) as Element;
      clone.removeAttribute('data-source');
      const text = clone.querySelector('.ghost-text');
      if (text) text.textContent = '';
      return clone.outerHTML;
    };
    expect(narrator.getAttribute('data-source')).toBe('narrator');
    expect(rule.getAttribute('data-source')).toBe('incident:opened');
    expect(normalise(narrator)).toBe(normalise(rule));
    expect(narrator.querySelector('.ghost-text')?.textContent).toBe('narrated text');
    expect(rule.querySelector('.ghost-text')?.textContent).toBe('rule text');
  });

  it('renders HTML in a narrator message as literal characters', () => {
    const text = '<img src=x onerror=alert(1)> <b>bold</b>';
    const { container } = render(<GhostArea messages={[msg('n', text, { source: 'narrator' })]} />);
    expect(screen.getByRole('listitem').textContent).toContain(text);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });
  it('shows an empty state and keeps the live region', () => {
    render(<GhostArea messages={[]} />);
    expect(screen.getByTestId('no-ghost-messages')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByTestId('ghost-log').getAttribute('aria-live')).toBe('polite');
  });
});
