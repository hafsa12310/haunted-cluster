// Unit tests for the Audio_Engine with a fake Tone module.
// Requirements: 6.1, 6.2, 6.4, 6.17, 6.18, 6.19.
import { createAudioEngine, type ToneModule } from './audio-engine';
import type { AudioMapping } from './types';

interface GainChange {
  kind: 'ramp' | 'set';
  value: number;
  seconds?: number;
}

class FakeParam {
  rampCalls: Array<{ value: number; seconds: number }> = [];
  value = 0;
  rampTo(value: number, seconds: number): void {
    this.rampCalls.push({ value, seconds });
  }
}

/** A gain whose direct writes are recorded, so a non-ramped change is detectable. */
class FakeGainParam {
  changes: GainChange[] = [];
  private current: number;
  constructor(initial: number) {
    this.current = initial;
  }
  get value(): number {
    return this.current;
  }
  set value(next: number) {
    this.current = next;
    this.changes.push({ kind: 'set', value: next });
  }
  rampTo(value: number, seconds: number): void {
    this.current = value;
    this.changes.push({ kind: 'ramp', value, seconds });
  }
}

class FakeNode {
  disposed = false;
  Q = new FakeParam();
  frequency = new FakeParam();
  connect(): this {
    return this;
  }
  toDestination(): this {
    return this;
  }
  start(): this {
    return this;
  }
  stop(): this {
    return this;
  }
  dispose(): void {
    this.disposed = true;
  }
  triggerAttackRelease(): void {}
}

function createFakeTone() {
  const gains: Array<{ gain: FakeGainParam } & FakeNode> = [];
  const nodes: FakeNode[] = [];
  const startMock = jest.fn<Promise<void>, []>(() => Promise.resolve());
  const Transport = { bpm: new FakeParam(), start: jest.fn(), stop: jest.fn() };

  class Gain extends FakeNode {
    gain: FakeGainParam;
    constructor(initial = 1) {
      super();
      this.gain = new FakeGainParam(initial);
      gains.push(this);
      nodes.push(this);
    }
  }
  const simple = () =>
    class extends FakeNode {
      constructor() {
        super();
        nodes.push(this);
      }
    };
  const fake = {
    start: startMock,
    Transport,
    Time: () => ({ toSeconds: () => 0.25 }),
    Gain,
    Limiter: simple(),
    Filter: simple(),
    Noise: simple(),
    FatOscillator: simple(),
    Tremolo: simple(),
    Distortion: simple(),
    Oscillator: simple(),
    MembraneSynth: simple(),
    Loop: simple(),
  };
  return {
    // The fake implements only the members the engine uses; the cast is confined to this test helper.
    module: fake as unknown as ToneModule,
    gains,
    nodes,
    startMock,
    Transport,
  };
}

const mapping = (overrides: Partial<AudioMapping> = {}): AudioMapping => ({
  ambient: 0.5,
  whispers: 0.4,
  screams: 0.3,
  heartbeat: { level: 0.6, bpm: 90 },
  lostContactTone: 0.2,
  silence: false,
  whisperRoom: null,
  screamRoom: null,
  state: 'live',
  ...overrides,
});

describe('audio engine', () => {
  it('loads no Tone module and builds no nodes before start() (6.1)', () => {
    const fake = createFakeTone();
    const load = jest.fn(() => Promise.resolve(fake.module));
    const engine = createAudioEngine(load, () => false);
    engine.apply(mapping());
    engine.setMuted(true);
    expect(load).not.toHaveBeenCalled();
    expect(fake.startMock).not.toHaveBeenCalled();
    expect(fake.nodes).toHaveLength(0);
  });

  it('start() loads Tone once, starts the context and builds the graph (6.1, 6.2)', async () => {
    const fake = createFakeTone();
    const load = jest.fn(() => Promise.resolve(fake.module));
    const engine = createAudioEngine(load, () => false);
    await engine.start();
    expect(load).toHaveBeenCalledTimes(1);
    expect(fake.startMock).toHaveBeenCalledTimes(1);
    // master plus five layer gains
    expect(fake.gains).toHaveLength(6);
    expect(fake.Transport.start).toHaveBeenCalled();
    await engine.start();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('records only ramps of at least 0.1 s for every gain change (6.17)', async () => {
    const fake = createFakeTone();
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => false);
    engine.apply(mapping());
    await engine.start();
    engine.apply(mapping({ ambient: 1, screams: 0, silence: true }));
    engine.setMuted(true);
    engine.setMuted(false);
    const changes = fake.gains.flatMap((g) => g.gain.changes);
    expect(changes.length).toBeGreaterThan(0);
    for (const change of changes) {
      expect(change.kind).toBe('ramp');
      expect(change.seconds).toBeGreaterThanOrEqual(0.1);
    }
    for (const call of fake.Transport.bpm.rampCalls) {
      expect(call.seconds).toBeGreaterThanOrEqual(0.1);
    }
  });

  it('ramps the master gain to 0 within 0.3 s on mute and back on unmute (6.4)', async () => {
    const fake = createFakeTone();
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => false);
    await engine.start();
    const master = fake.gains[0].gain;
    master.changes.length = 0;
    engine.setMuted(true);
    expect(master.changes.at(-1)).toMatchObject({ kind: 'ramp', value: 0 });
    expect(master.changes.at(-1)?.seconds).toBeLessThanOrEqual(0.3);
    engine.setMuted(false);
    expect(master.changes.at(-1)).toMatchObject({ kind: 'ramp', value: 1 });
    expect(master.changes.at(-1)?.seconds).toBeLessThanOrEqual(0.3);
  });

  it('applies a mute requested before start() once the graph exists (6.4)', async () => {
    const fake = createFakeTone();
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => false);
    engine.setMuted(true);
    await engine.start();
    expect(fake.gains[0].gain.changes.at(-1)).toMatchObject({ kind: 'ramp', value: 0 });
  });

  it('surfaces a rejecting start() and allows a retry (6.18)', async () => {
    const fake = createFakeTone();
    fake.startMock.mockRejectedValueOnce(new Error('blocked'));
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => false);
    await expect(engine.start()).rejects.toThrow('blocked');
    expect(fake.gains).toHaveLength(0);
    await expect(engine.start()).resolves.toBeUndefined();
    expect(fake.gains).toHaveLength(6);
  });

  it('surfaces a failing module load and allows a retry (6.18)', async () => {
    const fake = createFakeTone();
    const load = jest
      .fn<Promise<ToneModule>, []>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(fake.module);
    const engine = createAudioEngine(load, () => false);
    await expect(engine.start()).rejects.toThrow('offline');
    await expect(engine.start()).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('ignores silence while hidden and honours it while visible (6.19)', async () => {
    const fake = createFakeTone();
    let hidden = true;
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => hidden);
    await engine.start();
    const ambientGain = fake.gains[1].gain;
    engine.apply(mapping({ ambient: 1, silence: true }));
    expect(ambientGain.changes.at(-1)?.value).toBeGreaterThan(0);
    hidden = false;
    engine.apply(mapping({ ambient: 1, silence: true }));
    expect(ambientGain.changes.at(-1)?.value).toBe(0);
  });

  it('dispose() releases every node', async () => {
    const fake = createFakeTone();
    const engine = createAudioEngine(() => Promise.resolve(fake.module), () => false);
    await engine.start();
    engine.dispose();
    expect(fake.nodes.every((n) => n.disposed)).toBe(true);
  });
});
