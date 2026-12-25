import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdaptiveRange, LiveFeatureExtractor, Loudest, TapTempo } from "./live-features";

// ---------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------

/** a hand's taps: `n` of them from `from` on, `period` apart, each up to `by` early or late (always the same way for the same `seed`) */
function handTaps(n: number, from: number, period: number, by: number, seed = 1): number[] {
  let x = seed;
  const next = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({ length: n }, (_, i) => from + i * period + by * (2 * next() - 1));
}

describe("TapTempo", () => {
  it("knows the tempo better the longer somebody taps", () => {
    const off = (n: number) => {
      let worst = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const t = new TapTempo();
        for (const at of handTaps(n, 10, 0.5, 0.03, seed)) t.tap(at);
        worst = Math.max(worst, Math.abs(t.bpm! / 120 - 1));
      }
      return worst;
    };
    const t = new TapTempo();
    expect(t.tap(0)).toBeNull();
    expect(t.tap(0.5)).toBeCloseTo(120, 6);
    expect(t.tap(1.0)).toBeCloseTo(120, 6);
    // (a quarter of a beat off after half a minute is 0.4 % of the tempo)
    expect(off(8)).toBeLessThan(0.016);
    expect(off(16)).toBeLessThan(0.004);
    expect(off(32)).toBeLessThan(0.0015);
    expect(off(60)).toBeLessThan(0.0025); // (the last 32 of them)
  });

  it("is not moved by a tap that slipped, nor is the beat it was meant for", () => {
    const t = new TapTempo();
    for (let i = 0; i < 8; i++) t.tap(i * 0.5);
    expect(t.tap(4.13)).toBeCloseTo(120, 6);
    expect(t.last).toBe(4.13);
    expect(t.on).toBeCloseTo(4, 6);
    expect(t.beat).toBe(0);
    expect(t.tap(4.5)).toBeCloseTo(120, 6);
    expect(t.on).toBeCloseTo(4.5, 6);
  });

  it("goes over to another tempo within three beats, and slowly along with a band that gets faster", () => {
    const t = new TapTempo();
    for (let i = 0; i < 16; i++) t.tap(i * 0.5);
    const from = 15 * 0.5;
    for (let i = 1; i <= 3; i++) t.tap(from + i * 0.42);
    expect(t.bpm).toBeCloseTo(60 / 0.42, 1);
    expect(t.on).toBeCloseTo(from + 3 * 0.42, 3);
    expect(t.beat).toBe(18 % 4);

    // from 120 to 126 bpm over 32 beats: never more than a hand's breadth beside the beat
    const slow = new TapTempo();
    let at = 0;
    for (let i = 0; i < 48; i++) {
      slow.tap(at);
      if (i > 3) expect(Math.abs(slow.on! - at)).toBeLessThan(0.03);
      at += 60 / (120 + 6 * Math.min(1, i / 32));
    }
    expect(slow.bpm).toBeGreaterThan(124);
  });

  it("a band that goes on at half the speed is not one that leaves out every other beat (round 46)", () => {
    for (const [from, to] of [[120, 60], [120, 66], [120, 72], [90, 54], [136, 70]]) {
      const t = new TapTempo();
      let at = 0;
      for (let i = 0; i < 12; i++) t.tap((at += 60 / from));
      for (let i = 0; i < 3; i++) t.tap((at += 60 / to));
      expect(t.bpm! / to, `${from} to ${to}`).toBeCloseTo(1, 1);
      // (…with the beat where the hand is, the bar counted on)
      expect(t.on!, `${from} to ${to}`).toBeCloseTo(at, 1);
      t.tap((at += 60 / to));
      expect(t.bpm! / to, `${from} to ${to}`).toBeCloseTo(1, 3);
    }
  });

  it("a beat or two that somebody leaves out while tapping are still counted", () => {
    for (const out of [2, 3]) {
      const t = new TapTempo();
      for (const i of [0, 1, 2, 3, 4, 5, 5 + out, 6 + out, 7 + out]) t.tap(i * 0.5);
      expect(t.bpm).toBeCloseTo(120, 6);
      expect(t.beat).toBe((7 + out) % 4);
    }
    // (one left out right after the first two, by somebody who taps four times)
    const four = new TapTempo();
    for (const i of [0, 1, 3, 4]) four.tap(i * 0.5);
    expect(four.bpm).toBeCloseTo(120, 6);
  });

  it("a run that begins with a slip has the tempo by its fourth tap (round 46)", () => {
    // the first tap late or early by up to half a beat, struck twice, or two false starts
    for (const late of [-0.2, 0.15, 0.2, 0.25]) {
      const t = new TapTempo();
      for (const at of [late, 0.5, 1, 1.5]) t.tap(at);
      expect(Math.abs(t.bpm! / 120 - 1), `first tap ${late}`).toBeLessThan(0.05);
      for (const at of [2, 2.5, 3, 3.5]) t.tap(at);
      expect(t.bpm! / 120, `first tap ${late}`).toBeCloseTo(1, 2);
    }
    const twice = new TapTempo();
    for (const at of [0, 0.17, 0.5, 1, 1.5, 2]) twice.tap(at);
    expect(twice.bpm! / 120).toBeCloseTo(1, 2);
  });

  it("whatever is tapped, it never says a tempo that is none (round 46)", () => {
    // (three gaps that go with no beat at all used to leave a single tap on it: nothing to measure)
    let x = 7;
    const next = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const runs = [[0, 0.46, 1.06, 1.73], ...Array.from({ length: 400 }, () => { let at = 0; return Array.from({ length: 7 }, () => (at += 0.15 + 1.8 * next())); })];
    for (const run of runs) {
      const t = new TapTempo();
      for (const at of run) {
        const bpm = t.tap(at);
        if (bpm == null) continue;
        expect(bpm, run.join(" ")).toBeGreaterThan(20);
        expect(bpm, run.join(" ")).toBeLessThan(500);
        expect(Number.isFinite(t.on), run.join(" ")).toBe(true);
      }
    }
  });

  it("starts over after a gap longer than 2 s and ignores bounces", () => {
    const t = new TapTempo();
    t.tap(0);
    t.tap(0.5);
    expect(t.tap(3)).toBeNull();
    expect(t.count).toBe(1);
    expect(t.tap(3.4)).toBeCloseTo(150, 6);
    expect(t.tap(3.45)).toBeCloseTo(150, 6); // double-trigger
    expect(t.count).toBe(2);
  });
});

