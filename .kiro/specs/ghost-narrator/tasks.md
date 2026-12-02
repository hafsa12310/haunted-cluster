# Implementation Plan: ghost-narrator

## Overview

Add the AI narrator to the haunting-engine and wire its messages into the frontend's ghost area. The order is: shared types first (with `shared/dist` rebuilt), then configuration, env files and compose, then the pure functions (facts, prompt, validator, cache, call budget), then the impure service, provider adapter, metrics, module and poller wiring, then the frontend, and finally the manual real-provider check, the `NOTES.md` record and the steering updates. The narrator never touches `EventsGateway`: `PollerService` emits the payload that `NarratorService.narrate` returns. Property tests use fast-check with at least 100 runs and carry the tag `// Feature: ghost-narrator, Property <N>: <text>`. Each app milestone ends with a real boot (build, start, hit `/health`), not just a green test run. Boot checks run with `NARRATOR_API_KEY` unset, so no real provider is called before the final manual check.

Tasks 1 and 2 cover shared types, configuration, env files and compose. Tasks 4 and 5 cover the pure core. Tasks 6 and 7 cover the service, adapter, metrics, module and poller wiring. Tasks 8 and 9 cover the frontend. Tasks 10 to 12 cover the real-provider check, `NOTES.md`, the steering updates and the final run.

## Tasks

- [x] 1. Add the shared narration types and rebuild `shared/dist`
  - [x] 1.1 Create `shared/src/narration.ts` and extend `ServerToClientEvents`
    - Define `NarrationKind` (`'opened' | 'resolved' | 'forecast'`), `NarrationSource` (`'ai' | 'fallback'`) and `NarrationPayload` (`id`, `kind`, `at`, `severity`, `text`, `source`, `ref`) exactly as in design.md "Data Models". Only `interface` and `type` declarations: no enums, no `const`, no functions.
    - In `shared/src/events.ts` add `'narrator:message': (payload: NarrationPayload) => void` to `ServerToClientEvents`.
    - Add `export type * from './narration';` to `shared/src/index.ts`.
    - _Requirements: R7.1, R7.2_
  - [x] 1.2 Rebuild `shared/dist` and confirm both consumers still compile
    - Run `npm run build:shared` from `haunting-engine/`; confirm `shared/dist/` contains only `.d.ts` files and zero `.js` files (for example `find shared/dist -name '*.js'` returns nothing) and that `NarrationPayload` appears in `shared/dist`.
    - Write a throwaway file in `haunting-engine/src/` and one in `haunted-house/` that import `NarrationPayload` and `ServerToClientEvents` from `@haunted-cluster/shared`, run `tsc --noEmit` in both apps, then delete both files. If an existing exhaustive map over `ServerToClientEvents` fails to compile, fix it without changing any decision logic.
    - _Requirements: R7.2, R11.10_

