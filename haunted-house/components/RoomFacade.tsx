'use client';

import type { ReactElement } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import type { RoomStatus } from '../state/selectors';

export interface RoomFacadeProps {
  service: string;
  status: RoomStatus;
  /** Overrides the reduced-motion hook (used by tests and by parents that already know). */
  reducedMotion?: boolean;
}

const STATUS_TEXT: Record<RoomStatus, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  critical: 'Critical',
  down: 'Down',
  unknown: 'Unknown',
};

function fgFor(status: RoomStatus): string {
  return `var(--room-${status}-fg)`;
}

function bgFor(status: RoomStatus): string {
  return `var(--room-${status}-bg)`;
}

function WindowArt({ status }: { status: RoomStatus }): ReactElement {
  const fg = fgFor(status);
  const bg = bgFor(status);
  const frame = <rect x="20" y="14" width="80" height="70" rx="4" fill={bg} stroke={fg} strokeWidth="4" />;
  switch (status) {
    case 'healthy':
      return (
        <g data-window="lit">
          {frame}
          <rect className="room-glow" x="26" y="20" width="68" height="58" fill={fg} opacity="0.35" />
          <path d="M60 14 V84 M20 49 H100" stroke={fg} strokeWidth="3" />
        </g>
      );
    case 'degraded':
      return (
        <g data-window="cracked">
          {frame}
          <path d="M60 14 V84 M20 49 H100" stroke={fg} strokeWidth="3" />
          <path d="M70 18 L62 40 L76 50 L58 68 L66 82" fill="none" stroke={fg} strokeWidth="2.5" />
        </g>
      );
    case 'critical':
      return (
        <g data-window="boarded">
          {frame}
          <rect x="16" y="26" width="88" height="12" fill={fg} transform="rotate(-8 60 32)" />
          <rect x="16" y="52" width="88" height="12" fill={fg} transform="rotate(6 60 58)" />
          <path d="M60 14 V84" stroke={fg} strokeWidth="3" />
        </g>
      );
    case 'down':
      return (
        <g data-window="dark">
          {frame}
          <path d="M20 14 L100 84 M100 14 L20 84" stroke={fg} strokeWidth="4" />
        </g>
      );
    default:
      return (
        <g data-window="fogged">
          <defs>
            <pattern id="room-fog-dots" width="8" height="8" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1.5" fill={fg} />
            </pattern>
          </defs>
          {frame}
          <rect x="24" y="18" width="72" height="62" fill="url(#room-fog-dots)" />
          <text x="60" y="64" textAnchor="middle" fontSize="40" fontWeight="700" fill={fg} aria-hidden="true">
            ?
          </text>
        </g>
      );
  }
}

/** A room's window. The status is drawn as a distinct shape and also written as text. */
export function RoomFacade({ service, status, reducedMotion }: RoomFacadeProps): ReactElement {
  const hookReduced = useReducedMotion();
  const reduced = reducedMotion ?? hookReduced;
  const animated = status === 'healthy' && !reduced;
  const statusText = STATUS_TEXT[status];
  return (
    <svg
      className="room-facade"
      data-status={status}
      data-animated={animated ? 'true' : 'false'}
      viewBox="0 0 120 120"
      role="img"
      aria-label={`${service}: ${statusText}`}
    >
      <style>{`
        .room-facade[data-animated='true'] .room-glow { animation: room-flicker 3s ease-in-out infinite; }
        @keyframes room-flicker { 0%, 100% { opacity: 0.35; } 50% { opacity: 0.2; } }
      `}</style>
      <WindowArt status={status} />
      <text x="60" y="104" textAnchor="middle" fontSize="12" fill="var(--text)">
        {service}
      </text>
      <text x="60" y="117" textAnchor="middle" fontSize="11" fill="var(--text-muted)">
        {statusText}
      </text>
    </svg>
  );
}
