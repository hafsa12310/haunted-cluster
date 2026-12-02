import { loadEngineConfig } from '../config/engine-config';
import { ProviderError, type AiCompletionRequest } from './ai-client';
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
      max_completion_tokens: 1024,
      reasoning_effort: 'low',
    });
  });

  it('keeps the fixed token budget regardless of NARRATOR_MAX_CHARS', async () => {
    fetchMock.mockResolvedValue(okAnswer('boo'));
    await makeAdapter({ NARRATOR_MAX_CHARS: '500' }).complete(REQUEST);
    const body = JSON.parse(lastCall().init.body as string) as Record<string, unknown>;
    expect(body.max_completion_tokens).toBe(1024);
    expect(body).not.toHaveProperty('max_tokens');
  });

  it('ignores message.reasoning: not returned and not logged', async () => {
    const secretThoughts = 'REASONING-SENTINEL-do-not-leak';
    const spies = (['log', 'warn', 'error', 'debug', 'info'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(() => undefined),
    );
    try {
      fetchMock.mockResolvedValue(
        jsonResponse({
          choices: [
            { message: { content: 'the answer', reasoning: secretThoughts }, finish_reason: 'stop' },
          ],
        }),
      );
      const text = await makeAdapter().complete(REQUEST);
      expect(text).toBe('the answer');
      expect(text).not.toContain(secretThoughts);
      for (const spy of spies) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(secretThoughts);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('does not use reasoning when content is empty', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [{ message: { content: '', reasoning: 'thinking' }, finish_reason: 'length' }],
      }),
    );
    const error = (await makeAdapter().complete(REQUEST).catch((e: unknown) => e)) as ProviderError;
    expect(error.info).toEqual({ status: 200, empty: true, finishReason: 'length' });
    expect(JSON.stringify(error.info)).not.toContain('thinking');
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

  it('carries status, error code and type from the provider error body, not its message', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { message: `bad key ${KEY}`, type: 'invalid_request_error', code: 'insufficient_quota' } },
        429,
      ),
    );
    const error = await makeAdapter().complete(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).info).toEqual({
      status: 429,
      code: 'insufficient_quota',
      type: 'invalid_request_error',
    });
    expect(JSON.stringify((error as ProviderError).info)).not.toContain(KEY);
  });

  it('drops provider code/type values that are not short identifiers', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { type: 'a long sentence with spaces', code: KEY + ' x' } }, 400),
    );
    const error = (await makeAdapter().complete(REQUEST).catch((e: unknown) => e)) as ProviderError;
    expect(error.info).toEqual({ status: 400, code: undefined, type: undefined });
  });

  it('flags an empty answer and reports the finish reason', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }),
    );
    const error = (await makeAdapter().complete(REQUEST).catch((e: unknown) => e)) as ProviderError;
    expect(error.info).toEqual({ status: 200, empty: true, finishReason: 'length' });
  });

  it('reports the network cause code without the message', async () => {
    const failure = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    fetchMock.mockRejectedValue(failure);
    const error = (await makeAdapter().complete(REQUEST).catch((e: unknown) => e)) as ProviderError;
    expect(error.info.cause).toBe('ECONNREFUSED');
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