- [x] 2. Add narrator configuration, env files and compose settings
  - [x] 2.1 Add `NarratorConfig` and read it in `loadEngineConfig`
    - Create `haunting-engine/src/narrator/narrator-config.ts` exporting `NarratorConfig` (design.md "Configuration", plus a derived `active: boolean`) and the `NARRATOR_MAX_CHARS_CEILING = 600` constant.
    - In `haunting-engine/src/config/engine-config.ts` add `narrator: NarratorConfig` to `EngineConfig` and read the eleven variables with the existing collecting reader (`r.flag`, `r.strictCount`, `readIssues`) in the same pass as every other variable. Defaults: `NARRATOR_ENABLED` true, `NARRATOR_PROVIDER` `openai`, `NARRATOR_MODEL` `gpt-4o-mini`, `NARRATOR_BASE_URL` `https://api.openai.com/v1`, `NARRATOR_API_KEY` empty, `NARRATOR_TIMEOUT_MS` 4000, `NARRATOR_MAX_CALLS_PER_MINUTE` 10, `NARRATOR_MAX_CALLS_PER_DAY` 200, `NARRATOR_MAX_CHARS` 400, `NARRATOR_CACHE_MAX_ENTRIES` 200, `NARRATOR_CACHE_TTL_SECONDS` 600.
    - `active` is true only when `NARRATOR_ENABLED` is true and the key is non-empty after trimming. `NARRATOR_PROVIDER` must be `openai` only while active. `NARRATOR_MAX_CHARS` greater than 600 is always an issue. A bad Narrator variable is recorded in the same single `ConfigError` as every other bad variable. No error message may contain the key value.
    - _Requirements: R1.2, R6.10, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R11.1_
  - [x] 2.2 Extend `haunting-engine/src/config/engine-config.spec.ts`
    - Defaults for all eleven variables; every non-positive-integer form (`0`, `-1`, `1.5`, `1e3`, ` 5`, empty) is rejected for each of the six numeric variables and the error names the variable; `NARRATOR_MAX_CHARS=601` rejected (with and without a key); `NARRATOR_PROVIDER=other` rejected only while active; `NARRATOR_ENABLED=maybe` rejected, `TRUE`/` false ` accepted; whitespace-only key means inactive; one case with a bad Narrator variable and a bad existing variable asserts a single `ConfigError` naming both; no error message contains a set key value.
    - _Requirements: R6.10, R8.5, R8.6, R8.7_
  - [x] 2.3 Update `.env.example` and `docker-compose.yml`
    - List all eleven `NARRATOR_*` variables in `haunting-engine/.env.example` with their documented defaults and `NARRATOR_API_KEY=` empty. Add them to the `haunting-engine` service in `docker-compose.yml` as `${NARRATOR_*:-default}`, except `NARRATOR_API_KEY: ${NARRATOR_API_KEY}` with no default. Add nothing to any other service and no key value anywhere.
    - _Requirements: R1.6, R8.4, R11.7_
  - [x] 2.4 Add `prom-client` to `haunting-engine/package.json`
    - Add `prom-client` at the same version as `victim-app/package.json` and update the lockfile with `npm install` in `haunting-engine/`. Add no provider SDK; the adapter uses the built-in `fetch`. Do not change any pinned version (NestJS 10.3.10, TypeScript 5.5.3, Jest 29.7.0, fast-check 3.20.0, @types/node 20.14.10).
    - _Requirements: R8.1, R10.1, R11.1_

- [x] 3. Checkpoint A - Config: tests green and real boot
  - [x] 3.1 Run the engine unit tests and build
    - Run `npm run build:shared`, `npm test` and `npm run build` in `haunting-engine/`. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: R11.1, R11.10_
  - [x] 3.2 Real boot with `NARRATOR_API_KEY` unset
    - Start the built engine (or `docker compose up --build haunting-engine`) with no key and receive a successful `/health` response within 60 seconds. Start it once more with `NARRATOR_MAX_CHARS=601` and confirm it exits non-zero with a message naming `NARRATOR_MAX_CHARS`.
    - _Requirements: R8.7, R11.8, R11.9_

