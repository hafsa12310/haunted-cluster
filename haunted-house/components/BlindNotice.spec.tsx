import { render, screen } from '@testing-library/react';
import { BlindNotice } from './BlindNotice';

describe('BlindNotice', () => {
  it('shows the ghost-cannot-see notice for a blind snapshot', () => {
    render(<BlindNotice blind hasSnapshot roomCount={3} />);
    expect(screen.getByRole('status').textContent).toMatch(/the ghost cannot see/i);
  });

  it('shows the waiting message with no snapshot', () => {
    render(<BlindNotice blind={false} hasSnapshot={false} roomCount={0} />);
    expect(screen.getByRole('status').textContent).toMatch(/waiting for the first poll/i);
  });

  it('shows the waiting message when a snapshot has zero rooms', () => {
    render(<BlindNotice blind={false} hasSnapshot roomCount={0} />);
    expect(screen.getByRole('status').textContent).toMatch(/waiting for the first poll/i);
  });

  it('renders nothing for a normal snapshot', () => {
    const { container } = render(<BlindNotice blind={false} hasSnapshot roomCount={3} />);
    expect(container.firstChild).toBeNull();
  });
});
