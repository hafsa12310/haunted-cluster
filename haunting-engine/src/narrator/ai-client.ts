/** One chat completion request sent to a model provider. */
export interface AiCompletionRequest {
  system: string;
  user: string;
  model: string;
  timeoutMs: number;
}

/** Provider-neutral text completion. Implementations throw on any failure. */
export interface AiClient {
  complete(request: AiCompletionRequest): Promise<string>;
}

/** Safe diagnostics for a failed provider call. Never holds prompt, response text or key. */
export interface ProviderErrorInfo {
  /** HTTP status, when the provider answered. */
  status?: number;
  /** Provider error `code`, e.g. `insufficient_quota`. Sanitized by `safeToken`. */
  code?: string;
  /** Provider error `type`, e.g. `invalid_request_error`. Sanitized by `safeToken`. */
  type?: string;
  /** True when the provider answered 2xx but with no usable text. */
  empty?: boolean;
  /** Provider `finish_reason` of the first choice (e.g. `length`), when readable. */
  finishReason?: string;
  /** Network error code (e.g. `ECONNREFUSED`) or error name for a failed request. */
  cause?: string;
}

/** Error thrown by a provider adapter, carrying only safe diagnostics. */
export class ProviderError extends Error {
  readonly info: ProviderErrorInfo;

  constructor(message: string, info: ProviderErrorInfo = {}) {
    super(message);
    this.name = 'ProviderError';
    this.info = info;
  }
}

const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Returns `value` only if it is a short identifier-like string, else undefined. */
export function safeToken(value: unknown): string | undefined {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : undefined;
}

/** Injection token for the `AiClient`. */
export const AI_CLIENT = Symbol('AI_CLIENT');

/**
 * Test-only; never imported by production code (mirrors intelligence/test-support.ts's convention).
 * Returns scripted text, delays or errors. It makes no network call.
 */
export class FakeAiClient implements AiClient {
  /** Every request received, in call order. */
  readonly calls: AiCompletionRequest[] = [];

  constructor(private readonly script: (request: AiCompletionRequest) => Promise<string>) {}

  complete(request: AiCompletionRequest): Promise<string> {
    this.calls.push(request);
    return this.script(request);
  }

  /** Always resolves with `value`. */
  static text(value: string): FakeAiClient {
    return new FakeAiClient(() => Promise.resolve(value));
  }

  /** Resolves with `value` after `ms` milliseconds (works with Jest fake timers). */
  static delayed(ms: number, value: string): FakeAiClient {
    return new FakeAiClient(
      () => new Promise<string>((resolve) => setTimeout(() => resolve(value), ms)),
    );
  }

  /** Always rejects with `error`. */
  static failing(error: Error): FakeAiClient {
    return new FakeAiClient(() => Promise.reject(error));
  }
}
