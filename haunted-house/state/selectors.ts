// Pure selectors from ClusterState to render models. Time is an argument; nothing here reads
// Date.now() or document, and no input is mutated.
// Requirements: 2.1, 2.2, 2.7, 2.8, 2.9, 2.12, 3.1, 3.12, 4.5, 4.7-4.14, 4.17, 11.9, 11.10.
import type {
  AnomalyReading,
  Incident,
  MemoryForecast,
  ServiceHealth,
  ServiceName,
  SignalKind,
} from '@haunted-cluster/shared';
import { CHAOS_MARK_VISIBLE_MS, MAX_ROOMS } from '../lib/constants';
import { atmosphereFor } from './atmosphere';
import type { Atmosphere } from './atmosphere';
import type { ClusterState, ConnectionState } from './cluster-state';
import { selectCountdown } from './forecast-format';
import type { CountdownView } from './forecast-format';
import {
  DASH,
  formatDurationMs,
  formatErrorRatio,
  formatLatency,
  formatPercent,
  formatRequestRate,
  formatRss,
  formatScore,
  formatSignalValue,
} from './format';

export type RoomStatus = 'healthy' | 'degraded' | 'critical' | 'down' | 'unknown';

const ROOM_STATUSES: readonly RoomStatus[] = ['healthy', 'degraded', 'critical', 'down', 'unknown'];

/** Anything outside the five known statuses becomes `unknown` (2.12). */
export function normalizeStatus(raw: string): RoomStatus {
  // `raw` may be any runtime value, so compare by identity against the known list.
  const found = ROOM_STATUSES.find((s) => s === raw);
  return found ?? 'unknown';
}

export const RESTART_CAVEAT = 'attribution may be wrong after a restart';

export interface AnomalyView {
  signal: AnomalyReading['signal'];
  label: string;
  ariaLabel: string;
}

export interface RoomView {
  service: ServiceName;
  status: RoomStatus;
  score: number | null;
  metrics: { latency: string; errorRate: string; rss: string; requestRate: string; score: string };
  anomalies: AnomalyView[];
  countdown: CountdownView | null;
  /** True when the service is the suspected root of a displayed incident. */
  highlighted: boolean;
  /** The chaos action while it is within CHAOS_MARK_VISIBLE_MS, else null. */
  chaosMark: string | null;
  /** True while contact is lost: the values are the last known ones. */
  stale: boolean;
}

export interface IncidentRowView {
  id: string;
  open: boolean;
  status: Incident['status'];
  /** Always worded as a suspicion, never as a fact. */
  rootLabel: string;
  rootService: ServiceName;
  kindsText: string;
  affected: { service: ServiceName; kinds: SignalKind[]; text: string }[];
  durationText: string;
  recurrenceText: string | null;
  similarText: string | null;
  chaosText: string | null;
  restartCaveat: string | null;
  /** True while contact is lost: the row may be out of date. */
  stale: boolean;
}

function selectBlindSnapshot(state: ClusterState): boolean {
  return state.snapshot !== null && !state.snapshot.metricsAvailable;
}

/** True while the latest snapshot is a Blind_Snapshot. */
export function selectBlind(state: ClusterState): boolean {
  return selectBlindSnapshot(state);
}

function isLost(connection: ConnectionState): boolean {
  return connection === 'lost_contact';
}

function anomalyViews(state: ClusterState, service: ServiceName): AnomalyView[] {
  if (isLost(state.connection)) return [];
  return state.anomalies
    .filter((a) => a.service === service)
    .map((a) => {
      const value = formatSignalValue(a.signal, a.value);
      return {
        signal: a.signal,
        label: `${a.signal} ${value} (${a.method})`,
        ariaLabel: `${service} ${a.signal} anomaly: ${value}, detected by ${a.method} method`,
      };
    });
}

function forecastFor(state: ClusterState, service: ServiceName): MemoryForecast | undefined {
  return state.forecasts.find((f) => f.service === service);
}

function chaosMarkFor(state: ClusterState, service: ServiceName, nowMs: number): string | null {
  const mark = state.chaosMarks[service];
  if (mark === undefined) return null;
  const age = nowMs - mark.receivedAtMs;
  return age >= 0 && age < CHAOS_MARK_VISIBLE_MS ? mark.event.action : null;
}

/** Services that are the suspected root of any displayed incident, in first-seen order. */
export function selectHighlightedServices(state: ClusterState): ServiceName[] {
  const seen: ServiceName[] = [];
  for (const incident of [...state.openIncidents, ...state.recentIncidents]) {
    if (!seen.includes(incident.rootService)) seen.push(incident.rootService);
  }
  return seen;
}

