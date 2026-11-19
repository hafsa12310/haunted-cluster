import type { ReactElement } from 'react';

export interface BlindNoticeProps {
  /** True when the latest snapshot has `metricsAvailable` false (see `selectBlind`). */
  blind: boolean;
  /** Number of Rooms currently shown. */
  roomCount: number;
  /** True once a snapshot has been received. */
  hasSnapshot: boolean;
}

const noticeStyle = {
  background: 'var(--room-unknown-bg)',
  color: 'var(--room-unknown-fg)',
  border: '1px solid var(--border)',
  padding: '0.5rem 1rem',
} as const;

/**
 * Notice for a Blind_Snapshot (Req 2.8) and the empty state before the first
 * poll (Req 2.9). Renders nothing otherwise.
 */
export function BlindNotice({ blind, roomCount, hasSnapshot }: BlindNoticeProps): ReactElement | null {
  if (blind) {
    return (
      <p role="status" className="blind-notice" data-testid="blind-notice" style={noticeStyle}>
        The ghost cannot see: metrics are unavailable, so every room is unknown.
      </p>
    );
  }
  if (!hasSnapshot || roomCount === 0) {
    return (
      <p role="status" className="waiting-notice" data-testid="waiting-notice" style={noticeStyle}>
        Waiting for the first poll…
      </p>
    );
  }
  return null;
}
