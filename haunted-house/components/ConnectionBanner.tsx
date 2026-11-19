import type { ReactElement } from 'react';
import type { ConnectionState } from '../state/cluster-state';

export interface ConnectionBannerProps {
  connection: ConnectionState;
}

/** Banner shown only while contact with the engine is lost (Req 1.7). */
export function ConnectionBanner({ connection }: ConnectionBannerProps): ReactElement | null {
  if (connection !== 'lost_contact') return null;
  return (
    <div
      role="alert"
      className="connection-banner"
      data-testid="connection-banner"
      style={{
        background: 'var(--surface)',
        color: 'var(--text)',
        border: '2px solid var(--cue-lost-contact)',
        padding: '0.5rem 1rem',
      }}
    >
      Lost contact with the engine. The ghost is trying to reconnect; every room is unknown until it does.
    </div>
  );
}
