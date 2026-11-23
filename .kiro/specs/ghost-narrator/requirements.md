# Requirements Document

## Introduction

The haunted house already has a rule-based ghost: the frontend builds fixed-wording lines from engine events (`haunted-house/state/ghost-messages.ts`). The ghost-narrator feature adds an AI narrator that writes short, plain-language explanations in the ghost's voice. It runs only inside the haunting-engine, as a new module, and never in the browser.

The Narrator speaks on three engine events: an incident opened (`incident:opened`), an incident resolved (`incident:resolved`) and a memory forecast warning (`forecast:warning`). For each one it builds a Narration_Facts record from the event, asks a configurable AI provider for 1 to 3 sentences, validates the answer, and broadcasts it over a new Socket.IO event defined once in `shared/`. The frontend appends it to the existing Ghost_Area with `source: 'narrator'`, without any layout change.

The narrator must be honest. It may only use facts present in the event. It must describe the root service as a suspicion, never as a certainty, it must present time to limit as an estimate, and it must not contain any number that is not in the event. These limits follow the known open issues in `roadmap.md`: after a fast payments restart the engine can blame the wrong service, and `timeToLimit` ends about 3 s before the real crash. Every response is validated. If the response breaks a rule, times out or fails, or if the narrator is disabled, the rule-based ghost message is shown instead.

The narrator is also cost-controlled and abuse-resistant: results are cached by incident fingerprint and narration kind, calls are capped per minute and per day by configurable limits, and every request has a timeout. With no API key set, the engine runs normally and the narrator is simply inactive.

Event types shared with the frontend live once in `shared/`. All narrator logic that does not do I/O (fact building, prompt building, validation, cache key, limit decisions) is written as pure functions, and only the provider client and the module wiring perform I/O. All settings come from environment variables and are listed in `.env.example` and `docker-compose.yml`.

**Out of scope for this spec:** deployment, demo video and write-up; narrating `anomaly:detected`, `anomaly:cleared`, `forecast:cleared`, `chaos:triggered` or `incident:updated` events; chat, free-form questions or any user-supplied prompt text; streaming tokens to the browser; persisting the cache or call counters across engine restarts; changes to engine scoring, attribution, incident lifecycle or intelligence rules; changes to the rule-based ghost message wording.

## Glossary

- **Engine**: The haunting-engine NestJS application.
- **Frontend**: The haunted-house Next.js application.
- **Shared_Package**: The `shared/` types-only package (`@haunted-cluster/shared`).
- **Narrator**: The new Engine module `src/narrator/` that produces Narrations.
- **Narration_Kind**: One of `opened`, `resolved` or `forecast`, matching the events `incident:opened`, `incident:resolved` and `forecast:warning`.
- **Trigger_Event**: An Engine event of a Narration_Kind: an `Incident` for `opened` and `resolved`, or a `MemoryForecast` with `warning` true for `forecast`.
- **Narration_Facts**: The record built from one Trigger_Event that holds every fact the AI may use: service names, signal kinds, durations, recurrence count, similar-incident data and time to limit, each copied from the event.
- **Allowed_Numbers**: The set of numbers that appear in a Narration_Facts record, together with the allowed renderings of each number (see Requirement 4, Criterion 3).
- **Narration**: The text of 1 to 3 sentences produced for one Trigger_Event, either by the AI_Client or by Fallback.
- **AI_Client**: The provider-neutral interface, `complete(request): Promise<string>`, that the Narrator calls to get text from a model provider.
- **Provider_Adapter**: An implementation of AI_Client for one model provider, chosen by `NARRATOR_PROVIDER`.
- **Fake_AI_Client**: A test-only AI_Client that returns scripted text, delays or errors without any network call.
- **Narration_Validator**: The pure function that checks a candidate text against the honesty rules and returns accepted or a rejection reason.
- **Honesty_Rules**: The rules in Requirement 4: sentence count, hedged root service, estimate wording for time to limit, and numbers only from Allowed_Numbers.
- **Fallback**: The rule-based ghost message that the Frontend already builds for the same event through `buildGhostMessage`.
- **Narration_Cache**: The in-memory store of accepted AI Narrations, keyed by Cache_Key.
- **Cache_Key**: The string `<fingerprint>:<Narration_Kind>`, where the fingerprint is the incident's `fingerprint` for `opened` and `resolved`, and `memory:<service>` for `forecast`.
- **Call_Budget**: The per-minute and per-day counters of AI_Client calls, limited by `NARRATOR_MAX_CALLS_PER_MINUTE` and `NARRATOR_MAX_CALLS_PER_DAY`.
- **Narrator_Config**: The Narrator settings read and validated from environment variables at startup.
- **Narration_Event**: The Socket.IO event `narrator:message` and its `NarrationPayload`, both defined in the Shared_Package.
- **NarrationPayload**: The payload `{ id, kind, at, severity, text, source }` of a Narration_Event, as defined in Requirement 7.
- **Ghost_Area**: The Frontend list of ghost messages (`GhostArea` and `ghostReducer`).
- **Narrator_Source**: The value `'narrator'` of the `source` field of a Ghost_Message.
- **Narrator_Active**: The state in which `NARRATOR_API_KEY` is set to a non-empty value and `NARRATOR_ENABLED` is not false.

