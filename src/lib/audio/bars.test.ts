// The song's bars: one count through the whole song, on the "one".

import { describe, expect, it } from "vitest";
import type { AudioAnalysis } from "../types";
import { barAt, barsOf, beatOfBar } from "./bars";

const RATE = 20;
/** what is played on a beat: k = a kick, s = a snare, K = a kick with a crash, f = a kick alone, b = the same kick under a snare (a harder stroke), . = nothing */
type Pattern = string;
/** A song on these beats, its drums by the pattern (which starts on beat `one`, the song's first "one"). */
function song(beats: number[], pattern: Pattern, one: number, over: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const duration = beats[beats.length - 1] + 1;
  const n = Math.ceil(duration * RATE) + 2;
  const onset = new Array<number>(n).fill(0.02);
  const bass = new Array<number>(n).fill(0.1);
  const brightness = new Array<number>(n).fill(0.3);
  beats.forEach((t, i) => {
    const stroke = pattern[(((i - one) % pattern.length) + pattern.length) % pattern.length];
    const j = Math.round(t * RATE);
    if (stroke === ".") return;
    onset[j] = stroke === "f" ? 0.3 : 0.9;
    for (let k = 0; k < 3; k++) {
      if (stroke !== "s") bass[j + k] = 0.8 - 0.2 * k;
      if (stroke !== "k" && stroke !== "f") brightness[j + k] = 0.85 - 0.15 * k;
    }
  });
  return { duration, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: RATE, energy: onset.map(() => 0.5), onset, bass, brightness, peaks: [], sections: [], ...over };
}
const grid = (count: number, period = 0.5, from = 0) => Array.from({ length: count }, (_, i) => +(from + i * period).toFixed(4));
/** the bars that begin inside the song */
const inside = (a: AudioAnalysis, sections?: { start: number }[]) => barsOf(a, sections)!.starts.filter((t) => t >= a.beats[0] - 0.01 && t <= a.beats[a.beats.length - 1] + 0.01);

