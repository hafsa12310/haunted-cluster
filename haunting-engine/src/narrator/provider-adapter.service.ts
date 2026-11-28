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
import type { AiClient, AiCompletionRequest } from './ai-client';

/** Rough characters-per-token ratio used to size `max_tokens` from NARRATOR_MAX_CHARS. */
const CHARS_PER_TOKEN = 2;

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
    const { apiKey, maxChars } = this.config.narrator;
    const body = JSON.stringify({
      model: request.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
      max_tokens: Math.ceil(maxChars / CHARS_PER_TOKEN),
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
      throw new Error(`Narrator provider request failed: ${name}`);
    }

    if (!response.ok) {
      throw new Error(`Narrator provider returned HTTP ${response.status}`);
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new Error('Narrator provider response body was unreadable');
    }

    const content = extractContent(parsed);
    if (content === undefined || content.trim() === '') {
      throw new Error('Narrator provider returned an empty answer');
    }
    return content;
  }
}

function extractContent(parsed: unknown): string | undefined {
  if (!isRecord(parsed) || !Array.isArray(parsed.choices)) return undefined;
  const first: unknown = parsed.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) return undefined;
  const content = first.message.content;
  return typeof content === 'string' ? content : undefined;
}
