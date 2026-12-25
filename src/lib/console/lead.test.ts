import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ahead, beatAhead, clampScreenDelay, DRAW_DELAY, HeardLater, loadScreenDelay, pictureLead, RunsFrom, SCREEN_DELAY_KEY, SCREEN_DELAY_MAX, SOUND_DELAY_MAX, SoundDelay } from "./lead";

describe("pictureLead", () => {
  it("makes up for the screen, waits for the loudspeaker, and believes nobody who talks nonsense", () => {
    expect(pictureLead(0)).toBeCloseTo(DRAW_DELAY, 9);
    expect(pictureLead(0.08)).toBeCloseTo(DRAW_DELAY + 0.08, 9);
    // the computer's own output: the two all but cancel out
    expect(Math.abs(pictureLead(0, 0.03))).toBeLessThan(0.01);
    // a Bluetooth loudspeaker is heard later than the frame is seen: the wall waits
    expect(pictureLead(0, 0.2)).toBeCloseTo(DRAW_DELAY - 0.2, 9);
    expect(pictureLead(9, 0)).toBeCloseTo(DRAW_DELAY + SCREEN_DELAY_MAX, 9);
    expect(pictureLead(-1, 7)).toBeCloseTo(DRAW_DELAY - SOUND_DELAY_MAX, 9);
    expect(pictureLead(Number.NaN, Number.NaN)).toBeCloseTo(DRAW_DELAY, 9);
  });

  it("keeps what is set on a 1 ms grid", () => {
    expect(clampScreenDelay(0.1 + 0.2)).toBe(0.3);
    expect(clampScreenDelay(0.0404)).toBe(0.04);
    expect(clampScreenDelay(-0.2)).toBe(0);
  });
});

describe("ahead", () => {
  it("stays inside the song", () => {
    expect(ahead(10, 0.1, 40)).toBeCloseTo(10.1, 9);
    expect(ahead(39.95, 0.1, 40)).toBe(40);
    expect(ahead(0.05, -0.2, 40)).toBe(0);
    // a clock that runs past the length somebody wrote down is not pulled back to it
    expect(ahead(41, 0.1, 40)).toBe(41);
    expect(ahead(10, 0.1)).toBeCloseTo(10.1, 9);
  });

  it("goes round a looped section with the sound", () => {
    const loop = { start: 8, end: 24 };
    expect(ahead(23.95, 0.1, 40, loop)).toBeCloseTo(8.05, 9);
    expect(ahead(12, 0.1, 40, loop)).toBeCloseTo(12.1, 9);
    // the sound of the first moments is still on its way: the wall waits at the start, not in the section before
    expect(ahead(8.05, -0.2, 40, loop)).toBe(8);
    // outside of it (before playback has reached the loop) nothing is bent
    expect(ahead(7.95, 0.1, 40, loop)).toBeCloseTo(8.05, 9);
    expect(ahead(30, 0.1, 40, loop)).toBeCloseTo(30.1, 9);
  });
});

describe("RunsFrom", () => {
  it("knows where the sound was started, and where it was last gone to", () => {
    const from = new RunsFrom();
    // (at rest it is wherever the song stands)
    expect(from.read(10, 100, false)).toBe(10);
    expect(from.read(12, 101, false)).toBe(12);
    expect(from.read(12, 102, true)).toBe(12);
    expect(from.read(12.1, 102.1, true)).toBe(12);
    // a clock that is a little early or late has not been moved
    expect(from.read(12.4, 102.2, true)).toBe(12);
    // forward, and back
    expect(from.read(30, 102.3, true)).toBe(30);
    expect(from.read(8, 102.4, true)).toBe(8);
    expect(from.read(9, 103.4, true)).toBe(8);
    // stopped and started again
    expect(from.read(9.1, 103.5, false)).toBe(9.1);
    expect(from.read(9.1, 110, true)).toBe(9.1);
  });

  it("counts at the speed the song is played at", () => {
    const from = new RunsFrom();
    from.read(0, 0, true, 0.5);
    expect(from.read(1, 2, true, 0.5)).toBe(0);
    expect(from.read(3, 4, true, 0.5)).toBe(3);
  });
});

