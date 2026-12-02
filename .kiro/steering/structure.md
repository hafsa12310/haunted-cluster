# Project structure

## Top level
- `victim-app/` — NestJS monorepo with three services that can be broken on purpose. Complete.
  - `apps/gateway`, `apps/orders`, `apps/payments` — call chain gateway → orders → payments
  - `libs/common` — downstream HTTP client, error mapping, route exclusion, env validation, global exception filter
  - `libs/observability` — Prometheus metrics, metrics interceptor, /metrics and /health
  - `libs/chaos` — chaos service, interceptor, controller and DTOs
  - `load-generator/` — steady fake traffic to gateway
- `haunting-engine/` — standalone NestJS app that polls Prometheus, scores health, attributes faults, tracks incidents, proxies chaos and streams events over Socket.IO. Complete, including the engine-intelligence ML layer (anomalies, memory forecasts, similar incidents).
  - `src/config/` — env config and validation
  - `src/health/` — health scoring
  - `src/incidents/` — fault attribution and incident tracking
  - `src/metrics/` — PromQL queries, Prometheus client, metrics collector
  - `src/chaos-proxy/` — proxy to the victim-app chaos endpoints
  - `src/engine/` — engine state, poller, Socket.IO gateway
    - `src/intelligence/` — the ML layer, all pure functions: `intelligence-step.ts` runs it once per Poll
    - `anomaly/` — EWMA baselines, learning guards, anomaly detection, confirmation and relearning
    - `forecast/` — RSS trend fitting and memory-exhaustion forecasting
    - `similarity/` — incident feature vectors and cosine-similarity matching
    - `test-support.ts` — test-only Poll-sequence generators and `deepFreeze`; never imported by production code
  - `src/narrator/` — the ghost narrator: server-side AI explanations of incidents
    - `narrator.module.ts`, `narrator-config.ts` (`NARRATOR_*` env), `narrator.types.ts` — wiring, config and internal types
    - `narration-facts.ts`, `prompt.ts`, `narration-validator.ts`, `number-words.ts`, `cache-key.ts`, `narration-cache.ts`, `call-budget.ts` — pure files: no I/O, no timers
    - `ai-client.ts` — provider-neutral `AiClient` interface and safe provider error type
    - `provider-adapter.service.ts` — OpenAI-compatible adapter; the only file that knows a provider URL
    - `narrator.service.ts` — impure orchestration; returns a `NarrationPayload` or `null` and never touches `EventsGateway`; `PollerService` emits the event
    - `narrator-metrics.service.ts`, `narrator.controller.ts` — `narrator_requests_total` and the narrator's `GET /metrics`
    - `test-support.ts` — test-only generators; never imported by production code
  - `test/` — integration tests against the running stack
- `shared/` — types-only package (`@haunted-cluster/shared`): interfaces and types, no runtime code. Includes the engine-intelligence types (`intelligence.ts`): anomalies, forecasts, similar incidents and their events. Also includes `narration.ts`: `NarrationPayload` and the `narrator:message` event type.
- `haunted-house/` — Next.js frontend (visuals, audio, chaos triggers, and display of the ghost's messages). Complete. The ghost narrator's LLM calls run server-side, never in the browser.
  - `app/` — App Router: layout, page, globals.css, fonts, `api/health` route
  - `components/` — React components (rooms, house scene, ghost area, chaos controls, banners, audio cues)
  - `audio/` — Tone.js audio engine and the pure metric-to-sound mapping
  - `state/` — cluster state reducer, selectors, validation, formatting, atmosphere, chaos UI and ghost message logic
  - `lib/` — engine URL and env handling, Socket.IO client, engine API and chaos clients, constants
  - `hooks/` — React hooks (cluster store, audio, chaos controls, deadline clock, page visibility, reduced motion)
  - `design/` — design tokens and contrast checks
  - `scripts/` — build and check scripts (shared dist check, structure check, snapshot probe, clean)
  - `Dockerfile` — container image used by compose
- `prometheus/prometheus.yml` and `docker-compose.yml` — at the repository root; compose starts the whole stack

## NestJS conventions
- Organize by feature modules: each feature has its own folder with its module, controller, service, and DTOs together.
- Controllers only handle HTTP/WebSocket input and output. All business logic lives in services.
- DTOs are validated with class-validator.
- Test files sit next to the file they test, named `*.spec.ts`. Integration tests live in each app's `test/` folder.
- In the victim-app, shared code lives in `libs/` and is imported through path aliases (`@app/common`, `@app/observability`, `@app/chaos`). Never duplicate it inside an app.

## Haunting engine conventions
- Scoring, attribution, incident tracking (and any new analysis logic) are pure functions: no I/O, no timers, no shared state.
- Only `PollerService` changes engine state. New logic plugs into its per-Poll pipeline.

## Frontend conventions
- Components in `haunted-house/components/`, audio logic in `haunted-house/audio/`.
- Keep audio logic separate from UI components.

## Shared types
- Any event sent between haunting-engine and haunted-house must be defined once in `shared/`
  and imported by both sides. Never duplicate event types.
- `shared/` contains only types and is imported from `shared/dist` (declarations), never from `shared/src`.