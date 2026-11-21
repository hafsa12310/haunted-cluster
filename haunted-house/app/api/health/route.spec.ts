/**
 * @jest-environment node
 */
import { GET } from './route';

describe('GET /api/health', () => {
  it('answers 200 with the service body and makes no network call', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const response = GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', service: 'haunted-house' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
