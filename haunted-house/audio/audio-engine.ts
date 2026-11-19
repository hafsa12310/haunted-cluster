// Audio_Engine: the ONLY file that imports 'tone'. No React, no hooks.
// Requirements: 6.1, 6.2, 6.4, 6.16, 6.17, 6.18, 6.19.
import { AUDIO_RAMP_MS } from '../lib/constants';
import type { AudioMapping } from './types';

export type ToneModule = typeof import('tone');

export interface AudioEngine {
  /** Must run from a user gesture. Rejects on failure and can be called again to retry. */
  start(): Promise<void>;
  /** Ramps layer gains and heartbeat tempo. Safe to call before start(). */
  apply(output: AudioMapping): void;
  setMuted(muted: boolean): void;
  dispose(): void;
}

/** Gain ceilings keep the mix in a safe range. */
const CEILING = {
  ambient: 0.35,
  whispers: 0.25,
  screams: 0.3,
  heartbeat: 0.5,
  lostContact: 0.12,
} as const;

/** Mute ramps within 150 ms, inside the 300 ms the requirement allows (6.4). */
const MUTE_RAMP_S = 0.15;
const LIMITER_DB = -3;
const LOST_CONTACT_HZ = 55;

/** Every ramp lasts at least 0.1 s (6.17). */
const rampSeconds = (): number => Math.max(AUDIO_RAMP_MS, 100) / 1000;

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

const defaultIsHidden = (): boolean => typeof document !== 'undefined' && document.hidden;

interface Disposable {
  dispose(): unknown;
}

interface Graph {
  Tone: ToneModule;
  ambient: InstanceType<ToneModule['Gain']>;
  whispers: InstanceType<ToneModule['Gain']>;
  screams: InstanceType<ToneModule['Gain']>;
  heartbeat: InstanceType<ToneModule['Gain']>;
  lostContact: InstanceType<ToneModule['Gain']>;
  master: InstanceType<ToneModule['Gain']>;
  ambientFilter: InstanceType<ToneModule['Filter']>;
  loop: InstanceType<ToneModule['Loop']>;
  nodes: Disposable[];
}

function buildGraph(Tone: ToneModule): Graph {
  const nodes: Disposable[] = [];
  const track = <T extends Disposable>(node: T): T => {
    nodes.push(node);
    return node;
  };
  try {
    const limiter = track(new Tone.Limiter(LIMITER_DB)).toDestination();
    const master = track(new Tone.Gain(1)).connect(limiter);
    const layerGain = (): InstanceType<ToneModule['Gain']> =>
      track(new Tone.Gain(0)).connect(master);

    // ambient: brown noise through a low-pass filter, plus a detuned pad
    const ambient = layerGain();
    const ambientFilter = track(new Tone.Filter(200, 'lowpass')).connect(ambient);
    track(new Tone.Noise('brown')).connect(ambientFilter).start();
    track(new Tone.FatOscillator(110, 'sine', 20)).connect(ambient).start();

    // whispers: pink noise through a 3 to 6 kHz band-pass with a slow tremolo
    const whispers = layerGain();
    const tremolo = track(new Tone.Tremolo(0.7, 0.8)).connect(whispers).start();
    const band = track(new Tone.Filter(4300, 'bandpass', -12)).connect(tremolo);
    band.Q.value = 0.9;
    track(new Tone.Noise('pink')).connect(band).start();

    // screams: two detuned sawtooth voices with a pitch glide and distortion
    const screams = layerGain();
    const distortion = track(new Tone.Distortion(0.8)).connect(screams);
    for (const [from, to] of [
      [440, 880],
      [452, 930],
    ] as const) {
      const voice = track(new Tone.Oscillator(from, 'sawtooth')).connect(distortion);
      voice.start();
      voice.frequency.rampTo(to, 2);
    }

    // heartbeat: a two-thump lub-dub on a Transport loop
    const heartbeat = layerGain();
    const thump = track(new Tone.MembraneSynth()).connect(heartbeat);
    const loop = track(
      new Tone.Loop((time) => {
        thump.triggerAttackRelease('C1', '16n', time);
        thump.triggerAttackRelease('C1', '16n', time + Tone.Time('8n').toSeconds(), 0.6);
      }, '4n'),
    );
    loop.start(0);
    Tone.Transport.start();

    // lost-contact: a low constant sine
    const lostContact = layerGain();
    track(new Tone.Oscillator(LOST_CONTACT_HZ, 'sine')).connect(lostContact).start();

    return { Tone, ambient, whispers, screams, heartbeat, lostContact, master, ambientFilter, loop, nodes };
  } catch (error) {
    disposeNodes(nodes);
    throw error;
  }
}

