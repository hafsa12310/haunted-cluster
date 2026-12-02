# The Haunted Cluster

**Live demo:** http://165.22.57.153:3100

Hear the health of your system. Live metrics from a small service chain (gateway, orders, payments) become a generative horror soundscape and a haunted house, one room per service.

## Run it

```sh
docker compose up --build
```

This starts the victim services, Prometheus, the load generator, the haunting-engine and the frontend.

| URL | What |
| --- | --- |
| http://localhost:3100 | The haunted house (frontend) |
| http://localhost:4000 | The haunting-engine (Socket.IO, chaos proxy, `/health`) |

Open http://localhost:3100 and use "Possess it" on a room to trigger chaos. No other setup is needed.

### Configuration

Set these in your shell or a root `.env` file. Docker Compose reads them; defaults are shown. Keep each service's `.env.example` in sync when adding variables.

| Variable | Default | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_ENGINE_URL` | `http://localhost:4000` | Engine URL as seen from the user's browser. **Fixed at build time**: it is inlined into the browser bundle. After changing it, run `docker compose build haunted-house` and restart. |
| `CORS_ORIGIN` | `http://localhost:3100` | Browser origin the engine allows. Must match the public frontend URL. |
| `CHAOS_RATE_LIMIT_MAX` | `5` | Chaos requests allowed per client within the window. |
| `CHAOS_RATE_LIMIT_WINDOW_SECONDS` | `60` | Length of the rate-limit window in seconds. |
| `TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For`. Set `true` only behind exactly one proxy that appends the client address. |

For local frontend development without Docker, copy `haunted-house/.env.example` to `haunted-house/.env.local`.

### Rate limiting "Possess it"

The engine limits chaos requests per client. When a client goes over the limit, the engine answers `429` with a `Retry-After` header. The UI then shows a friendly "ghost needs rest" countdown and disables all chaos buttons until it expires. Invalid requests do not count toward the limit.

## Deployment check: Client_Key

Run this once on the live deployment, with `TRUST_PROXY=true` behind a Cloudflare Tunnel, `CHAOS_RATE_LIMIT_MAX=5` and `CHAOS_RATE_LIMIT_WINDOW_SECONDS=60`. Tests cannot reproduce Cloudflare's header behaviour, so this check is manual. All three steps must pass.

1. **A known client is limited by its own address.** From network A (for example the home connection), send 6 requests:

   ```sh
   for i in 1 2 3 4 5 6; do
     curl -s -o /dev/null -w '%{http_code}\n' -X POST <public-engine-url>/api/chaos/gateway/reset
   done
   curl -si -X POST <public-engine-url>/api/chaos/gateway/reset | grep -i -E '^(HTTP|retry-after)'
   ```

   Expect five non-429 codes, then 429 with a `Retry-After` header.

2. **Two clients do not share a key.** While A is limited, send one request from network B (for example a phone on mobile data). Expect a non-429 code. If B gets 429, every visitor shares one key (the Cloudflare edge or tunnel address), so `TRUST_PROXY` or the hop count is wrong. After the window ends, repeat from A to confirm A's allowance returns.

3. **A spoofed `X-Forwarded-For` does not change the key.** From limited network A, send one request with `-H 'X-Forwarded-For: 203.0.113.77'`. Expect 429 still. If it is accepted, the key comes from a client-controlled value.

### Seeing the key

Temporarily add one `Logger.debug` line that logs `req.ip` for each request in `ChaosRateLimitGuard` (`haunting-engine/src/chaos-proxy/rate-limit/chaos-rate-limit.guard.ts`). Confirm that the address logged for network A equals A's public address (`curl -s https://ifconfig.me` from A) and differs from B's. Remove the log line after the check. Do not leave it in the code.

### If the check fails

Set `TRUST_PROXY=false`. Limits then apply per tunnel address, which is safe but shared by all visitors. Revisit the proxy hop count before going public.