describe("Loudest", () => {
  /** the last answer after `s` seconds at `db` */
  const after = (x: Loudest, db: number, s: number) => {
    let v = 0;
    for (let i = 0; i < s * 30; i++) v = x.read(db, 1 / 30);
    return v;
  };

  it("counts what is far below the loudest there has been as the room, not a quiet verse", () => {
    const x = new Loudest();
    expect(after(x, -18, 60)).toBe(1);
    expect(after(x, -38, 30)).toBe(1); // a verse
    expect(after(x, -47, 5)).toBeGreaterThan(0.4); // somebody alone with a guitar
    expect(after(x, -60, 1)).toBe(0); // the hall
    // a break of ten minutes, and it is still the same hall
    expect(after(x, -55, 600)).toBeLessThan(0.25);
    expect(after(x, -20, 1)).toBe(1);
  });

  it("listens to a quiet input as well as to a loud one, and does not take a click for a band", () => {
    const x = new Loudest();
    expect(after(x, -52, 20)).toBe(1);
    // (a squeal at full level, three seconds long)
    after(x, 0, 3);
    expect(after(x, -52, 1)).toBe(1);
  });
});

describe("AdaptiveRange", () => {
  it("adapts to the input gain within seconds", () => {
    const quiet = new AdaptiveRange({ minRange: 24, initialPeak: -16, initialFloor: -46, gate: -70 });
    let v = 0;
    for (let i = 0; i < 600; i++) v = quiet.update(i % 30 < 3 ? -40 : -60, 1 / 60);
    // the loud moments of a quiet input still reach the top of the range
    expect(quiet.update(-40, 1 / 60)).toBeGreaterThan(0.9);
    expect(v).toBeLessThan(0.3);
    expect(quiet.update(-120, 1 / 60)).toBe(0); // gate
  });
});

