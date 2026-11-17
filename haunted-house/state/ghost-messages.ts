// Ghost messages: plain-language lines built from Engine events. Pure: no clock reads, no input mutation.
// Requirements: 3.9, 5.1 to 5.11, 5.13, 5.14, 5.15.
import type {
  AnomalyReading,
  ChaosEvent,
  ForecastClearedPayload,
  Incident,
  MemoryForecast,
} from '@haunted-cluster/shared';
import { GHOST_MESSAGE_LIMIT } from '../lib/constants';
import { formatSignalValue } from './format';
import { roundCountdown } from './forecast-format';

export type GhostSourceEvent =
  | { type: 'incident:opened'; incident: Incident }
  | { type: 'incident:resolved'; incident: Incident }
  | { type: 'forecast:warning'; forecast: MemoryForecast }
  | { type: 'forecast:cleared'; payload: ForecastClearedPayload }
  | { type: 'anomaly:detected'; reading: AnomalyReading }
  | { type: 'chaos:triggered'; event: ChaosEvent };

export interface GhostMessage {
  /** `${type}:${stable key}:${at}`, deterministic. */
  id: string;
  /** The timestamp argument, ISO 8601. */
  at: string;
  severity: 'info' | 'warning' | 'alarm';
  /** 'narrator' is reserved for the later ghost-narrator spec. */
  source: GhostSourceEvent['type'] | 'narrator';
  text: string;
}

function isText(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isTextList(v: unknown): v is string[] {
  return Array.isArray(v) && v.length > 0 && v.every(isText);
}

function make(
  source: GhostSourceEvent['type'],
  key: string,
  at: string,
  severity: GhostMessage['severity'],
  text: string,
): GhostMessage {
  return { id: `${source}:${key}:${at}`, at, severity, source, text };
}

function openedMessage(incident: Incident, at: string): GhostMessage | null {
  if (!isText(incident.id) || !isText(incident.rootService)) return null;
  if (!isTextList(incident.kinds) || !Array.isArray(incident.affected) || incident.affected.length === 0) {
    return null;
  }
  const affected: string[] = [];
  for (const a of incident.affected) {
    if (a === null || typeof a !== 'object' || !isText(a.service)) return null;
    affected.push(a.service);
  }
  const similar = incident.similar ?? null;
  const recurrence = incident.recurrence ?? null;
  if (similar !== null && !isNum(similar.similarity)) return null;

  let text =
    `I suspect ${incident.rootService} may be haunted: ${incident.kinds.join(', ')} ` +
    `trouble reaching ${affected.join(', ')}.`;
  if (recurrence !== null || similar !== null) text += ' I have seen this pattern before.';
  if (similar !== null) text += ` It looks ${Math.round(similar.similarity * 100)}% like an earlier incident.`;
  return make('incident:opened', incident.id, at, 'alarm', text);
}

function resolvedMessage(incident: Incident, at: string): GhostMessage | null {
  if (!isText(incident.id) || !isText(incident.rootService) || !isNum(incident.durationMs)) return null;
  const seconds = Math.round(incident.durationMs / 1000);
  const text = `The haunting at ${incident.rootService} (suspected) faded after ${seconds} s.`;
  return make('incident:resolved', incident.id, at, 'info', text);
}

function warningMessage(forecast: MemoryForecast, at: string): GhostMessage | null {
  if (!isText(forecast.service)) return null;
  const ttl = forecast.timeToLimitSeconds;
  if (!isNum(ttl) || ttl < 0) return null;
  const text = `${forecast.service} may run out of memory in ~${roundCountdown(ttl)} s (estimate).`;
  return make('forecast:warning', forecast.service, at, 'warning', text);
}

function clearedMessage(payload: ForecastClearedPayload, at: string): GhostMessage | null {
  if (!isText(payload.service) || !isText(payload.reason)) return null;
  const text = `${payload.service}'s memory scare ended: ${payload.reason}.`;
  return make('forecast:cleared', `${payload.service}:${payload.reason}`, at, 'info', text);
}

function anomalyMessage(reading: AnomalyReading, at: string): GhostMessage | null {
  if (!isText(reading.service) || !isText(reading.signal) || !isNum(reading.value)) return null;
  const value = formatSignalValue(reading.signal, reading.value);
  const text = `${reading.service} feels strange: ${reading.signal} is ${value}.`;
  return make('anomaly:detected', `${reading.service}:${reading.signal}`, at, 'warning', text);
}

function chaosMessage(event: ChaosEvent, at: string): GhostMessage | null {
  if (!isText(event.id) || !isText(event.service) || !isText(event.action)) return null;
  const text = `Someone possessed ${event.service}: ${event.action}.`;
  return make('chaos:triggered', event.id, at, 'info', text);
}

/** Builds the message for an Engine event, or null when a needed field is missing or not finite. */
export function buildGhostMessage(event: GhostSourceEvent, at: string): GhostMessage | null {
  if (!isText(at) || event === null || typeof event !== 'object') return null;
  switch (event.type) {
    case 'incident:opened':
      return event.incident ? openedMessage(event.incident, at) : null;
    case 'incident:resolved':
      return event.incident ? resolvedMessage(event.incident, at) : null;
    case 'forecast:warning':
      return event.forecast ? warningMessage(event.forecast, at) : null;
    case 'forecast:cleared':
      return event.payload ? clearedMessage(event.payload, at) : null;
    case 'anomaly:detected':
      return event.reading ? anomalyMessage(event.reading, at) : null;
    case 'chaos:triggered':
      return event.event ? chaosMessage(event.event, at) : null;
    default:
      return null;
  }
}

/** Prepends the message, drops any earlier message with the same id, keeps at most GHOST_MESSAGE_LIMIT. */
export function ghostReducer(messages: GhostMessage[], message: GhostMessage): GhostMessage[] {
  return [message, ...messages.filter((m) => m.id !== message.id)].slice(0, GHOST_MESSAGE_LIMIT);
}
