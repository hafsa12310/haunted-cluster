// Pure mapping from cluster state to soundscape levels, and from those levels to visual cues.
// No Tone.js, React, hooks, Date.now() or document; input is never mutated.
// Requirements: 6.6-6.16, 7.1-7.5, 7.7, 7.8.
import type { ServiceHealth, ServiceName } from '@haunted-cluster/shared';
import {
  AMBIENT_BASE,
  BLIND_AMBIENT,
  FORECAST_HEARTBEAT_FLOOR,
  FORECAST_HEARTBEAT_HORIZON_S,
  HEARTBEAT_MAX_BPM,
  HEARTBEAT_MIN_BPM,
  LOST_CONTACT_TONE_LEVEL,
  SILENCE_MS,
} from '../lib/constants';
import type { AudioCues, AudioInput, AudioMapping } from './types';

/** Steps per unit for the ambient cue intensity (steps of 0.05). */
const CUE_STEPS = 20;

/** Non-finite becomes 0; everything else is clamped to [0, 1]. */
function finite01(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function isEligible(service: ServiceHealth): boolean {
  return service.status !== 'unknown' && service.status !== 'down';
}

interface Peak {
  level: number;
  room: ServiceName | null;
}

/** Highest value of `pick` over `services`; the first service in order wins ties. */
function peak(services: readonly ServiceHealth[], pick: (s: ServiceHealth) => number): Peak {
  let best: Peak = { level: 0, room: null };
  for (const service of services) {
    const level = finite01(pick(service));
    if (level > best.level) best = { level, room: service.service };
  }
  return best;
}

function forecastDrive(input: AudioInput): number {
  let drive = 0;
  for (const forecast of input.forecasts) {
    if (!forecast.warning || forecast.timeToLimitSeconds === null) continue;
    const ttl = Number.isNaN(forecast.timeToLimitSeconds) ? 0 : Math.max(0, forecast.timeToLimitSeconds);
    const value = Math.max(FORECAST_HEARTBEAT_FLOOR, 1 - ttl / FORECAST_HEARTBEAT_HORIZON_S);
    drive = Math.max(drive, finite01(value));
  }
  return drive;
}

function heartbeatFor(level: number): { level: number; bpm: number } {
  const clean = finite01(level);
  if (clean <= 0) return { level: 0, bpm: 0 };
  const bpm = HEARTBEAT_MIN_BPM + (HEARTBEAT_MAX_BPM - HEARTBEAT_MIN_BPM) * clean;
  return { level: clean, bpm: Math.min(HEARTBEAT_MAX_BPM, Math.max(HEARTBEAT_MIN_BPM, bpm)) };
}

const SILENT: AudioMapping = {
  ambient: 0,
  whispers: 0,
  screams: 0,
  heartbeat: { level: 0, bpm: 0 },
  lostContactTone: 0,
  silence: false,
  whisperRoom: null,
  screamRoom: null,
  state: 'unavailable',
};

function baseMapping(input: AudioInput): AudioMapping {
  const { snapshot } = input;
  if (input.connection === 'lost_contact') {
    return { ...SILENT, heartbeat: { ...SILENT.heartbeat }, state: 'lost-contact', lostContactTone: LOST_CONTACT_TONE_LEVEL };
  }
  if (snapshot === null) {
    return { ...SILENT, heartbeat: { ...SILENT.heartbeat } };
  }
  if (!snapshot.metricsAvailable) {
    return { ...SILENT, heartbeat: { ...SILENT.heartbeat }, state: 'blind', ambient: BLIND_AMBIENT };
  }

  const services = snapshot.services;
  const eligible = services.filter(isEligible);
  const whispers = peak(eligible, (s) => s.badness.latency);
  const screams = peak(services, (s) => s.badness.errors);
  const memoryDrive = peak(eligible, (s) => s.badness.memory).level;
  const drive = Math.max(memoryDrive, forecastDrive(input));

  return {
    ambient: AMBIENT_BASE + (1 - AMBIENT_BASE) * finite01(snapshot.dread),
    whispers: whispers.level,
    screams: screams.level,
    heartbeat: heartbeatFor(drive),
    lostContactTone: 0,
    silence: false,
    whisperRoom: whispers.room,
    screamRoom: screams.room,
    state: 'live',
  };
}

export function mapAudio(input: AudioInput): AudioMapping {
  const mapped = baseMapping(input);
  const silenced = input.silenceUntilMs !== null && input.nowMs < input.silenceUntilMs;

  if (!silenced) {
    return {
      ...mapped,
      ambient: finite01(mapped.ambient),
      whispers: finite01(mapped.whispers),
      screams: finite01(mapped.screams),
      heartbeat: heartbeatFor(mapped.heartbeat.level),
      lostContactTone: finite01(mapped.lostContactTone),
    };
  }
  return {
    ...mapped,
    ambient: 0,
    whispers: 0,
    screams: 0,
    heartbeat: { level: 0, bpm: 0 },
    lostContactTone: 0,
    silence: true,
  };
}

/** Restarts the silence window from `nowMs`; never extends an existing one. */
export function nextSilenceUntil(nowMs: number, silenceMs: number = SILENCE_MS): number {
  return nowMs + silenceMs;
}

export function deriveCues(output: AudioMapping): AudioCues {
  return {
    ambient: {
      visible: output.ambient > 0,
      intensity: Math.round(finite01(output.ambient) * CUE_STEPS) / CUE_STEPS,
    },
    whispers: { room: output.whispers > 0 ? output.whisperRoom : null },
    screams: { room: output.screams > 0 ? output.screamRoom : null },
    heartbeat: { visible: output.heartbeat.level > 0, bpm: output.heartbeat.bpm },
    silence: output.silence,
    lostContact: output.state === 'lost-contact',
    dataUnavailable: output.state === 'unavailable' || output.state === 'lost-contact',
  };
}
