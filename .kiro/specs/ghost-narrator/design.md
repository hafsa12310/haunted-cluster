# Design Document

## Overview

The ghost-narrator feature adds an AI narrator module, `haunting-engine/src/narrator/`, that writes 1-to-3-sentence, honesty-checked explanations of three engine events (`incident:opened`, `incident:resolved`, `forecast:warning`) and streams them to the frontend as a new Socket.IO event, `narrator:message`, defined once in `shared/`. The frontend's existing rule-based ghost (`haunted-house/state/ghost-messages.ts`) is untouched; the narrator is a second, optional source of the same `GhostMessage` list, with `source: 'narrator'`.

The module sits downstream of `PollerService`, listening to the incident and forecast events the poller already emits through `EventsGateway`, never changing scoring, attribution, incident lifecycle or intelligence. All decision logic — building facts from an event, building the prompt, validating a candidate text for honesty, computing a cache key, and deciding whether a call is allowed under the rate limits — is written as pure functions with no I/O, no timers and no shared state, matching the pure/impure split used throughout `haunting-engine/src/intelligence/` and `src/incidents/`. The only impure pieces are the `Provider_Adapter` (one `fetch` call to an OpenAI-compatible endpoint) and the `NarratorService`, which orchestrates calls, owns the in-memory cache and call-budget state, and returns the finished `NarrationPayload` (or `null` for every fallback). The narrator never touches `EventsGateway`: `PollerService` emits the payload, so `NarratorModule` depends on nothing in `EngineModule`.

