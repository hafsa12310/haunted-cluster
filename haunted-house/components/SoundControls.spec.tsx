import { fireEvent, render, screen } from '@testing-library/react';
import { SoundControls } from './SoundControls';

const noop = (): void => undefined;

describe('SoundControls', () => {
  it('shows enable sound and the "sound off" text before enabling', () => {
    const onEnable = jest.fn();
    render(<SoundControls enabled={false} muted={false} unavailable={false} onEnable={onEnable} onToggleMute={noop} />);
    expect(screen.getByText('sound off')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /enable sound/i }));
    expect(onEnable).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull();
  });

  it('shows a Mute toggle with aria-pressed and a muted text', () => {
    const onToggleMute = jest.fn();
    const { rerender } = render(
      <SoundControls enabled muted={false} unavailable={false} onEnable={noop} onToggleMute={onToggleMute} />,
    );
    const button = screen.getByRole('button', { name: 'Mute' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.tagName).toBe('BUTTON');
    fireEvent.click(button);
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    rerender(<SoundControls enabled muted unavailable={false} onEnable={noop} onToggleMute={onToggleMute} />);
    expect(screen.getByRole('button', { name: 'Mute' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('muted')).not.toBeNull();
  });

  it('shows "sound unavailable" and keeps the enable button for retry', () => {
    const onEnable = jest.fn();
    render(<SoundControls enabled={false} muted={false} unavailable onEnable={onEnable} onToggleMute={noop} />);
    expect(screen.getByText('sound unavailable')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /enable sound/i }));
    expect(onEnable).toHaveBeenCalledTimes(1);
  });
});
