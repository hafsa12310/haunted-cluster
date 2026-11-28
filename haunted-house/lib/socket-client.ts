// Socket.IO wrapper: subscribes to the engine's ten events, validates every payload and
// dispatches cluster actions. Requirements: 1.1, 1.3, 1.5, 1.9, 1.10, 1.11.
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@haunted-cluster/shared';
import {
  parseAnomalyCleared,
  parseAnomalyReading,
  parseChaosEvent,
  parseForecast,
  parseForecastCleared,
  parseIncident,
  parseIncidentList,
  parseSnapshot,
} from '../state/validate';
import type { ClusterAction } from '../state/cluster-state';
import { SOCKET_BACKOFF_MAX_MS, SOCKET_BACKOFF_MIN_MS, SOCKET_CONNECT_TIMEOUT_MS } from './constants';

/** The slice of a Socket.IO client this module uses, so tests can fake it. */
export interface EngineSocketLike {
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
  disconnect(): void;
}

export type SocketFactory = (url: string) => EngineSocketLike;

export interface ConnectionSink {
  dispatch(action: ClusterAction): void;
  /** Epoch ms for action timestamps. Defaults to Date.now. */
  now?: () => number;
  /** Whether the page is visible. Defaults to true when there is no document. */
  pageVisible?: () => boolean;
  /** Called with the event name when a payload fails validation. Defaults to one console.warn. */
  onInvalid?: (event: string) => void;
}

export const SOCKET_OPTIONS = {
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: SOCKET_BACKOFF_MIN_MS,
  reconnectionDelayMax: SOCKET_BACKOFF_MAX_MS,
  randomizationFactor: 0, // first retry waits exactly the minimum delay (Req 1.5)
  timeout: SOCKET_CONNECT_TIMEOUT_MS,
} as const;

export const defaultSocketFactory: SocketFactory = (url) => {
  const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(url, {
    ...SOCKET_OPTIONS,
    transports: [...SOCKET_OPTIONS.transports],
  });
  // Justified: Socket<Server, Client> has typed overloads; EngineSocketLike takes untyped handlers.
  return socket as unknown as EngineSocketLike;
};

/** Returns false when the payload failed validation. */
type EventHandler = (payload: unknown, sink: Required<ConnectionSink>) => boolean;

function eventHandler<T>(
  parse: (raw: unknown) => T | null,
  toAction: (value: T, sink: Required<ConnectionSink>) => ClusterAction,
): EventHandler {
  return (payload, sink) => {
    const value = parse(payload);
    if (value === null) return false;
    sink.dispatch(toAction(value, sink));
    return true;
  };
}

// 'narrator:message' is excluded until the ghost-narrator frontend task (task 8) subscribes to it.
type HandledEvent = Exclude<keyof ServerToClientEvents, 'narrator:message'>;

const EVENT_HANDLERS: Record<HandledEvent, EventHandler> = {
  'cluster:snapshot': eventHandler(parseSnapshot, (snapshot, s) => ({
    type: 'snapshot',
    snapshot,
    atMs: s.now(),
    pageVisible: s.pageVisible(),
  })),
  'incident:list': eventHandler(parseIncidentList, (open) => ({ type: 'incident:list', open })),
  'incident:opened': eventHandler(parseIncident, (incident) => ({ type: 'incident:opened', incident })),
  'incident:updated': eventHandler(parseIncident, (incident) => ({ type: 'incident:updated', incident })),
  'incident:resolved': eventHandler(parseIncident, (incident) => ({ type: 'incident:resolved', incident })),
  'chaos:triggered': eventHandler(parseChaosEvent, (event, s) => ({
    type: 'chaos:triggered',
    event,
    atMs: s.now(),
  })),
  'anomaly:detected': eventHandler(parseAnomalyReading, (reading) => ({ type: 'anomaly:detected', reading })),
  'anomaly:cleared': eventHandler(parseAnomalyCleared, (p) => ({
    type: 'anomaly:cleared',
    service: p.service,
    signal: p.signal,
  })),
  'forecast:warning': eventHandler(parseForecast, (forecast) => ({ type: 'forecast:warning', forecast })),
  'forecast:cleared': eventHandler(parseForecastCleared, (p) => ({
    type: 'forecast:cleared',
    service: p.service,
    reason: p.reason,
  })),
};

const CONNECTION_EVENTS = ['connect', 'connect_error', 'disconnect'] as const;

function defaultPageVisible(): boolean {
  return typeof document === 'undefined' ? true : !document.hidden;
}

/**
 * Connects, subscribes to the ten engine events and the three connection events, and returns a
 * function that removes every listener and disconnects. An invalid payload logs one warning
 * naming the event and dispatches nothing.
 */
export function createEngineConnection(url: string, factory: SocketFactory, sink: ConnectionSink): () => void {
  const resolved: Required<ConnectionSink> = {
    dispatch: (action) => sink.dispatch(action),
    now: sink.now ?? Date.now,
    pageVisible: sink.pageVisible ?? defaultPageVisible,
    onInvalid:
      sink.onInvalid ?? ((event) => console.warn(`haunted-house: ignored invalid "${event}" payload`)),
  };
  const socket = factory(url);
  const registered: [string, (...args: unknown[]) => void][] = [];

  const add = (event: string, handler: (...args: unknown[]) => void): void => {
    socket.on(event, handler);
    registered.push([event, handler]);
  };

  for (const event of CONNECTION_EVENTS) {
    add(event, () => resolved.dispatch({ type: 'connection', event, atMs: resolved.now() }));
  }

  for (const name of Object.keys(EVENT_HANDLERS) as HandledEvent[]) {
    const handle = EVENT_HANDLERS[name];
    add(name, (payload: unknown) => {
      if (!handle(payload, resolved)) {
        resolved.onInvalid(name);
      }
    });
  }

  return () => {
    for (const [event, handler] of registered) socket.off(event, handler);
    registered.length = 0;
    socket.disconnect();
  };
}