## Requirements

### Requirement 1: Server-side only execution and secret handling

**User Story:** As the operator of a public demo, I want the AI key and all model calls to stay on the server, so that visitors can never read or abuse the key.

#### Acceptance Criteria

1. THE Narrator SHALL be implemented as a feature module in `haunting-engine/src/narrator/` that is imported by the Engine `AppModule`, and a test SHALL build the full `AppModule` and complete `app.init()` without a wiring error.
2. THE Narrator SHALL read the provider API key only from the environment variable `NARRATOR_API_KEY`.
3. THE Engine SHALL NOT include the value of `NARRATOR_API_KEY` in any Socket.IO event, HTTP response body or HTTP response header, including responses to failed requests.
4. THE Engine SHALL NOT write the value of `NARRATOR_API_KEY` to any log line, including log lines for provider errors and startup configuration output.
5. THE Frontend SHALL contain zero references to `NARRATOR_API_KEY`, zero provider SDK imports and zero model API URLs in source files under `haunted-house/` and in the production build output served to browsers.
6. THE repository SHALL contain zero real API key values in committed files, and `.env.example` SHALL list `NARRATOR_API_KEY` with an empty value.
7. THE Engine SHALL pass the narration text and metadata to clients only through the Narration_Event.
8. IF `NARRATOR_API_KEY` is unset or empty at startup, THEN THE Engine SHALL complete startup and answer `/health` as healthy, SHALL write one log line stating that the Narrator is inactive, SHALL emit zero `narrator:message` events, and SHALL make no call to the model provider.
9. IF the provider returns an error or a response containing the value of `NARRATOR_API_KEY`, THEN THE Narrator SHALL discard the response, SHALL replace any occurrence of the key value in the error text with a redaction marker before logging, and SHALL use Fallback for that event.

### Requirement 2: Triggers

**User Story:** As an on-call engineer, I want the ghost to explain an incident when it opens and when it ends, and to warn me before memory runs out, so that I understand what is going on without reading raw metrics.

#### Acceptance Criteria