/** Analyser snapshot: `level` 0..1 of full scale, flat spectrum at `db`. */
function frame(level: number, db: number, n = 2048): [Float32Array, Float32Array] {
  const td = new Float32Array(n);
  for (let i = 0; i < n; i++) td[i] = level * Math.sin((2 * Math.PI * 100 * i) / 48000);
  return [td, new Float32Array(n / 2).fill(db)];
}

describe("LiveFeatureExtractor", () => {
  it("produces smoothed 0..1 features that spike on hits", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    const hits: number[] = [];
    let t = 0;
    for (let i = 0; i < 60 * 8; i++, t += 1 / 60) {
      const hit = i % 30 === 0; // 120 BPM
      const [td, sp] = hit ? frame(0.8, -20) : frame(0.2, -60);
      const f = x.process(td, sp, t);
      for (const v of [f.level, f.bass, f.onset, f.beatPhase]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      if (i > 120 && f.onset > 0.8) hits.push(i);
    }
    expect(hits.length).toBeGreaterThan(8);
    expect(hits.every((i) => i % 30 <= 2)).toBe(true);
  });

  it("reads silence as zero", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    let f = x.process(...frame(0, -Infinity), 0);
    for (let i = 1; i < 120; i++) f = x.process(...frame(0, -Infinity), i / 60);
    expect(f.level).toBe(0);
    expect(f.onset).toBe(0);
    expect(f.bass).toBe(0);
    expect(f.beatPhase).toBe(1); // no tempo, no onsets: fully decayed
  });

  it("runs the beat phase from setBpm and re-anchors on tap", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048, phaseLock: false });
    x.setBpm(120, 10);
    expect(x.bpm).toBeCloseTo(120, 6);
    expect(x.beatPhase(10)).toBe(0);
    expect(x.beatPhase(10.25)).toBeCloseTo(0.5, 6);
    expect(x.beatPhase(11.1)).toBeCloseTo(0.2, 6);
    x.tap(20.1);
    expect(x.beatPhase(20.1)).toBe(0);
    x.tap(20.5); // two taps 0.4 s apart → 150 BPM
    expect(x.bpm).toBeCloseTo(150, 6);
    expect(x.beatPhase(20.7)).toBeCloseTo(0.5, 6);
    x.setBpm(0, 21);
    expect(x.bpm).toBe(0);
  });

  it("says which beat of the bar it is once somebody has tapped, and nothing before", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048, phaseLock: false });
    x.setBpm(120, 0);
    expect(x.silent(1)).not.toHaveProperty("bar");
    for (let i = 0; i < 4; i++) x.tap(10 + i * 0.5);
    expect(x.silent(11.6).bar).toBe(3);
    expect(x.silent(12.1).bar).toBe(0);
    x.tap(12.04); // a little late, but the next beat
    expect(x.silent(12.1).bar).toBe(0);
    const before = x.silent(12.1).beatPhase;
    x.tap(12.1); // a bounce moves nothing
    expect(x.silent(12.1)).toMatchObject({ bar: 0, beatPhase: before });
    expect(before).toBeGreaterThan(0.1);
  });

  /** a band that hits every `period` seconds from `from` on, heard until `to`; `each` gets every frame's time and features */
  const band = (x: LiveFeatureExtractor, period: number, from: number, to: number, each?: (t: number, f: ReturnType<LiveFeatureExtractor["process"]>) => void) => {
    const dt = 1 / 60;
    for (let i = 0; i * dt < to - from; i++) {
      const t = from + i * dt;
      const hit = Math.floor(t / period + 1e-6) !== Math.floor((t - dt) / period + 1e-6);
      each?.(t, x.process(...(hit ? frame(0.8, -20) : frame(0.2, -60)), t));
    }
  };

  it("phase-locks the grid to onsets that arrive slightly late", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    x.setBpm(120, 0);
    // the band plays 60 ms behind the grid
    const dt = 1 / 200;
    for (let t = 0; t < 20; t += dt) {
      const beatPos = ((t - 0.06) / 0.5) % 1;
      const hit = beatPos >= 0 && beatPos < dt / 0.5;
      x.process(...(hit ? frame(0.8, -20) : frame(0.2, -60)), t);
    }
    // (a hit is known a moment after it has sounded: the beat is where it sounded)
    const p = x.beatPhase(20.04);
    expect(Math.min(p, 1 - p)).toBeLessThan(0.04);
  });

  it("hears a tapped tempo right and stays with the band, bar and all, for as long as it plays", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    // the taps say 120 bpm, the band plays 122: alone the count would be a beat off after half a minute
    const period = 60 / 122;
    x.follow({ period: 0.5, anchor: 0, place: 0 });
    const off: number[] = [];
    band(x, period, 0, 180, (t, f) => {
      const beat = (t - 0.02) / period;
      if (t < 20) return;
      const count = f.bar! + f.beatPhase;
      off.push(Math.abs(((count - beat + 2) % 4 + 4) % 4 - 2));
    });
    expect(Math.max(...off)).toBeLessThan(0.1);
    expect(x.bpm).toBeCloseTo(122, 0);
    // (a new "one" at the tempo that was tapped before: what has been heard since knows it better)
    x.follow({ period: 0.5, anchor: 180, place: 0 });
    expect(x.bpm).toBeCloseTo(122, 0);
    x.follow({ period: 0.6, anchor: 181, place: 0 });
    expect(x.bpm).toBeCloseTo(100, 6);
  });

  it("does not run away with a tempo it has been given", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    x.follow({ period: 0.5, anchor: 0, place: 0 });
    band(x, 0.44, 0, 60, () => {
      expect(x.bpm).toBeGreaterThan(112);
      expect(x.bpm).toBeLessThan(128);
    });
  });

  it("hears no drums in a hall between two songs, and none in one where nobody has played yet", () => {
    const room = new Loudest();
    /** what a steady noise at `db` looks like: every bin wavers by some dB, all the time */
    let seed = 3;
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const noise = (db: number): [Float32Array, Float32Array] => {
      const td = new Float32Array(2048).map(() => 10 ** (db / 20) * 1.7 * (2 * next() - 1));
      return [td, new Float32Array(1024).map(() => db - 40 + 5 * Math.log10(1e-6 + next() * next()))];
    };
    const hits = (x: LiveFeatureExtractor, from: number, s: number, db: number) => {
      let n = 0;
      let was = 0;
      let level = 0;
      for (let i = 0; i < s * 30; i++) {
        const f = x.process(...noise(db), from + i / 30);
        if (f.onset > 0.5 && f.onset > was) n++;
        was = f.onset;
        if (i > 60) level = Math.max(level, f.level);
      }
      return { n, level };
    };
    const first = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048, room });
    expect(hits(first, 0, 20, -56).n).toBeLessThan(2);
    let heard = 0;
    band(first, 0.5, 20, 40, (_, f) => (heard += f.onset > 0.95 ? 1 : 0));
    expect(heard).toBeGreaterThan(30);
    // the same hall after the song; and for the next song's own analyser
    expect(hits(first, 40, 30, -56)).toMatchObject({ n: 0, level: expect.closeTo(0, 1) });
    const second = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048, room });
    expect(hits(second, 0, 30, -56)).toMatchObject({ n: 0, level: expect.closeTo(0, 1) });
    // (a player's file has no room: its quiet passages are the song's)
    const file = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    band(file, 0.5, 0, 20);
    expect(hits(file, 20, 30, -56).level).toBeGreaterThan(0.3);
  });

  it("tells a counted beat ahead of time; one that is only heard it cannot", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    x.tap(10);
    x.tap(10.5);
    x.tap(11);
    // 120 bpm, tapped on 11.0: the third beat of the bar
    expect(x.silent(11.45).beatPhase).toBeCloseTo(0.9, 6);
    expect(x.silent(11.45).bar).toBe(2);
    expect(x.silent(11.45, 0.1).beatPhase).toBeCloseTo(0.1, 6);
    expect(x.silent(11.45, 0.1).bar).toBe(3);
    const free = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    expect(free.silent(3, 0.2)).toEqual(free.silent(3));
  });

  it("keeps the beat clock running for silent frames", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048 });
    x.setBpm(60, 0);
    expect(x.silent(0.5)).toEqual({ level: 0, bass: 0, onset: 0, beatPhase: 0.5 });
  });
});