- [x] 4. Pure core: facts, prompt, validator, cache and call budget
  - [x] 4.1 Create `narrator.types.ts` and a test-only `test-support.ts`
    - In `haunting-engine/src/narrator/narrator.types.ts` define `NarrationFacts`, `ChaosFact`, `NarrationOutcome`, `OUTCOMES` (the seven outcome values as one array, with `NarrationOutcome` derived from it), `ValidationResult` and `TriggerEvent`, as in design.md. Only types plus the `OUTCOMES` constant, no I/O.
    - In `haunting-engine/src/narrator/test-support.ts` add `Incident` and `MemoryForecast` fixture builders and fast-check arbitraries for `TriggerEvent` (valid and "corrupted": one required field removed, or a numeric field set to `NaN`, `Infinity` or a string) and for `NarrationFacts`. Never import it from production code.
    - _Requirements: R3.1, R3.2, R3.3, R10.1, R11.2_
  - [x] 4.2 Implement `number-words.ts`
    - Export `NUMBER_WORDS` (two to twenty, thirty to ninety), `findNumbers(text)` and `allowedNumbers(facts)`. `findNumbers` finds digit numbers, decimals, thousands-separator numbers, number words case-insensitively on whole words, and hyphen-joined pairs (`twenty-one` is 21, `forty-five` is 45) as one number. It never treats `one` or `a few` as a number. `allowedNumbers` includes every numeric fact, the whole-percent form of similarity and the time to limit.
    - Write unit tests for each number form, the hyphen pairs, `one`, `a few`, and a word inside a longer word (for example `often`, `tenant`).
    - _Requirements: R4.3, R4.7, R3.7_
  - [x] 4.3 Implement `narration-facts.ts`
    - `buildNarrationFacts(event)` for `opened`, `resolved` and `forecast` as in design.md. Return `null` when a required field is missing or a numeric field is not finite. Copy only event fields, never mutate the input. Include `chaos` (service and action of every `relatedChaos` entry) only when `relatedChaos` is non-empty, and add no other cause.
    - Define `roundForecastCountdown` (`Math.max(5, Math.round(t / 5) * 5)`) with a comment pointing at `haunted-house/state/forecast-format.ts#roundCountdown`.
    - Write unit tests: one example per kind showing the exact field set; recurrence and similar present and absent; `relatedChaos` present, empty and absent; each missing required field and each non-finite numeric field returns null and leaves the event unchanged; a fixed table of `roundForecastCountdown` inputs and outputs that is identical to the table added for `roundCountdown` in `haunted-house/state/forecast-format.spec.ts`, so a drift in either copy fails a test.
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R9.4, R9.5, R9.6_
  - [x] 4.4 Implement `prompt.ts`
    - `buildPrompt(facts)` returns `{ system, user }`. `system` is a fixed text, never interpolated with event data, that tells the model all of: 1 to 3 sentences of at most 30 words in the ghost's voice; use only the given facts; the root service is a suspicion the engine may get wrong, hedged in the sentence that names it; time to limit is an approximate estimate and the crash may come earlier or later; never write a number not in the facts, including spelled-out forms from two to twenty and thirty to ninety and hyphen-joined forms such as forty-five; when no chaos fact is present, do not mention chaos commands or any other cause. `user` is `JSON.stringify(facts)` plus a one-line reminder of the kind.
    - Write unit tests that check each required clause is present in `system`, that `system` does not change with the facts, and that `user` contains only the serialized facts.
    - _Requirements: R3.6, R3.7, R9.1, R9.2, R9.6_
  - [x] 4.5 Implement `narration-validator.ts`
    - `validateNarration(facts, text, maxChars)` checks in this order: not empty or whitespace and no markup (code fences, HTML tags, links); 1 to 3 sentences and 1 to `maxChars` characters; no certainty phrase (case-insensitive); for `opened` and `resolved` naming the root service, a hedge word in the same sentence as the name; for `forecast` containing the time to limit, an estimate word; every number from `findNumbers` in `allowedNumbers(facts)`. Return `{ accepted: false, reason }` with a reason that never contains the text or the API key. No input is mutated.
    - Write unit tests with boundaries (0, 1, 3 and 4 sentences; length `maxChars` and `maxChars + 1`), markup cases, hedge word in a different sentence rejected, estimate word for forecast, `three services` rejected unless 3 is in the facts, `forty-five` accepted when 45 is in the facts.
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R9.3_
  - [x] 4.6 Implement `cache-key.ts` and `narration-cache.ts`
    - `cacheKey(event)` returns `<fingerprint>:<kind>` for `opened` and `resolved` and `memory:<service>:forecast` for `forecast`. `narration-cache.ts` exports `CacheEntry`, `NarrationCache`, `lookupCache` (`hit`, `miss`, `stale-facts`, `expired`), `withEntry` (evicts the least recently used entry above `maxEntries`) and `touchEntry` (moves to most recent without changing `storedAtMs`). All three return new maps and never mutate their input.
    - Write unit tests for each lookup result, TTL boundary, eviction order, `touchEntry` keeping `storedAtMs`, and the forecast re-raise case reaching `hit` or `stale-facts` again.
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6_
  - [x] 4.7 Implement `call-budget.ts`
    - `decideCallAllowed(nowMs, timestamps, maxPerMinute, maxPerDay)` returns `'allowed' | 'per-minute' | 'per-day'`, with `per-day` when both limits are reached. `pruneCallTimestamps(nowMs, timestamps)` returns a new array without entries older than `min(startOfUtcDay(nowMs), nowMs - 60_000)`. Neither mutates its input.
    - Write unit tests for the per-minute boundary, the per-day boundary, the tie-break, the UTC date change resetting only the daily count, pre-midnight entries still counting for the minute window, and pruning dropping earlier-day entries.
    - _Requirements: R6.2, R6.3, R6.4, R6.8_
  - [x] 4.8 Write property tests for facts and prompt determinism and for missing fields
    - In `narration-facts.prop.spec.ts`: **Property 3: Facts and prompt determinism.** Deeply equal inputs give deeply equal facts and prompts, and the input is not mutated (use `deepFreeze` from the intelligence test support or an equivalent). **Property 4: Missing or non-finite required fields never reach the AI client** (pure half): a corrupted `TriggerEvent` makes `buildNarrationFacts` return null and leaves the event unchanged. The service half is covered in task 6.7.
    - **Validates: Requirements R3.5, R3.8, R11.4**
  - [x] 4.9 Write property test for number provenance
    - In `narration-validator.number-provenance.prop.spec.ts`: **Property 1: Number provenance.** For arbitrary facts and arbitrary candidate texts (built from safe numbers, foreign numbers, digit forms, spelled-out forms and hyphen-joined forms), every number `findNumbers` finds in a text that `validateNarration` accepts is in `allowedNumbers(facts)`.
    - **Validates: Requirements R4.3, R4.7, R4.11, R11.4**
  - [x] 4.10 Write property test for validator purity
    - In `narration-validator.purity.prop.spec.ts`: **Property 2: Validator purity.** Two calls with the same arguments return deeply equal results, and frozen inputs are not modified.
    - **Validates: Requirements R4.10, R11.4**
  - [x] 4.11 Write property test for certainty phrases
    - In `narration-validator.certainty.prop.spec.ts`: **Property 5: Certainty phrases are always rejected.** Splice any phrase from the list, in any casing, into an otherwise accepted text and the validator rejects it.
    - **Validates: Requirements R4.5**
  - [x] 4.12 Write property test for the hedge word in the same sentence
    - In `narration-validator.hedge.prop.spec.ts`: **Property 6: Hedge word must share the sentence with the root service.** A hedge word only in another sentence is rejected for `opened` and `resolved`; the same text with the hedge word in the naming sentence is accepted when every other rule passes.
    - **Validates: Requirements R4.2, R9.3**
  - [x] 4.13 Write property test for cache reuse and stale facts
    - In `narration-cache.reuse.prop.spec.ts`: **Property 7: Cache reuse never serves stale facts.** Equal facts and an unexpired entry give `hit`; any differing field gives `stale-facts`.
    - **Validates: Requirements R5.2, R5.3, R11.4**
  - [x] 4.14 Write property test for cache size and LRU eviction
    - In `narration-cache.lru.prop.spec.ts`: **Property 8: Cache size invariant and LRU eviction.** Drive random `withEntry` and `touchEntry` sequences with a model of recency; the size never exceeds `maxEntries` and each eviction removes the least recently used key.
    - **Validates: Requirements R5.5**
  - [x] 4.15 Write property test for expiry
    - In `narration-cache.expiry.prop.spec.ts`: **Property 9: Cache entries expire by elapsed time, and reuse does not extend their age.** Lookup reports `expired` exactly when elapsed time exceeds the TTL, whatever `touchEntry` calls happened before.
    - **Validates: Requirements R5.6**
  - [x] 4.16 Write property test for the call-limit invariant
    - In `call-budget.prop.spec.ts`: **Property 11: Call-limit invariant and bounded call history.** Drive random attempt timestamps (including ones that cross UTC midnight) with pruning before each decision and appending only on `allowed`. Assert at most `maxPerMinute` allowed in any 60-second window, at most `maxPerDay` in any UTC day, every decision equal to the decision on the unpruned list, and the retained list never above `maxPerDay` (or `maxPerDay + maxPerMinute` in the first minute after midnight).
    - **Validates: Requirements R6.9, R11.4**