1. WHEN the Engine emits `incident:opened`, THE Narrator SHALL start exactly one narration of kind `opened` for that incident, within 1 second of receiving the event.
2. WHEN the Engine emits `incident:resolved`, THE Narrator SHALL start exactly one narration of kind `resolved` for that incident, within 1 second of receiving the event.
3. WHEN the Engine emits `forecast:warning` for a service that had no active forecast warning in the previous Poll, THE Narrator SHALL start exactly one narration of kind `forecast` for that service, within 1 second of receiving the event.
4. WHILE a forecast warning stays active for a service, THE Narrator SHALL NOT start another `forecast` narration for that service, except as allowed by Requirement 5, Criterion 4.
5. THE Narrator SHALL NOT start narrations for `incident:updated`, `anomaly:detected`, `anomaly:cleared`, `forecast:cleared` or `chaos:triggered` events.
6. WHEN the Narrator receives a Trigger_Event, THE Poller SHALL complete its Poll without waiting for the narration, so that an AI_Client call lasting up to its full timeout never delays snapshots or incident events by more than 100 milliseconds.
7. IF the Narrator receives the same Trigger_Event more than once (same event kind and same incident or service identifier within the same Poll), THEN THE Narrator SHALL start only one narration for it.
8. IF the Narrator fails to process a Trigger_Event, THEN THE Narrator SHALL log the error without the API key, SHALL NOT retry that Trigger_Event, and SHALL leave the Poll pipeline and all other Engine events unaffected.
9. THE Narrator SHALL receive Trigger_Events from the Poller pipeline without changing how Health_Score, Service_Status, attribution, incident lifecycle or intelligence results are computed.

### Requirement 3: Narration facts and prompt

**User Story:** As an on-call engineer, I want each narration based only on what the engine actually measured, so that the ghost never invents causes or numbers.

#### Acceptance Criteria

1. WHEN a Trigger_Event of kind `opened` is received, THE Narrator SHALL build Narration_Facts containing the incident root service, the incident kinds, the affected services with their kinds, the recurrence count if the Trigger_Event includes recurrence, and the similar-incident similarity and duration in whole seconds if the Trigger_Event includes a similar incident.
2. WHEN a Trigger_Event of kind `resolved` is received, THE Narrator SHALL build Narration_Facts containing the incident root service, the incident kinds, the incident duration in whole seconds, and the recurrence count if the Trigger_Event includes recurrence.
3. WHEN a Trigger_Event of kind `forecast` is received, THE Narrator SHALL build Narration_Facts containing the service name and the time to limit in whole seconds, rounded with the same rounding function that the Frontend uses for the forecast countdown.
4. THE Narrator SHALL build Narration_Facts only from fields of the Trigger_Event, and SHALL NOT read any other Engine state.
5. IF a Trigger_Event lacks a field that its Narration_Kind requires, or a field that must be a number is not a finite number (NaN, Infinity, or a non-numeric value), THEN THE Narrator SHALL NOT call the AI_Client, SHALL use Fallback for that event, and SHALL leave the Trigger_Event unchanged.
6. THE Narrator SHALL build the prompt from a fixed instruction text and the serialized Narration_Facts only, and SHALL NOT include any client-supplied text.
7. THE prompt instruction text SHALL tell the model to write 1 to 3 sentences of at most 30 words each in the ghost's voice, to use only the given facts, to describe the root service as a suspicion and not as a certain cause, to describe time to limit as an estimate, and to write no number that is not in the facts.
8. FOR ALL Trigger_Events, building Narration_Facts and the prompt twice from deeply equal inputs SHALL produce deeply equal outputs, and SHALL NOT mutate the input Trigger_Event.

### Requirement 4: Honesty validation

**User Story:** As a judge testing the demo, I want every narration to stay truthful and hedged, so that the ghost can be trusted as much as the metrics.

#### Acceptance Criteria

