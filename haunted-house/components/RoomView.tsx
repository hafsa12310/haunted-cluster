'use client';

import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { RoomView as RoomViewModel } from '../state/selectors';
import { AnomalyBadge } from './AnomalyBadge';
import { ChaosMark } from './ChaosMark';
import { ForecastBadge } from './ForecastBadge';
import { RoomFacade } from './RoomFacade';

export interface RoomViewProps {
  room: RoomViewModel;
  /** The whispers cue is shown on this Room (from deriveCues). */
  whispers?: boolean;
  /** The screams cue is shown on this Room (from deriveCues). */
  screams?: boolean;
  /** Overrides the reduced-motion hook of the facade. */
  reducedMotion?: boolean;
  /** Per-room controls (the possess buttons). */
  children?: ReactNode;
}

const GRID_CSS = `
  .floors {
    display: grid;
    gap: 0;
    grid-template-columns: repeat(auto-fit, minmax(max(220px, calc(100% / var(--room-count) - 1px)), 1fr));
  }
  .room { min-width: 0; overflow-wrap: anywhere; padding: 8px; border: 1px solid var(--border); }
  .room[data-highlighted='true'] { outline: 3px dashed var(--ghost-fg); outline-offset: -3px; }
  .room[data-stale='true'] .room-metrics { font-style: italic; }
  .room-metrics { display: grid; grid-template-columns: auto 1fr; gap: 0 8px; margin: 0; }
  .room-metrics dd { margin: 0; text-align: right; }
  .room-badges { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 4px 0; padding: 0; }
  .badge { display: inline-block; margin: 2px 0; padding: 0 6px; border: 1px solid; border-radius: 4px; font-size: 0.85rem; }
  .cue-mark { display: inline-block; margin-right: 4px; padding: 0 6px; border: 1px dotted; border-radius: 4px; font-size: 0.85rem; }
`;

/** One Room: facade, status text, metrics, badges, cue marks and the controls passed as children. */
export function RoomView({ room, whispers = false, screams = false, reducedMotion, children }: RoomViewProps): ReactElement {
  const { service, status, metrics, anomalies, countdown, highlighted, chaosMark, stale } = room;
  return (
    <section
      className="room"
      data-service={service}
      data-status={status}
      data-dark={status === 'down' ? 'true' : 'false'}
      data-highlighted={highlighted ? 'true' : 'false'}
      data-stale={stale ? 'true' : 'false'}
      aria-label={`${service} room, ${status}`}
      style={{ background: `var(--room-${status}-bg)`, color: `var(--room-${status}-fg)` }}
    >
      <RoomFacade service={service} status={status} reducedMotion={reducedMotion} />
      <h3 className="room-name">{service}</h3>
      <p className="room-status">
        Status: <span className="room-status-text">{status}</span>
      </p>
      {highlighted && (
        <p className="room-root badge" style={{ borderColor: 'currentColor' }}>
          suspected root
        </p>
      )}
      <dl className="room-metrics">
        <dt>Score</dt>
        <dd data-metric="score">{metrics.score}</dd>
        <dt>Latency</dt>
        <dd data-metric="latency">{metrics.latency}</dd>
        <dt>Error rate</dt>
        <dd data-metric="errorRate">{metrics.errorRate}</dd>
        <dt>Memory (RSS)</dt>
        <dd data-metric="rss">{metrics.rss}</dd>
        <dt>Requests</dt>
        <dd data-metric="requestRate">{metrics.requestRate}</dd>
      </dl>
      {anomalies.length > 0 && (
        <ul className="room-badges" aria-label={`${service} anomalies`}>
          {anomalies.map((a) => (
            <AnomalyBadge key={a.signal} anomaly={a} />
          ))}
        </ul>
      )}
      {countdown !== null && <ForecastBadge countdown={countdown} />}
      {chaosMark !== null && <ChaosMark service={service} action={chaosMark} />}
      {(whispers || screams) && (
        <p className="room-cues">
          {whispers && (
            <span
              className="cue-mark"
              data-cue="whispers"
              aria-label={`Whispers are audible from ${service}`}
              style={{ color: 'var(--cue-whispers)' }}
            >
              whispers
            </span>
          )}
          {screams && (
            <span
              className="cue-mark"
              data-cue="screams"
              aria-label={`Screams are audible from ${service}`}
              style={{ color: 'var(--cue-screams)' }}
            >
              screams
            </span>
          )}
        </p>
      )}
      {children}
    </section>
  );
}

export interface RoomGridProps {
  /** Number of Rooms shown, 1 to 8. */
  roomCount: number;
  children?: ReactNode;
}

/** Grid of Rooms in chain order; wraps into floors below 220 px per Room. */
export function RoomGrid({ roomCount, children }: RoomGridProps): ReactElement {
  const style = { '--room-count': String(Math.max(1, Math.floor(roomCount))) } as CSSProperties;
  return (
    <div className="floors" style={style}>
      <style>{GRID_CSS}</style>
      {children}
    </div>
  );
}
