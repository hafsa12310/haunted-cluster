/**
 * Provider adapter: one OpenAI-compatible `POST {baseUrl}/chat/completions`
 * with the built-in `fetch`. The API key appears only in the Authorization
 * header; error messages never contain it. The default provider URL lives in
 * the config (engine-config.ts), not here.
 *
 * Requirements: ghost-narrator 6.5, 6.6, 8.1, 8.3, 8.10
 */

import { Inject, Injectable } from '@nestjs/common';
import { ENGINE_CONFIG } from '../config/config.module';
import type { EngineConfig } from '../config/engine-config';
import { ProviderError, safeToken, type AiClient, type AiCompletionRequest } from './ai-client';

/**
 * Fixed completion budget. Reasoning models spend tokens on hidden thinking
 * before the answer, so a budget derived from NARRATOR_MAX_CHARS would cut the
 * answer off. The validator already enforces the character limit.
 */
const MAX_COMPLETION_TOKENS = 1024;

/** Keeps the model's hidden reasoning short; only `message.content` is ever read. */
const REASONING_EFFORT = 'low';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

@Injectable()
export class ProviderAdapterService implements AiClient {
  private readonly endpoint: string;

  constructor(@Inject(ENGINE_CONFIG) private readonly config: EngineConfig) {
    this.endpoint = `${config.narrator.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  async complete(request: AiCompletionRequest): Promise<string> {
    const { apiKey } = this.config.narrator;
    const body = JSON.stringify({
      model: request.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
      max_completion_tokens: MAX_COMPLETION_TOKENS,
      reasoning_effort: REASONING_EFFORT,
    });

    let response: Response;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body,
        signal: AbortSignal.timeout(request.timeoutMs),
      });
    } catch (error) {
      // AbortSignal.timeout rejects with a DOMException named TimeoutError.
      // Checked by name: fetch's errors can come from another realm.
      if (isRecord(error) && error.name === 'TimeoutError') {
        const timeout = new Error(`Narrator provider timed out after ${request.timeoutMs}ms`);
        timeout.name = 'TimeoutError';
        throw timeout;
      }
      // Only the error name is reported: the message could echo request details.
      const name = isRecord(error) && typeof error.name === 'string' ? error.name : 'Error';
      const cause = isRecord(error) && isRecord(error.cause) ? safeToken(error.cause.code) : undefined;
      throw new ProviderError(`Narrator provider request failed: ${name}`, {
        cause: cause ?? safeToken(name),
      });
    }

    if (!response.ok) {
      const { code, type } = await readErrorFields(response);
      throw new ProviderError(`Narrator provider returned HTTP ${response.status}`, {
        status: response.status,
        code,
        type,
      });
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new ProviderError('Narrator provider response body was unreadable', {
        status: response.status,
      });
    }

    const content = extractContent(parsed);
    if (content === undefined || content.trim() === '') {
      throw new ProviderError('Narrator provider returned an empty answer', {
        status: response.status,
        empty: true,
        finishReason: extractFinishReason(parsed),
      });
    }
    return content;
  }
}

/** Reads only `error.code` and `error.type` from an error body; never the message text. */
async function readErrorFields(
  response: Response,
): Promise<{ code?: string; type?: string }> {
  try {
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body.error)) return {};
    return { code: safeToken(body.error.code), type: safeToken(body.error.type) };
  } catch {
    return {};
  }
}

function extractFinishReason(parsed: unknown): string | undefined {
  if (!isRecord(parsed) || !Array.isArray(parsed.choices)) return undefined;
  const first: unknown = parsed.choices[0];
  return isRecord(first) ? safeToken(first.finish_reason) : undefined;
}

function extractContent(parsed: unknown): string | undefined {
  if (!isRecord(parsed) || !Array.isArray(parsed.choices)) return undefined;
  const first: unknown = parsed.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) return undefined;
  const content = first.message.content;
  return typeof content === 'string' ? content : undefined;
}