1. WHEN the AI_Client returns text, THE Narration_Validator SHALL accept the text only if it contains between 1 and 3 sentences and its length is between 1 and `NARRATOR_MAX_CHARS` characters inclusive, where a sentence is a run of text ended by ".", "!" or "?" (or by the end of the text).
2. WHEN a Narration names the root service of an incident, THE Narration_Validator SHALL accept the text only if it contains at least one hedge word from the list "suspect", "may", "might", "possibly", "seems", "appears", or "perhaps", matched case-insensitively as whole words.
3. THE Narration_Validator SHALL accept a Narration only if every number it contains is in Allowed_Numbers, where the allowed renderings of one value are the integer form, the form with its unit as written in the Narration_Facts, and, for similarity, the percentage form rounded to a whole percent.
4. WHEN a Narration of kind `forecast` contains a time to limit, THE Narration_Validator SHALL accept the text only if it also contains at least one estimate word from the list "estimate", "estimated", "about", "around", "roughly", "approximately", or "~", matched case-insensitively.
5. IF a Narration contains a certainty phrase from the list "is the cause", "is the culprit", "is definitely", "certainly", "caused by", "the root cause is", or "without doubt", matched case-insensitively, THEN THE Narration_Validator SHALL reject the Narration.
6. IF a Narration is empty, contains only whitespace, or contains markup (code fences, HTML tags or links), THEN THE Narration_Validator SHALL reject the Narration.
7. THE Narration_Validator SHALL treat a number written as digits, as a decimal, or with a thousands separator as a number, and SHALL NOT treat spelled-out numbers from "one" to "ten" or the phrase "a few" as numbers.
8. IF the Narration_Validator rejects a text, THEN THE Narrator SHALL discard the text, use Fallback for that event, and leave the Narration_Cache without an entry for the rejected text.
9. IF the Narration_Validator rejects a text, THEN THE Narrator SHALL write one log entry containing the Narration_Kind and the rejection reason, and containing neither the rejected text nor the API key.
10. FOR ALL Narration_Facts and all candidate texts, THE Narration_Validator SHALL return the same result when called twice with the same arguments, and SHALL NOT modify its inputs.
11. FOR ALL Narration_Facts and all candidate texts that the Narration_Validator accepts, every number found in the text SHALL be a member of Allowed_Numbers built from those Narration_Facts (number-provenance property).

### Requirement 5: Caching

**User Story:** As the operator, I want repeated incidents to reuse earlier narrations, so that recurring faults cost nothing.

#### Acceptance Criteria

1. WHEN the Narrator accepts an AI Narration, THE Narration_Cache SHALL store it under its Cache_Key together with the Narration_Facts it was validated against, and SHALL record the storage time used for the `NARRATOR_CACHE_TTL_SECONDS` check.
2. WHEN a Trigger_Event has a Cache_Key that is in the Narration_Cache, the entry is not expired, and the cached Narration_Facts equal the new Narration_Facts, THE Narrator SHALL reuse the cached text, SHALL NOT call the AI_Client, and SHALL NOT count a call in the Call_Budget.
3. WHEN a Trigger_Event has a Cache_Key that is in the Narration_Cache, the entry is not expired, and the new Narration_Facts differ from the cached ones, THE Narrator SHALL treat the cached text as not reusable and SHALL call the AI_Client under the Call_Budget, so that a cached text never states numbers that differ from the current event.
4. WHEN a `forecast` Cache_Key is in the Narration_Cache and the forecast warning for that service was cleared and later raised again, THE Narrator SHALL apply Criterion 2 or Criterion 3 to the new warning.
5. WHEN a new entry would raise the Narration_Cache above `NARRATOR_CACHE_MAX_ENTRIES` entries, THE Narration_Cache SHALL remove the least recently used entry, so that it never holds more than `NARRATOR_CACHE_MAX_ENTRIES` entries. A reuse under Criterion 2 SHALL count as a use of that entry.
6. WHEN an entry is older than `NARRATOR_CACHE_TTL_SECONDS` seconds, THE Narration_Cache SHALL treat it as absent, so a Trigger_Event with that Cache_Key follows the path of a Cache_Key that is not in the Narration_Cache, and SHALL remove the entry. Reuse under Criterion 2 SHALL NOT extend the entry's age.
7. IF the Narrator produces Fallback text, rejected text or an error result, THEN THE Narration_Cache SHALL NOT store it, and any existing entry under that Cache_Key SHALL remain unchanged.
8. WHEN a Trigger_Event arrives with the same Cache_Key and the same Narration_Facts as an AI_Client call that is still in progress, THE Narrator SHALL share the result of the first call and SHALL NOT start a second call or count a second call in the Call_Budget.
9. IF an AI_Client call that other Trigger_Events are sharing under Criterion 8 fails or its text is rejected, THEN THE Narrator SHALL use Fallback for each waiting Trigger_Event and SHALL NOT start a retry call for them.

