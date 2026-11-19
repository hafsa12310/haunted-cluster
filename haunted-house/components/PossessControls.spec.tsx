import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useChaosControls } from '../hooks/useChaosControls';
import type { ConnectionState } from '../state/connection';
import { PossessControls } from './PossessControls';
import { ResetAllControl } from './ResetAllControl';

function Harness(props: { connection: ConnectionState; fetchImpl: typeof fetch; down?: boolean }): ReactElement {
  const c = useChaosControls({ connection: props.connection, fetchImpl: props.fetchImpl, engineUrl: 'http://e' });
  return (
    <div>
      <PossessControls
        service="orders"
        down={props.down === true}
        disabled={c.isDisabled('orders')}
        inFlight={c.ui.services.orders?.inFlight === true}
        result={c.serviceResult('orders')}
        rateLimited={c.rateLimited}
        rateLimitSeconds={c.rateLimitSeconds}
        onAction={c.send}
      />
      <ResetAllControl
        services={['gateway', 'orders']}
        disabled={c.isResetAllDisabled}
        inFlight={c.ui.resetAll.inFlight}
        result={c.resetAllResult}
        onResetAll={c.resetAll}
      />
    </div>
  );
}

function response(status: number, headers: Record<string, string> = {}, body: unknown = {}): Response {
  // jsdom has no Response; the client only reads status, ok, headers.get and json().
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string): string | null => headers[name.toLowerCase()] ?? null },
    json: async (): Promise<unknown> => body,
  } as unknown as Response;
}

describe('PossessControls', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows five labelled buttons, all disabled unless connected', () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const { rerender } = render(<Harness connection="lost_contact" fetchImpl={fetchImpl} />);
    const labels = ['latency', 'errors', 'memory leak', 'crash', 'reset'];
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(6);
    for (const label of labels) {
      expect(buttons.some((b) => b.textContent === label)).toBe(true);
    }
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    rerender(<Harness connection="connected" fetchImpl={fetchImpl} />);
    expect(screen.getAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('sends one request, shows the result in the polite region and removes it after 6 s', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200)) as unknown as typeof fetch;
    render(<Harness connection="connected" fetchImpl={fetchImpl} />);
    fireEvent.click(screen.getByText('crash'));
    expect(screen.getByTestId('busy-orders')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    const region = document.getElementById('result-orders') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('orders: crash succeeded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // The clock re-arms after each deadline (cooldown at 3 s, result expiry at 6 s), so advance in steps.
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(region.textContent).toBe('orders: crash succeeded');
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(region.textContent).toBe('');
  });

  it('shows the ghost-needs-rest message with the wait, locks everything, counts down and does not retry', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(429, { 'retry-after': '5' })) as unknown as typeof fetch;
    render(<Harness connection="connected" fetchImpl={fetchImpl} />);
    fireEvent.click(screen.getByText('latency'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.getElementById('result-orders')?.textContent).toMatch(/ghost needs rest.*5 seconds/);
    expect(screen.getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getByTestId('wait-orders').textContent).toMatch(/5 s left/);
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('wait-orders').textContent).toMatch(/3 s left/);
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.queryByTestId('wait-orders')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('lists a result per service from the latest snapshot after reset all', async () => {
    const body = { results: [{ service: 'gateway', ok: true }] };
    const fetchImpl = jest.fn().mockResolvedValue(response(200, {}, body)) as unknown as typeof fetch;
    render(<Harness connection="connected" fetchImpl={fetchImpl} />);
    fireEvent.click(screen.getByText('Reset all'));
    await act(async () => {
      await Promise.resolve();
    });
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['gateway: reset succeeded', 'orders: reset failed']);
  });

  it('names no service as reset when reset all fails', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(500)) as unknown as typeof fetch;
    render(<Harness connection="connected" fetchImpl={fetchImpl} />);
    fireEvent.click(screen.getByText('Reset all'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.getElementById('result-reset-all')?.textContent).toMatch(/did not complete/);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('marks controls in a down Room for the inverse focus ring', () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const { container } = render(<Harness connection="connected" fetchImpl={fetchImpl} down />);
    expect(container.querySelector('.possess')?.getAttribute('data-dark')).toBe('true');
    expect(container.querySelector('style')?.textContent).toContain('var(--focus-inverse)');
  });
});
