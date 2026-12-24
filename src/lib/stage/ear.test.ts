import { describe, expect, it } from "vitest";
import { sanitizeEar, StageEar } from "./ear";
import { LiveGroove } from "./groove";
import { createStageStore, initialStageState, parseStageMessage, type StageState } from "./protocol";

const T0 = 1_700_000_000_000;

/** A band, as the console tells of it: about thirty states a second, never quite evenly. A kick and a snare in turn, now and then one off the beat. */
function band(seconds: number, over: Partial<StageState> = {}): StageState[] {
  const beat = 60 / 128;
  const hits: { t: number; bass: number; onset: number }[] = [];
  for (let i = 0; i * beat < seconds; i++) {
    hits.push({ t: 0.3 + i * beat, bass: i % 2 ? 0.1 : 0.8, onset: 0.55 + 0.4 * ((i * 7) % 5) / 5 });
    if (i % 3 === 1) hits.push({ t: 0.3 + (i + 0.5) * beat, bass: 0.15, onset: 0.7 });
  }
  const states: StageState[] = [];
  for (let at = 0, k = 0; at < seconds; at += 0.033 + 0.006 * ((k * 5) % 7) / 7, k++) {
    const ring = (key: "bass" | "onset") => hits.reduce((m, h) => (at >= h.t ? Math.max(m, h[key] * Math.exp(-(at - h.t) / 0.07)) : m), 0.06);
    states.push({ ...initialStageState("a"), mode: "live", sentAt: T0 + Math.round(at * 1000), audio: { level: 0.6, bass: ring("bass"), onset: ring("onset"), beatPhase: 0 }, ...over });
  }
  return states;
}

/** What a wall shows of it. */
const shown = (ear: StageEar, now: number) => {
  const g = ear.read(now);
  return g && { pose: g.pose, side: g.recent.at(-1)?.side, hit: g.recent.at(-1)?.t, over: g.recent.at(-1)?.over, poses: g.poses.map((p) => p.t), bars: ear.counts?.bars.starts };
};

/** Two windows that get the same states, the second from `from` on (s) with what `hello` gives it; how they compare a moment before each state. */
function beside(states: StageState[], frames: [number, number], from = 0, hello: (first: StageEar) => StageEar = () => new StageEar()) {
  const first = createStageStore(initialStageState("a"));
  let second: ReturnType<typeof createStageStore> | null = null;
  const drawn = [0, 0];
  let same = 0;
  let all = 0;
  for (const s of states) {
    // (each draws at its own rate, up to the moment the next state is there)
    const now = s.sentAt / 1000 + 0.002;
    [first, second].forEach((w, i) => {
      for (; drawn[i] < now - T0 / 1000; drawn[i] += 1 / frames[i]) if (w && drawn[i] + T0 / 1000 > s.sentAt / 1000 - 0.04) w.ear.read(drawn[i] + T0 / 1000);
    });
    if (second) {
      all++;
      if (JSON.stringify(shown(first.ear, now)) === JSON.stringify(shown(second.ear, now))) same++;
    }
    first.set(s);
    if (!second && s.sentAt - T0 >= from * 1000) {
      second = createStageStore(initialStageState("a"));
      second.ear.recall(hello(first.ear).memory());
      if (from === 0) second.set(s);
    } else second?.set(s);
  }
  return { same, all, poses: first.ear.read(states.at(-1)!.sentAt / 1000)!.pose };
}

