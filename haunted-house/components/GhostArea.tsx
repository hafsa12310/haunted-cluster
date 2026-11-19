'use client';
import type { ReactElement } from 'react';
import type { GhostMessage } from '../state/ghost-messages';

export interface GhostAreaProps {
  /** Newest first. Engine-built and narrator messages share this one list. */
  messages: readonly GhostMessage[];
}

const SEVERITY_LABEL: Record<GhostMessage['severity'], string> = {
  info: 'Info',
  warning: 'Warning',
  alarm: 'Alarm',
};

/** The ghost's messages, newest first, announced politely to assistive technology. */
export function GhostArea({ messages }: GhostAreaProps): ReactElement {
  return (
    <section className="ghost-area" aria-label="The ghost" data-testid="ghost-area">
      <h2>The ghost</h2>
      <div aria-live="polite" role="log" data-testid="ghost-log">
        {messages.length === 0 ? (
          <p className="ghost-empty" data-testid="no-ghost-messages">
            the ghost is quiet
          </p>
        ) : (
          <ul className="ghost-list">
            {messages.map((m) => (
              <li
                key={m.id}
                className={`ghost-message ghost-${m.severity}`}
                data-source={m.source}
                data-severity={m.severity}
              >
                <span className="ghost-severity">{SEVERITY_LABEL[m.severity]}</span>{' '}
                <time dateTime={m.at}>{m.at}</time> <span className="ghost-text">{m.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