- [x] 5. Checkpoint B - Pure core: tests green and real boot
  - [x] 5.1 Run the engine tests and build
    - Run `npm test` and `npm run build` in `haunting-engine/`. Confirm every property test file runs at least 100 iterations and carries its `// Feature: ghost-narrator, Property <N>: ...` tag. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: R11.2, R11.4_
  - [x] 5.2 Real boot with `NARRATOR_API_KEY` unset
    - Start the built engine and receive a successful `/health` response within 60 seconds. The pure core is not wired yet, so the behavior must be unchanged.
    - _Requirements: R11.8, R11.9_

- [x] 6. Service, provider adapter, metrics, module and poller wiring
  - [x] 6.1 Create `ai-client.ts`
    - Export `AiCompletionRequest`, `AiClient`, the `AI_CLIENT` injection token and the test-only `FakeAiClient` (scripted text, delay or error, no network).
    - _Requirements: R8.1, R8.9_
  - [x] 6.2 Implement `provider-adapter.service.ts`
    - `ProviderAdapterService implements AiClient`: one `POST ${baseUrl}/chat/completions` with the built-in `fetch`, `Authorization: Bearer <key>` as the only place the key appears, `AbortSignal.timeout(request.timeoutMs)`, a body of model, system and user messages, a fixed `max_completion_tokens` of 1024 and `reasoning_effort: "low"` (only `message.content` is read). Throw on a non-2xx status, a network error, a timeout (keep `error.name === 'TimeoutError'` distinguishable), an unreadable body or an empty answer. This is the only file in the repository that contains a provider URL.
    - Write unit tests with a stubbed global `fetch`: default base URL, `NARRATOR_BASE_URL` override, each error mapping, and no real network connection.
    - _Requirements: R6.5, R6.6, R8.1, R8.3, R8.10_
  - [x] 6.3 Write property test for the key staying in the Authorization header
    - In `provider-adapter.prop.spec.ts`: **Property 15: The provider adapter never puts the API key anywhere but the Authorization header.** For arbitrary non-empty keys, models and base URLs, the key appears once in the `Authorization` header and nowhere in the URL, query string, body or any other header.
    - **Validates: Requirements R8.10**
  - [x] 6.4 Implement `narrator-metrics.service.ts` and `narrator.controller.ts`
    - `NarratorMetricsService` with a private `Registry` and the counter `narrator_requests_total{outcome}`; the constructor registers all seven `OUTCOMES` at 0; `increment(outcome)` adds exactly 1. `NarratorController` serves `GET /metrics` as `text/plain; version=0.0.4`.
    - Write unit tests: all seven series present at 0 after construction; table-driven check that one `increment` changes exactly one series by exactly 1; `GET /metrics` exposes the counter.
    - _Requirements: R10.1, R10.2, R10.3_
  - [x] 6.5 Implement `narrator.service.ts`
    - `NarratorService.narrate(trigger): Promise<NarrationPayload | null>` following the decision tree in design.md: inFlight dedup key, inactive check, facts, cache lookup (`hit` returns a fresh payload), prune and `decideCallAllowed`, record the call time before the call, race against a cleared-in-`finally` timeout timer, validate, store in the cache, return the payload. It never rejects, makes at most one call per trigger and never retries. It does not inject `EventsGateway`.
    - Export a pure `buildNarrationId(kind, ref, at)` returning `narrator:<kind>:<ref>:<at>`, and derive severity as `alarm` for `opened`, `info` for `resolved`, `warning` for `forecast`. Produce `at` from the injected clock at production time, including cache hits.
    - Increment exactly one outcome per trigger and write exactly one log line (kind, outcome, duration in ms, no prompt, no response text, no key). A failing metric or log write is caught, recorded as an error and does not change the returned payload. Rejections log kind and reason only. `safeLog` replaces the key value with a redaction marker. `onModuleInit` writes exactly one "narrator inactive" log line when not active.
    - _Requirements: R1.4, R1.8, R1.9, R2.1, R2.2, R2.3, R2.6, R2.7, R2.8, R4.8, R4.9, R5.1, R5.2, R5.3, R5.7, R5.8, R6.1, R6.2, R6.3, R6.5, R6.6, R6.7, R7.3, R7.4, R7.5, R8.5, R8.6, R10.3, R10.4, R10.5_
  - [x] 6.6 Write unit tests in `narrator.service.spec.ts` with `FakeAiClient`
    - One test per case: a valid narration for each of the three kinds (payload fields, `source: 'ai'`, id format); a rejected narration (null, no cache entry, log without text or key); a timeout with Jest fake timers (null, budget kept, late response ignored, `jest.getTimerCount()` is 0); a provider error (null, redacted log); a cache hit (no call, no budget entry, fresh `at` and `id`); a cache miss on changed facts (new call); a per-minute limit hit and a per-day limit hit (no call, no budget entry); the inactive mode (key unset, whitespace key and `NARRATOR_ENABLED=false`, one log line, zero calls). Also: a null-facts trigger resolves null with `fallback_error`, zero calls and no budget entry; a duplicate trigger starts one narration; an injected throw resolves null and leaves the next trigger unaffected; two events with the same key and facts during an in-progress call each start a call and each counts in the budget; a run of attempts over several UTC days keeps the call-timestamp list inside the retention window and within `NARRATOR_MAX_CALLS_PER_DAY`; a burst across UTC midnight still honors the per-minute limit; a key inside a provider error or response is redacted; a failing metric or log write still returns the payload. Zero outbound network connections.
    - _Requirements: R1.8, R1.9, R2.7, R2.8, R4.8, R4.9, R5.2, R5.3, R5.7, R5.8, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R7.3, R7.4, R8.5, R8.6, R8.9, R10.5, R11.3_
  - [x] 6.7 Write property tests for the service and the payload id
    - In `narrator.service.prop.spec.ts`: **Property 4: Missing or non-finite required fields never reach the AI client** (service half): for a corrupted `TriggerEvent`, `narrate` resolves null, makes zero `AiClient` calls, leaves the cache and call list unchanged and increments only `fallback_error`. **Property 10: Fallback and rejected outcomes never alter the cache.** For random scripts of fallback, rejection and error outcomes the cache is unchanged. **Property 12: Narration ids are unique per production.** `buildNarrationId` gives different ids for different timestamps and the same id for the same triple.
    - **Validates: Requirements R3.5, R5.7, R7.5, R11.4**
  - [x] 6.8 Create `narrator.module.ts` and its spec
    - Provide `NarratorService`, `NarratorMetricsService` and `{ provide: AI_CLIENT, useClass: ProviderAdapterService }`, with `NarratorController`, exporting `NarratorService`. It needs only `ENGINE_CONFIG` and `CLOCK`; it must not import `EngineModule` or `EventsGateway`.
    - Write `narrator.module.spec.ts`: the module compiles with only `ENGINE_CONFIG` and `CLOCK` provided and `AI_CLIENT` overridden with `FakeAiClient`.
    - _Requirements: R1.1, R8.1, R8.9_
  - [x] 6.9 Add `emitNarration` to `haunting-engine/src/engine/events.gateway.ts`
    - One new method that emits `'narrator:message'` with the given `NarrationPayload`, in the shape of `emitSnapshot`. Extend `events.gateway.spec.ts` to assert the event name and payload.
    - _Requirements: R7.2, R7.3_
  - [x] 6.10 Wire the poller to the narrator
    - Import `NarratorModule` in `engine.module.ts` and inject `NarratorService` into `PollerService`. After the existing emit loops in `poll()`, call a private fire-and-forget `narrate(trigger)` for each `opened` and `resolved` incident event and for each `forecast:warning` whose service had no warning in the previous Poll's state (`wasWarningActive`). The helper does `void narrator.narrate(...).then(payload => payload && gateway.emitNarration(payload)).catch(log)`, never awaits, and logs only the error class and message. Do not narrate `incident:updated`, `anomaly:*`, `forecast:cleared` or `chaos:triggered`. Do not change scoring, attribution, incident lifecycle or intelligence results.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.9, R7.3, R7.4_
  - [x] 6.11 Extend `poller.service.spec.ts`
    - With a stubbed `NarratorService`: a returned payload reaches `gateway.emitNarration` exactly once; a null payload causes no emission; a rejected `narrate` or a throwing `emitNarration` is logged with no unhandled rejection; `poll()` completes without waiting for a pending `narrate` promise (the snapshot and incident events go out within 100 ms while a narration is pending); a `forecast:warning` for a service already warning in the previous Poll does not call `narrate`; `incident:updated`, `anomaly:*`, `forecast:cleared` and `chaos:triggered` never call `narrate`; existing snapshot and incident results are identical with and without the narrator.
    - _Requirements: R2.3, R2.4, R2.5, R2.6, R2.8, R2.9_
  - [x] 6.12 Import `NarratorModule` in `AppModule`
    - Add `NarratorModule` to the imports of `AppModule.forRoot` in `haunting-engine/src/app.module.ts` next to the existing feature modules.
    - _Requirements: R1.1_
  - [x] 6.13 Extend `app.module.spec.ts` with the two `app.init()` tests
    - Build the full `AppModule` and call `app.init()` once with the Narrator inactive (no key) and once active with `AI_CLIENT` overridden by a `FakeAiClient`. Both must resolve without a wiring error. Assert `/health` returns the same fields and status in both modes and that the inactive mode emits zero `narrator:message` events and makes zero calls.
    - _Requirements: R1.1, R1.8, R8.8, R11.5, R11.9_
  - [x] 6.14 Write secrecy tests
    - With a distinctive key set in the test config and a `FakeAiClient` that fails and echoes the key in its error, assert the key is absent from every `narrator:message` payload, from the `/health`, `/metrics` and `/api/snapshot` response bodies and headers (including a failed request), and from every captured log line, including startup and config-error output.
    - _Requirements: R1.3, R1.4, R1.7, R1.9, R8.7_

