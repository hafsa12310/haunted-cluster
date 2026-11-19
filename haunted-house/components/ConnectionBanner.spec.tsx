import { render, screen } from '@testing-library/react';
import { ConnectionBanner } from './ConnectionBanner';

describe('ConnectionBanner', () => {
  it('shows an alert while contact is lost', () => {
    render(<ConnectionBanner connection="lost_contact" />);
    expect(screen.getByRole('alert').textContent).toMatch(/lost contact/i);
  });

  it('renders nothing when connected', () => {
    const { container } = render(<ConnectionBanner connection="connected" />);
    expect(container.firstChild).toBeNull();
  });
});