function roomFor(
  state: ClusterState,
  health: ServiceHealth,
  forceUnknown: boolean,
  highlighted: ServiceName[],
  nowMs: number,
): RoomView {
  const lost = isLost(state.connection);
  const forecast = lost ? undefined : forecastFor(state, health.service);
  const signals = health.signals;
  return {
    service: health.service,
    status: forceUnknown ? 'unknown' : normalizeStatus(health.status),
    score: health.score,
    metrics: {
      latency: formatLatency(signals?.latencyP95Ms),
      errorRate: formatErrorRatio(signals?.errorRatio),
      rss: formatRss(signals?.rssMb),
      requestRate: formatRequestRate(signals?.requestRate),
      score: formatScore(health.score),
    },
    anomalies: anomalyViews(state, health.service),
    countdown: forecast === undefined ? null : selectCountdown(forecast),
    highlighted: highlighted.includes(health.service),
    chaosMark: chaosMarkFor(state, health.service, nowMs),
    stale: lost,
  };
}

/** One Room per service, first MAX_ROOMS in snapshot order; `[]` before the first snapshot. */
export function selectRooms(state: ClusterState, nowMs: number): RoomView[] {
  const snapshot = state.snapshot;
  if (snapshot === null) return [];
  const forceUnknown = isLost(state.connection) || !snapshot.metricsAvailable;
  const highlighted = selectHighlightedServices(state);
  return snapshot.services
    .slice(0, MAX_ROOMS)
    .map((health) => roomFor(state, health, forceUnknown, highlighted, nowMs));
}

function timeOf(iso: string | null | undefined): number {
  if (iso === null || iso === undefined) return 0;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** Newest first; the sort is stable so equal times keep their input order. */
function newestFirst(list: Incident[], key: (i: Incident) => number): Incident[] {
  return list
    .map((incident, index) => ({ incident, index }))
    .sort((a, b) => key(b.incident) - key(a.incident) || a.index - b.index)
    .map((entry) => entry.incident);
}

function needsRestartCaveat(incident: Incident): boolean {
  return (
    incident.kinds.includes('down') || incident.affected.some((a) => a.kinds.includes('down'))
  );
}

function durationText(incident: Incident, open: boolean, endMs: number): string {
  if (open) {
    const opened = timeOf(incident.openedAt);
    return formatDurationMs(Math.max(0, endMs - opened));
  }
  return formatDurationMs(incident.durationMs);
}

function rowFor(incident: Incident, open: boolean, state: ClusterState, nowMs: number): IncidentRowView {
  const lost = isLost(state.connection);
  // Durations freeze at lost contact (4.15).
  const endMs = state.lostContactAtMs !== null && lost ? state.lostContactAtMs : nowMs;
  const recurrence = incident.recurrence;
  const similar = incident.similar;
  const newestChaos = incident.relatedChaos[0];
  return {
    id: incident.id,
    open,
    status: incident.status,
    rootLabel: `suspected root: ${incident.rootService}`,
    rootService: incident.rootService,
    kindsText: incident.kinds.join(', '),
    affected: incident.affected.map((a) => ({
      service: a.service,
      kinds: a.kinds,
      text: `${a.service} (${a.kinds.join(', ')})`,
    })),
    durationText: durationText(incident, open, endMs),
    recurrenceText:
      recurrence === null
        ? null
        : `has happened before: ${recurrence.count} time${recurrence.count === 1 ? '' : 's'}, last resolved ${recurrence.lastResolvedAt}`,
    similarText:
      similar === null
        ? null
        : `similar to ${similar.fingerprint} (${similar.durationSeconds} s, ${formatPercent(similar.similarity)} similar)`,
    chaosText:
      newestChaos === undefined
        ? null
        : `chaos was triggered shortly before: ${newestChaos.action} on ${newestChaos.service}`,
    restartCaveat: needsRestartCaveat(incident) ? RESTART_CAVEAT : null,
    stale: lost,
  };
}

/** Open incidents first, then Recent_Incidents, each group newest first. */
export function selectIncidentRows(state: ClusterState, nowMs: number): IncidentRowView[] {
  const open = newestFirst(state.openIncidents, (i) => timeOf(i.openedAt));
  const recent = newestFirst(state.recentIncidents, (i) => timeOf(i.resolvedAt ?? i.openedAt));
  return [
    ...open.map((i) => rowFor(i, true, state, nowMs)),
    ...recent.map((i) => rowFor(i, false, state, nowMs)),
  ];
}

/** House atmosphere from the latest Dread; calm before the first snapshot. */
export function selectAtmosphere(state: ClusterState): Atmosphere {
  return atmosphereFor(state.snapshot?.dread ?? 0);
}

/** Input of the audio mapping; structurally the `AudioInput` of `audio/types.ts`. */
export interface SelectedAudioInput {
  connection: ConnectionState;
  snapshot: ClusterState['snapshot'];
  forecasts: MemoryForecast[];
  silenceUntilMs: number | null;
  nowMs: number;
}

export function selectAudioInput(state: ClusterState, nowMs: number): SelectedAudioInput {
  return {
    connection: state.connection,
    snapshot: state.snapshot,
    forecasts: state.forecasts,
    silenceUntilMs: state.silenceUntilMs,
    nowMs,
  };
}

export { DASH };