Design goals:
- **Grounded**: the AI never sees anything the engine didn't measure. `Narration_Facts` is built only from the triggering event's fields.
- **Fail closed to the existing ghost**: any rejection, timeout, error, disabled narrator, or missing config falls back to the frontend's own rule-based message — nothing new is sent, nothing breaks.
- **Cheap and bounded**: an in-memory LRU+TTL cache keyed by incident fingerprint, and per-minute/per-day call budgets, cap spend regardless of incident volume.
- **Server-only secret**: `NARRATOR_API_KEY` lives in one place (`Provider_Adapter`'s `Authorization` header) and is never echoed to a client, logged, or reachable from frontend code.

---

## Architecture

### Where the new code sits

```
haunting-engine/src/narrator/
  narrator.module.ts            # NarratorModule: wires everything below into AppModule
  narrator-config.ts            # NarratorConfig type + validation, called from engine-config.ts
  narrator.types.ts             # NarrationKind, NarrationFacts, NarrationOutcome, etc. (no I/O)
  narration-facts.ts            # pure: TriggerEvent -> NarrationFacts | null
  prompt.ts                     # pure: NarrationFacts -> { system, user } prompt strings
  narration-validator.ts        # pure: (facts, candidateText, maxChars) -> ValidationResult
  number-words.ts               # pure: number/word matching shared by prompt text and the validator
  cache-key.ts                  # pure: (kind, incident | service) -> string
  narration-cache.ts            # pure: NarrationCache (immutable map) + get/set/evict operations
  call-budget.ts                # pure: pruneCallTimestamps(now, timestamps) and decideCallAllowed(now, timestamps, limits) -> 'allowed' | 'per-minute' | 'per-day'
  ai-client.ts                  # AiClient interface + FakeAiClient (test-only)
  provider-adapter.service.ts   # AiClient impl: fetch to an OpenAI-compatible endpoint
  narrator.service.ts           # NestJS service: narrate(trigger) -> Promise<NarrationPayload | null>; holds cache + budget state, impure, never rejects, no EventsGateway
  narrator-metrics.service.ts   # registers and updates narrator_requests_total
  narrator.controller.ts        # GET /metrics (Prometheus exposition), new for the engine
  test-support.ts               # test-only fixtures (sample Incident/MemoryForecast builders), never imported by prod code
```

`shared/src/narration.ts` (new file, re-exported from `shared/src/index.ts`) defines `NarrationPayload` and extends `ServerToClientEvents` with `'narrator:message'`.

### How it plugs into the existing pipeline

`PollerService.poll()` (`haunting-engine/src/engine/poller.service.ts`) already computes `incidentEvents: IncidentEvent[]` (from `trackIncidents`/`applySimilarity`) and `intelligenceEvents: IntelligenceEvent[]` (from `stepIntelligence`), and forwards them to `EventsGateway` after `this.state.update(...)`. The poller hooks into the same two arrays, in the same `poll()` method, right after the existing `gateway.emit*` calls, so the frontend-visible events are emitted first and the narrator's extra work never delays or blocks them (Requirement 2.6). The poller builds a `TriggerEvent`, calls `NarratorService.narrate`, and itself emits any returned payload through `EventsGateway`:

```ts
// poller.service.ts, inside poll(), after the existing emit loops:
for (const event of incidentEvents) {
  if (event.type === 'opened' || event.type === 'resolved') {
    this.narrate({ kind: event.type, incident: event.incident });
  }
}
for (const event of intelligenceEvents) {
  if (event.type === 'forecast:warning' && !wasWarningActive(prevIntel, event.forecast.service)) {
    this.narrate({ kind: 'forecast', forecast: event.forecast });
  }
}

// PollerService private helper: the only place a narration is emitted.
// Fire-and-forget (Requirement 2.6). narrate() never rejects, but the catch also
// covers a throwing emitNarration, so no unhandled rejection can occur.
private narrate(trigger: TriggerEvent): void {
  void this.narrator
    .narrate(trigger)
    .then((payload) => payload && this.gateway.emitNarration(payload))
    .catch((error: unknown) => this.logger.error(`narration emit failed: ${describeError(error)}`));
}
```

`PollerService` already owns a `Logger` class field (add `private readonly logger = new Logger(PollerService.name)` if it does not have one). `describeError` prints the error class and message only, with no payload text.

`PollerService.narrate` does not await the narrator, so a Poll never waits on an `AI_Client` call (Requirement 2.6). `PollerService` is injected with `NarratorService` the same way it is injected with `EventsGateway` today. `NarratorService.narrate` catches every error from its own pipeline (Requirement 2.8) and resolves with `null` instead of rejecting, so a thrown exception inside the narrator can never escape into `poll()`. The poller's `.catch` is a second guard for the emit step.

`wasWarningActive` is a one-line helper next to the poller: `prevIntel.forecast[service].warning`, the same field `intelligenceView`/`stepForecast` already track. This answers Requirement 2.3/2.4 ("no active forecast warning in the previous Poll") in the poller, before `narrate` is called, so the narrator never reads any engine state and never sees a forecast trigger that should be skipped.

### Module wiring

```ts
// narrator.module.ts
@Module({
  providers: [
    NarratorService,
    NarratorMetricsService,
    { provide: AI_CLIENT, useClass: ProviderAdapterService }, // overridden with FakeAiClient in tests
  ],
  controllers: [NarratorController],
  exports: [NarratorService],
})
export class NarratorModule {}
```

`AppModule.forRoot` (`src/app.module.ts`) imports `NarratorModule` alongside the existing five modules. `EngineModule` (`src/engine/engine.module.ts`) imports `NarratorModule` so `PollerService` can inject `NarratorService`, mirroring how it already imports `ChaosProxyModule` for `ChaosLogService`. The dependency runs one way only: `NarratorModule` needs `ENGINE_CONFIG`, `CLOCK` and its own providers, and nothing from `EngineModule`. In particular `NarratorService` does not inject `EventsGateway` (which is provided by `EngineModule` and could not be resolved from `NarratorModule`); `PollerService` emits the returned payload instead.

```mermaid
flowchart LR
    subgraph EngineModule
        Poller[PollerService] -->|emitNarration narrator:message| Gateway[EventsGateway]
    end
    Poller -->|narrate: incident opened/resolved, forecast warning| Narrator
    Narrator -->|NarrationPayload or null| Poller
    subgraph NarratorModule
        Narrator[NarratorService]
    end
    subgraph NarratorModule pure core
        Facts[narration-facts.ts]
        Prompt[prompt.ts]
        Validator[narration-validator.ts]
        CacheKey[cache-key.ts]
        Budget[call-budget.ts]
    end
    Narrator --> Facts --> Prompt --> AIClient[AiClient]
    AIClient -->|text| Validator --> Narrator
    Narrator --> CacheKey
    Narrator --> Budget
    AIClient -.implemented by.-> Provider[ProviderAdapterService]
    Provider -->|fetch, Authorization header| OpenAI[(OpenAI-compatible endpoint)]
```

### Why the engine gets its own metrics endpoint

The haunting-engine today has no `prom-client` dependency and no `/metrics` route — `src/metrics/` is the Prometheus *consumer* (the collector that queries victim-app metrics), not a producer. Requirement 10 needs a counter the operator can scrape, so this feature adds `prom-client` as an engine dependency and a `NarratorMetricsService` with its own private `Registry` (same pattern as `victim-app/libs/observability/src/metrics.service.ts`), exposed through a new `GET /metrics` on `NarratorController`. This is scoped to the narrator's one counter; it does not retrofit metrics for the rest of the engine, which is out of scope for this spec.

---

## Components and Interfaces

### Configuration (`narrator-config.ts`, wired into `config/engine-config.ts`)

```ts
export interface NarratorConfig {
  enabled: boolean;              // NARRATOR_ENABLED, default true
  provider: 'openai';            // NARRATOR_PROVIDER, default 'openai'
  model: string;                 // NARRATOR_MODEL, default 'gpt-4o-mini'
  baseUrl: string;                // NARRATOR_BASE_URL, default 'https://api.openai.com/v1'
  apiKey: string;                 // NARRATOR_API_KEY, default '' (empty = inactive)
  timeoutMs: number;              // NARRATOR_TIMEOUT_MS, default 4000
  maxCallsPerMinute: number;      // NARRATOR_MAX_CALLS_PER_MINUTE, default 10
  maxCallsPerDay: number;         // NARRATOR_MAX_CALLS_PER_DAY, default 200
  maxChars: number;               // NARRATOR_MAX_CHARS, default 400, hard ceiling 600
  cacheMaxEntries: number;        // NARRATOR_CACHE_MAX_ENTRIES, default 200
  cacheTtlSeconds: number;        // NARRATOR_CACHE_TTL_SECONDS, default 600
}
```

`EngineConfig` (`src/config/engine-config.ts`) gets one new field, `narrator: NarratorConfig`. `loadEngineConfig` reads these ten variables using the existing `readIssues`/`IssueReader` (the same `r.strictCount`, `r.flag` helpers already used for `CHAOS_RATE_LIMIT_MAX` and `TRUST_PROXY`), so a bad Narrator variable is collected alongside every other bad variable and reported together in one `ConfigError` — Requirement 8.7 is satisfied by extending the existing collecting-reader call sequence, not by adding a second validation pass:

```ts
// inside loadEngineConfig, in the r.* block that already exists:
const narratorEnabled = r.flag('NARRATOR_ENABLED', true);
const narratorProviderRaw = read(env, 'NARRATOR_PROVIDER') ?? 'openai';
const narratorModel = read(env, 'NARRATOR_MODEL') ?? 'gpt-4o-mini';
const narratorBaseUrl = read(env, 'NARRATOR_BASE_URL') ?? 'https://api.openai.com/v1';
const narratorApiKey = env.NARRATOR_API_KEY ?? ''; // not trimmed through `read`: whitespace-only is handled explicitly (R8.5)
const narratorTimeoutMs = r.strictCount('NARRATOR_TIMEOUT_MS', 4000);
const narratorMaxCallsPerMinute = r.strictCount('NARRATOR_MAX_CALLS_PER_MINUTE', 10);
const narratorMaxCallsPerDay = r.strictCount('NARRATOR_MAX_CALLS_PER_DAY', 200);
const narratorMaxChars = r.strictCount('NARRATOR_MAX_CHARS', 400);
const narratorCacheMaxEntries = r.strictCount('NARRATOR_CACHE_MAX_ENTRIES', 200);
const narratorCacheTtlSeconds = r.strictCount('NARRATOR_CACHE_TTL_SECONDS', 600);

const narratorActive = narratorEnabled === true && narratorApiKey.trim() !== '';
if (narratorActive && narratorProviderRaw !== 'openai') {
  r.issues.push({ variable: 'NARRATOR_PROVIDER', message: `NARRATOR_PROVIDER must be "openai", got "${narratorProviderRaw}"` });
}
if (narratorMaxChars !== undefined && narratorMaxChars > 600) {
  r.issues.push({ variable: 'NARRATOR_MAX_CHARS', message: `NARRATOR_MAX_CHARS must not exceed 600, got "${narratorMaxChars}"` });
}
```

`narratorActive` (computed the same way, from the already-validated `enabled`/`apiKey`) becomes the `Narrator_Active` flag passed to `NarratorService` as part of `NarratorConfig`; the service does not re-derive it from raw env. `NARRATOR_PROVIDER`'s enum check and the `NARRATOR_MAX_CHARS <= 600` check both run unconditionally at the value level (strict-count parsing happens regardless of active/inactive state) but the "must be openai" rule is gated on `narratorActive`, matching Requirement 8.7's "whenever the variable is set, and for its default value while Narrator_Active" wording for `NARRATOR_MAX_CHARS` (that one is unconditional) versus `NARRATOR_PROVIDER` (conditional on active). `NARRATOR_ENABLED`'s own `true`/`false` parse failure is already caught by `r.flag`.

`.env.example` and `docker-compose.yml`'s `haunting-engine` service both list all eleven variables (`NARRATOR_ENABLED` through `NARRATOR_CACHE_TTL_SECONDS`), with `NARRATOR_API_KEY` left empty/unset in both (Requirement 8.4, 11.7) and passed through from the host (`NARRATOR_API_KEY: ${NARRATOR_API_KEY}`), no default, matching how `CORS_ORIGIN` and the chaos rate-limit variables are already passed through with `${VAR:-default}` except for secrets.

### Narration types (`narrator.types.ts`), pure

```ts
export type NarrationKind = 'opened' | 'resolved' | 'forecast';

export interface ChaosFact { service: string; action: string }

export interface NarrationFacts {
  kind: NarrationKind;
  rootService?: string;              // opened, resolved
  service?: string;                  // forecast
  kinds?: string[];                  // opened, resolved: incident.kinds
  affected?: { service: string; kinds: string[] }[]; // opened only
  durationSeconds?: number;          // resolved only
  recurrenceCount?: number;          // opened, resolved, when present
  similarPercent?: number;           // opened only, when present (rounded whole percent)
  similarDurationSeconds?: number;   // opened only, when present
  timeToLimitSeconds?: number;       // forecast only
  chaos?: ChaosFact[];               // opened, resolved, only when incident.relatedChaos is non-empty
}

export type NarrationOutcome =
  | 'ai' | 'cache_hit' | 'fallback_inactive' | 'fallback_limit'
  | 'fallback_timeout' | 'fallback_error' | 'fallback_rejected';

export interface ValidationResult {
  accepted: boolean;
  reason?: string; // set when accepted is false; never includes the candidate text or the API key
}

/** The input to one narration attempt; built by the poller/NarratorService from a Trigger_Event. */
export type TriggerEvent =
  | { kind: 'opened'; incident: Incident }
  | { kind: 'resolved'; incident: Incident }
  | { kind: 'forecast'; forecast: MemoryForecast };
```

### Narration facts (`narration-facts.ts`), pure — Requirement 3

```ts
/** Returns null when a required field is missing or a numeric field is not finite (R3.5). */
export function buildNarrationFacts(event: TriggerEvent): NarrationFacts | null;
```

- `kind: 'opened'` reads `incident.rootService`, `incident.kinds`, `incident.affected` (mapped to `{service, kinds}`), `incident.recurrence?.count`, `incident.similar?.similarity` (rounded to a whole percent) and `incident.similar?.durationSeconds`, and `incident.relatedChaos` (mapped to `{service, action}[]`, omitted entirely when empty — Requirement 9.6). Required: `rootService` (non-empty string), `kinds` (non-empty array), `affected` (non-empty array with string `service` fields). Any numeric field present (`recurrence.count`, `similar.similarity`, `similar.durationSeconds`) must be finite or the whole incident fails to produce facts (R3.5) — a non-finite recurrence/similarity value is treated the same as a missing required field, since it would otherwise be used to seed `Allowed_Numbers` with garbage.
- `kind: 'resolved'` reads `rootService`, `kinds`, `durationMs` (converted to whole seconds with `Math.round`), `recurrence?.count`, `relatedChaos`. Required: `rootService`, `kinds`, `durationMs` (finite).
- `kind: 'forecast'` reads `forecast.service` and `forecast.timeToLimitSeconds`, rounded with the exact function the frontend uses for the countdown. Required: `service`, `timeToLimitSeconds` (finite, non-null).

**Resolving the open design question on countdown rounding.** `haunted-house/state/forecast-format.ts` exports `roundCountdown(t: number): number` (rounds to the nearest 5 seconds, floor 5), which is pure and has zero dependencies beyond its own arithmetic. Moving it into `shared/` would make `shared/` no longer types-only, which the structure steering forbids ("shared/ contains only types and is imported from shared/dist... Includes... no runtime code"). Instead, `haunting-engine/src/narrator/narration-facts.ts` defines its own copy, `roundForecastCountdown`, with the identical formula (`Math.max(5, Math.round(t / 5) * 5)`) and a comment pointing at `haunted-house/state/forecast-format.ts#roundCountdown` as the source of truth, plus a cross-repo note: **if one changes, change the other.** This keeps `shared/` type-only (per the structure steering) while guaranteeing the number the narrator is allowed to say (`timeToLimitSeconds`, rounded) is the same number the frontend's own countdown displays — the whole point of Requirement 3.3 ("rounded with the same rounding function the Frontend uses"). A unit test in `narration-facts.spec.ts` asserts `roundForecastCountdown(t) === roundCountdown(t)` for a fixed set of sample values as a tripwire if either copy drifts; this is called out in the Testing Strategy.

`buildNarrationFacts` never mutates its `event` argument (it only reads fields and constructs a new object) and is deterministic (Requirement 3.8, Property 3 below).

### Prompt building (`prompt.ts`), pure — Requirement 3, 9

```ts
export interface PromptMessages { system: string; user: string }
export function buildPrompt(facts: NarrationFacts): PromptMessages;
```

The `system` string is a fixed instruction template (never interpolated with event data) that tells the model: write 1 to 3 sentences, at most 30 words each, in the ghost's voice; use only the facts given; the root service is a suspicion the engine may get wrong — hedge it, never state it as certain, in the same sentence that names it; time to limit is an approximate estimate, not an exact time; never write a number (digit or spelled-out, "two" through "twenty", "thirty" through "ninety", including hyphenated forms like "forty-five") that isn't in the facts; when no chaos fact is present, don't mention chaos commands or any cause other than the suspected root service. The `user` string is `JSON.stringify(facts)` plus a one-line reminder of the Narration_Kind. No field of `PromptMessages` or its inputs ever contains a client-supplied string (Requirement 3.6) — `buildPrompt`'s only parameter is `NarrationFacts`, which itself only holds engine-derived values.

### Number words (`number-words.ts`), pure — Requirement 4.3, 4.7

```ts
/** "two".."twenty" -> 2..20, "thirty".."ninety" -> 30..90 (step 10), case-insensitive. */
export const NUMBER_WORDS: ReadonlyMap<string, number>;

/** Every number found in `text`: digit/decimal/thousands-separator forms and
 *  word forms, including hyphen-joined pairs like "forty-five" (=45). Excludes "one" and "a few". */
export function findNumbers(text: string): number[];

/** Builds the set of numeric values a Narration may state, from Narration_Facts:
 *  integer form of every numeric fact, the similarity's rounded percent form,
 *  and (for forecast) the time-to-limit value — each independently, so a value
 *  appearing in two facts is just one set member. */
export function allowedNumbers(facts: NarrationFacts): ReadonlySet<number>;
```

`findNumbers` tokenizes on word boundaries, matches `NUMBER_WORDS` case-insensitively, and additionally matches a hyphen-joined pair (`<tens>-<units>`, e.g. `"forty-five"` → 45, `"twenty-one"` → 21) by looking up both halves and summing when the first is a multiple of ten from the `NUMBER_WORDS` map and the second is 2-9 — "twenty-two" through "ninety-nine" are expressible this way, matching Requirement 4.7's "a value from 2 to 99 that the number words can express." Digit-form numbers use the same `DECIMAL`-style pattern as `haunting-engine/src/metrics/prometheus.client.ts`'s sample parser, extended to accept thousands separators (`\d{1,3}(,\d{3})*(\.\d+)?`).

### Narration validator (`narration-validator.ts`), pure — Requirement 4, 9

```ts
export function validateNarration(
  facts: NarrationFacts,
  candidateText: string,
  maxChars: number,
): ValidationResult;
```

Checks, in order (any failure short-circuits with a `reason` naming the rule):
1. Non-empty, non-whitespace-only, no markup (code fences, `<...>` tags, `[text](url)` or bare `http(s)://` links) — Requirement 4.6.
2. 1 to 3 sentences (split on `.`, `!`, `?`, or end-of-text) and 1 to `maxChars` characters — Requirement 4.1.
3. No certainty phrase from the fixed list, case-insensitive — Requirement 4.5.
4. For `opened`/`resolved` kinds naming `facts.rootService` (checked by substring match, case-insensitive): the **same sentence** that names the root service must contain a hedge word — Requirement 9.3 (strictly subsumes the simpler 4.2, so 4.2 is implemented by the 9.3 check: for incident kinds, every path that satisfies 9.3 also satisfies 4.2, and there is no narration kind where 4.2 applies but 9.3 doesn't).
5. For `forecast` kind, if the text contains `facts.timeToLimitSeconds`'s value in any allowed rendering, the text must also contain an estimate word — Requirement 4.4.
6. Every number `findNumbers(candidateText)` returns must have its numeric value in `allowedNumbers(facts)` — Requirement 4.3, 4.7, 4.11 (number provenance).

`validateNarration` reads only its arguments, builds no state, and is called with fresh arguments each time — it never mutates `facts` or `candidateText` (Requirement 4.10).

### Cache key (`cache-key.ts`), pure — Requirement 5 glossary

```ts
export function cacheKey(event: TriggerEvent): string;
// opened/resolved: `${incident.fingerprint}:${kind}`
// forecast: `memory:${forecast.service}:forecast`
```

### Narration cache (`narration-cache.ts`), pure data structure + operations — Requirement 5

```ts
export interface CacheEntry { text: string; facts: NarrationFacts; storedAtMs: number }
export type NarrationCache = ReadonlyMap<string, CacheEntry>; // insertion order = LRU order

export interface CacheLookup {
  kind: 'hit' | 'miss' | 'stale-facts' | 'expired';
  entry?: CacheEntry;
}

export function lookupCache(cache: NarrationCache, key: string, nowMs: number, ttlSeconds: number, facts: NarrationFacts): CacheLookup;
export function withEntry(cache: NarrationCache, key: string, entry: CacheEntry, maxEntries: number): NarrationCache;
export function touchEntry(cache: NarrationCache, key: string): NarrationCache; // reuse = move to MRU position, same storedAtMs
```

All three functions return new `Map`s; none mutates its `cache` argument, matching the pure-data-structure pattern `IntelligenceState`/`TrackerState` already use (`{ ...state, ... }` style immutable updates). `NarratorService` holds the current `NarrationCache` in one private field and reassigns it after each pure operation — the same ownership pattern as `EngineStateService` owning `TrackerState`/`IntelligenceState` while `PollerService` is the only writer.

- `lookupCache` returns `'hit'` when the key exists, is not expired (`nowMs - entry.storedAtMs <= ttlSeconds * 1000`), and `deepEqual(entry.facts, facts)`; `'stale-facts'` when it exists, isn't expired, but facts differ (Requirement 5.3); `'expired'` when it exists but the TTL has elapsed (Requirement 5.6); `'miss'` otherwise.
- `withEntry` inserts/replaces the key at the MRU position and, if the map would exceed `maxEntries`, deletes the oldest (first-inserted) remaining key first (Requirement 5.5).
- `touchEntry` re-inserts the same entry (same `storedAtMs`, unchanged) so it becomes MRU without resetting its TTL clock (Requirement 5.5's "reuse counts as use" plus Requirement 5.6's "reuse does not extend age").

### Call budget (`call-budget.ts`), pure — Requirement 6

```ts
export type LimitDecision = 'allowed' | 'per-minute' | 'per-day';

export function decideCallAllowed(
  nowMs: number,
  callTimestampsMs: readonly number[],
  maxPerMinute: number,
  maxPerDay: number,
): LimitDecision;
```

Counts entries of `callTimestampsMs` within `(nowMs - 60_000, nowMs]` for the per-minute check and entries on or after the most recent UTC midnight at or before `nowMs` for the per-day check. Returns `'per-day'` if both are at or above their limits (Requirement 6.8's tie-break), else `'per-minute'`, else `'allowed'`. Pure: `callTimestampsMs` is read-only input: `NarratorService` appends a new timestamp to its own array *after* `decideCallAllowed` returns `'allowed'` and the call is actually started (Requirement 6.1).

**Pruning keeps the list bounded.** A second pure function drops entries that can no longer affect either limit:

```ts
/** Returns a new array without entries older than the retention cutoff. Never mutates its input. */
export function pruneCallTimestamps(nowMs: number, callTimestampsMs: readonly number[]): number[];
// cutoff = min(startOfUtcDay(nowMs), nowMs - 60_000)
// keep every entry >= cutoff
```

`NarratorService` runs `this.callTimestampsMs = pruneCallTimestamps(now, this.callTimestampsMs)` immediately before every `decideCallAllowed` call, so entries from earlier UTC days are removed and the array cannot grow without bound. The cutoff is the earlier of the start of the current UTC day and `now - 60 s`. Entries from just before midnight that are still inside the 60-second window are kept, because Requirement 6.4 says the per-minute count is unchanged when the UTC date changes. Dropping them would let a burst straddling midnight exceed `NARRATOR_MAX_CALLS_PER_MINUTE`. Pruning never changes a `decideCallAllowed` result: every pruned entry is outside both windows. Size bound: entries since midnight are at most `maxPerDay` (a call is only added while the day count is below the limit), plus at most `maxPerMinute` older entries in the first minute after midnight. Outside that minute the length never exceeds `NARRATOR_MAX_CALLS_PER_DAY`.

### AiClient (`ai-client.ts`)

```ts
export interface AiCompletionRequest { system: string; user: string; model: string; timeoutMs: number }
export interface AiClient { complete(request: AiCompletionRequest): Promise<string> }
export const AI_CLIENT = Symbol('AI_CLIENT');

/** Test-only; never imported by production code (mirrors intelligence/test-support.ts's convention). */
export class FakeAiClient implements AiClient {
  constructor(private readonly script: (request: AiCompletionRequest) => Promise<string>) {}
  complete(request: AiCompletionRequest): Promise<string> { return this.script(request); }
}
```

### Provider adapter (`provider-adapter.service.ts`) — Requirement 8

```ts
@Injectable()
export class ProviderAdapterService implements AiClient {
  constructor(@Inject(ENGINE_CONFIG) private readonly config: EngineConfig) {}
  async complete(request: AiCompletionRequest): Promise<string> { /* fetch, below */ }
}
```

Sends one `POST ${baseUrl}/chat/completions` with `Authorization: Bearer ${apiKey}` (the only place the key is read and the only header it appears in — Requirement 8.10), `Content-Type: application/json`, a body of `{ model, messages: [{role:'system', content: request.system}, {role:'user', content: request.user}], max_completion_tokens: 1024, reasoning_effort: 'low' }`, and `signal: AbortSignal.timeout(request.timeoutMs)` — the same timeout technique `PrometheusClient.query` already uses, including the same `error.name === 'TimeoutError'` check to distinguish a timeout from a network failure. On any non-2xx, network error, or a body that doesn't parse to `{ choices: [{ message: { content: string } }] }`, it throws (never returns an empty success). It never logs the raw error without redaction — see `NarratorService.safeLog` below. The constructed `fetch` call is the only code in the repository that references a provider URL (Requirement 8.1); `baseUrl` defaults to `https://api.openai.com/v1` and is overridden wholesale by `NARRATOR_BASE_URL` (Requirement 8.3).

### NarratorService (`narrator.service.ts`) — orchestration, impure

```ts
@Injectable()
export class NarratorService {
  // Logger is a class field, not a constructor parameter, so Nest does not try to inject it.
  private readonly logger = new Logger(NarratorService.name);

  constructor(
    @Inject(ENGINE_CONFIG) private readonly config: EngineConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AI_CLIENT) private readonly aiClient: AiClient,
    private readonly metrics: NarratorMetricsService,
  ) {} // no EventsGateway: it lives in EngineModule; PollerService emits the returned payload

  private cache: NarrationCache = new Map();
  private callTimestampsMs: number[] = [];
  private inFlight = new Set<string>(); // "kind:ref" keys currently being narrated, for Requirement 2.7

  /** Resolves with the payload to emit, or null for every fallback. Never rejects. */
  narrate(trigger: TriggerEvent): Promise<NarrationPayload | null>;
}
```

`narrate` computes a dedup key (`${kind}:${incident.id | forecast.service}`). If the key is already in `inFlight`, it resolves `null` immediately without recording an outcome, because the first call for that key already will (Requirement 2.7). Otherwise it adds the key to `inFlight`, runs the pipeline below, and removes the key in a `finally`. The forecast "no second narration while a warning stays active" rule (Requirement 2.4) is applied by `PollerService` before calling `narrate`, not here. The poller never awaits `narrate` (Requirement 2.6).

`narrate` is the only place in the module that is not pure, and implements the full decision tree below. It wraps its entire body in `try`/`catch`; any unexpected throw is logged through `safeLog` (Requirement 2.8) and the method resolves `null`, so the returned promise never rejects. Every exit path calls exactly one of:
- `this.deliver(trigger, text)` increments `narrator_requests_total{outcome="ai"}` and returns the `NarrationPayload`.
- `this.fallback(trigger, outcome)` returns `null` and increments the matching `fallback_*`/`cache_hit` counter.

For a cache hit, `narrate` also returns a payload (built with a fresh `at` and `id`, Requirement 7.1 and 7.5) and increments `cache_hit` instead of `ai`.

```
narrate(trigger):                       // resolves NarrationPayload | null, never rejects
  if dedup key in inFlight:            -> return null (first call records the outcome)
  if not Narrator_Active:              -> fallback('fallback_inactive')
  facts = buildNarrationFacts(trigger)
  if facts is null:                    -> fallback('fallback_error')  // R3.5: no call, no cache touch, no budget entry
  key = cacheKey(trigger)
  lookup = lookupCache(cache, key, now, ttlSeconds, facts)
  if lookup.kind == 'hit':
    cache = touchEntry(cache, key)
    return deliver(trigger, lookup.entry.text, outcome: 'cache_hit')
  // lookup.kind in {'miss', 'stale-facts', 'expired'}: a fresh call is needed
  callTimestampsMs = pruneCallTimestamps(now, callTimestampsMs)   // keeps the array bounded
  decision = decideCallAllowed(now, callTimestampsMs, maxPerMinute, maxPerDay)
  if decision != 'allowed':            -> fallback('fallback_limit')
  callTimestampsMs.push(now)           // R6.1: counted regardless of outcome, from here on
  timeout = startTimeout(timeoutMs)    // { promise, clear }
  try:
    text = await Promise.race([aiClient.complete(...), timeout.promise])
  catch TimeoutMarker:                 -> fallback('fallback_timeout')
  catch other:                         -> log redacted, fallback('fallback_error')
  finally:
    timeout.clear()                    // no timer left running once the race settles
  result = validateNarration(facts, text, maxChars)
  if not result.accepted:
    log(kind, result.reason)           // R4.9, no text, no key
    -> fallback('fallback_rejected')
  cache = withEntry(cache, key, { text, facts, storedAtMs: now }, maxCacheEntries)
  return deliver(trigger, text, outcome: 'ai')
```

`startTimeout(ms)` returns `{ promise, clear }`. `promise` rejects with a distinguishable sentinel after `ms` using `setTimeout`, and `clear` calls `clearTimeout` on that handle. `narrate` calls `clear` in a `finally` around the `Promise.race`, so the timer is cancelled when the AI responds first, when the client throws, and (harmlessly) after the timer has already fired. No pending timer remains after `narrate` settles, which also keeps Jest from reporting open handles. The `Promise.race` means a late `aiClient.complete` resolution after the timeout is simply never observed (its result is dropped), satisfying Requirement 6.5's "ignore any response that arrives after cancellation" without `AbortController` plumbing through the `AiClient` interface. The real `ProviderAdapterService` additionally uses `AbortSignal.timeout` internally so the underlying `fetch` is actually cancelled, not just ignored, consistent with `PrometheusClient`'s existing technique. If `aiClient.complete` rejects after the timeout has won the race, the rejected promise is already handled by `Promise.race`, so it cannot become an unhandled rejection.

`deliver(trigger, text, outcome)` builds and returns the `NarrationPayload` (`id`, `kind`, `at: new Date(this.clock.now()).toISOString()`, `severity` derived from the trigger: `alarm` for `opened`, `info` for `resolved`, `warning` for `forecast`, mirroring the severities `buildGhostMessage` already assigns to the same event types, `text`, `source: 'ai'`, `ref`) and increments the metric for `outcome` (`ai` or `cache_hit`). It does not emit anything: `PollerService` emits the returned payload with `EventsGateway.emitNarration`. `fallback` returns `null` and only updates the metric and log (Requirement 7.4).

`safeLog(message, error)` redacts the configured `NARRATOR_API_KEY` value out of `error`'s message/stack before passing it to `this.logger.error`, using a simple `message.split(apiKey).join('[REDACTED]')` when `apiKey` is non-empty (Requirement 1.9). It is the same defensive idea as `PrometheusClient.describe`, but subtractive instead of additive.

### EventsGateway additions (`engine/events.gateway.ts`)

```ts
emitNarration(payload: NarrationPayload): void {
  this.server.emit('narrator:message', payload);
}
```

One new method, following the exact shape of the existing `emitSnapshot`/`emitChaos`. No existing method changes. Its only caller is `PollerService.narrate`; `NarratorService` never calls it.

### NarratorMetricsService (`narrator-metrics.service.ts`) — Requirement 10

```ts
@Injectable()
export class NarratorMetricsService {
  readonly registry = new Registry();
  private readonly requestsTotal = new Counter({
    name: 'narrator_requests_total',
    help: 'Narrator requests by outcome',
    labelNames: ['outcome'],
    registers: [this.registry],
  });

  constructor() {
    for (const outcome of OUTCOMES) this.requestsTotal.inc({ outcome }, 0); // R10.2: every series present at 0
  }

  increment(outcome: NarrationOutcome): void { this.requestsTotal.inc({ outcome }, 1); }
  async getMetrics(): Promise<string> { return this.registry.metrics(); }
}
```

`OUTCOMES` is the seven-element `NarrationOutcome` union as an array, defined once in `narrator.types.ts` so the registration loop and the type can't drift. `NarratorController` exposes `GET /metrics` returning `text/plain; version=0.0.4`, the same content type `victim-app`'s `MetricsController` uses.

### Config module and `narrator-config.ts`

No new DI token is needed beyond `ENGINE_CONFIG`: `NarratorConfig` is a field of the existing `EngineConfig`, injected the same way `PollerService` already injects `@Inject(ENGINE_CONFIG) config: EngineConfig` and reads `config.forecast`/`config.anomaly`. `NarratorService` reads `config.narrator`.

---

## Data Models

### `shared/src/narration.ts` (new)

```ts
import type { NarrationKind } from './narration-kind'; // or inline union below

export type NarrationKind = 'opened' | 'resolved' | 'forecast';
export type NarrationSource = 'ai' | 'fallback';

export interface NarrationPayload {
  /** `narrator:<kind>:<ref>:<at>` */
  id: string;
  kind: NarrationKind;
  /** ISO 8601. The time the Narrator produced this text (not the Trigger_Event's time). */
  at: string;
  severity: 'info' | 'warning' | 'alarm';
  text: string;
  source: NarrationSource;
  /** Incident id for 'opened'/'resolved'; service name for 'forecast'. */
  ref: string;
}
```

`shared/src/events.ts` gets one added line:

```ts
export interface ServerToClientEvents {
  // ...unchanged...
  'narrator:message': (payload: NarrationPayload) => void;
}
```

`shared/src/index.ts` adds `export type * from './narration';`. After this change, `npm run build:shared` (already the `prebuild`/`pretest` step for both `haunting-engine` and `haunted-house`) must be re-run so `shared/dist` picks up the new type — Requirement 11.10.

Per Requirement 7.3/7.8, the engine only ever constructs a `NarrationPayload` through `NarratorService.deliver`, which fixes `source: 'ai'` and a `text` already passed through `validateNarration`'s length check (1 to `maxChars <= 600` chars) — so an outgoing payload can never have an out-of-range `text` by construction, not just by test coverage. `Fallback` never produces a `NarrationPayload` at all (Requirement 7.4): there is no "fallback" `NarrationPayload`, matching `NarrationSource` only existing as a type for documentation/future use on this payload — the actual wire traffic only ever carries `source: 'ai'` until a future spec might emit fallback narrations explicitly, which this feature does not do.

### Frontend: `haunted-house/state/validate.ts` (extended)

A new `parseNarration(raw: unknown): NarrationPayload | null`, following the existing `isObj`/`isStr`/`isNum` helper style already in the file:

```ts
function isNarrationPayload(v: unknown): v is NarrationPayload {
  if (!isObj(v)) return false;
  if (!isStr(v.id) || !isStr(v.text) || !isStr(v.ref)) return false;
  if (v.kind !== 'opened' && v.kind !== 'resolved' && v.kind !== 'forecast') return false;
  if (v.severity !== 'info' && v.severity !== 'warning' && v.severity !== 'alarm') return false;
  if (v.source !== 'ai' && v.source !== 'fallback') return false;
  if (v.text.length < 1 || v.text.length > 600) return false;
  if (!isStr(v.at) || Number.isNaN(Date.parse(v.at))) return false;
  return true;
}
export function parseNarration(raw: unknown): NarrationPayload | null {
  return isNarrationPayload(raw) ? raw : null;
}
```

### Frontend: `haunted-house/lib/socket-client.ts` (extended)

`EVENT_HANDLERS` gets one new entry, using the same `eventHandler(parse, toAction)` helper already used for the other nine events:

```ts
'narrator:message': eventHandler(parseNarration, (payload) => ({ type: 'narrator:message', payload })),
```

### Frontend: `haunted-house/hooks/useClusterStore.ts` (extended)

A new branch in the `dispatch` callback (alongside the existing `toGhostSource` path) that, on a `'narrator:message'` action, builds a `GhostMessage` directly from the payload instead of going through `buildGhostMessage`/`GhostSourceEvent` (the payload already has `id`, `text`, `severity`, `at`; it only needs `source: 'narrator'` attached) and appends it through the same `ghostReducer` call the rule-based path uses — satisfying Requirement 7.6's "same `ghostReducer` path as every other Ghost_Message." Deduplication by `id` (Requirement 7.9) is `ghostReducer`'s existing behavior (`messages.filter((m) => m.id !== message.id)` before prepending) — no new dedup logic is needed; reusing `ghostReducer` for the narrator path gets this for free, which is precisely why the payload's `id` is required to already be unique per production (R7.5).

```ts
case 'narrator:message': {
  const { payload } = action;
  const message: GhostMessage = {
    id: payload.id, at: payload.at, severity: payload.severity, text: payload.text, source: 'narrator',
  };
  setGhostMessages((list) => ghostReducer(list, message));
  return;
}
```

`ClusterAction` (`haunted-house/state/cluster-state.ts`) gains one new variant: `{ type: 'narrator:message'; payload: NarrationPayload }`. Because this action never touches `ClusterState` (only the separate `ghostMessages` list), `clusterReducer` does not need a new case — it already falls through unmatched types unchanged, the same as today's `'incident:opened'` etc. do not mutate unrelated state slices. `GhostMessage['source']` (`haunted-house/state/ghost-messages.ts`) already includes `'narrator'` in its union — the comment "'narrator' is reserved for the later ghost-narrator spec" is the exact hook this feature fills in; no type change needed there, only a new call site.

### `GhostArea.tsx`

No change. It already renders every `GhostMessage` regardless of `source`, with `data-source={m.source}` already present — `source: 'narrator'` just becomes a real value instead of only ever being `'incident:opened'` etc. The existing `<span className="ghost-text">{m.text}</span>` uses React's default text-node escaping, so `text` is always rendered as literal characters, never parsed as HTML (Requirement 7.11) — no change needed.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Number provenance

*For any* `NarrationFacts` and *any* candidate text that `validateNarration` accepts, the numeric value of every digit-form number and every spelled-out number (including hyphen-joined forms from "twenty-one" to "ninety-nine") that `findNumbers` finds in that text is a member of `allowedNumbers(facts)`.

**Validates: Requirements 4.3, 4.7, 4.11, 11.4**

### Property 2: Validator purity

*For any* `NarrationFacts`, candidate text and `maxChars`, calling `validateNarration` twice with the same arguments returns the same `ValidationResult`, and neither call modifies the `facts` object or the text string.

**Validates: Requirements 4.10, 11.4**

### Property 3: Facts and prompt determinism

*For any* `TriggerEvent`, calling `buildNarrationFacts` twice on deeply-equal inputs produces deeply-equal outputs (both null, or both deeply-equal `NarrationFacts`), calling `buildPrompt` twice on deeply-equal `NarrationFacts` produces deeply-equal `PromptMessages`, and neither function mutates its input.

**Validates: Requirements 3.8, 11.4**

### Property 4: Missing or non-finite required fields never reach the AI client

*For any* `TriggerEvent` of a given `NarrationKind`, if that event is missing a field its kind requires, or has a required numeric field set to `NaN`, `Infinity`, `-Infinity` or a non-numeric value, then `buildNarrationFacts` returns null and the original `TriggerEvent` object is unchanged (same reference, same field values) after the call. For the same event, `NarratorService.narrate` (with a `FakeAiClient`) resolves `null`, makes zero `AiClient` calls, adds no entry to the call-timestamp list or the cache, and increments only `narrator_requests_total{outcome="fallback_error"}`.

**Validates: Requirements 3.5**

### Property 5: Certainty phrases are always rejected

*For any* text that would otherwise be accepted by `validateNarration` (valid sentence count and length, properly hedged, no out-of-range numbers), splicing in any one certainty phrase from the fixed list (case-insensitive, in any casing) anywhere in the text causes `validateNarration` to reject it.

**Validates: Requirements 4.5**

### Property 6: Hedge word must share the sentence with the root service

*For any* multi-sentence candidate text and *any* root service name, if the sentence naming the root service contains no hedge word — even when a hedge word appears in a different sentence of the same text — `validateNarration` rejects the text for an `opened` or `resolved` kind; if that same sentence does contain a hedge word (and every other rule passes), it accepts.

**Validates: Requirements 4.2, 9.3**

### Property 7: Cache reuse never serves stale facts

*For any* two `NarrationFacts` values sharing the same `Cache_Key` and a cache entry stored from the first: if the second is deeply equal to the first and the entry has not expired, `lookupCache` reports `'hit'` and the Narrator never calls the `AiClient`; if the second differs from the first (in any field) and the entry has not expired, `lookupCache` reports `'stale-facts'`, which always leads the Narrator to attempt a fresh `AiClient` call rather than reuse the cached text.

**Validates: Requirements 5.2, 5.3, 11.4**

### Property 8: Cache size invariant and LRU eviction

*For any* sequence of `withEntry`/`touchEntry` operations with a fixed `maxEntries`, the resulting cache never holds more than `maxEntries` entries, and whenever an insertion must evict, the evicted key is the one that was least recently inserted or touched among the current entries (a `touchEntry` call moves its key out of eviction order the same way a fresh `withEntry` would).

**Validates: Requirements 5.5**

### Property 9: Cache entries expire by elapsed time, and reuse does not extend their age

*For any* cache entry stored at time `t0` with TTL `ttlSeconds`, `lookupCache` at time `t1` reports `'expired'` whenever `t1 - t0 > ttlSeconds * 1000`, and calling `touchEntry` at any time before expiry does not change the entry's stored `storedAtMs`, so a later lookup's expiry decision depends only on the original `t0`, never on intervening reuse.

**Validates: Requirements 5.6**

### Property 10: Fallback and rejected outcomes never alter the cache

*For any* `NarrationCache` and *any* `Cache_Key`, performing a lookup that results in a fallback, a rejected validation, or an `AiClient` error for that key — without calling `withEntry` — leaves the cache unchanged (same entries, same values) compared to before the operation.

**Validates: Requirements 5.7**

### Property 11: Call-limit invariant and bounded call history

*For any* sequence of call attempts with arbitrary timestamps and *any* positive `maxCallsPerMinute`/`maxCallsPerDay`, the number of attempts that `decideCallAllowed` marks `'allowed'` within any 60-second window never exceeds `maxCallsPerMinute`, and the number marked `'allowed'` within any single UTC calendar day never exceeds `maxCallsPerDay`. When each attempt first prunes the recorded list with `pruneCallTimestamps` and appends the timestamp only if the decision is `'allowed'`, these bounds still hold, every decision equals the decision made on the unpruned list, and the retained list never grows past `maxCallsPerDay` entries (at most `maxCallsPerDay + maxCallsPerMinute` during the first 60 seconds after a UTC midnight, while pre-midnight entries are still inside the per-minute window).

**Validates: Requirements 6.9, 11.4**

### Property 12: Narration ids are unique per production

*For any* `NarrationKind`, `ref` and two distinct production timestamps, the `NarrationPayload.id` built for the first timestamp and the `id` built for the second are different strings, and building the same `(kind, ref, at)` triple twice produces the same `id`.

**Validates: Requirements 7.5**

### Property 13: Invalid narration payloads are always ignored by the frontend

*For any* syntactically-object payload where at least one of `text` (empty or longer than 600 characters), `severity` (not `'info'`/`'warning'`/`'alarm'`), or `at` (not a string that `Date.parse` accepts) is invalid, `parseNarration` returns null, and dispatching the corresponding Socket.IO event through `createEngineConnection` never changes the ghost message list and never throws.

**Validates: Requirements 7.8**

### Property 14: Duplicate narration ids are idempotent in the ghost list

*For any* ghost message list and *any* `NarrationPayload`, appending a message built from that payload once, then appending a message built from a payload with the same `id` (any other fields) a second time, produces the same list as appending it just once.

**Validates: Requirements 7.9**

### Property 15: The provider adapter never puts the API key anywhere but the Authorization header

*For any* non-empty API key, model name and base URL, the HTTP request `ProviderAdapterService` builds contains the key exactly once, in the `Authorization` header, and the key value appears nowhere in the request URL, query string, request body, or any other header.

**Validates: Requirements 8.10**

### Redundancy and Consolidation Notes

Requirements 4.3/4.7/4.11 all describe the same number-provenance guarantee at different levels of detail (the general rule, the "a value from 2 to 99" spelled-out detail, and the restated property) — merged into Property 1. Requirement 4.2 (hedge word present somewhere) is strictly weaker than Requirement 9.3 (hedge word in the *same sentence*): any text satisfying 9.3's same-sentence rule also satisfies 4.2's looser "contains a hedge word" rule, and the validator only implements the 9.3 version, so they share Property 6 rather than getting two overlapping properties. Requirements 5.2 and 5.3 are two branches (facts equal vs. facts differ) of the same cache-reuse decision and are naturally one property (Property 7) rather than two. Requirement 6.9 (limit invariant) subsumes the specific per-minute (6.2) and per-day (6.3) scenarios as instances of the same general bound, so those two are covered by unit tests (specific boundary examples) rather than separate properties, while Property 11 covers the "for all sequences" generalization called for explicitly by Requirement 11.4.

---

## Error Handling

| Failure | Where caught | Effect |
|---|---|---|
| `NARRATOR_API_KEY` unset/blank, or `NARRATOR_ENABLED=false` | `NarratorService.narrate`, first check | `fallback('fallback_inactive')`, resolves `null`; zero `AiClient` calls, zero cache/budget writes |
| Required fact missing or non-finite | `buildNarrationFacts` returns null | `fallback('fallback_error')`, resolves `null`; no call, no cache or budget write, Trigger_Event not mutated |
| Per-minute or per-day limit reached | `decideCallAllowed` | `fallback('fallback_limit')`; no call started, no budget entry added |
| `AiClient.complete` exceeds `timeoutMs` | `Promise.race` against `startTimeout`, plus `AbortSignal.timeout` inside `ProviderAdapterService` | `fallback('fallback_timeout')`; budget entry kept (already added before the call); late response ignored |
| `AiClient.complete` throws (network error, non-2xx, unparseable body) | `try`/`catch` around the call | `fallback('fallback_error')`; error class logged via `safeLog` (redacted), budget entry kept |
| Candidate text fails `validateNarration` | after the call succeeds | `fallback('fallback_rejected')`; one log line with kind + reason (no text, no key); cache untouched |
| Provider response contains the literal API key value | `safeLog` before any logging call | value replaced with `[REDACTED]` before the message reaches `Logger.error`; response still discarded as an error |
| Metric increment or log write throws | `try`/`catch` around `this.metrics.increment`/`this.logger.*` inside `deliver`/`fallback` | error recorded via `console.error` fallback (never the metrics/log path that just failed); the narration payload is still returned and emitted by the poller |
| Unexpected exception anywhere in `narrate` | outer `try`/`catch` in `narrate` | logged with `safeLog`; resolves `null` (never rejects); that Trigger_Event is not retried (Requirement 2.8) |
| `narrate` rejects or `gateway.emitNarration` throws (should not happen) | `.catch` in `PollerService.narrate` | logged by the poller; no unhandled rejection; the Poll is unaffected |
| Timeout timer still pending after the race settles | `finally { timeout.clear() }` in `narrate` | timer cleared on success, error and timeout; no timer survives the call |
| `loadEngineConfig` sees an invalid Narrator variable | `readIssues`/`r.*` helpers, same pass as every other engine variable | collected into the single `ConfigError`, naming every invalid variable including non-Narrator ones; engine exits before Nest starts (`main.ts`'s existing `loadConfigOrExit`) |
| Frontend receives a malformed `narrator:message` payload | `parseNarration` inside the `EVENT_HANDLERS` map | event ignored, `onInvalid('narrator:message')` warns once per `WARN_INTERVAL_MS`, no reducer call |

---

## Testing Strategy

**Dual approach.** Unit tests (Jest) cover specific examples, edge cases, wiring, config validation, and the one-time scenarios enumerated in Requirement 11.3 (one valid narration per kind, a rejection, a timeout, a provider error, a cache hit, a cache miss on changed facts, a per-minute limit hit, a per-day limit hit, and inactive mode) using `FakeAiClient` for every narrator test — zero outbound network connections (Requirement 8.9). Property tests (fast-check) cover the fifteen universal properties above, each as a single property-based test, minimum 100 iterations, tagged per the tech steering format.

### Unit tests (representative, not exhaustive)
- `narrator.service.spec.ts`: the nine Requirement 11.3 scenarios; duplicate-trigger dedup (Requirement 2.7, as a concrete two-call example) (the forecast "no second narration while warning stays active" rule, Requirement 2.4, is tested in `poller.service.spec.ts`); an injected throw inside one event's handling resolves `null` (the promise never rejects) and leaves the next event's handling unaffected (Requirement 2.8). Narrator tests assert the value `narrate` returns: a full `NarrationPayload` for an accepted AI text and for a cache hit, and `null` for every fallback outcome. They never assert any emission, because `NarratorService` has no `EventsGateway`.
- `narrator.service.spec.ts` (timers, Jest fake timers): after a fast `FakeAiClient` response, `jest.getTimerCount()` is 0 (the timeout timer was cleared); after a `FakeAiClient` that never resolves, advancing time by `timeoutMs` yields `null` with outcome `fallback_timeout` and `jest.getTimerCount()` is 0; after a `FakeAiClient` that rejects, `jest.getTimerCount()` is 0.
- `narrator.service.spec.ts` (null facts): a trigger for which `buildNarrationFacts` returns null resolves `null`, increments `fallback_error` (and not `fallback_inactive`), makes zero `AiClient` calls and adds no call-budget entry.
- `narrator.service.spec.ts` (call history): after a run of more than `NARRATOR_MAX_CALLS_PER_DAY` attempts spread over several UTC days, the internal call-timestamp list holds only entries inside the retention window and its length does not exceed `NARRATOR_MAX_CALLS_PER_DAY`; a burst straddling UTC midnight still honors `NARRATOR_MAX_CALLS_PER_MINUTE`.
- `call-budget.spec.ts`: `pruneCallTimestamps` drops entries from earlier UTC days, keeps entries inside the last 60 seconds even when they precede midnight, and does not mutate its input.
- `poller.service.spec.ts` (extended): with a stubbed `NarratorService`, a resolved payload is passed to `gateway.emitNarration` exactly once; a resolved `null` causes no emission; a rejected `narrate` promise or a throwing `emitNarration` is logged and produces no unhandled rejection; `poll()` completes without waiting for a pending `narrate` promise; a `forecast:warning` for a service whose previous Poll already had a warning does not call `narrate`; `incident:updated` and other event types never call `narrate`.
- `narration-facts.spec.ts`: one example per `NarrationKind` showing the exact field set built; the `roundForecastCountdown`/`roundCountdown` cross-check tripwire; `relatedChaos` present vs. absent (Requirements 9.4, 9.5, 9.6).
- `prompt.spec.ts`: the fixed instruction text contains the required hedging/estimate/no-chaos clauses (Requirements 9.1, 9.2, 9.6); `user` content is exactly the serialized facts (Requirement 3.6).
- `narration-validator.spec.ts`: boundary examples (0, 1, 3, 4 sentences; 1, `maxChars`, `maxChars + 1` characters); markup rejection; estimate-word requirement for `forecast` (Requirement 4.4); discard + log-without-text-or-key on rejection (Requirements 4.8, 4.9).
- `provider-adapter.service.spec.ts`: `NARRATOR_BASE_URL` override changes the request URL (Requirement 8.3); the key never appears outside `Authorization` (also covered by Property 15); error/empty/unreadable-body mapping to thrown errors.
- `narrator-metrics.service.spec.ts`: all seven series present at 0 after construction (Requirement 10.2); exactly one increments per call (table-driven over the seven outcomes, Requirement 10.3).
- `engine-config.spec.ts` (extended): the eleven Narrator variables added to the existing invalid-variable table, including the `NARRATOR_MAX_CHARS > 600` and `NARRATOR_PROVIDER` rules, and a case where a Narrator variable and an existing variable are both invalid, asserting the single `ConfigError` names both (Requirement 8.7).
- `app.module.spec.ts` (extended): one `app.init()` with the Narrator inactive (no `NARRATOR_API_KEY`) and one active with `NarratorModule`'s `AI_CLIENT` overridden to a `FakeAiClient` (Requirement 11.5), both asserting `app.init()` resolves and `/health` still answers unchanged (Requirement 10.9's analogue, re-stated here as 1.1/11.5).
- `events.gateway.spec.ts` (extended): `emitNarration` emits exactly `'narrator:message'` with the given payload.
- `narrator.module.spec.ts`: `NarratorModule` compiles on its own with only `ENGINE_CONFIG` and `CLOCK` provided and `AI_CLIENT` overridden by a `FakeAiClient`, which proves it has no dependency on `EngineModule` or `EventsGateway`.
- Frontend: `ghost-messages`/`validate`/`useClusterStore`-adjacent specs get a `narrator:message` case each: valid payload stored with `source: 'narrator'`; invalid payload ignored (also covered by Property 13); layout snapshot comparison between a narrator message and a rule-based message (Requirement 11.6).

### Property-based tests (fast-check, ≥100 iterations each)

Each test lives next to the module it tests (`*.prop.spec.ts`, matching the existing `*.prop.spec.ts` convention throughout `haunting-engine/src/intelligence/` and `haunted-house/state/`), tagged:

```ts
// Feature: ghost-narrator, Property 1: for all NarrationFacts and accepted candidate texts,
// every number found (digit or spelled-out) has its value in allowedNumbers(facts)
```

one such tag per property, matching the design's Property numbering 1-15 above. Generators of note:
- A `NarrationFacts` arbitrary built from `fc.record` with optional fields, feeding `allowedNumbers` to seed a generator of "safe" numbers and a separate generator of "foreign" numbers never in the facts, so Property 1 and Property 5 can both construct texts that should pass and texts that must fail.
- A `TriggerEvent` arbitrary reusing `haunting-engine/src/intelligence/test-support.ts`'s style of hand-rolled builders (extended with a narrator-local `test-support.ts` for `Incident`/`MemoryForecast` fixtures), with a sibling "corrupted" generator that deletes one required field or replaces one numeric field with `NaN`/`Infinity` for Property 4.
- A cache-operations arbitrary: a sequence of `fc.array` of `{op: 'set'|'touch'|'lookup', key, factsVariant, elapsedMs}` for Properties 7-10, driven through a small interpreter that applies each op to a running `NarrationCache` and checks the invariant after every step.
- A call-attempt arbitrary: `fc.array` of attempt timestamps (`fc.integer`) plus small positive limits, driven through `decideCallAllowed` sequentially while tracking accepted timestamps, for Property 11, including attempt timestamps that cross UTC midnight; the interpreter prunes before each decision and asserts the retained-list bound after every step.

### Integration / boot checks

- `haunting-engine/test/`: no new e2e spec file is required by this design, but the milestone boot check (Requirement 11.8: build, start with `NARRATOR_API_KEY` unset, `/health` within 60s, frontend shows rule-based messages) is a manual/CI step, not a new automated integration test, matching how `CONFIG`-level regressions are already caught by `app.module.spec.ts` plus the real `docker-compose` boot.
- Manual real-provider check (Requirement 11.12, 11.13): performed once near the end of the feature, recorded in `NOTES.md` with date, provider, model and result — no key, prompt or response text recorded.

### Why PBT applies here

Every pure function in this design (`buildNarrationFacts`, `buildPrompt`, `validateNarration`, `findNumbers`/`allowedNumbers`, `cacheKey`, the cache operations, `decideCallAllowed`) is a deterministic transformation over a large input space (arbitrary incident/forecast shapes, arbitrary candidate text, arbitrary timestamp sequences) with explicit universal properties to check (round-trip-like invariants, purity, bounds). This is squarely in PBT's sweet spot, unlike the Socket.IO wiring, Nest module boot, and UI rendering pieces of this feature, which stay as example-based unit/integration tests per the workflow's own guidance.
