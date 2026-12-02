'use client';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { clusterReducer, initialClusterState } from '../state/cluster-state';
import type { ClusterAction, ClusterState } from '../state/cluster-state';
import { buildGhostMessage, ghostReducer } from '../state/ghost-messages';
import type { GhostMessage, GhostSourceEvent } from '../state/ghost-messages';
import { fetchSnapshot } from '../lib/engine-api';
import { ENGINE_URL } from '../lib/env';
import { createEngineConnection, defaultSocketFactory } from '../lib/socket-client';
import type { SocketFactory } from '../lib/socket-client';
import { usePageVisible } from './usePageVisible';

/** Minimum gap between console warnings for the same event name. */
export const WARN_INTERVAL_MS = 1000;

export interface ClusterStore {
  state: ClusterState;
  /** Newest first. Kept outside ClusterState. */
  ghostMessages: GhostMessage[];
}

export interface ClusterStoreOptions {
  engineUrl?: string;
  socketFactory?: SocketFactory;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Maps a validated cluster action to the Engine event the ghost narrates, or null. */
function toGhostSource(action: ClusterAction): GhostSourceEvent | null {
  switch (action.type) {
    case 'incident:opened':
    case 'incident:resolved':
      return { type: action.type, incident: action.incident };
    case 'forecast:warning':
      return { type: 'forecast:warning', forecast: action.forecast };
    case 'forecast:cleared':
      return action.reason === undefined
        ? null
        : { type: 'forecast:cleared', payload: { service: action.service, reason: action.reason } };
    case 'anomaly:detected':
      return { type: 'anomaly:detected', reading: action.reading };
    case 'chaos:triggered':
      return { type: 'chaos:triggered', event: action.event };
    default:
      return null;
  }
}

/** Connects to the Engine, validates payloads and exposes the cluster state and ghost list. */
export function useClusterStore(options: ClusterStoreOptions = {}): ClusterStore {
  const engineUrl = options.engineUrl ?? ENGINE_URL;
  const socketFactory = options.socketFactory ?? defaultSocketFactory;
  const fetchImpl = options.fetchImpl;
  const nowFn = options.now ?? Date.now;
  const [state, dispatchCluster] = useReducer(clusterReducer, initialClusterState);
  const [ghostMessages, setGhostMessages] = useState<GhostMessage[]>([]);
  const pageVisible = usePageVisible();
  const pageVisibleRef = useRef(pageVisible);
  pageVisibleRef.current = pageVisible;
  const nowRef = useRef(nowFn);
  nowRef.current = nowFn;

  const dispatch = useCallback((action: ClusterAction): void => {
    dispatchCluster(action);
    if (action.type === 'narrator:message') {
      const { id, text, severity, at } = action.payload;
      const narrated: GhostMessage = { id, text, severity, at, source: 'narrator' };
      // A repeated id is ignored (R7.9); ghostReducer would otherwise move it to the front.
      setGhostMessages((list) => (list.some((m) => m.id === id) ? list : ghostReducer(list, narrated)));
      return;
    }
    const source = toGhostSource(action);
    if (source === null) return;
    const message = buildGhostMessage(source, new Date(nowRef.current()).toISOString());
    if (message !== null) setGhostMessages((list) => ghostReducer(list, message));
  }, []);

  useEffect(() => {
    let active = true;
    let socketSnapshotSeen = false;
    const lastWarnAt = new Map<string, number>();
    const sink = {
      dispatch: (action: ClusterAction): void => {
        if (action.type === 'snapshot') socketSnapshotSeen = true;
        dispatch(action);
      },
      now: () => nowRef.current(),
      pageVisible: () => pageVisibleRef.current,
      onInvalid: (event: string): void => {
        const at = nowRef.current();
        const last = lastWarnAt.get(event);
        if (last !== undefined && at - last < WARN_INTERVAL_MS) return;
        lastWarnAt.set(event, at);
        console.warn(`haunted-house: ignored invalid "${event}" payload`);
      },
    };
    const disconnect = createEngineConnection(engineUrl, socketFactory, sink);
    void fetchSnapshot(fetchImpl ?? fetch, engineUrl).then((snapshot) => {
      if (!active || socketSnapshotSeen || snapshot === null) return;
      dispatch({ type: 'snapshot', snapshot, atMs: nowRef.current(), pageVisible: pageVisibleRef.current });
    });
    return () => {
      active = false;
      disconnect();
    };
  }, [dispatch, engineUrl, socketFactory, fetchImpl]);

  return { state, ghostMessages };
}