- [x] 7. Checkpoint C - Engine: tests green and real boot
  - [x] 7.1 Run the engine tests and build
    - Run `npm run build:shared`, `npm test` and `npm run build` in `haunting-engine/`. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: R11.1, R11.5_
  - [x] 7.2 Real boot with `NARRATOR_API_KEY` unset
    - Run `docker compose up --build`, receive a successful `/health` response from the engine within 60 seconds, confirm the log has one "narrator inactive" line, `GET /metrics` on the engine shows all seven `narrator_requests_total` series at 0, and the frontend still shows its rule-based ghost messages after a chaos trigger from the UI or the engine chaos proxy.
    - _Requirements: R1.8, R10.2, R11.8, R11.9_

- [x] 8. Frontend wiring
  - [x] 8.1 Add `parseNarration` to `haunted-house/state/validate.ts`
    - `parseNarration(raw: unknown): NarrationPayload | null` in the style of the existing helpers: non-empty string `id` and `ref`, `kind` in the three values, `severity` in the three values, `source` in `ai` and `fallback`, `text` 1 to 600 characters, `at` a string that `Date.parse` accepts. Extend `validate.spec.ts` with one example per rejected field and one valid payload.
    - _Requirements: R7.8, R11.6_
  - [x] 8.2 Write property test for invalid payloads
    - In `validate.narration.prop.spec.ts`: **Property 13: Invalid narration payloads are always ignored by the frontend.** For arbitrary payloads with at least one invalid `text`, `severity` or `at`, `parseNarration` returns null and a `narrator:message` event delivered through `createEngineConnection` leaves the ghost list unchanged and throws nothing.
    - **Validates: Requirements R7.8**
  - [x] 8.3 Handle `narrator:message` in the socket client, action type and store
    - Add `{ type: 'narrator:message'; payload: NarrationPayload }` to `ClusterAction` in `state/cluster-state.ts` (no new reducer case). Add the handler `eventHandler(parseNarration, payload => ({ type: 'narrator:message', payload }))` to `EVENT_HANDLERS` in `lib/socket-client.ts`. In `hooks/useClusterStore.ts` add the branch that builds a `GhostMessage` from the payload (`id`, `text`, `severity`, `at`, `source: 'narrator'`) and passes it to `ghostReducer`, the same path as every other ghost message, with no reordering by `at`. Import all types from `@haunted-cluster/shared`; define none locally. `GhostArea.tsx` stays unchanged and renders `text` as a plain text node.
    - _Requirements: R7.2, R7.6, R7.7, R7.9, R7.10, R7.11_
  - [x] 8.4 Write unit tests for the store path
    - A valid payload becomes one ghost message with `source: 'narrator'` and the payload's `id`, `text`, `severity` and `at`; an invalid payload leaves the ghost state unchanged; a repeated `id` is ignored; a narrator message arriving after the rule-based message for the same event is listed first and both are kept; HTML in `text` is rendered as literal characters.
    - _Requirements: R7.6, R7.8, R7.9, R7.10, R7.11, R11.6_
  - [x] 8.5 Write property test for duplicate ids
    - In `state/ghost-messages.narrator.prop.spec.ts`: **Property 14: Duplicate narration ids are idempotent in the ghost list.** Adding a message with an existing `id` a second time, with any other fields, gives the same list as adding it once.
    - **Validates: Requirements R7.9**
  - [x] 8.6 Write the Ghost_Area layout test
    - In `components/GhostArea.spec.tsx` assert that a narrator message and a rule-based message render the same list item structure inside the same live region, differing only in `data-source` and text, and that `GhostArea.tsx` has no layout change.
    - _Requirements: R7.7, R11.6_
  - [x] 8.7 Write the no-secret-in-frontend check
    - Add a Jest spec in `haunted-house/` that reads every source file under `haunted-house/` (excluding `node_modules`, `.next` and spec files) and asserts zero occurrences of `NARRATOR_API_KEY`, `api.openai.com`, `chat/completions` and any provider SDK name. In `haunted-house/scripts/` add a build-output check script that does the same for the `.next` output, and wire it as an npm script so Checkpoint D can run it.
    - _Requirements: R1.5_

