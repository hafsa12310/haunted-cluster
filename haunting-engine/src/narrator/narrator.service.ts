import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { NarrationPayload } from '@haunted-cluster/shared';
import { CLOCK, ENGINE_CONFIG, type Clock } from '../config/config.module';
import type { EngineConfig } from '../config/engine-config';
import { AI_CLIENT, ProviderError, type AiClient } from './ai-client';
import { decideCallAllowed, pruneCallTimestamps } from './call-budget';
import { cacheKey } from './cache-key';
import { buildNarrationFacts } from './narration-facts';
import { lookupCache, touchEntry, withEntry, type NarrationCache } from './narration-cache';
import { validateNarration } from './narration-validator';
import { NarratorMetricsService } from './narrator-metrics.service';
import type { NarrationKind, NarrationOutcome, TriggerEvent } from './narrator.types';
import { buildPrompt } from './prompt';

/**
 * Orchestrates one narration attempt per trigger (design.md, NarratorService).
 * Never rejects, makes at most one AI call per trigger, never retries and does
 * not know about EventsGateway: PollerService emits the returned payload.
 *
 * Requirements: R1.4, R1.8, R1.9, R2.1-2.3, R2.6-2.8, R4.8, R4.9, R5.1-5.3, R5.7, R5.8,
 * R6.1-6.3, R6.5-6.7, R7.3-7.5, R8.5, R8.6, R10.3-10.5
 */

const REDACTED = '[REDACTED]';

type Severity = NarrationPayload['severity'];

/** `narrator:<kind>:<ref>:<at>` */
export function buildNarrationId(kind: NarrationKind, ref: string, at: string): string {
  return `narrator:${kind}:${ref}:${at}`;
}

function severityFor(kind: NarrationKind): Severity {
  if (kind === 'opened') return 'alarm';
  if (kind === 'resolved') return 'info';
  return 'warning';
}

function refFor(trigger: TriggerEvent): string {
  return trigger.kind === 'forecast' ? trigger.forecast.service : trigger.incident.id;
}

/** Sentinel the timeout timer rejects with, to tell a timeout from a client error. */
class TimeoutMarker {}

interface TimeoutHandle {
  promise: Promise<never>;
  clear: () => void;
}

function startTimeout(ms: number): TimeoutHandle {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    handle = setTimeout(() => reject(new TimeoutMarker()), ms);
  });
  return {
    promise,
    clear: () => {
      if (handle !== undefined) clearTimeout(handle);
    },
  };
}

/** What one pipeline run decided. Recorded exactly once by `narrate`. */
interface Result {
  outcome: NarrationOutcome;
  /** Payload text to deliver; set for 'ai' and 'cache_hit'. */
  text?: string;
  /** Short, text-free detail for the log line (rejection reason or error class). */
  detail?: string;
}

@Injectable()
export class NarratorService implements OnModuleInit {
  // Class field, not a constructor parameter, so Nest does not try to inject it.
  private readonly logger = new Logger(NarratorService.name);

  private cache: NarrationCache = new Map();
  private callTimestampsMs: number[] = [];
  private readonly inFlight = new Set<string>();