describe("StageEar", () => {
  it("every window that gets the same states answers the same drums, however often it draws", () => {
    const states = band(40);
    const r = beside(states, [60, 25]);
    expect(r.poses).toBeGreaterThan(12);
    expect(r.all).toBeGreaterThan(1000);
    expect(r.same).toBe(r.all);
  });

  it("a window that opens in the middle of a song is given the console's ear, and is the same from then on", () => {
    const states = band(40);
    // (as it comes over the channel)
    const wire = (ear: StageEar) => {
      const msg = parseStageMessage(structuredClone({ type: "project", project: { id: "a", meta: {} }, ear: ear.memory() }));
      const own = new StageEar();
      own.recall(msg?.type === "project" ? msg.ear : null);
      return own;
    };
    for (const from of [7.3, 19.1]) {
      const r = beside(states, [60, 60], from, wire);
      expect(r.all).toBeGreaterThan(500);
      expect(r.same).toBe(r.all);
    }
    // (left to itself it strikes other poses, or the same ones from the other side)
    const alone = beside(states, [60, 60], 7.3);
    expect(alone.same).toBeLessThan(0.2 * alone.all);
  });

  it("the console that was there first is believed; one that was reloaded turns no wall round", () => {
    const states = band(20);
    const wall = createStageStore(initialStageState("a"));
    const reloaded = createStageStore(initialStageState("a"));
    states.forEach((s, i) => {
      wall.set(s);
      if (i > 400) reloaded.set(s);
    });
    const now = states.at(-1)!.sentAt / 1000 + 0.01;
    const before = JSON.stringify(shown(wall.ear, now));
    wall.ear.recall(reloaded.ear.memory());
    expect(JSON.stringify(shown(wall.ear, now))).toBe(before);
    reloaded.ear.recall(wall.ear.memory());
    expect(JSON.stringify(shown(reloaded.ear, now))).toBe(before);
  });

  it("another song begins with nothing heard, and there is nothing to tell of it", () => {
    const states = band(5);
    const w = createStageStore(initialStageState("a"));
    expect(w.ear.memory()).toBeNull();
    for (const s of states) w.set(s);
    expect(w.ear.memory()?.id).toBe("a");
    expect(w.ear.read(states.at(-1)!.sentAt / 1000)?.pose).toBeGreaterThan(0);
    w.set({ ...initialStageState("b"), sentAt: states.at(-1)!.sentAt + 33 });
    expect(w.ear.memory()).toBeNull();
    expect(w.ear.read(states.at(-1)!.sentAt / 1000 + 0.04)).toBeNull();
    expect(w.ear.counts).toBeNull();
  });

  it("a song whose own hits are known is not listened to, and the band that takes over again begins quietly", () => {
    const track = band(4, { mode: "track", playing: true });
    const w = createStageStore(initialStageState("a"));
    for (const s of track) w.set(s);
    expect(w.ear.memory()).toBeNull();
    // the band, then the recording for ten seconds, then the band
    const live = band(4);
    for (const s of live) w.set(s);
    const loud = w.ear.read(live.at(-1)!.sentAt / 1000)!.loud;
    expect(loud).toBeGreaterThan(0.5);
    for (const s of track.concat(track)) w.set({ ...s, sentAt: s.sentAt + 4000 });
    const back = { ...live[0], sentAt: T0 + 14_000 };
    w.set(back);
    expect(w.ear.read(14 + T0 / 1000)!.loud).toBeLessThan(0.02);
  });

  it("where the sound stops the wall comes to rest evenly, though a console that rests sends one state a second", () => {
    const states = band(6);
    const w = createStageStore(initialStageState("a"));
    for (const s of states) w.set(s);
    const end = states.at(-1)!.sentAt;
    let at = 0;
    let last = w.ear.read(end / 1000)!.loud;
    let most = 0;
    for (let i = 1; i <= 240; i++) {
      const now = end + (i * 1000) / 60;
      if (now - end >= at) {
        w.set({ ...states[0], sentAt: Math.round(end + at + 1), audio: { level: 0, bass: 0, onset: 0, beatPhase: 1 } });
        at += 1000;
      }
      const loud = w.ear.read(now / 1000)!.loud;
      most = Math.max(most, Math.abs(loud - last));
      last = loud;
    }
    expect(most).toBeLessThan(0.02);
    expect(last).toBeLessThan(0.02);
  });

  it("a wall that is only told the beat is as loud as the section is meant to be", () => {
    const w = createStageStore(initialStageState("a"));
    const told = (at: number, expect?: number): StageState => ({ ...initialStageState("a"), mode: "live", sentAt: T0 + at * 1000, audio: { level: 0, bass: 0, onset: 0, beatPhase: (at * 2) % 1, clock: true, bar: Math.floor(at * 2) % 4, ...(expect == null ? {} : { expect }) } });
    w.set(told(0, 0.2));
    expect(w.ear.read(T0 / 1000)!.loud).toBeCloseTo(0.2);
    for (let i = 1; i < 120; i++) w.set(told(i / 30, 0.9));
    expect(w.ear.read(T0 / 1000 + 4)!.loud).toBeGreaterThan(0.85);
  });
});

describe("an ear's memory from another window", () => {
  const memory = () => {
    const w = createStageStore(initialStageState("a"));
    for (const s of band(6)) w.set(s);
    return structuredClone(w.ear.memory()!) as unknown as Record<string, unknown> & { heard: Record<string, unknown> };
  };
  it("is taken as it is, and an ear knows how to check everything it keeps", () => {
    expect(LiveGroove.from(new LiveGroove().memory())).toBeInstanceOf(LiveGroove);
    const m = memory();
    expect(sanitizeEar(m)).toEqual(m);
    const own = new StageEar();
    own.recall(sanitizeEar(m));
    expect(own.memory()).toEqual(m);
  });
  it("anything else is left alone, and the wall goes on with what it has heard itself", () => {
    for (const raw of [null, 3, "ear", [], {}, { ...memory(), id: "" }, { ...memory(), since: NaN }, { ...memory(), heard: null }]) expect(sanitizeEar(raw)).toBeNull();
    const broken: ((h: Record<string, unknown>) => unknown)[] = [
      (h) => (h.accents = [{}]),
      (h) => (h.poses = "none"),
      (h) => (h.loud = NaN),
      (h) => (h.side = 0),
      (h) => (h.ones = Array(5000).fill(1)),
      (h) => (h.posed = { t: 1 }),
      (h) => delete h.here,
    ];
    for (const spoil of broken) {
      const m = memory();
      spoil(m.heard);
      const own = new StageEar();
      own.hear("a", { level: 0.5, bass: 0.1, onset: 0.1 }, 1e10);
      own.recall(sanitizeEar(m));
      expect(own.memory()?.since).toBe(1e10);
    }
  });
});
