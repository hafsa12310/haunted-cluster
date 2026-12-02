---
inclusion: always
---

# Roadmap: where the build is

## Done
- `victim-app` spec: all tasks complete (`.kiro/specs/victim-app/tasks.md`).
- `haunting-engine` spec: tasks 1–17 complete (`.kiro/specs/haunting-engine/tasks.md`),
  including Docker/compose, integration tests and final calibration.
- `engine-intelligence` spec: all tasks complete (`.kiro/specs/engine-intelligence/tasks.md`).
  Learned anomaly baselines (EWMA + z-scores, fixed-threshold fallback during warm-up),
  memory-exhaustion forecasting and similarity-based incident matching are plugged into
  the PollerService pipeline. Memory calibration: `MEMORY_LIMIT_MB` is 290, matching the
  real OOM kill at RSS of about 296 MB in 256m containers; gateway, orders and payments
  all use `memswap_limit` = `mem_limit` and a 240 s chaos TTL. Measured memory-leak lead
  time is 66 s against the 10 s minimum (`INTEGRATION_MIN_LEAD_SECONDS`).
- `haunted-house` spec: all tasks complete (`.kiro/specs/haunted-house/tasks.md`).
  Next.js frontend with one room per service, a generative soundscape mapped to real
  metrics, chaos triggers in the UI and display of the ghost's messages. It consumes the
  engine's Socket.IO events using types from `shared/`, and calls only the engine's
  chaos proxy.
- Engine chaos-proxy per-client sliding-window rate limit: `CHAOS_RATE_LIMIT_MAX` requests
  per `CHAOS_RATE_LIMIT_WINDOW_SECONDS`. With `TRUST_PROXY=true` the engine trusts exactly
  one proxy hop (Express `trust proxy` = 1), so a client-supplied `X-Forwarded-For` cannot
  change the client key; otherwise it uses the direct connection address. `CORS_ORIGIN`
  exposes the `Retry-After` header to the browser.
- `ghost-narrator` spec: all tasks complete (`.kiro/specs/ghost-narrator/tasks.md`).
  Server-side AI explanations of incidents, grounded in the engine's metric facts.
  Provider-neutral OpenAI-compatible adapter (built-in `fetch`, key only in the
  Authorization header, configured by the `NARRATOR_*` variables). An honesty validator
  checks every narration (length cap, numbers traced to the event's facts, hedged
  certainty). Cache, per-minute and per-day call limits, and a rule-based fallback
  when the provider is unavailable or the text is rejected. Outcomes appear as
  `narrator_requests_total{outcome=...}` on the engine's `/metrics`. Accepted narrations
  go to the frontend as the `narrator:message` Socket.IO event (types in
  `shared/narration.ts`); fallbacks emit no event. Without a key the narrator is
  inactive and the app boots normally. Measured result (NOTES.md, 2026-12-02): real
  provider check passed with Groq, model `openai/gpt-oss-120b`. One incident
  (payments error rate 80% via the engine chaos proxy) produced exactly one
  `narrator:message` with `source: 'ai'` about 13 s later, and the `ai` outcome counter
  rose from 0 to 1 with `fallback_rejected` at 0.


## Next phase: deployment, demo video and write-up
- No spec exists yet. Decide whether deployment needs a spec; if so create it under
  `.kiro/specs/` and get each document reviewed before writing code.
- Deployment must:
  - build the haunted-house image with the public engine URL (`NEXT_PUBLIC_ENGINE_URL`
    is fixed at build time);
  - set `CORS_ORIGIN` to the public frontend URL;
  - run the live Client_Key check once with `TRUST_PROXY=true` behind Cloudflare Tunnel
    (haunted-house design, "Deployment check of the Client_Key");
  - pass `NARRATOR_API_KEY` through the host environment only, never in a file or image.
- Then record the demo video and write the project write-up.


## Known open issues to keep in mind
- After a fast payments restart, failed requests stay in the 15s rate window, so the
  engine can miss the outage or blame orders/gateway. Recorded in
  `.kiro/specs/haunting-engine/design.md`; deliberately left for now. The frontend
  and the narrator should not present those attributions as certain.
- `timeToLimit` is an estimate: the countdown ends about 3 s before the real crash.
  Always present it as approximate.

## Keep this file current
When a phase finishes, move it to Done and write the next phase here.