  constructor(
    @Inject(ENGINE_CONFIG) private readonly config: EngineConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AI_CLIENT) private readonly aiClient: AiClient,
    private readonly metrics: NarratorMetricsService,
  ) {}

  onModuleInit(): void {
    if (!this.config.narrator.active) {
      this.safeLogInfo('narrator inactive');
    }
  }

  /** Resolves with the payload to emit, or null for every fallback. Never rejects. */
  async narrate(trigger: TriggerEvent): Promise<NarrationPayload | null> {
    const dedupKey = `${trigger.kind}:${refFor(trigger)}`;
    if (this.inFlight.has(dedupKey)) return null; // the first call records the outcome
    this.inFlight.add(dedupKey);

    const startedAt = this.safeNow();
    let result: Result;
    try {
      result = await this.run(trigger);
    } catch (error: unknown) {
      // R2.8: an unexpected throw becomes a fallback, never a rejection.
      result = { outcome: 'fallback_error', detail: this.describeError(error) };
    } finally {
      this.inFlight.delete(dedupKey);
    }

    // The payload is built before metric/log writes so they cannot change it (R10.5).
    let payload: NarrationPayload | null = null;
    if (result.text !== undefined) {
      try {
        payload = this.buildPayload(trigger, result.text);
      } catch (error: unknown) {
        this.safeLog('narrator payload build failed', error);
        result = { outcome: 'fallback_error', detail: 'payload build failed' };
      }
    }
    this.record(trigger.kind, result, startedAt);
    return payload;
  }

  private async run(trigger: TriggerEvent): Promise<Result> {
    const cfg = this.config.narrator;
    if (!cfg.active) return { outcome: 'fallback_inactive' };

    const facts = buildNarrationFacts(trigger);
    if (facts === null) return { outcome: 'fallback_error', detail: 'facts unavailable' };

    const now = this.clock.now();
    const key = cacheKey(trigger);
    const lookup = lookupCache(this.cache, key, now, cfg.cacheTtlSeconds, facts);
    if (lookup.kind === 'hit' && lookup.entry !== undefined) {
      this.cache = touchEntry(this.cache, key);
      return { outcome: 'cache_hit', text: lookup.entry.text };
    }

    this.callTimestampsMs = pruneCallTimestamps(now, this.callTimestampsMs);
    const decision = decideCallAllowed(
      now,
      this.callTimestampsMs,
      cfg.maxCallsPerMinute,
      cfg.maxCallsPerDay,
    );
    if (decision !== 'allowed') return { outcome: 'fallback_limit', detail: decision };
    this.callTimestampsMs.push(now); // R6.1: counted before the call, whatever its outcome

    const prompt = buildPrompt(facts);
    const timeout = startTimeout(cfg.timeoutMs);
    let text: string;
    try {
      text = await Promise.race([
        this.aiClient.complete({
          system: prompt.system,
          user: prompt.user,
          model: cfg.model,
          timeoutMs: cfg.timeoutMs,
        }),
        timeout.promise,
      ]);
    } catch (error: unknown) {
      if (error instanceof TimeoutMarker) return { outcome: 'fallback_timeout' };
      return { outcome: 'fallback_error', detail: this.describeError(error) };
    } finally {
      timeout.clear();
    }

    const validation = validateNarration(facts, text, cfg.maxChars);
    if (!validation.accepted) {
      return { outcome: 'fallback_rejected', detail: validation.reason ?? 'unspecified' };
    }

    this.cache = withEntry(
      this.cache,
      key,
      { text, facts, storedAtMs: now },
      cfg.cacheMaxEntries,
    );
    return { outcome: 'ai', text };
  }

  /** `at` comes from the injected clock at production time, cache hits included. */
  private buildPayload(trigger: TriggerEvent, text: string): NarrationPayload {
    const at = new Date(this.clock.now()).toISOString();
    const ref = refFor(trigger);
    return {
      id: buildNarrationId(trigger.kind, ref, at),
      kind: trigger.kind,
      at,
      severity: severityFor(trigger.kind),
      text,
      source: 'ai',
      ref,
    };
  }

  /** Exactly one metric increment and one log line; failures are logged, never thrown. */
  private record(kind: NarrationKind, result: Result, startedAt: number): void {
    try {
      this.metrics.increment(result.outcome);
    } catch (error: unknown) {
      this.safeLog('narrator metric update failed', error);
    }
    try {
      const durationMs = Math.max(0, this.safeNow() - startedAt);
      const detail = result.detail === undefined ? '' : ` detail=${result.detail}`;
      this.safeLogInfo(
        `narration kind=${kind} outcome=${result.outcome} durationMs=${durationMs}${detail}`,
      );
    } catch (error: unknown) {
      this.safeLog('narrator log write failed', error);
    }
  }

  private safeNow(): number {
    try {
      return this.clock.now();
    } catch {
      return 0; // the clock failing must not block recording the outcome
    }
  }

  /**
   * Error class name plus, for provider errors, safe diagnostics (status, code,
   * type, empty, finish reason). Never the message, prompt or response text.
   */
  private describeError(error: unknown): string {
    if (!(error instanceof Error)) return 'non-error thrown';
    if (!(error instanceof ProviderError)) return error.name;
    const { status, code, type, empty, finishReason, cause } = error.info;
    const parts = [error.name];
    if (status !== undefined) parts.push(`status=${status}`);
    if (code !== undefined) parts.push(`code=${code}`);
    if (type !== undefined) parts.push(`type=${type}`);
    if (cause !== undefined) parts.push(`cause=${cause}`);
    if (finishReason !== undefined) parts.push(`finish=${finishReason}`);
    if (empty === true) parts.push('empty=true');
    return parts.join(' ');
  }

  private redact(text: string): string {
    const key = this.config.narrator.apiKey;
    return key === '' ? text : text.split(key).join(REDACTED);
  }

  /** Error-level log with the API key value replaced by a redaction marker. */
  private safeLog(message: string, error?: unknown): void {
    const suffix =
      error === undefined
        ? ''
        : `: ${error instanceof Error ? `${error.name}: ${error.message}` : 'non-error thrown'}`;
    this.logger.error(this.redact(`${message}${suffix}`));
  }

  private safeLogInfo(message: string): void {
    this.logger.log(this.redact(message));
  }
}