function disposeNodes(nodes: Disposable[]): void {
  for (const node of nodes) {
    try {
      node.dispose();
    } catch (error) {
      // A node that fails to dispose must not stop the rest from being released.
      console.warn('audio-engine: dispose failed', error);
    }
  }
}

/**
 * @param importTone loader for Tone.js; tests inject a fake module. The default
 *   loads Tone only when start() runs, so nothing loads before the user gesture (6.1).
 * @param isHidden reports whether the page is hidden; tests inject a fake.
 */
export function createAudioEngine(
  importTone: () => Promise<ToneModule> = () => import('tone'),
  isHidden: () => boolean = defaultIsHidden,
): AudioEngine {
  let graph: Graph | null = null;
  let starting: Promise<void> | null = null;
  let lastOutput: AudioMapping | null = null;
  let muted = false;
  let generation = 0;

  const applyToGraph = (g: Graph, output: AudioMapping): void => {
    const t = rampSeconds();
    // Silence is ignored while the page is hidden so none plays on return (6.19).
    const silent = output.silence && !isHidden();
    const level = (value: number, ceiling: number): number =>
      silent ? 0 : clamp01(value) * ceiling;
    g.ambient.gain.rampTo(level(output.ambient, CEILING.ambient), t);
    g.whispers.gain.rampTo(level(output.whispers, CEILING.whispers), t);
    g.screams.gain.rampTo(level(output.screams, CEILING.screams), t);
    g.heartbeat.gain.rampTo(level(output.heartbeat.level, CEILING.heartbeat), t);
    g.lostContact.gain.rampTo(level(output.lostContactTone, CEILING.lostContact), t);
    g.ambientFilter.frequency.rampTo(200 + clamp01(output.ambient) * 1800, t);
    if (Number.isFinite(output.heartbeat.bpm) && output.heartbeat.bpm > 0) {
      g.Tone.Transport.bpm.rampTo(output.heartbeat.bpm, t);
    }
  };

  const applyMute = (g: Graph): void => {
    g.master.gain.rampTo(muted ? 0 : 1, MUTE_RAMP_S);
  };

  const doStart = async (): Promise<void> => {
    const Tone = await importTone();
    await Tone.start();
    const built = buildGraph(Tone);
    graph = built;
    applyMute(built);
    if (lastOutput) applyToGraph(built, lastOutput);
  };

  return {
    start(): Promise<void> {
      if (graph) return Promise.resolve();
      if (starting) return starting;
      const myGeneration = generation;
      starting = doStart()
        .then(() => {
          // dispose() ran while starting: release what was just built.
          if (myGeneration !== generation && graph) {
            disposeNodes(graph.nodes);
            graph = null;
          }
        })
        .finally(() => {
          starting = null;
        });
      return starting;
    },

    apply(output: AudioMapping): void {
      lastOutput = output;
      if (graph) applyToGraph(graph, output);
    },

    setMuted(value: boolean): void {
      muted = value;
      if (graph) applyMute(graph);
    },

    dispose(): void {
      generation += 1;
      lastOutput = null;
      if (!graph) return;
      const g = graph;
      graph = null;
      try {
        g.loop.stop();
        g.Tone.Transport.stop();
      } catch (error) {
        console.warn('audio-engine: transport stop failed', error);
      }
      disposeNodes(g.nodes);
    },
  };
}
