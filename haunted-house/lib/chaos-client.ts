// Chaos client: the only code that sends chaos requests, and only to the engine's /api/chaos/ proxy.
import type { ChaosAction, ServiceName } from '@haunted-cluster/shared';
import { RATE_LIMIT_DEFAULT_WAIT_S, RETRY_AFTER_MAX_S } from './constants';

export type ChaosButton = 'latency' | 'errors' | 'memory-leak' | 'crash' | 'reset';

export const CHAOS_PRESETS = {
  latency: { path: 'latency', action: 'latency' as ChaosAction, body: { ms: 1500 } },
  errors: { path: 'error-rate', action: 'error-rate' as ChaosAction, body: { percentage: 50 } },
  'memory-leak': { path: 'memory-leak', action: 'memory-leak' as ChaosAction, body: { enabled: true } },
  crash: { path: 'crash', action: 'crash' as ChaosAction },
  reset: { path: 'reset', action: 'reset' as ChaosAction },
} as const;

export type ChaosOutcome =
  | { kind: 'ok'; service: ServiceName; action: ChaosAction }
  | { kind: 'rejected'; message: string }
  | { kind: 'rate-limited'; waitSeconds: number; waitKnown: boolean }
  | { kind: 'service-unreachable' }
  | { kind: 'engine-error'; status: number }
  | { kind: 'engine-unreachable' };

export interface ChaosDeps {
  fetchImpl: typeof fetch;
  engineUrl: string;
  timeoutMs: number;
}

export type ResetAllOutcome =
  | { kind: 'ok'; results: { service: ServiceName; ok: boolean }[] }
  | { kind: 'rate-limited'; waitSeconds: number; waitKnown: boolean }
  | { kind: 'failed' };

/** Returns whole seconds (1 to 3600) when the header is plain digits in range, else null. */
export function parseRetryAfter(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header)) return null;
  const value = Number(header);
  return value >= 1 && value <= RETRY_AFTER_MAX_S ? value : null;
}

function rateLimited(retryAfter: string | null): { kind: 'rate-limited'; waitSeconds: number; waitKnown: boolean } {
  const parsed = parseRetryAfter(retryAfter);
  return parsed === null
    ? { kind: 'rate-limited', waitSeconds: RATE_LIMIT_DEFAULT_WAIT_S, waitKnown: false }
    : { kind: 'rate-limited', waitSeconds: parsed, waitKnown: true };
}

function rejectionMessage(status: number, body: unknown): string {
  const fallback = `request rejected (${status})`;
  if (typeof body !== 'object' || body === null) return fallback;
  const message = (body as { message?: unknown }).message;
  if (typeof message === 'string' && message.length > 0) return message;
  if (Array.isArray(message)) {
    const parts = message.filter((m): m is string => typeof m === 'string');
    if (parts.length > 0) return parts.join(', ');
  }
  return fallback;
}

/** Pure mapping from an HTTP status to exactly one outcome. */
export function classifyStatus(
  status: number,
  body: unknown,
  retryAfter: string | null,
  service: ServiceName,
  action: ChaosAction,
): ChaosOutcome {
  if (status >= 200 && status < 300) return { kind: 'ok', service, action };
  if (status === 429) return rateLimited(retryAfter);
  if (status === 502 || status === 504) return { kind: 'service-unreachable' };
  if (status >= 400 && status < 500) return { kind: 'rejected', message: rejectionMessage(status, body) };
  return { kind: 'engine-error', status };
}

function baseUrl(engineUrl: string): string {
  return engineUrl.replace(/\/+$/, '');
}

/** One POST with a timeout. Throws on network failure or abort. Never retries. */
async function post(deps: ChaosDeps, url: string, body?: unknown): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    const init: RequestInit = { method: 'POST', signal: controller.signal };
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    return await deps.fetchImpl(url, init);
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null; // body absent or not JSON; callers fall back to status-only handling
  }
}

export async function sendChaos(deps: ChaosDeps, service: ServiceName, button: ChaosButton): Promise<ChaosOutcome> {
  const preset: { path: string; action: ChaosAction; body?: unknown } = CHAOS_PRESETS[button];
  const url = `${baseUrl(deps.engineUrl)}/api/chaos/${encodeURIComponent(service)}/${preset.path}`;
  try {
    const response = await post(deps, url, preset.body);
    const body = response.ok ? null : await readJson(response);
    return classifyStatus(response.status, body, response.headers.get('retry-after'), service, preset.action);
  } catch {
    return { kind: 'engine-unreachable' };
  }
}

export async function sendResetAll(deps: ChaosDeps): Promise<ResetAllOutcome> {
  const url = `${baseUrl(deps.engineUrl)}/api/chaos/reset-all`;
  try {
    const response = await post(deps, url);
    if (response.status === 429) return rateLimited(response.headers.get('retry-after'));
    if (!response.ok) return { kind: 'failed' };
    const body = await readJson(response);
    const raw = typeof body === 'object' && body !== null ? (body as { results?: unknown }).results : undefined;
    if (!Array.isArray(raw)) return { kind: 'ok', results: [] };
    const results: { service: ServiceName; ok: boolean }[] = [];
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { service, ok } = entry as { service?: unknown; ok?: unknown };
      if (typeof service === 'string' && typeof ok === 'boolean') {
        results.push({ service: service as ServiceName, ok });
      }
    }
    return { kind: 'ok', results };
  } catch {
    return { kind: 'failed' };
  }
}
