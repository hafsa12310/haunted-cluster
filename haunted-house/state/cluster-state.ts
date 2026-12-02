// Pure cluster state reducer. Time and page visibility arrive on the action; nothing here reads
// Date.now() or document, and no input is mutated.
// Requirements: 1.3-1.6, 3.2, 3.3, 3.4, 3.9, 3.11, 4.1-4.4, 4.15, 4.16, 6.11, 6.19, 8.13.
import type {
  AnomalyReading,
  ChaosEvent,
  NarrationPayload,
  ClusterSnapshot,
  ForecastClearReason,
  Incident,
  MemoryForecast,
  MonitoredSignal,
  ServiceName,
} from '@haunted-cluster/shared';
import { RECENT_INCIDENTS_LIMIT, SILENCE_MS } from '../lib/constants';
import { connectionReducer, INITIAL_CONNECTION } from './connection';
import type { ConnectionState } from './connection';

export type { ConnectionState } from './connection';

export interface ClusterState {
  connection: ConnectionState;
  snapshot: ClusterSnapshot | null;
  openIncidents: Incident[];
  /** Newest first, at most RECENT_INCIDENTS_LIMIT. */
  recentIncidents: Incident[];
  /** Confirmed anomalies, unique per (service, signal). */
  anomalies: AnomalyReading[];
  /** Unique per service. */
  forecasts: MemoryForecast[];
  chaosMarks: Record<ServiceName, { event: ChaosEvent; receivedAtMs: number }>;
  /** Sudden-silence deadline in epoch ms. */
  silenceUntilMs: number | null;
  /** Freezes incident durations while contact is lost. */
  lostContactAtMs: number | null;
}

export type ClusterAction =
  | { type: 'narrator:message'; payload: NarrationPayload }
  | { type: 'connection'; event: 'connect' | 'connect_error' | 'disconnect'; atMs: number }
  | { type: 'snapshot'; snapshot: ClusterSnapshot; atMs: number; pageVisible: boolean }
  | { type: 'incident:list'; open: Incident[] }
  | { type: 'incident:opened' | 'incident:updated' | 'incident:resolved'; incident: Incident }
  | { type: 'chaos:triggered'; event: ChaosEvent; atMs: number }
  | { type: 'anomaly:detected'; reading: AnomalyReading }
  | { type: 'anomaly:cleared'; service: ServiceName; signal: MonitoredSignal }
  | { type: 'forecast:warning'; forecast: MemoryForecast }
  | { type: 'forecast:cleared'; service: ServiceName; reason?: ForecastClearReason };

export const initialClusterState: ClusterState = {
  connection: INITIAL_CONNECTION,
  snapshot: null,
  openIncidents: [],
  recentIncidents: [],
  anomalies: [],
  forecasts: [],
  chaosMarks: {},
  silenceUntilMs: null,
  lostContactAtMs: null,
};

function upsertIncident(list: Incident[], incident: Incident): Incident[] {
  const index = list.findIndex((i) => i.id === incident.id);
  if (index === -1) return [...list, incident];
  return list.map((i, n) => (n === index ? incident : i));
}

function isStale(current: ClusterSnapshot | null, incoming: ClusterSnapshot): boolean {
  if (current === null) return false;
  const cur = Date.parse(current.timestamp);
  const inc = Date.parse(incoming.timestamp);
  if (Number.isNaN(cur) || Number.isNaN(inc)) return false;
  return inc < cur;
}

function wentDown(previous: ClusterSnapshot | null, next: ClusterSnapshot): boolean {
  if (previous === null) return false;
  return next.services.some((svc) => {
    if (svc.status !== 'down') return false;
    const before = previous.services.find((p) => p.service === svc.service);
    return before === undefined || before.status !== 'down';
  });
}

function applySnapshot(
  state: ClusterState,
  action: Extract<ClusterAction, { type: 'snapshot' }>,
): ClusterState {
  const { snapshot, atMs, pageVisible } = action;
  if (isStale(state.snapshot, snapshot)) return state;
  const silenceUntilMs =
    pageVisible && wentDown(state.snapshot, snapshot) ? atMs + SILENCE_MS : state.silenceUntilMs;
  return {
    ...state,
    snapshot,
    anomalies: snapshot.anomalies,
    forecasts: snapshot.forecasts,
    silenceUntilMs,
  };
}

function applyConnection(
  state: ClusterState,
  action: Extract<ClusterAction, { type: 'connection' }>,
): ClusterState {
  const connection = connectionReducer(state.connection, action.event);
  if (action.event === 'connect') {
    // Everything derived from the old snapshot is dropped; recentIncidents survives (1.6, 4.16).
    return {
      ...initialClusterState,
      connection,
      recentIncidents: state.recentIncidents,
    };
  }
  return {
    ...state,
    connection,
    lostContactAtMs: state.lostContactAtMs ?? action.atMs,
    anomalies: [],
    forecasts: [],
  };
}

export function clusterReducer(state: ClusterState, action: ClusterAction): ClusterState {
  switch (action.type) {
    case 'connection':
      return applyConnection(state, action);
    case 'snapshot':
      return applySnapshot(state, action);
    case 'incident:list':
      return { ...state, openIncidents: [...action.open] };
    case 'incident:opened':
    case 'incident:updated':
      return { ...state, openIncidents: upsertIncident(state.openIncidents, action.incident) };
    case 'incident:resolved':
      return {
        ...state,
        openIncidents: state.openIncidents.filter((i) => i.id !== action.incident.id),
        recentIncidents: [
          action.incident,
          ...state.recentIncidents.filter((i) => i.id !== action.incident.id),
        ].slice(0, RECENT_INCIDENTS_LIMIT),
      };
    case 'chaos:triggered':
      return {
        ...state,
        chaosMarks: {
          ...state.chaosMarks,
          [action.event.service]: { event: action.event, receivedAtMs: action.atMs },
        },
      };
    case 'anomaly:detected': {
      const { service, signal } = action.reading;
      const rest = state.anomalies.filter((a) => !(a.service === service && a.signal === signal));
      const had = rest.length !== state.anomalies.length;
      const index = state.anomalies.findIndex((a) => a.service === service && a.signal === signal);
      const anomalies = had
        ? state.anomalies.map((a, n) => (n === index ? action.reading : a))
        : [...state.anomalies, action.reading];
      return { ...state, anomalies };
    }
    case 'anomaly:cleared':
      return {
        ...state,
        anomalies: state.anomalies.filter(
          (a) => !(a.service === action.service && a.signal === action.signal),
        ),
      };
    case 'forecast:warning': {
      const index = state.forecasts.findIndex((f) => f.service === action.forecast.service);
      const forecasts =
        index === -1
          ? [...state.forecasts, action.forecast]
          : state.forecasts.map((f, n) => (n === index ? action.forecast : f));
      return { ...state, forecasts };
    }
    case 'forecast:cleared':
      return { ...state, forecasts: state.forecasts.filter((f) => f.service !== action.service) };
    default:
      return state;
  }
}