- [x] 9. Checkpoint D - Frontend: tests green and real boot
  - [x] 9.1 Run the frontend tests and build
    - Run `npm test` and `npm run build` in `haunted-house/`, then the build-output check script from task 8.7. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: R1.5, R11.6, R11.10_
  - [x] 9.2 Real boot with `NARRATOR_API_KEY` unset
    - Run `docker compose up --build`, receive a successful `/health` response from the engine and the frontend within 60 seconds, trigger one chaos fault from the UI, and confirm the ghost area shows rule-based messages only and no console error appears.
    - _Requirements: R7.4, R8.8, R11.8_

- [x] 10. Final milestone - Manual check with a real provider
  - [x] 10.1 Run the real-provider check
    - Ask the user to supply a `NARRATOR_API_KEY` through the host environment, since the key must never be written to a file. Start the stack with `docker compose up --build`, trigger one incident through chaos from the UI or the engine chaos proxy (`POST /api/chaos/...`; never the victim-app `/chaos/*` endpoints), and confirm that exactly one `narrator:message` event with `source: 'ai'` arrives, that it passes the validator (the outcome is `ai`, not `fallback_rejected`), and that `narrator_requests_total{outcome="ai"}` on the engine's `/metrics` rose by 1. Always finish with `POST /api/chaos/reset-all`. If the check fails, stop and report the outcome label and log line, not the key, prompt or response text.
    - _Requirements: R11.12, R10.3_
  - [x] 10.2 Record the result in `NOTES.md`
    - Append an entry at the repository root `NOTES.md` with the date, the provider name, the model name and the result. Do not record the API key, the prompt or the model response text.
    - _Requirements: R11.13_

