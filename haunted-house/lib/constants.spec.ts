import * as constants from './constants';

describe('constants', () => {
  it('pins the documented defaults', () => {
    expect({ ...constants }).toEqual({
      RECENT_INCIDENTS_LIMIT: 10,
      GHOST_MESSAGE_LIMIT: 50,
      CHAOS_COOLDOWN_MS: 3000,
      CHAOS_REQUEST_TIMEOUT_MS: 5000,
      RESULT_VISIBLE_MS: 6000,
      SILENCE_MS: 1500,
      HEARTBEAT_MIN_BPM: 40,
      HEARTBEAT_MAX_BPM: 180,
      MAX_ROOMS: 8,
      RATE_LIMIT_DEFAULT_WAIT_S: 10,
      RETRY_AFTER_MAX_S: 3600,
      CHAOS_MARK_VISIBLE_MS: 8000,
      AUDIO_RAMP_MS: 150,
      AMBIENT_BASE: 0.08,
      BLIND_AMBIENT: 0.3,
      LOST_CONTACT_TONE_LEVEL: 0.2,
      FORECAST_HEARTBEAT_HORIZON_S: 90,
      FORECAST_HEARTBEAT_FLOOR: 0.05,
      SOCKET_BACKOFF_MIN_MS: 1000,
      SOCKET_BACKOFF_MAX_MS: 10000,
      SOCKET_CONNECT_TIMEOUT_MS: 5000,
    });
  });

  it('satisfies sanity relations', () => {
    expect(constants.AUDIO_RAMP_MS).toBeGreaterThanOrEqual(100);
    expect(constants.BLIND_AMBIENT).toBeGreaterThan(0);
    expect(constants.BLIND_AMBIENT).toBeLessThan(1);
    expect(constants.LOST_CONTACT_TONE_LEVEL).toBeGreaterThan(0);
    expect(constants.LOST_CONTACT_TONE_LEVEL).toBeLessThanOrEqual(1);
    expect(constants.HEARTBEAT_MIN_BPM).toBeLessThan(constants.HEARTBEAT_MAX_BPM);
    expect(constants.SOCKET_BACKOFF_MIN_MS).toBeLessThanOrEqual(constants.SOCKET_BACKOFF_MAX_MS);
  });
});
