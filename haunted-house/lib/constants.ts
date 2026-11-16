// Every tunable of the haunted-house frontend. Values are the documented defaults.

/** Maximum number of recent incidents shown. */
export const RECENT_INCIDENTS_LIMIT = 10;
/** Maximum number of ghost messages kept in the log. */
export const GHOST_MESSAGE_LIMIT = 50;
/** Per-button cooldown after a chaos request, in milliseconds. */
export const CHAOS_COOLDOWN_MS = 3000;
/** Abort a chaos request after this many milliseconds. */
export const CHAOS_REQUEST_TIMEOUT_MS = 5000;
/** How long a chaos result message stays visible, in milliseconds. */
export const RESULT_VISIBLE_MS = 6000;
/** Silence before a new ghost message, in milliseconds. */
export const SILENCE_MS = 1500;
/** Heartbeat rate at the healthiest state, in beats per minute. */
export const HEARTBEAT_MIN_BPM = 40;
/** Heartbeat rate at the unhealthiest state, in beats per minute. */
export const HEARTBEAT_MAX_BPM = 180;

/** Maximum number of rooms rendered (one per service). */
export const MAX_ROOMS = 8;
/** Wait shown on a 429 without a usable Retry-After header, in seconds. */
export const RATE_LIMIT_DEFAULT_WAIT_S = 10;
/** Upper bound accepted for a Retry-After value, in seconds. */
export const RETRY_AFTER_MAX_S = 3600;
/** How long the chaos mark stays visible on a room, in milliseconds. */
export const CHAOS_MARK_VISIBLE_MS = 8000;
/** Ramp time for audio parameter changes, in milliseconds. */
export const AUDIO_RAMP_MS = 150;
/** Base ambient level (0 to 1) in the healthy state. */
export const AMBIENT_BASE = 0.08;
/** Ambient level (0 to 1) when the metrics are unavailable. */
export const BLIND_AMBIENT = 0.3;
/** Level (0 to 1) of the lost-contact tone. */
export const LOST_CONTACT_TONE_LEVEL = 0.2;
/** Time to memory exhaustion, in seconds, within which the forecast speeds up the heartbeat. */
export const FORECAST_HEARTBEAT_HORIZON_S = 90;
/** Minimum heartbeat contribution (0 to 1) from a forecast. */
export const FORECAST_HEARTBEAT_FLOOR = 0.05;
/** Initial Socket.IO reconnect delay, in milliseconds. */
export const SOCKET_BACKOFF_MIN_MS = 1000;
/** Maximum Socket.IO reconnect delay, in milliseconds. */
export const SOCKET_BACKOFF_MAX_MS = 10000;
/** Socket.IO connection timeout, in milliseconds. */
export const SOCKET_CONNECT_TIMEOUT_MS = 5000;
