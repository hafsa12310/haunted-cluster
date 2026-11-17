// Connection_State machine. Pure and total. Requirements: 1.3, 1.4, 1.5.

export type ConnectionState = 'connecting' | 'connected' | 'lost_contact';
export type ConnectionEvent = 'page-load' | 'connect' | 'connect_error' | 'disconnect';

export const INITIAL_CONNECTION: ConnectionState = 'connecting';

/**
 * `connect` always connects. `connect_error` and `disconnect` always lose contact. `page-load`
 * only matters before anything happened: it never moves a state back to `connecting` once
 * contact was lost or established.
 */
export function connectionReducer(state: ConnectionState, event: ConnectionEvent): ConnectionState {
  switch (event) {
    case 'connect':
      return 'connected';
    case 'connect_error':
    case 'disconnect':
      return 'lost_contact';
    case 'page-load':
      return state === 'connected' || state === 'lost_contact' ? state : 'connecting';
    default:
      return state;
  }
}
