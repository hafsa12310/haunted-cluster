import { loadEngineConfig } from '../config/engine-config';
import type { AiCompletionRequest } from './ai-client';
import { ProviderAdapterService } from './provider-adapter.service';

const KEY = 'sk-test-SECRET-key-123';

const REQUEST: AiCompletionRequest = {
  system: 'system text',
  user: 'user text',
  model: 'test-model',
  timeoutMs: 1234,
};

function makeAdapter(extra: Record<string, string> = {}): ProviderAdapterService {
  const config = loadEngineConfig({
    PROMETHEUS_URL: 'http://prometheus:9090',
    SERVICE_CHAIN: 'orders',
    ORDERS_URL: 'http://orders:3001',
    NARRATOR_API_KEY: KEY,
    ...extra,
  });
  return new ProviderAdapterService(config);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function okAnswer(content: string): Response {
  return jsonResponse({ choices: [{ message: { content } }] });
}

describe('ProviderAdapterService', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  function lastCall(): { url: string; init: RequestInit } {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, init };
  }

  it('posts to the default base URL with the request body', async () => {
    fetchMock.mockResolvedValue(okAnswer('boo'));
    const text = await makeAdapter().complete(REQUEST);

    expect(text).toBe('boo');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init } = lastCall();
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'test-model',
      messages: [
        { role: 'system', content: 'system text' },
        { role: 'user', content: 'user text' },
      ],
      max_tokens: 200,
    });
  });

  it('uses NARRATOR_BASE_URL and strips a trailing slash', async () => {
    fetchMock.mockResolvedValue(okAnswer('boo'));
    await makeAdapter({ NARRATOR_BASE_URL: 'http://localhost:9999/v9/' }).complete(REQUEST);
    expect(lastCall().url).toBe('http://localhost:9999/v9/chat/completions');
  });

  it('puts the key only in the Authorization header', async () => {
    fetchMock.mockResolvedValue(okAnswer('boo'));
    await makeAdapter().complete(REQUEST);

    const { url, init } = lastCall();
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(url).not.toContain(KEY);
    expect(init.body as string).not.toContain(KEY);
    const others = Object.entries(headers).filter(([name]) => name !== 'Authorization');
    for (const [, value] of others) expect(value).not.toContain(KEY);
  });

  it('throws on a non-2xx status without leaking the key', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: KEY }, 401));
    const error = await makeAdapter().complete(REQUEST).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('401');
    expect((error as Error).message).not.toContain(KEY);
  });

  it('throws on a network error without leaking the key', async () => {
    fetchMock.mockRejectedValue(new TypeError(`fetch failed for ${KEY}`));
    const error = await makeAdapter().complete(REQUEST).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).not.toBe('TimeoutError');
    expect((error as Error).message).not.toContain(KEY);
  });

  it('keeps TimeoutError distinguishable on timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    const error = await makeAdapter().complete(REQUEST).catch((e: Error) => e);
    expect((error as Error).name).toBe('TimeoutError');
    expect((error as Error).message).toContain('1234');
  });

  it('throws on an unreadable body', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }));
    await expect(makeAdapter().complete(REQUEST)).rejects.toThrow(/unreadable/);
  });

  it.each([
    ['no choices', {}],
    ['empty choices', { choices: [] }],
    ['no message', { choices: [{}] }],
    ['non-string content', { choices: [{ message: { content: 5 } }] }],
    ['empty content', { choices: [{ message: { content: '' } }] }],
    ['whitespace content', { choices: [{ message: { content: '  \n' } }] }],
  ])('throws on an empty answer (%s)', async (_label, body) => {
    fetchMock.mockResolvedValue(jsonResponse(body));
    await expect(makeAdapter().complete(REQUEST)).rejects.toThrow(/empty answer/);
  });
});
