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