### Requirement 6: Call limits and timeout

**User Story:** As the operator, I want hard limits on spend and call rate, so that a flood of incidents or a public visitor cannot run up the bill.

#### Acceptance Criteria

1. WHEN the Narrator starts an AI_Client call, THE Narrator SHALL record the call start time and count the call once against the Call_Budget, whether the call later succeeds, fails or times out.
2. IF the number of AI_Client calls started in the preceding 60 seconds is greater than or equal to `NARRATOR_MAX_CALLS_PER_MINUTE`, THEN THE Narrator SHALL use Fallback for a Trigger_Event that would need a new call, SHALL NOT call the AI_Client, and SHALL NOT add to the Call_Budget count.
3. IF the number of AI_Client calls started since 00:00:00 UTC of the current day is greater than or equal to `NARRATOR_MAX_CALLS_PER_DAY`, THEN THE Narrator SHALL use Fallback for a Trigger_Event that would need a new call, SHALL NOT call the AI_Client, and SHALL NOT add to the Call_Budget count.
4. WHEN the UTC date changes, THE Narrator SHALL reset the daily count to 0 and SHALL keep the per-minute count unchanged.
5. IF an AI_Client call has not completed `NARRATOR_TIMEOUT_MS` milliseconds after it started, THEN THE Narrator SHALL cancel the call, SHALL use Fallback for that Trigger_Event, SHALL keep the Call_Budget count for that call, and SHALL ignore any response that arrives after the cancellation.
6. IF the AI_Client returns an error, an HTTP error status, an empty response or a response that cannot be read, THEN THE Narrator SHALL use Fallback for that Trigger_Event, SHALL keep the Call_Budget count for that call, and SHALL log the error class without the API key.
7. THE Narrator SHALL make at most one AI_Client call per Trigger_Event and SHALL NOT retry a failed or cancelled call.
8. THE Narrator SHALL decide whether a call is allowed with a pure function that takes the current time, the recorded call start times, `NARRATOR_MAX_CALLS_PER_MINUTE` and `NARRATOR_MAX_CALLS_PER_DAY` as inputs and returns either allowed or the name of the limit that was reached (per-minute or per-day). IF both limits are reached, THEN THE function SHALL return the per-day limit.
9. FOR ALL sequences of call attempts, the number of calls that the Narrator allows within any 60-second window SHALL be at most `NARRATOR_MAX_CALLS_PER_MINUTE`, and within one UTC day SHALL be at most `NARRATOR_MAX_CALLS_PER_DAY` (limit invariant).
10. IF `NARRATOR_MAX_CALLS_PER_MINUTE`, `NARRATOR_MAX_CALLS_PER_DAY` or `NARRATOR_TIMEOUT_MS` is not a positive integer at startup while the Narrator is active, THEN THE Narrator SHALL refuse to start and SHALL report which variable is invalid.

### Requirement 7: Delivery over Socket.IO

**User Story:** As a visitor, I want the ghost's narration to appear in the ghost area as it is written, so that I read the explanation next to the rest of the ghost's lines.

#### Acceptance Criteria