describe("barsOf", () => {
  it("finds the one, whichever beat the tracker began with", () => {
    for (let one = 0; one < 4; one++) {
      const a = song(grid(96), "ksks", one, {});
      // (a kick on one and three: the sections say which)
      const starts = inside(a, [{ start: 0 }, { start: (one + 16) * 0.5 }, { start: (one + 48) * 0.5 }]);
      expect(starts.every((t) => Math.abs(((t / 0.5 - one) % 4) - 0) < 1e-6 || Math.abs((((t / 0.5 - one) % 4) + 4) % 4) < 1e-6), String(one)).toBe(true);
      expect(starts.length).toBeGreaterThanOrEqual(23);
    }
  });
  it("the kick alone is enough: four on the floor with a crash, half time, a kick on the one", () => {
    for (const pattern of ["Ksks", "k.s.", "ks.s", "k..."])
      for (let one = 0; one < 4; one++) {
        const starts = inside(song(grid(96), pattern, one));
        expect(starts.map((t) => Math.round(t / 0.5 - one + 400) % 4), `${pattern} ${one}`).toEqual(starts.map(() => 0));
      }
  });
  it("a kick on every beat and a snare on two and four is not counted from the backbeat, however much harder the two strike together", () => {
    for (let one = 0; one < 4; one++) {
      const a = song(grid(128), "fbfb", one);
      // (one and three are alike here: which it is, the sections say; two and four it is never)
      expect(inside(a).map((t) => Math.round(t / 0.5 - one + 400) % 2), String(one)).toEqual(inside(a).map(() => 0));
      const marked = inside(a, [{ start: 0 }, { start: (one + 16) * 0.5 }, { start: (one + 48) * 0.5 }]);
      expect(marked.map((t) => Math.round(t / 0.5 - one + 400) % 4), String(one)).toEqual(marked.map(() => 0));
    }
  });
  it("a section that was marked between two beats still speaks for the nearer one, and the song's own start for none", () => {
    // no drums at all: only the marks can say it
    const a = song(grid(64), "....", 0);
    expect(inside(a, [{ start: 0 }, { start: 8.62 }]).map((t) => Math.round(t / 0.5) % 4)).toEqual(new Array(16).fill(1));
    // (nothing says anything: counted from the first beat)
    expect(inside(song(grid(64), "....", 0), [{ start: 0 }])[0]).toBe(0);
  });
  it("one bar of drums that say otherwise does not move the count", () => {
    const a = song(grid(96), "k.s.", 0);
    // a fill: the kick is heard on two and four of one bar
    for (const i of [45, 47]) {
      const j = Math.round(a.beats[i] * RATE);
      a.onset[j] = 1;
      for (let k = 0; k < 3; k++) a.bass[j + k] = 0.9;
    }
    expect(inside(a).map((t) => Math.round(t / 0.5) % 4)).toEqual(new Array(24).fill(0));
  });
  it("follows a tracker that drops a beat, or adds one: the count slips there and nowhere else", () => {
    // the drums go on; the list of beats misses one in the middle, or has one too many
    const clean = grid(128);
    const full = song(clean, "k.s.", 0);
    for (const beats of [clean.filter((_, i) => i !== 62), [...clean.slice(0, 62), 30.75, ...clean.slice(62)]]) {
      const starts = inside({ ...full, beats });
      const off = starts.filter((t) => Math.abs(((t / 2 + 0.5) % 1) - 0.5) > 0.01);
      expect(off.length, JSON.stringify(off)).toBeLessThanOrEqual(1);
      expect(starts.length).toBeGreaterThanOrEqual(31);
      // no bar is shorter than two and a half beats
      for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThan(1.24);
    }
  });
  it("goes on past both ends of the song in the same step", () => {
    const a = song(grid(60, 0.5, 3), "k.s.", 1);
    const { starts, length } = barsOf(a)!;
    expect(length).toBeCloseTo(2, 6);
    expect(starts[0]).toBeLessThanOrEqual(-length + 2);
    expect(starts[0]).toBeLessThan(0);
    expect(starts[starts.length - 1]).toBeGreaterThan(a.duration + length);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeCloseTo(2, 6);
    expect(starts.some((t) => Math.abs(t - 3.5) < 1e-6)).toBe(true);
  });
  it("a tempo without beats is a grid from the start; a song with neither has no bars", () => {
    const a = song(grid(40), "....", 0);
    const bars = barsOf({ ...a, beats: [], bpm: 100 })!;
    expect(bars.length).toBeCloseTo(2.4, 6);
    expect(bars.starts.some((t) => Math.abs(t) < 1e-6)).toBe(true);
    expect(barsOf({ ...a, beats: [], bpm: 0 })).toBeNull();
    expect(barsOf({ ...a, beats: [1], bpm: 0 })).toBeNull();
    expect(barsOf(null)).toBeNull();
  });
  it("is counted once per song and set of sections", () => {
    const a = song(grid(64), "k.s.", 0);
    const sections = [{ start: 8 }];
    expect(barsOf(a, sections)).toBe(barsOf(a, sections));
    expect(barsOf(a)).toBe(barsOf(a));
  });
});

describe("barAt", () => {
  it("is the last bar that has begun", () => {
    const bars = barsOf(song(grid(40), "k.s.", 0))!;
    const zero = bars.starts.findIndex((t) => Math.abs(t) < 1e-6);
    expect(barAt(bars, 0)).toBe(zero);
    expect(barAt(bars, 1.99)).toBe(zero);
    expect(barAt(bars, 2)).toBe(zero + 1);
    expect(barAt(bars, -1e6)).toBe(0);
    expect(barAt(bars, 1e6)).toBe(bars.starts.length - 1);
  });
  it("and the beat of it that is running", () => {
    const bars = barsOf(song(grid(40), "k.s.", 0))!;
    expect([0, 0.49, 0.5, 1, 1.99, 2, 3.7].map((t) => beatOfBar(bars, t))).toEqual([0, 0, 1, 2, 3, 0, 3]);
    expect(beatOfBar(null, 3)).toBeNull();
  });
});
