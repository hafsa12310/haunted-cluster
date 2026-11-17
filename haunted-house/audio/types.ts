// Types of the pure audio mapping. No React, no Tone.js.
// Requirements: 6.6-6.16, 7.1-7.8.
import type { ClusterSnapshot, MemoryForecast, ServiceName } from '@haunted-cluster/shared';
import type { ConnectionState } from '../state/connection';

export interface AudioInput {
  connection: ConnectionState;
  snapshot: ClusterSnapshot | null;
  /** The active forecasts from ClusterState. */
  forecasts: MemoryForecast[];
  silenceUntilMs: number | null;
  nowMs: number;
}

export type AudioState = 'live' | 'blind' | 'lost-contact' | 'unavailable';

export interface AudioMapping {
  /** [0, 1] */
  ambient: number;
  /** [0, 1] */
  whispers: number;
  /** [0, 1] */
  screams: number;
  /** level in [0, 1]; bpm is 0 when level is 0, else within the heartbeat bounds. */
  heartbeat: { level: number; bpm: number };
  /** [0, 1] */
  lostContactTone: number;
  /** True while nowMs < silenceUntilMs. */
  silence: boolean;
  /** Where the whispers cue shows. */
  whisperRoom: ServiceName | null;
  screamRoom: ServiceName | null;
  state: AudioState;
}

export interface AudioCues {
  /** visible iff ambient > 0; intensity is the ambient level in steps of 0.05. */
  ambient: { visible: boolean; intensity: number };
  /** room is non-null iff whispers > 0. */
  whispers: { room: ServiceName | null };
  /** room is non-null iff screams > 0. */
  screams: { room: ServiceName | null };
  /** Pulse rate equals bpm. */
  heartbeat: { visible: boolean; bpm: number };
  silence: boolean;
  /** The lost-contact tone's cue. */
  lostContact: boolean;
  /** State is 'unavailable' or 'lost-contact'. */
  dataUnavailable: boolean;
}
