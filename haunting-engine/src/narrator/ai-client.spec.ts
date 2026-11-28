import { AI_CLIENT, AiCompletionRequest, FakeAiClient } from './ai-client';

const request: AiCompletionRequest = {
  system: 'sys',
  user: 'usr',
  model: 'm',
  timeoutMs: 1000,
};

describe('FakeAiClient', () => {
  it('exposes a unique injection token', () => {
    expect(typeof AI_CLIENT).toBe('symbol');
    expect(AI_CLIENT.description).toBe('AI_CLIENT');
  });

  it('returns scripted text and records the request', async () => {
    const client = FakeAiClient.text('hello');
    await expect(client.complete(request)).resolves.toBe('hello');
    expect(client.calls).toEqual([request]);
  });

  it('passes the request to a custom script', async () => {
    const client = new FakeAiClient((r) => Promise.resolve(`${r.model}:${r.user}`));
    await expect(client.complete(request)).resolves.toBe('m:usr');
  });

  it('rejects with the scripted error', async () => {
    const client = FakeAiClient.failing(new Error('boom'));
    await expect(client.complete(request)).rejects.toThrow('boom');
    expect(client.calls).toHaveLength(1);
  });

  it('resolves after the scripted delay', async () => {
    jest.useFakeTimers();
    try {
      const client = FakeAiClient.delayed(500, 'late');
      let result: string | undefined;
      const pending = client.complete(request).then((v) => {
        result = v;
      });
      await jest.advanceTimersByTimeAsync(499);
      expect(result).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);
      await pending;
      expect(result).toBe('late');
    } finally {
      jest.useRealTimers();
    }
  });
});