1. THE Shared_Package SHALL define the `NarrationPayload` type with the fields `id` (string), `kind` (`'opened' | 'resolved' | 'forecast'`), `at` (ISO 8601 string), `severity` (`'info' | 'warning' | 'alarm'`), `text` (string), `source` (`'ai' | 'fallback'`) and `ref` (the incident id for `opened` and `resolved`, the service name for `forecast`).
2. THE Shared_Package SHALL add `'narrator:message': (payload: NarrationPayload) => void` to `ServerToClientEvents`, and both the Engine and the Frontend SHALL import that type from the Shared_Package.
3. WHEN the Narrator has produced an AI Narration that passed validation, THE Engine SHALL emit exactly one `narrator:message` event for that narration, with `source: 'ai'` and a `text` of 1 to 600 characters.
4. WHEN the Narrator uses Fallback, THE Engine SHALL emit zero `narrator:message` events for that event, so that the Frontend shows only its own rule-based message for it.
5. THE Engine SHALL set the NarrationPayload `id` to `narrator:<kind>:<ref>:<at>`, so that the same event always produces the same id.
6. WHEN the Frontend receives a valid `narrator:message` event, THE Frontend SHALL add exactly one Ghost_Message to the Ghost_Area through `ghostReducer`, with `source` set to Narrator_Source and with the `text`, `severity` and `at` of the payload, within 1 second of receipt.
7. THE Frontend SHALL render a Ghost_Message with Narrator_Source in the existing Ghost_Area list, in the same list item layout and live region as other Ghost_Messages, and SHALL leave the Ghost_Area layout unchanged.
8. IF the Frontend receives a `narrator:message` payload whose `text` is empty or longer than 600 characters, whose `severity` is not one of `'info'`, `'warning'` or `'alarm'`, or whose `at` is not a string that parses as a valid ISO 8601 date, THEN THE Frontend SHALL ignore the event, keep the existing Ghost_Messages unchanged, and not throw an error.
9. IF the Frontend receives a `narrator:message` event whose `id` equals the `id` of a narration already added, THEN THE Frontend SHALL ignore the event and keep the existing Ghost_Messages unchanged.
10. WHEN a narration for an event arrives after the Frontend has already added the rule-based Ghost_Message for that same event, THE Frontend SHALL keep both messages and SHALL order all Ghost_Messages by their `at` values, newest first.
11. THE Frontend SHALL render the `text` of a `narrator:message` event as plain text, so that HTML markup in `text` appears as literal characters and is never parsed as HTML.

### Requirement 8: Provider configuration and inactive mode

**User Story:** As a developer, I want to choose the model provider through environment variables and to run the whole stack with no key, so that anyone can start the project with one command.

#### Acceptance Criteria

1. THE Narrator SHALL call the model provider only through the AI_Client interface, and no class other than a Provider_Adapter SHALL import a provider SDK or contain a provider URL.
2. THE Narrator SHALL select the Provider_Adapter from `NARRATOR_PROVIDER`, and SHALL read the model name from `NARRATOR_MODEL`.
3. WHERE `NARRATOR_BASE_URL` is set to a non-empty value, THE Provider_Adapter SHALL send every request to that base URL instead of the default URL of the provider.
4. THE Narrator SHALL read these settings from environment variables, and each setting SHALL have a default value documented in `.env.example`: `NARRATOR_ENABLED`, `NARRATOR_PROVIDER`, `NARRATOR_MODEL`, `NARRATOR_BASE_URL`, `NARRATOR_API_KEY`, `NARRATOR_TIMEOUT_MS`, `NARRATOR_MAX_CALLS_PER_MINUTE`, `NARRATOR_MAX_CALLS_PER_DAY`, `NARRATOR_MAX_CHARS`, `NARRATOR_CACHE_MAX_ENTRIES` and `NARRATOR_CACHE_TTL_SECONDS`.
5. IF `NARRATOR_API_KEY` is unset, empty, or contains only whitespace, THEN THE Engine SHALL start normally, SHALL write exactly one log entry per process start stating that the Narrator is inactive, SHALL make zero AI_Client calls, and SHALL respond to its health check as it did before this feature.
6. WHERE `NARRATOR_ENABLED` is `false`, THE Engine SHALL treat the Narrator as inactive even when `NARRATOR_API_KEY` is set, SHALL write exactly one log entry per process start stating that the Narrator is inactive, and SHALL make zero AI_Client calls.
7. IF a Narrator_Config value is not valid, THEN THE Engine SHALL fail at startup with a non-zero exit code and an error message that names the invalid variable and does not contain the value of `NARRATOR_API_KEY`. A value is not valid when any of these holds:
   - `NARRATOR_TIMEOUT_MS`, `NARRATOR_MAX_CALLS_PER_MINUTE`, `NARRATOR_MAX_CALLS_PER_DAY`, `NARRATOR_MAX_CHARS`, `NARRATOR_CACHE_MAX_ENTRIES` or `NARRATOR_CACHE_TTL_SECONDS` is not a base-10 integer;
   - one of those six values is below 1;
   - `NARRATOR_PROVIDER` is not one of the supported provider names while Narrator_Active;
   - `NARRATOR_ENABLED` is not `true` or `false` (case-insensitive).