- [x] 11. Update the steering documents
  - [x] 11.1 Update `.kiro/steering/roadmap.md`
    - Move `ghost-narrator` to Done with a short summary (provider-neutral OpenAI-compatible adapter, honesty validator, cache, call limits, `narrator:message` event, the measured result from `NOTES.md`), make deployment, demo video and write-up the next phase, and keep the "Known open issues" entries.
    - _Requirements: R11.11_
  - [x] 11.2 Update `.kiro/steering/structure.md`
    - List `src/narrator/` under `haunting-engine/` with its pure files, the service, adapter, metrics and test-only `test-support.ts`, and note that `shared/` now includes `narration.ts`.
    - _Requirements: R11.11_

- [x] 12. Final checkpoint - Full suites and full stack boot
  - [x] 12.1 Run every suite and the full stack
    - Run the unit suites in `haunting-engine/`, `haunted-house/` and `victim-app/`, then `docker compose up --build` with `NARRATOR_API_KEY` unset, and confirm `/health` on the engine and the frontend, the `NARRATOR_*` entries in `.env.example` and `docker-compose.yml`, zero key values in committed files (`git grep` for key-like strings) and a clean `git status` for secrets. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: R1.6, R11.7, R11.8, R11.9, R11.10_

## Notes

- Each task references specific requirements for traceability.
- Checkpoints ensure incremental validation; every app milestone ends with a real boot, run with `NARRATOR_API_KEY` unset until task 10.1.
- Property tests use fast-check with at least 100 runs and the tag `// Feature: ghost-narrator, Property <N>: <text>`.
- Property 4 is split: the pure half is tested in task 4.8, the service half in task 6.7.
- Checkpoint tasks build and boot the whole app, so they run in waves of their own.
- `roundForecastCountdown` in the engine is a deliberate copy of the frontend's `roundCountdown`, because `shared/` stays types-only. Change both together; the identical test tables in tasks 4.3 and the frontend's `forecast-format.spec.ts` guard against drift.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "2.3", "2.4"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2", "4.3", "4.4", "4.6", "4.7"] },
    { "id": 8, "tasks": ["4.5", "4.8", "4.13", "4.14", "4.15", "4.16"] },
    { "id": 9, "tasks": ["4.9", "4.10", "4.11", "4.12"] },
    { "id": 10, "tasks": ["5.1"] },
    { "id": 11, "tasks": ["5.2"] },
    { "id": 12, "tasks": ["6.1", "6.4", "6.9"] },
    { "id": 13, "tasks": ["6.2", "6.5"] },
    { "id": 14, "tasks": ["6.3", "6.6", "6.7", "6.8"] },
    { "id": 15, "tasks": ["6.10", "6.12"] },
    { "id": 16, "tasks": ["6.11", "6.13"] },
    { "id": 17, "tasks": ["6.14"] },
    { "id": 18, "tasks": ["7.1"] },
    { "id": 19, "tasks": ["7.2"] },
    { "id": 20, "tasks": ["8.1"] },
    { "id": 21, "tasks": ["8.3"] },
    { "id": 22, "tasks": ["8.2", "8.4", "8.5", "8.6", "8.7"] },
    { "id": 23, "tasks": ["9.1"] },
    { "id": 24, "tasks": ["9.2"] },
    { "id": 25, "tasks": ["10.1"] },
    { "id": 26, "tasks": ["10.2"] },
    { "id": 27, "tasks": ["11.1", "11.2"] },
    { "id": 28, "tasks": ["12.1"] }
  ]
}
```
