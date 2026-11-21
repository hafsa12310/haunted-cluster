'use client';
// Client root: wires the store, the audio hook and the chaos controls, and renders the page.
// Requirements: 1.3, 7.6, 7.7, 11.2, 11.3.
import { useMemo } from 'react';
import type { ReactElement } from 'react';
import { deriveCues, mapAudio } from '../audio/mapping';
import { useAudio } from '../hooks/useAudio';
import { useChaosControls } from '../hooks/useChaosControls';
import { useClusterStore } from '../hooks/useClusterStore';
import { useDeadlineClock } from '../hooks/useDeadlineClock';
import { CHAOS_MARK_VISIBLE_MS } from '../lib/constants';
import { ENGINE_URL } from '../lib/env';
import type { SocketFactory } from '../lib/socket-client';
import { selectAudioInput, selectBlind, selectRooms } from '../state/selectors';
import { AudioCues } from './AudioCues';
import { BlindNotice } from './BlindNotice';
import { ConnectionBanner } from './ConnectionBanner';
import { GhostArea } from './GhostArea';
import { HouseScene } from './HouseScene';
import { IncidentPanel } from './IncidentPanel';
import { PossessControls } from './PossessControls';
import { ResetAllControl } from './ResetAllControl';
import { RoomGrid, RoomView } from './RoomView';
import { SoundControls } from './SoundControls';

export interface HauntedHouseProps {
  engineUrl?: string;
  socketFactory?: SocketFactory;
  fetchImpl?: typeof fetch;
  /** Epoch milliseconds. Defaults to Date.now. */
  clock?: () => number;
}

export function HauntedHouse({
  engineUrl = ENGINE_URL,
  socketFactory,
  fetchImpl,
  clock = Date.now,
}: HauntedHouseProps): ReactElement {
  const { state, ghostMessages } = useClusterStore({ engineUrl, socketFactory, fetchImpl, now: clock });
  const controls = useChaosControls({ connection: state.connection, engineUrl, fetchImpl });

  // Re-render when the silence window ends or a chaos mark expires (7.5).
  const chaosDeadlines = Object.values(state.chaosMarks).map((m) => m.receivedAtMs + CHAOS_MARK_VISIBLE_MS);
  const tickMs = useDeadlineClock([state.silenceUntilMs, ...chaosDeadlines]);

  // One mapping drives the sound (useAudio) and the picture (deriveCues, AudioCues) (7.7).
  const mapping = useMemo(
    () => mapAudio(selectAudioInput(state, clock())),
    // tickMs re-evaluates the mapping when a deadline passes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, tickMs],
  );
  const audio = useAudio(mapping);
  const cues = deriveCues(mapping);

  const rooms = selectRooms(state, clock());
  const services = rooms.map((r) => r.service);

  return (
    <main className="haunted-house">
      <h1>The Haunted Cluster</h1>
      <ConnectionBanner connection={state.connection} />
      <BlindNotice blind={selectBlind(state)} roomCount={rooms.length} hasSnapshot={state.snapshot !== null} />
      <div className="house-layout">
        <div className="house-main">
          <HouseScene dread={state.snapshot?.dread ?? 0}>
            <RoomGrid roomCount={rooms.length}>
              {rooms.map((room) => (
                <RoomView
                  key={room.service}
                  room={room}
                  whispers={cues.whispers.room === room.service}
                  screams={cues.screams.room === room.service}
                >
                  <PossessControls
                    service={room.service}
                    down={room.status === 'down'}
                    disabled={controls.isDisabled(room.service)}
                    inFlight={controls.ui.services[room.service]?.inFlight ?? false}
                    result={controls.serviceResult(room.service)}
                    rateLimited={controls.rateLimited}
                    rateLimitSeconds={controls.rateLimitSeconds}
                    onAction={controls.send}
                  />
                </RoomView>
              ))}
            </RoomGrid>
          </HouseScene>
          <AudioCues output={mapping} />
          <SoundControls
            enabled={audio.enabled}
            muted={audio.muted}
            unavailable={audio.unavailable}
            onEnable={() => void audio.enable()}
            onToggleMute={audio.toggleMute}
          />
          <ResetAllControl
            services={services}
            disabled={controls.isResetAllDisabled}
            inFlight={controls.ui.resetAll.inFlight}
            result={controls.resetAllResult}
            onResetAll={controls.resetAll}
          />
        </div>
        <aside className="house-side">
          <IncidentPanel state={state} />
          <GhostArea messages={ghostMessages} />
        </aside>
      </div>
    </main>
  );
}
