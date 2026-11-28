/**
 * Ghost-narrator payload sent from the haunting-engine to the frontend as the
 * `narrator:message` Socket.IO event. Types only, no runtime code.
 *
 * Requirements: 7.1, 7.2
 */
export type NarrationKind = 'opened' | 'resolved' | 'forecast';
export type NarrationSource = 'ai' | 'fallback';

export interface NarrationPayload {
  /** `narrator:<kind>:<ref>:<at>` */
  id: string;
  kind: NarrationKind;
  /** ISO 8601. The time the Narrator produced this text (not the Trigger_Event's time). */
  at: string;
  severity: 'info' | 'warning' | 'alarm';
  text: string;
  source: NarrationSource;
  /** Incident id for 'opened'/'resolved'; service name for 'forecast'. */
  ref: string;
}