8. WHILE the Narrator is not Narrator_Active, THE Engine SHALL emit the same Socket.IO events, with the same payload shapes, as before this feature, and SHALL emit zero `narrator:message` events.
9. THE Narrator SHALL be testable with a Fake_AI_Client that replaces the Provider_Adapter through dependency injection, and the Narrator unit tests SHALL pass with zero outbound network connections.

### Requirement 9: Honest presentation of uncertain data

**User Story:** As an engineer reading the ghost, I want uncertain facts shown as uncertain, so that I do not act on a wrong attribution or on a countdown that is only approximate.

#### Acceptance Criteria

1. THE prompt instruction text SHALL tell the model that the root service is a suspicion that the Engine may get wrong, and that the model must not state the root service as certain.
2. THE prompt instruction text SHALL tell the model that time to limit is an approximate estimate, that the real crash may come earlier or later, and that the model must not state the time to limit as an exact time.
3. WHEN a Narration of kind `opened` or `resolved` names the root service, THE Narration_Validator SHALL accept the text only if the same sentence that names the root service contains a hedge word from the list in Requirement 4, Criterion 2, and a hedge word in a different sentence SHALL NOT satisfy this criterion.
4. THE Narrator SHALL build Narration_Facts for kinds `opened` and `resolved` so that the only causes in them are the root service and the `relatedChaos` entries that the incident contains, and SHALL NOT add any other cause, chaos command or `relatedChaos` entry.
5. WHERE the incident contains one or more `relatedChaos` entries, THE Narration_Facts SHALL include the service and the action of every one of those entries, so that the Narration can say that a chaos command was seen shortly before the incident.
6. IF the incident contains no `relatedChaos` entry or an empty `relatedChaos` list, THEN THE Narration_Facts SHALL contain no chaos field, and THE prompt instruction text SHALL tell the model not to mention chaos commands or any cause other than the suspected root service.

### Requirement 10: Observability

**User Story:** As the operator, I want to see how often the narrator calls the model, falls back or hits its limits, so that I can tune the limits.

#### Acceptance Criteria

