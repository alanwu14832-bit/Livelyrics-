// The song's hits, read from its stored curves.

import { describe, expect, it } from "vitest";
import type { AudioAnalysis } from "../types";
import { hitsOf } from "./hits";

const RATE = 20;
interface Stroke {
  t: number;
  /** onset strength */
  v: number;
  kind: "kick" | "snare";
}
/** An analysis whose curves hold these strokes (the bass and the brightness ring on for a moment, as they do). */
function song(strokes: Stroke[], over: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const duration = over.duration ?? 20;
  const n = Math.round(duration * RATE);
  const onset = new Array<number>(n).fill(0.02);
  const bass = new Array<number>(n).fill(0.1);
  const brightness = new Array<number>(n).fill(0.3);
  for (const s of strokes) {
    const j = Math.round(s.t * RATE);
    if (j >= n) continue;
    onset[j] = Math.max(onset[j], s.v);
    for (let k = 0; k < 4 && j + k < n; k++) {
      if (s.kind === "kick") bass[j + k] = Math.max(bass[j + k], 0.8 - 0.2 * k);
      else brightness[j + k] = Math.max(brightness[j + k], 0.8 - 0.15 * k);
    }
  }
  const beats = Array.from({ length: Math.floor(duration / 0.5) }, (_, i) => i * 0.5);
  return { duration, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: RATE, energy: onset.map(() => 0.5), onset, bass, brightness, peaks: [], sections: [], ...over };
}
const beat = (every: number, from: number, to: number, v: number, kind: Stroke["kind"]) => {
  const out: Stroke[] = [];
  for (let t = from; t < to - 1e-9; t += every) out.push({ t, v, kind });
  return out;
};

describe("hitsOf", () => {
  it("a kick and a snare in turns: one hit each, low and high told apart", () => {
    const hits = hitsOf(song([...beat(1, 1, 19, 0.9, "kick"), ...beat(1, 1.5, 19, 0.8, "snare")]));
    expect(hits).toHaveLength(36);
    hits.forEach((h, i) => {
      expect(h.t).toBeCloseTo(1 + i * 0.5, 6);
      expect(h.force).toBeGreaterThan(0.8);
      const kick = i % 2 === 0;
      expect(h.low > 0.8, `${h.t}`).toBe(kick);
      expect(h.high > 0.8, `${h.t}`).toBe(!kick);
    });
  });
  it("the curve is coarser than the ear: a hit by a beat, or by the middle of one, is put on it", () => {
    // beats at 0.51 s: the curve's own steps are 0.05 s
    const beats = Array.from({ length: 38 }, (_, i) => 0.02 + i * 0.51);
    const strokes = beats.flatMap((t): Stroke[] => [{ t, v: 0.9, kind: "kick" }, { t: t + 0.255, v: 0.5, kind: "snare" }]);
    const hits = hitsOf(song(strokes, { beats, bpm: 60 / 0.51 }));
    expect(hits.length).toBeGreaterThan(70);
    for (const h of hits) {
      const off = Math.min(...beats.flatMap((b) => [Math.abs(h.t - b), Math.abs(h.t - b - 0.255)]));
      expect(off, `${h.t}`).toBeLessThan(1e-6);
    }
  });
  it("a grid nobody trusts moves nothing", () => {
    const hits = hitsOf(song([{ t: 2.45, v: 0.9, kind: "kick" }], { bpmConfidence: 0.1 }));
    expect(hits.map((h) => h.t)).toEqual([2.45]);
  });
  it("one attack is one hit, though it fills two values of the curve; noise under the floor is none", () => {
    const a = song([]);
    a.onset[40] = a.onset[41] = 0.8;
    a.onset[80] = 0.75;
    a.onset[81] = 0.7;
    a.onset[120] = 0.1;
    // (one that grows is at its top)
    a.onset[166] = 0.7;
    a.onset[167] = 0.75;
    expect(hitsOf(a).map((h) => h.t)).toEqual([2, 4, 8.35]);
  });
  it("a hit in a quiet verse is as clear as one in a chorus, only softer", () => {
    const hits = hitsOf(song([...beat(1, 0.5, 9, 0.3, "kick"), ...beat(1, 12.5, 20, 1, "kick")]));
    const verse = hits.filter((h) => h.t < 9);
    const chorus = hits.filter((h) => h.t > 12);
    expect(verse).toHaveLength(9);
    for (const h of verse) {
      expect(h.force).toBeGreaterThan(0.6);
      expect(h.force).toBeLessThan(0.75);
    }
    for (const h of chorus) expect(h.force).toBeCloseTo(1, 5);
  });
  it("a song without curves has none, and a song's are found once", () => {
    expect(hitsOf(null)).toEqual([]);
    expect(hitsOf({ ...song([]), onset: [] })).toEqual([]);
    expect(hitsOf({ ...song([]), onset: undefined } as unknown as AudioAnalysis)).toEqual([]);
    const a = song(beat(1, 1, 9, 0.9, "kick"));
    expect(hitsOf(a)).toBe(hitsOf(a));
    // (curves of an older song may be missing: a hit is still a hit)
    expect(hitsOf({ ...a, bass: undefined, brightness: undefined } as unknown as AudioAnalysis)).toHaveLength(8);
  });
});