// ---------------------------------------------------------------------------
// Web Audio wiring, against a small fake graph
// ---------------------------------------------------------------------------

class FakeNode {
  readonly outputs = new Set<FakeNode>();
  constructor(
    readonly kind: string,
    readonly context: FakeContext,
  ) {}
  connect(node: FakeNode) {
    this.outputs.add(node);
    return node;
  }
  disconnect() {
    this.outputs.clear();
  }
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;
  get frequencyBinCount() {
    return this.fftSize / 2;
  }
  getFloatTimeDomainData(a: Float32Array) {
    for (let i = 0; i < a.length; i++) a[i] = 0.3 * Math.sin(i / 5);
  }
  getFloatFrequencyData(a: Float32Array) {
    a.fill(-40);
  }
}

const created: FakeContext[] = [];

class FakeContext {
  state: "suspended" | "running" | "closed" = "suspended";
  sampleRate = 48000;
  readonly destination: FakeNode;
  readonly wrapped = new Set<unknown>();
  /** the node returned by the last createMediaElementSource call */
  elementSource: FakeNode | null = null;
  resumes = 0;
  constructor() {
    this.destination = new FakeNode("destination", this);
    created.push(this);
  }
  addEventListener() {}
  resume() {
    this.resumes++;
    this.state = "running";
    return Promise.resolve();
  }
  createAnalyser() {
    return new FakeAnalyser("analyser", this);
  }
  createMediaElementSource(el: unknown) {
    if (this.wrapped.has(el)) throw new DOMException("already connected", "InvalidStateError");
    this.wrapped.add(el);
    this.elementSource = new FakeNode("element-source", this);
    return this.elementSource;
  }
  createMediaStreamSource() {
    return new FakeNode("stream-source", this);
  }
}