1. THE Engine SHALL expose the counter `narrator_requests_total` with the label `outcome`, whose only permitted values are `ai`, `cache_hit`, `fallback_inactive`, `fallback_limit`, `fallback_timeout`, `fallback_error` and `fallback_rejected`, through the Engine's Prometheus registry.
2. WHEN the Engine starts, THE Engine SHALL register `narrator_requests_total` with a value of 0 for each of the seven `outcome` values, so that every series is present in the first scrape before any Trigger_Event is handled.
3. WHEN the Narrator finishes handling a Trigger_Event, THE Narrator SHALL increase `narrator_requests_total` by exactly 1 for exactly one `outcome` value and SHALL leave the other six `outcome` series unchanged.
4. THE Engine SHALL expose a histogram `narrator_call_duration_seconds` that records the duration in seconds of each AI_Client call, measured from sending the request to receiving the response, to a timeout or to an error, and SHALL NOT record a sample for a Trigger_Event that is answered without an AI_Client call.
5. WHEN the Narrator finishes handling a Trigger_Event, THE Narrator SHALL write exactly one log line containing the Narration_Kind, the `outcome` value and the handling duration in milliseconds, and the line SHALL NOT contain the prompt text, the model response text or the API key.
6. IF writing the log line or updating a metric fails, THEN THE Narrator SHALL record the error in the Engine's error log and SHALL still deliver the narration for that Trigger_Event to the frontend unchanged.

### Requirement 11: Engineering, testing and boot

**User Story:** As a maintainer, I want the narrator tested and booted for real at each milestone, so that wiring errors and honesty regressions are caught early.

#### Acceptance Criteria

1. THE Narrator SHALL be written in TypeScript with strict mode enabled, SHALL validate its configuration with class-validator and class-transformer, and SHALL use the pinned versions listed in the tech steering file (NestJS 10.3.10, TypeScript 5.5.3, Jest 29.7.0, fast-check 3.20.0, @types/node 20.14.10).
2. THE Narrator SHALL implement Narration_Facts building, prompt building, Narration_Validator, Cache_Key creation and the call-limit decision as pure functions with no I/O, no timers and no shared state.
3. THE Narrator test suite SHALL include at least one Jest unit test, using a Fake_AI_Client, for each of these cases: a valid narration for each Narration_Kind, a rejected narration, a timeout, a provider error, a cache hit, a cache miss on changed facts, a call-limit hit per minute, a call-limit hit per day, and the inactive mode.
4. THE Narrator test suite SHALL include one fast-check property test for each of the following properties, each running at least 100 iterations and tagged with `// Feature: ghost-narrator, Property <N>: <text>`: number provenance (Requirement 4, Criterion 11), validator purity (Requirement 4, Criterion 10), facts and prompt determinism (Requirement 3, Criterion 8), limit invariant (Requirement 6, Criterion 9), and cache reuse never changing the narrated numbers (Requirement 5, Criteria 2 and 3).
5. THE Narrator test suite SHALL include a Jest test that builds the full Engine `AppModule` and calls `app.init()` without throwing, once with the Narrator inactive and once with the Narrator active using a Fake_AI_Client.
6. THE Frontend test suite SHALL include Jest unit tests for each of these cases: a valid `narrator:message` payload added through `ghostReducer` is stored with Narrator_Source, an invalid payload is ignored and leaves the ghost state unchanged, and a narrator message rendered in the Ghost_Area leaves the Ghost_Area's layout unchanged compared with a rule-based message.
7. THE repository SHALL list every Narrator environment variable in `haunting-engine/.env.example` and SHALL pass each one to the Engine service in `docker-compose.yml`, with `NARRATOR_API_KEY` read from the host environment and no default value in either file.
8. WHEN a milestone of this feature is completed, THE milestone SHALL end with a real boot that builds the Engine, starts it with `NARRATOR_API_KEY` unset, receives a successful `/health` response within 60 seconds of start, and confirms that the Frontend shows rule-based messages.
9. WHILE the Narrator is active or inactive, THE Engine SHALL return the `/health` response with the same set of fields and the same success status as before this feature.
10. WHEN this feature is completed, THE maintainer SHALL rebuild the Shared_Package `dist` so that the Engine and the Frontend import the `narrator:message` types from `shared/dist` and the Engine and Frontend builds both succeed.
11. WHEN this feature is completed, THE maintainer SHALL update `.kiro/steering/roadmap.md` to move `ghost-narrator` to Done and `.kiro/steering/structure.md` to list the `src/narrator/` folder under `haunting-engine/`.