describe("beatAhead", () => {
  it("counts on into the next beat, and into the next bar", () => {
    // 120 bpm: 0.1 s are a fifth of a beat
    expect(beatAhead({ beatPhase: 0.5, bar: 1 }, 120, 0.1)).toEqual({ beatPhase: 0.7, bar: 1 });
    const next = beatAhead({ beatPhase: 0.9, bar: 3 }, 120, 0.1);
    expect(next.beatPhase).toBeCloseTo(0.1, 9);
    expect(next.bar).toBe(0);
    // (nobody counts the bar: it is not made up)
    expect("bar" in beatAhead({ beatPhase: 0.9 }, 120, 0.1)).toBe(false);
    // later rather than earlier
    const before = beatAhead({ beatPhase: 0.1, bar: 0 }, 120, -0.1);
    expect(before.beatPhase).toBeCloseTo(0.9, 9);
    expect(before.bar).toBe(3);
    const same = { beatPhase: 0.4, bar: 2 };
    expect(beatAhead(same, null, 0.1)).toBe(same);
    expect(beatAhead(same, 0, 0.1)).toBe(same);
  });
});

describe("SoundDelay", () => {
  it("does not pass on the wobble of the reading, but follows another loudspeaker at once", () => {
    const d = new SoundDelay();
    expect(d.read(0.03, 0)).toBeCloseTo(0.03, 9);
    let most = 0;
    let last = 0.03;
    for (let i = 1; i <= 300; i++) {
      const v = d.read(0.03 + (i % 2 ? 0.01 : -0.01), i / 30);
      most = Math.max(most, Math.abs(v - last));
      last = v;
    }
    expect(most).toBeLessThan(0.001);
    expect(last).toBeCloseTo(0.03, 2);
    expect(d.read(0.21, 10.05)).toBeCloseTo(0.21, 9);
    expect(d.read(Number.NaN, 10.1)).toBe(0);
    expect(d.read(50, 10.15)).toBe(SOUND_DELAY_MAX);
  });
});

describe("HeardLater", () => {
  it("gives a measurement out when its sound arrives", () => {
    const h = new HeardLater<number>();
    const out: number[] = [];
    for (let i = 0; i <= 30; i++) out.push(h.through(i, i / 100, 0.095));
    expect(out[5]).toBe(0);
    expect(out[9]).toBe(0);
    expect(out[11]).toBe(1);
    expect(out[30]).toBe(20);
    // no delay any more: the newest
    expect(h.through(99, 0.31, 0)).toBe(99);
    expect(h.through(100, 0.32, -0.05)).toBe(100);
    // the clock went back: what was kept belongs to another moment
    expect(h.through(7, 0.1, 0.1)).toBe(7);
  });
});

describe("the screen's delay, shared by every console of the browser", () => {
  let map: Map<string, string>;
  let onStorage: ((e: { key: string | null }) => void) | null;
  beforeEach(() => {
    map = new Map();
    onStorage = null;
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) },
      addEventListener: (type: string, fn: (e: { key: string | null }) => void) => {
        if (type === "storage") onStorage = fn;
      },
    });
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is kept, told to everybody who listens, and taken over from another tab", async () => {
    const lead = await import("./lead");
    const heard = vi.fn();
    const stop = lead.onScreenDelay(heard);
    expect(lead.screenDelay()).toBe(0);
    lead.setScreenDelay(0.12);
    expect(lead.screenDelay()).toBe(0.12);
    expect(map.get(lead.SCREEN_DELAY_KEY)).toBe("0.12");
    expect(heard).toHaveBeenCalledTimes(1);
    lead.setScreenDelay(0.12);
    expect(heard).toHaveBeenCalledTimes(1);

    map.set(lead.SCREEN_DELAY_KEY, "0.05");
    onStorage!({ key: "something else" });
    expect(lead.screenDelay()).toBe(0.12);
    onStorage!({ key: lead.SCREEN_DELAY_KEY });
    expect(lead.screenDelay()).toBe(0.05);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    lead.setScreenDelay(0);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("holds without a storage, and reads nonsense as nothing", async () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadScreenDelay(broken)).toBe(0);
    expect(loadScreenDelay({ getItem: () => "soon", setItem: () => {} })).toBe(0);
    expect(loadScreenDelay({ getItem: (k) => (k === SCREEN_DELAY_KEY ? "77" : null), setItem: () => {} })).toBe(SCREEN_DELAY_MAX);
    const lead = await import("./lead");
    lead.setScreenDelay(0.2, broken);
    expect(lead.screenDelay()).toBe(0.2);
  });
});