function fakeElement() {
  const listeners: Record<string, (() => void)[]> = {};
  return {
    paused: true,
    addEventListener(type: string, fn: () => void) {
      (listeners[type] ??= []).push(fn);
    },
    fire(type: string) {
      for (const fn of listeners[type] ?? []) fn();
    },
  };
}

type LiveModule = typeof import("./live");

async function freshModule(): Promise<LiveModule> {
  vi.resetModules();
  return import("./live");
}

const windowListeners = new Map<string, EventListener>();

beforeEach(() => {
  created.length = 0;
  windowListeners.clear();
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("window", {
    isSecureContext: true,
    addEventListener: (type: string, fn: EventListener) => windowListeners.set(type, fn),
    removeEventListener: (type: string) => windowListeners.delete(type),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createMediaElementAnalyser", () => {
  it("wraps each element once, keeps it audible and shares one context", async () => {
    const live = await freshModule();
    const el = fakeElement();
    const a = live.createMediaElementAnalyser(el as unknown as HTMLMediaElement);
    const b = live.createMediaElementAnalyser(el as unknown as HTMLMediaElement);
    expect(created).toHaveLength(1);
    const ctx = created[0];
    expect(ctx.wrapped.size).toBe(1);

    const f = a.getFeatures();
    for (const v of Object.values(f)) expect(Number.isFinite(v)).toBe(true);

    // graph: source -> analyser -> destination
    const source = ctx.elementSource!;
    expect(source).not.toBeNull();
    const analyser = [...source.outputs][0] as FakeAnalyser;
    expect(analyser.kind).toBe("analyser");
    expect(analyser.smoothingTimeConstant).toBe(0);
    expect([...analyser.outputs]).toEqual([ctx.destination]);

    a.dispose();
    a.dispose(); // idempotent
    expect([...source.outputs]).toEqual([analyser]); // b still listening
    b.dispose();
    // nobody listens: bypass, but the element must stay audible
    expect([...source.outputs]).toEqual([ctx.destination]);

    const c = live.createMediaElementAnalyser(el as unknown as HTMLMediaElement);
    expect(ctx.wrapped.size).toBe(1);
    expect([...source.outputs][0]).toBeInstanceOf(FakeAnalyser);
    c.dispose();
  });

  it("resumes the suspended context on the first gesture and on play", async () => {
    const live = await freshModule();
    const el = fakeElement();
    live.createMediaElementAnalyser(el as unknown as HTMLMediaElement);
    const ctx = created[0];
    expect(ctx.state).toBe("suspended");
    expect(windowListeners.has("pointerdown")).toBe(true);
    el.fire("play");
    expect(ctx.resumes).toBe(1);
    ctx.state = "suspended";
    windowListeners.get("keydown")?.(new Event("keydown"));
    expect(ctx.resumes).toBe(2);
  });

  it("says how much later than the player's clock an analysed player is heard", async () => {
    const live = await freshModule();
    const el = fakeElement();
    const other = fakeElement();
    live.createMediaElementAnalyser(el as unknown as HTMLMediaElement);
    const ctx = created[0] as FakeContext & { baseLatency?: number; outputLatency?: number };
    ctx.baseLatency = 0.01;
    ctx.outputLatency = 0.18;
    // a context that does not run yet has nothing to say, and a player that is not analysed counts for itself
    expect(live.outputDelay(el as unknown as HTMLMediaElement)).toBe(0);
    ctx.state = "running";
    expect(live.outputDelay(el as unknown as HTMLMediaElement)).toBeCloseTo(0.19, 9);
    expect(live.outputDelay(other as unknown as HTMLMediaElement)).toBe(0);
    expect(live.outputDelay(null)).toBe(0);
    // (Safari before 18.4 has no outputLatency)
    ctx.outputLatency = undefined;
    expect(live.outputDelay(el as unknown as HTMLMediaElement)).toBeCloseTo(0.01, 9);
  });

  it("degrades to a silent analyser without Web Audio", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const live = await freshModule();
    const a = live.createMediaElementAnalyser(fakeElement() as unknown as HTMLMediaElement);
    expect(a.getFeatures()).toMatchObject({ level: 0, bass: 0, onset: 0 });
    a.setBpm(100);
    expect(a.getBpm?.()).toBeCloseTo(100, 6);
    a.dispose();
  });
});

describe("a beat that is counted elsewhere", () => {
  it("is kept with its bar, also when it was counted before anything was opened; when nobody counts any more the tempo stays", () => {
    const x = new LiveFeatureExtractor({ sampleRate: 48000, fftSize: 2048, phaseLock: false });
    expect(x.beatOfBar(10)).toBeNull();
    x.follow({ period: 0.5, anchor: 10, place: 2 });
    expect(x.bpm).toBeCloseTo(120, 6);
    expect([10.1, 10.6, 11.1, 11.6].map((t) => x.beatOfBar(t))).toEqual([2, 3, 0, 1]);
    // one tap so far: where a beat is, and nothing about how long one lasts
    x.follow({ period: null, anchor: 20.25, place: 0 });
    expect(x.bpm).toBeCloseTo(120, 6);
    expect(x.beatOfBar(20.3)).toBe(0);
    x.follow(null);
    expect(x.beatOfBar(20.3)).toBeNull();
    expect(x.bpm).toBeCloseTo(120, 6);
  });
});

describe("createMicAnalyser", () => {
  function stubMedia(getUserMedia: (c: MediaStreamConstraints) => Promise<unknown>) {
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia, enumerateDevices: async () => [] } });
  }

  it("opens the raw input, does not monitor it, and stops the tracks on dispose", async () => {
    const stop = vi.fn();
    let constraints: MediaStreamConstraints | undefined;
    stubMedia(async (c) => {
      constraints = c;
      return { getTracks: () => [{ stop }] };
    });
    const live = await freshModule();
    const mic = await live.createMicAnalyser("dev-1");
    const audio = constraints?.audio as MediaTrackConstraints;
    expect(audio.echoCancellation).toBe(false);
    expect(audio.noiseSuppression).toBe(false);
    expect(audio.autoGainControl).toBe(false);
    expect(audio.deviceId).toEqual({ exact: "dev-1" });
    const ctx = created[0];
    expect(ctx.state).toBe("running");
    const f = mic.getFeatures();
    expect(f.level).toBeGreaterThanOrEqual(0);
    mic.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(ctx.destination.outputs.size).toBe(0);
  });

  it("knows an input again for the next song, and starts afresh once it has been switched off", async () => {
    stubMedia(async () => ({ getTracks: () => [] }));
    const seen: unknown[] = [];
    vi.doMock("./live-features", async (load) => {
      const real = await load<typeof import("./live-features")>();
      return {
        ...real,
        LiveFeatureExtractor: class extends real.LiveFeatureExtractor {
          constructor(o: ConstructorParameters<typeof real.LiveFeatureExtractor>[0]) {
            super(o);
            seen.push(o.room);
          }
        },
      };
    });
    try {
      const live = await freshModule();
      (await live.createMicAnalyser("desk")).dispose();
      (await live.createMicAnalyser("desk")).dispose();
      (await live.createMicAnalyser()).dispose();
      live.forgetRooms();
      (await live.createMicAnalyser("desk")).dispose();
      live.createMediaElementAnalyser(fakeElement() as unknown as HTMLMediaElement);
      expect(seen[0]).toBeDefined();
      expect(seen[1]).toBe(seen[0]);
      expect(seen[2]).not.toBe(seen[0]);
      expect(seen[3]).not.toBe(seen[0]);
      expect(seen[4]).toBeUndefined(); // the player's file
    } finally {
      vi.doUnmock("./live-features");
    }
  });

  it("says when the input goes away while it is on, and not when it is switched off", async () => {
    const heard = new Set<() => void>();
    const track = {
      stop: () => {},
      addEventListener: (type: string, fn: () => void) => void (type === "ended" && heard.add(fn)),
      removeEventListener: (type: string, fn: () => void) => void (type === "ended" && heard.delete(fn)),
    };
    stubMedia(async () => ({ getTracks: () => [track] }));
    const live = await freshModule();
    const gone = vi.fn();
    const mic = await live.createMicAnalyser("dev-1", gone);
    for (const fn of heard) fn();
    expect(gone).toHaveBeenCalledTimes(1);
    mic.dispose();
    expect(heard.size).toBe(0);
  });

  it.each([
    ["NotAllowedError", "denied", /權限/],
    ["NotFoundError", "not-found", /找不到/],
    ["OverconstrainedError", "not-found", /指定的輸入裝置/],
    ["NotReadableError", "busy", /其他程式/],
  ])("maps %s to a helpful message", async (name, code, message) => {
    stubMedia(async () => {
      throw new DOMException("x", name);
    });
    const live = await freshModule();
    const err = await live.createMicAnalyser().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(live.LiveAudioError);
    expect((err as InstanceType<LiveModule["LiveAudioError"]>).code).toBe(code);
    expect((err as Error).message).toMatch(message);
  });

  it("refuses insecure origins and missing mediaDevices", async () => {
    vi.stubGlobal("window", { isSecureContext: false, addEventListener() {}, removeEventListener() {} });
    let live = await freshModule();
    await expect(live.createMicAnalyser()).rejects.toMatchObject({ code: "insecure" });
    vi.stubGlobal("window", { isSecureContext: true, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("navigator", {});
    live = await freshModule();
    await expect(live.createMicAnalyser()).rejects.toMatchObject({ code: "unsupported" });
  });
});
