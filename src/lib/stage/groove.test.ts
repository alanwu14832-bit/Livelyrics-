// What the wall does with the music from moment to moment.

import { describe, expect, it } from "vitest";
import type { AudioAnalysis, DesignPlan } from "../types";
import { ACCENT_GAP, accentsFrom, accentsOf, FULL, grooveAt, grooveFrom, LET_GO, LiveGroove, RELEASE, sectionGain, standing, STILL, SWAY, SWELL, TURN_FREE, TURN_GAP } from "./groove";

const RATE = 20;
interface Stroke {
  t: number;
  v: number;
  kind: "kick" | "snare";
}
/** An analysis whose curves hold these strokes, as loud as `energy` says. */
function song(strokes: Stroke[], energy: (t: number) => number = () => 0.8, over: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const duration = over.duration ?? 24;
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
  return { duration, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: RATE, energy: onset.map((_, i) => energy(i / RATE)), onset, bass, brightness, peaks: [], sections: [], ...over };
}
/** A kick on one and three, a snare on two and four. */
const rock = (from: number, to: number, v = 0.9): Stroke[] => {
  const out: Stroke[] = [];
  for (let t = from, i = 0; t < to - 1e-9; t += 0.5, i++) out.push({ t, v, kind: i % 2 ? "snare" : "kick" });
  return out;
};
type Section = DesignPlan["sections"][number];
const plan = (...s: [start: number, end: number, kind: Section["kind"], energy?: number][]) =>
  ({ sections: s.map(([start, end, kind, energy = 0.5]) => ({ start, end, kind, energy })) }) as unknown as Pick<DesignPlan, "sections">;

const at = (a: AudioAnalysis, t: number, p: Pick<DesignPlan, "sections"> | null = null, running = true) => grooveAt(a, p, t, running)!;

describe("grooveAt", () => {
  it("a kick presses at once and is gone before the next hit; a snare knocks to the left and to the right in turn", () => {
    const a = song(rock(2, 20));
    const kick = at(a, 4);
    expect(kick.press).toBeGreaterThan(0.6);
    expect(Math.abs(kick.knock)).toBeLessThan(0.05);
    const [one, two] = [at(a, 4.5), at(a, 5.5)];
    expect(Math.abs(one.knock)).toBeGreaterThan(0.5);
    expect(one.press).toBeLessThan(0.1);
    expect(Math.sign(one.knock)).toBe(-Math.sign(two.knock));
    for (const t of [4.45, 4.98, 5.49]) expect(Math.max(at(a, t).press, Math.abs(at(a, t).knock)), `${t}`).toBe(0);
  });
  it("it only ever lets go between two hits, quickly at first", () => {
    const a = song(rock(2, 20));
    let last = Infinity;
    for (let t = 6; t < 6.49; t += 1 / 120) {
      const { press } = at(a, t);
      expect(press).toBeLessThanOrEqual(last);
      last = press;
    }
    const full = at(a, 6).press;
    expect(at(a, 6 + RELEASE.loud / 2).press).toBeLessThan(0.3 * full);
    expect(at(a, 6.05).press).toBeGreaterThan(0.6 * full);
  });
  it("before the first hit, and after the music, nothing moves", () => {
    const a = song(rock(2, 10));
    expect(at(a, 1)).toEqual({ ...STILL, loud: expect.any(Number), poses: expect.any(Array), accents: expect.any(Array) });
    const after = at(a, 15);
    expect([after.press, after.knock, after.stamp, after.shove]).toEqual([0, 0, 0, 0]);
    expect(after.drive).toBe(at(a, 20).drive);
  });
  it("two accents are never nearer than a moment: of a roll the strongest is seen", () => {
    const roll: Stroke[] = Array.from({ length: 40 }, (_, i) => ({ t: 4 + i * 0.1, v: i === 12 ? 1 : 0.6, kind: "snare" }));
    const all = accentsOf(song(roll, undefined, { bpmConfidence: 0 }));
    expect(all.length).toBeGreaterThan(8);
    all.slice(1).forEach((x, i) => expect(x.t - all[i].t).toBeGreaterThanOrEqual(ACCENT_GAP - 1e-6));
    expect(all.some((x) => Math.abs(x.t - 5.2) < 1e-6)).toBe(true);
  });
  it("the wall turns with the bar, on its first beat, and more seldom where it is quiet", () => {
    const a = song([...rock(0, 12), ...rock(12, 23)], (t) => (t < 12 ? 0.12 : 0.9));
    const p = plan([0, 12, "verse", 0.2], [12, 24, "chorus", 0.95]);
    const { poses } = at(a, 6, p);
    const struck = (from: number, to: number) => poses.filter((x) => x.t >= from && x.t < to).map((x) => x.t);
    const gaps = (ts: number[]) => ts.slice(1).map((t, i) => t - ts[i]);
    expect(struck(11.9, 23)).toEqual([12, 14, 16, 18, 20, 22]);
    expect(Math.min(...gaps(struck(0, 11.9)))).toBeGreaterThanOrEqual(4 - 1e-6);
    // …and smaller
    expect(at(a, 6, p).swing).toBeLessThan(at(a, 18, p).swing);
    // never two within a moment, whatever the tempo
    for (const bpm of [90, 130, 177]) {
      const every = 60 / bpm;
      const quick = song(Array.from({ length: Math.floor(22 / every) }, (_, i) => ({ t: 1 + i * every, v: 0.9, kind: i % 2 ? "snare" : "kick" }) as Stroke), undefined, { bpm, beats: Array.from({ length: Math.floor(24 / every) }, (_, i) => (1 % every) + i * every) });
      const ts = at(quick, 6).poses.map((x) => x.t);
      expect(ts.length, `${bpm}`).toBeGreaterThan(6);
      expect(Math.min(...gaps(ts)), `${bpm}`).toBeGreaterThanOrEqual(TURN_GAP - 1e-6);
    }
  });
  it("a section that begins in the middle of a bar begins the count anew: its first beat is a turn", () => {
    const a = song(rock(0, 23));
    const p = plan([0, 9, "verse", 0.8], [9, 24, "chorus", 0.95]);
    expect(at(a, 9, p).poses.map((x) => x.t)).toContain(9);
  });
  it("where nothing is played on the bar lines the next strong hit turns it: a wall does not stand for a minute", () => {
    // (guitar chords on the off-beats alone, half a beat behind a grid that is right)
    const chords = Array.from({ length: 44 }, (_, i) => ({ t: 1.25 + i * 0.5, v: 0.9, kind: "snare" as const }));
    const turns = [...new Set(accentsOf(song(chords)).map((x) => x.posed?.t))].filter((t): t is number => t != null);
    expect(turns.length).toBeGreaterThanOrEqual(4);
    const gaps = turns.map((t, i) => (turns[i + 1] ?? 23) - t);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(6);
    // (…and no nearer than it may)
    expect(Math.min(...gaps.slice(0, -1))).toBeGreaterThanOrEqual(TURN_GAP);
  });
  it("in quick music with eighths between the beats the wall goes with the beat, not with the louder hat beside it", () => {
    // 180 a minute: a beat every third of a second, a hat between any two, and the hat stands out more in the curves
    const beat = 1 / 3;
    const beats = Array.from({ length: 72 }, (_, i) => +(i * beat).toFixed(4));
    const strokes = beats.slice(0, 70).flatMap((t, i): Stroke[] => [
      { t, v: 0.7, kind: i % 2 ? "snare" : "kick" },
      { t: t + beat / 2, v: 0.8, kind: "snare" },
    ]);
    const all = accentsOf(song(strokes, undefined, { bpm: 180, beats }));
    const off = all.filter((x) => Math.min(...beats.map((b) => Math.abs(b - x.t))) > 0.06);
    expect(all.length).toBeGreaterThan(50);
    expect(off).toEqual([]);
  });
  it("without a grid it turns on the strongest hits, no nearer to one another than its own measure", () => {
    const strokes: Stroke[] = Array.from({ length: 30 }, (_, i) => ({ t: 1 + i * 0.7, v: i % 4 === 1 ? 1 : 0.55, kind: "kick" }));
    const { poses } = at(song(strokes, undefined, { bpmConfidence: 0 }), 6);
    expect(poses.length).toBeGreaterThan(4);
    expect(poses.every((x, i) => !i || x.t - poses[i - 1].t >= TURN_FREE.loud - 1e-6)).toBe(true);
    // (0.7 s apart, every fourth one the strongest)
    expect(poses.filter((x) => Math.round((x.t - 1) / 0.7) % 4 === 1).length).toBeGreaterThan(poses.length / 2);
  });
  it("the hit that struck a pose lets go evenly until just before the next one", () => {
    const a = song(rock(0, 23));
    const p = plan([0, 24, "chorus", 0.95]);
    let last = Infinity;
    for (let t = 8; t < 9.99; t += 1 / 120) {
      const { stamp } = at(a, t, p);
      expect(stamp).toBeLessThanOrEqual(last + 1e-9);
      last = stamp;
    }
    expect(at(a, 8, p).stamp).toBeGreaterThan(0.6);
    expect(at(a, 8.3, p).stamp).toBeGreaterThan(0.25);
    expect(at(a, 9.9, p).stamp).toBe(0);
  });
  it("loud is between this song's own quiet and its own loud, whatever it was mastered at", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.7 : 0.9));
    expect(at(a, 6).loud).toBeLessThan(0.1);
    expect(at(a, 18).loud).toBeGreaterThan(0.9);
    // (one that never changes is as loud as it is)
    expect(at(song(rock(1, 23), () => 0.8), 12).loud).toBeGreaterThan(0.8);
    expect(at(song(rock(1, 23), () => 0), 12).loud).toBe(0);
  });
  it("a kick in a chorus presses deeper than the same kick in a verse", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.3 : 0.9));
    const p = plan([0, 12, "verse", 0.3], [12, 24, "chorus", 0.9]);
    // (what is quiet swells: it starts on the hit and is there a moment later)
    expect(at(a, 5, p).press).toBe(0);
    expect(at(a, 5 + SWELL, p).press).toBeGreaterThan(0.1);
    expect(at(a, 17, p).press).toBeGreaterThan(1.5 * at(a, 5 + SWELL, p).press);
    expect(sectionGain({ kind: "chorus", energy: 0.1 })).toBe(1);
    expect(sectionGain({ kind: "verse", energy: 0.2 })).toBeLessThan(0.8);
  });
  it("the hit a section begins on falls with its first frame, and is as loud as what it opens (round 46)", () => {
    const [soft, full] = [(t: number) => (t < 12 ? 0.3 : 0.9), (t: number) => (t < 12 ? 0.9 : 0.3)];
    // (`late`: how far after the beginning of the section the drum was found, at 12 s)
    for (const late of [-0.02, 0, 0.002, 0.03]) {
      const start = 12 - late;
      const up = plan([0, start, "verse", 0.3], [start, 24, "chorus", 0.9]);
      const first = at(song(rock(2, 23), soft), start, up);
      expect(first.press, String(late)).toBeGreaterThan(0.6);
      expect(first.stamp, String(late)).toBeGreaterThan(0.6);
      expect(at(song(rock(2, 23), soft), start - 0.001, up).press, String(late)).toBe(0);
      // into a quieter one it swells as that one's own hits do
      const down = plan([0, start, "chorus", 0.9], [start, 24, "verse", 0.3]);
      expect(at(song(rock(2, 23), full), start, down).press, String(late)).toBe(0);
      expect(at(song(rock(2, 23), full), start + SWELL, down).press, String(late)).toBeGreaterThan(0.1);
    }
    // one that lies further from it is no hit of the beginning, and stays where it was played
    const p = plan([0, 11.9, "verse", 0.3], [11.9, 24, "chorus", 0.9]);
    for (const t of [11.9, 11.95, 11.999]) expect(at(song(rock(2, 23), soft), t, p).press, String(t)).toBe(0);
    expect(at(song(rock(2, 23), soft), 12 + SWELL, p).press).toBeGreaterThan(0.5);
  });
  it("where guitars hide the drums, the beats of a grid the other hits agree with are struck as well", () => {
    // the drums show in two bars of three
    const heard = rock(2, 22).filter((s) => Math.floor((s.t - 2) / 2) % 3 !== 1);
    const loud = accentsOf(song(heard));
    const hidden = loud.filter((x) => x.t >= 4 && x.t < 6);
    expect(hidden).toHaveLength(4);
    // low and high in turn, as around them, and more lightly
    expect(hidden.map((x) => x.low > x.high)).toEqual([true, false, true, false]);
    const strong = loud.find((x) => x.t === 2.0 + 6)!;
    expect(hidden[0].weight).toBeLessThan(0.75 * strong.weight);
    // before the drums come in there are none to be hidden, nor in a break of theirs
    expect(loud[0].t).toBe(2);
    const pause = accentsOf(song([...rock(2, 8), ...rock(14, 22)])).filter((x) => x.t >= 8 && x.t < 14);
    expect(pause).toHaveLength(0);
    // not where it is quiet, nor on a grid nobody trusts
    expect(accentsOf(song(heard, (t) => (t >= 3.4 && t < 6.6 ? 0.1 : 0.9))).filter((x) => x.t >= 4.4 && x.t < 5.6)).toHaveLength(0);
    expect(accentsOf(song(heard, undefined, { bpmConfidence: 0.2 })).filter((x) => x.t >= 4 && x.t < 6)).toHaveLength(0);
  });
  it("the bar before a louder section steps nearer with every beat, and lets go on its first", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.35 : 0.9));
    const p = plan([0, 12, "pre-chorus", 0.4], [12, 24, "chorus", 0.95]);
    const steps = [9.9, 10.1, 10.6, 11.1, 11.6, 11.99].map((t) => at(a, t, p).lift);
    expect(steps).toEqual([0, 0.25, 0.5, 0.75, 1, 1]);
    expect(at(a, 12, p).lift).toBe(0);
    // …what a camera makes of it does not go back on that beat: it is let go of over the bars that follow
    expect(at(a, 11.99, p).near).toBe(1);
    expect(at(a, 12, p).near).toBeCloseTo(1, 6);
    let last = 1;
    for (let t = 12; t < 12 + LET_GO + 0.5; t += 0.05) {
      const { near } = at(a, t, p);
      expect(near).toBeLessThanOrEqual(last + 1e-9);
      expect(last - near).toBeLessThan(0.02);
      last = near;
    }
    expect(last).toBe(0);
    expect(at(a, 9.9, p).near).toBe(0);
    // none before a quieter one
    expect(at(song(rock(1, 23), (t) => (t < 12 ? 0.9 : 0.3)), 11.9, plan([0, 12, "chorus", 0.9], [12, 24, "verse", 0.3])).lift).toBe(0);
  });
  it("the last beat before a louder section holds its breath, and its first one lets go", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.35 : 0.9));
    const p = plan([0, 12, "pre-chorus", 0.4], [12, 24, "chorus", 0.95]);
    // (the last beat is the one at 11.5)
    expect([9.9, 11, 11.49, 12, 12.4].map((t) => at(a, t, p).hush)).toEqual([0, 0, 0, 0, 0]);
    let last = 0;
    for (let t = 11.5; t < 12; t += 1 / 60) {
      const { hush } = at(a, t, p);
      expect(hush).toBeGreaterThanOrEqual(last);
      last = hush;
    }
    expect(at(a, 11.95, p).hush).toBe(1);
    // whoever stops there is not left in the dark, and before a quieter section nothing sinks
    expect(at(a, 11.95, p, false)).toMatchObject({ hush: 0, lift: 1 });
    expect(at(song(rock(1, 23), (t) => (t < 12 ? 0.9 : 0.3)), 11.95, plan([0, 12, "chorus", 0.9], [12, 24, "verse", 0.3])).hush).toBe(0);
  });
  it("a section that goes round (循環段落) gets ready for nothing, and does not arrive again each time it begins", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.35 : 0.9));
    const p = plan([0, 12, "pre-chorus", 0.4], [12, 24, "chorus", 0.95]);
    for (const t of [10.6, 11.6, 11.95, 12, 13]) expect(grooveAt(a, p, t, true, true), String(t)).toMatchObject({ lift: 0, near: 0, hush: 0 });
    // the hits are the same ones
    expect(grooveAt(a, p, 11.6, true, true)).toEqual({ ...at(a, 11.6, p), lift: 0, near: 0, hush: 0 });
  });
  it("nothing gets ready for a section the design calls quieter, however loud it is", () => {
    const a = song(rock(1, 23), (t) => (t < 12 ? 0.35 : 0.9));
    expect(at(a, 11.95, plan([0, 12, "verse", 0.4], [12, 24, "chorus", 0.5]))).toMatchObject({ lift: 1, hush: 1 });
    expect(at(a, 11.95, plan([0, 12, "verse", 0.8], [12, 24, "chorus", 0.5]))).toMatchObject({ lift: 0, near: 0, hush: 0 });
  });
  it("a section that could not begin on its bar is prepared for that bar all the same: the light is back on its first beat", () => {
    const a = song(rock(0, 23), (t) => (t < 12 ? 0.35 : 0.9));
    for (const start of [11.96, 12.03, 12.2, 12.7]) {
      const p = plan([0, start, "pre-chorus", 0.4], [start, 24, "chorus", 0.95]);
      expect(at(a, 11.93, p).hush, String(start)).toBe(1);
      expect(at(a, 12.001, p), String(start)).toMatchObject({ lift: 0, hush: 0 });
    }
  });
  it("what can swing goes over to the other side with every beat, and comes to rest in the middle when the music stops", () => {
    const a = song(rock(2, 14));
    const over = Array.from({ length: 16 }, (_, i) => at(a, 4 + 0.5 * i + 0.3).sway);
    over.forEach((x, i) => {
      expect(Math.abs(x), `${i}`).toBeGreaterThan(0.4);
      expect(Math.abs(x)).toBeLessThan(1.25);
      if (i) expect(Math.sign(x), `${i}`).toBe(-Math.sign(over[i - 1]));
    });
    // it swings and never jumps, also when the last hit is forgotten
    let last = at(a, 1).sway;
    for (let t = 1; t < 20; t += 1 / 60) {
      const x = at(a, t).sway;
      expect(Math.abs(x - last), `${t}`).toBeLessThan(0.15);
      last = x;
    }
    // …and it has weight: it leaves slowly, and in no tenth of a second goes half of its way
    const [from, to] = [at(a, 8).sway, at(a, 8.35).sway];
    const way = (s: number) => (at(a, 8 + s).sway - from) / (to - from);
    expect(way(1 / 30)).toBeLessThan(0.06);
    expect(way(0.1)).toBeGreaterThan(0.2);
    for (let s = 0; s < 0.4; s += 0.01) expect(way(s + 0.1) - way(s), `${s}`).toBeLessThan(0.45);
    expect(way(0.3)).toBeGreaterThan(0.88);
    expect(at(a, 13.5 + SWAY.wait + SWAY.back + 0.01).sway).toBeCloseTo(0, 6);
    expect(at(a, 18).sway).toBeCloseTo(0, 6);
    expect(at(a, 1).sway).toBe(0);
  });
  it("in quick music it goes over with every second beat; what is struck between two beats, or softly, does not send it", () => {
    const strikes = (every: number, weight = 0.8) => Array.from({ length: 40 }, (_, i) => ({ t: 2 + i * every, weight, low: 1, high: 0 }));
    const bars = (beat: number) => ({ starts: Array.from({ length: 30 }, (_, i) => 2 + i * 4 * beat), length: 4 * beat, tracked: true }) as unknown as Parameters<typeof accentsFrom>[2];
    const turns = (beat: number, every: number, weight?: number) => accentsFrom(strikes(every, weight), () => 1, bars(beat)).filter((x) => x.over).map((x) => +x.t.toFixed(3));
    const gaps = (ts: number[]) => ts.slice(1).map((t, i) => +(t - ts[i]).toFixed(3));
    expect(new Set(gaps(turns(0.5, 0.5)))).toEqual(new Set([0.5]));
    expect(new Set(gaps(turns(0.33, 0.33)))).toEqual(new Set([0.66]));
    // (eighths: only the ones on a beat)
    expect(new Set(gaps(turns(0.6, 0.3)))).toEqual(new Set([0.6]));
    expect(turns(0.5, 0.5, 0.2)).toEqual([]);
    // where nobody counts, no sooner than people can nod
    const free = accentsFrom(strikes(0.3), () => 1).filter((x) => x.over).map((x) => x.t);
    for (const g of gaps(free)) expect(g).toBeGreaterThanOrEqual(SWAY.least);
    expect(grooveFrom(accentsFrom(strikes(0.5), () => 1), 0).sway).toBe(0);
  });
  it("a song that stands still is pressed by nothing and keeps its pose, and what the last hits left on the wall", () => {
    const a = song(rock(2, 20));
    const [playing, paused] = [at(a, 6), at(a, 6, null, false)];
    expect(playing.press).toBeGreaterThan(0.5);
    expect(playing.stamp).toBeGreaterThan(0.5);
    expect(playing.recent.length).toBeGreaterThan(0);
    expect(paused).toEqual({ ...playing, press: 0, knock: 0, stamp: 0, shove: 0 });
  });
  it("the same moment is the same, whatever was asked before; without an analysis there is nothing", () => {
    const a = song(rock(2, 20));
    const p = plan([0, 12, "verse"], [12, 24, "chorus"]);
    const one = [3.1, 17.52, 9.03, 3.1].map((t) => at(a, t, p));
    expect(one[3]).toEqual(one[0]);
    const again = song(rock(2, 20));
    expect(at(again, 17.52, plan([0, 12, "verse"], [12, 24, "chorus"]))).toEqual(one[1]);
    // (another cut of the sections is worked out anew)
    expect(at(a, 17.52, plan([0, 24, "verse", 0]))).not.toEqual(one[1]);
    expect(grooveAt(null, null, 3)).toBeNull();
    expect(grooveAt({ ...a, onset: [] }, null, 3)).toBeNull();
    expect(grooveAt(a, null, Number.NaN)).toBeNull();
  });
  it("a file with holes in its curves gives numbers", () => {
    const a = song(rock(2, 20));
    const broken = { ...a, energy: a.energy.map((v, i) => (i % 7 ? v : (null as unknown as number))), envelopeRate: 0 } as AudioAnalysis;
    for (const t of [0, 2, 5.3, 30]) {
      const { poses, accents, recent, ...rest } = at(broken, t);
      expect(recent.length).toBeLessThanOrEqual(accents.length);
      for (const r of [...poses, ...accents]) for (const v of Object.values(r)) expect(typeof v !== "number" || Number.isFinite(v) || v === Infinity, `${t}`).toBe(true);
      for (const v of Object.values(rest)) expect(Number.isFinite(v), `${t}`).toBe(true);
    }
  });
});

describe("standing", () => {
  const a = song(rock(0, 23));
  const p = plan([0, 24, "chorus", 0.95]);
  // (turns at 0, 2, 4, 6 …)
  const stand = (t: number, from: number, to: number) => standing(at(a, t, p), t, from, to);
  it("a sheet that comes between two turns stands as it arrived until one falls well inside its time", () => {
    expect(stand(5.4, 5.15, 12)).toEqual({ n: 0, swing: 0, loud: expect.any(Number), out: 0 });
    // (the next comes 0.9 s after it did: too near its own coming)
    expect(stand(6.1, 5.15, 12).n).toBe(0);
    expect(stand(8.1, 5.15, 12)).toMatchObject({ n: 1, swing: at(a, 8.1, p).swing });
    // …and none so near its going
    expect(stand(10.2, 5.15, 11).n).toBe(1);
    expect(stand(10.2, 5.15, 11.2).n).toBe(2);
  });
  it("every hit adds to what is out, at once, and nothing comes back before the next turn", () => {
    const hits = accentsOf(a, p).map((x) => x.t);
    let last = stand(5.1499, 5.15, 14.3);
    let grown = 0;
    for (let i = 0; i < 9.2 * 120; i++) {
      const t = 5.15 + i / 120;
      const s = stand(t, 5.15, 14.3);
      expect(s.out).toBeLessThanOrEqual(1);
      if (s.n !== last.n) expect(s.out, `${t}`).toBeLessThan(0.45);
      else if (s.out !== last.out) {
        expect(s.out, `${t}`).toBeGreaterThan(last.out);
        expect(hits.some((h) => t - h >= -1e-6 && t - h < 1 / 119), `${t}`).toBe(true);
        grown++;
      }
      expect(s.loud).toBe(s.n === last.n ? last.loud : s.loud);
      last = s;
    }
    // (four beats between two turns, the first of them the turn itself)
    expect(grown).toBeGreaterThanOrEqual(12);
    // all of it is out when the last hit before the turn, or before it goes, has fallen
    expect(stand(9.9, 5.15, 14.3).out).toBeCloseTo(1, 9);
    expect(stand(14.2, 5.15, 14.3).out).toBeCloseTo(1, 9);
    expect(stand(8.1, 5.15, 14.3).out).toBeGreaterThan(0.15);
  });
  it("one that comes on a hit comes with it, and has not turned yet", () => {
    for (const from of [4, 4.02, 4.09]) {
      const came = stand(from + 0.01, from, 12);
      expect(came.n).toBe(0);
      expect(came.swing).toBe(0);
      expect(came.out, `${from}`).toBeGreaterThan(0.1);
    }
    expect(stand(4.3, 4.2, 12).out).toBe(0);
  });
  it("a few soft hits do not fill it", () => {
    const soft = song([{ t: 5, v: 0.5, kind: "kick" }], () => 0.1, { bpmConfidence: 0 });
    const s = standing(at(soft, 5.2), 5.2, 4, 8);
    expect(s.out).toBeGreaterThan(0);
    expect(s.out).toBeLessThan(1 / FULL.least);
  });
  it("a wall that hears nothing stands still, and a song that is held keeps what is out", () => {
    expect(standing(null, 3)).toEqual({ n: 0, swing: 0, loud: 0.5, out: 0 });
    expect(standing(STILL, 3)).toEqual(standing(null, 3));
    const held = standing(at(a, 8.7, p, false), 8.7, 5.15, 14.3);
    expect(held.out).toBeGreaterThan(0.3);
    expect(held).toEqual(stand(8.7, 5.15, 14.3));
  });
});

describe("LiveGroove", () => {
  /** The microphone at 60 readings a second: a drum rings off in a tenth of a second. */
  const play = (hits: { t: number; onset: number; bass: number }[], seconds: number, over: (t: number) => object = () => ({})) => {
    const g = new LiveGroove();
    const out: { t: number; g: ReturnType<LiveGroove["update"]> }[] = [];
    for (let i = 0; i < seconds * 60; i++) {
      const t = i / 60;
      const ring = (k: "onset" | "bass") => hits.reduce((m, h) => (t >= h.t - 1e-6 ? Math.max(m, h[k] * Math.exp(-(t - h.t) / 0.06)) : m), 0.05);
      out.push({ t, g: g.update({ level: 0.5, bass: ring("bass"), onset: ring("onset"), ...over(t) }, 100 + t) });
    }
    return out;
  };
  it("a drum that is heard is answered in the frame it is heard in", () => {
    const out = play([{ t: 1, onset: 0.8, bass: 0.7 }, { t: 1.5, onset: 0.8, bass: 0.05 }], 2);
    const by = (t: number) => out.find((o) => Math.abs(o.t - t) < 1e-6)!.g!;
    expect(by(59 / 60).press).toBe(0);
    expect(by(1).press).toBeGreaterThan(0.3);
    expect(by(1.5).knock).not.toBe(0);
    expect(by(1.5).press).toBeLessThan(0.1);
    expect(by(1).pose).toBe(1);
  });
  it("the first hit after the band has stopped is answered as any other (round 46)", () => {
    // (three seconds of nothing at all, then everybody at once: what everybody waits for)
    const drums = [{ t: 1, onset: 0.8, bass: 0.7 }, { t: 5, onset: 0.8, bass: 0.7 }];
    const out = play(drums, 6, (t) => (t > 2 && t < 5 - 1e-6 ? { level: 0, bass: 0, onset: 0 } : {}));
    const by = (t: number) => out.find((o) => Math.abs(o.t - t) < 1e-6)!.g;
    expect(by(4)?.press ?? 0).toBe(0);
    expect(by(5)!.press).toBeGreaterThan(0.3);
    expect(by(5)!.pose).toBe(2);
  });
  it("hears the drums also where the sound comes a few times a second (a console's window behind another one)", () => {
    const hits = Array.from({ length: 12 }, (_, i) => ({ t: 1 + i, onset: 0.8, bass: 0.7 }));
    const ring = (t: number, k: "onset" | "bass") => hits.reduce((m, h) => (t >= h.t - 1e-6 ? Math.max(m, h[k] * Math.exp(-(t - h.t) / 0.06)) : m), 0.05);
    for (const every of [1 / 30, 0.15, 0.25]) {
      const g = new LiveGroove();
      let heard = 0;
      let last = 0;
      for (let t = 0; t < 13; t += every) {
        const now = g.update({ level: 0.5, bass: ring(t, "bass"), onset: ring(t, "onset") }, 100 + t)!.accents.length;
        if (now > last) heard++;
        last = now;
      }
      // (what falls between two readings is not there to be heard)
      expect(heard, `${every} s apart`).toBeGreaterThan(every < 0.1 ? 11 : 4);
    }
  });
  it("a held chord is one hit, and a roll no tremble", () => {
    const held = play([{ t: 1, onset: 0.8, bass: 0.7 }], 3, (t) => (t >= 1 ? { onset: 0.8, bass: 0.7 } : {}));
    const poses = new Set(held.map((o) => o.g!.pose));
    expect([...poses]).toEqual([0, 1]);
    const roll = play(Array.from({ length: 30 }, (_, i) => ({ t: 1 + i * 0.07, onset: 0.9, bass: 0.1 })), 3.5);
    const drives = roll.map((o) => o.g!).filter((g, i, all) => i > 0 && Math.abs(g.knock) > Math.abs(all[i - 1].knock) + 1e-6).length;
    expect(drives).toBeLessThanOrEqual(Math.ceil(2.5 / ACCENT_GAP));
  });
  it("with nothing to hear there is nothing; the band's clock alone is enough to keep time", () => {
    const g = new LiveGroove();
    expect(g.update(null, 1)).toBeNull();
    expect(g.update({ level: 0, bass: 0, onset: 0 }, 1)).toBeNull();
    let hits = 0;
    let last = 0;
    for (let i = 0; i < 240; i++) {
      const t = i / 60;
      const r = g.update({ level: 0, bass: 0, onset: 0, clock: true, beat: (t * 2) % 1 }, 10 + t)!;
      if (r.press > last + 0.05) hits++;
      last = r.press;
    }
    expect(hits).toBe(7);
  });
  /** A counted tempo and nothing to hear: the operator taps, or a MIDI clock runs. `one`: which beat the counting begins on. */
  const counting = (bpm: number, seconds: number, over: (t: number) => object = () => ({}), one: number | null = 0) => {
    const g = new LiveGroove();
    return Array.from({ length: seconds * 60 }, (_, i) => {
      const x = ((i / 60) * bpm) / 60;
      return { t: i / 60, g: g.update({ level: 0, bass: 0, onset: 0, clock: true, beat: x % 1, ...(one == null ? {} : { bar: (one + Math.floor(x)) % 4 }), ...over(i / 60) }, 50 + i / 60) };
    });
  };
  /** The moments at which a new pose is struck. */
  const turned = (out: readonly { t: number; g: ReturnType<LiveGroove["update"]> }[]) => out.filter((o, i) => i > 0 && (o.g?.pose ?? 0) > (out[i - 1].g?.pose ?? 0)).map((o) => o.t);
  it("a counted tempo is a kick on one and three and a snare on two and four, the one the strongest", () => {
    const out = counting(120, 6.1);
    const falls = out.at(-1)!.g!.accents.slice(3, 7);
    expect(falls.map((a) => a.beat)).toEqual([0, 1, 2, 3]);
    expect(falls.map((a) => a.low > a.high)).toEqual([true, false, true, false]);
    for (const a of falls.slice(1)) expect(a.weight).toBeLessThan(falls[0].weight);
    for (const a of falls) expect(a.weight).toBeGreaterThan(0.3);
  });
  it("where somebody counts the bar, the wall turns on its first beat: every bar where it is loud, more seldom where it is quiet", () => {
    for (const one of [0, 1, 3]) {
      const loud = turned(counting(120, 20, () => ({ expect: 1 }), one)).filter((t) => t > 3);
      expect(loud.length, `from ${one}`).toBeGreaterThan(5);
      for (const t of loud) expect((((t - ((4 - one) % 4) * 0.5) % 2) + 2) % 2, `${one}: ${t}`).toBeLessThan(0.05);
      const quiet = turned(counting(120, 20, () => ({ expect: 0 }), one)).filter((t) => t > 3);
      expect(quiet.length).toBeLessThan(loud.length);
      for (const t of quiet) expect((((t - ((4 - one) % 4) * 0.5) % 2) + 2) % 2, `${one}: ${t}`).toBeLessThan(0.05);
    }
  });
  it("a clock that says only the tempo is counted in fours from where it is first heard", () => {
    const at = turned(counting(120, 20, () => ({ expect: 1 }), null)).filter((t) => t > 3);
    expect(at.length).toBeGreaterThan(5);
    at.slice(1).forEach((t, i) => expect((t - at[i]) % 2).toBeLessThan(0.05));
  });
  it("a microphone hears the hits and the taps say where the bar is", () => {
    const drums = Array.from({ length: 48 }, (_, i) => ({ t: 0.53 + i * 0.5, onset: 0.8, bass: i % 2 ? 0.1 : 0.8 }));
    const out = play(drums, 24, (t) => ({ level: 0.9, beat: (t * 2) % 1, bar: (Math.floor(t * 2) + 3) % 4 }));
    const at = turned(out).filter((t) => t > 4);
    expect(at.length).toBeGreaterThan(6);
    // (the ones fall at 0.5, 2.5, 4.5…; the drummer is 30 ms late)
    for (const t of at) expect((t - 0.5) % 2, `${t}`).toBeLessThan(0.08);
  });
  it("a tempo that was tapped wrongly does not stop the wall from turning", () => {
    const drums = Array.from({ length: 48 }, (_, i) => ({ t: 0.5 + i * 0.5, onset: 0.8, bass: 0.8 }));
    const out = play(drums, 24, (t) => ({ level: 0.9, beat: (t * 1.37 + 0.5) % 1, bar: Math.floor(t * 1.37 + 0.5) % 4 }));
    const at = turned(out);
    at.slice(1).forEach((t, i) => expect(t - at[i]).toBeLessThan(6.5));
    expect(at.length).toBeGreaterThan(3);
  });
  it("what can swing goes with a counted beat as with a song's own, and rests when nobody counts", () => {
    const out = counting(120, 12, (t) => (t > 8 ? { clock: false, bar: undefined, beat: 1 } : {}));
    const over = Array.from({ length: 8 }, (_, i) => out[Math.round((3 + 0.5 * i + 0.3) * 60)].g!.sway);
    over.forEach((x, i) => {
      expect(Math.abs(x), `${i}`).toBeGreaterThan(0.3);
      if (i) expect(Math.sign(x), `${i}`).toBe(-Math.sign(over[i - 1]));
    });
    expect(out.at(-1)!.g!.sway).toBeCloseTo(0, 6);
  });
  it("a band that stops leaves as slowly as it came: how loud it was does not fall to nothing in one frame", () => {
    const g = new LiveGroove();
    let last = 0;
    let most = 0;
    for (let i = 0; i < 60 * 9; i++) {
      const t = i / 60;
      const plays = t < 4 || t >= 7;
      const loud = g.update({ level: plays ? 0.9 : 0, bass: plays && i % 30 === 0 ? 0.8 : 0.1, onset: plays && i % 30 === 0 ? 0.8 : 0.1 }, 50 + t)?.loud ?? last;
      most = Math.max(most, Math.abs(loud - last));
      last = loud;
      if (i === 60 * 7 - 1) expect(loud).toBeLessThan(0.03);
    }
    expect(last).toBeGreaterThan(0.7);
    expect(most).toBeLessThan(0.03);
  });
  it("whoever stops counting leaves a wall that stands still", () => {
    const out = counting(120, 8, (t) => (t > 4 ? { clock: false, bar: undefined, beat: 1 } : {}));
    const last = out.at(-1)!.g!;
    expect(last).toMatchObject({ press: 0, knock: 0, recent: [] });
    expect(last.loud).toBeLessThan(0.01);
    expect(out.at(-1)!.g!.pose).toBe(out.find((o) => o.t > 4.6)!.g!.pose);
  });
  it("starts afresh when it is told to, or when its clock runs back", () => {
    const g = new LiveGroove();
    for (let i = 0; i < 90; i++) g.update({ level: 0.6, bass: 0.1, onset: i === 60 ? 0.9 : 0.05 }, i / 60);
    expect(g.update({ level: 0.6, bass: 0.1, onset: 0.05 }, 1.52)!.pose).toBe(1);
    g.reset();
    expect(g.update({ level: 0.6, bass: 0.1, onset: 0.05 }, 1.6)!).toEqual({ ...STILL, loud: expect.any(Number) });
  });
  /** A drummer at `bpm`, heard as it is played; the count is told `ahead` s early, for a screen that is that late. */
  const late = (bpm: number, ahead: number, clock: boolean, seconds = 40, told = true) => {
    const every = 60 / bpm;
    const drums = Array.from({ length: Math.floor(seconds / every) }, (_, i) => ({ t: i * every, onset: 0.8, bass: i % 2 ? 0.1 : 0.8 }));
    return play(drums, seconds, (t) => {
      const x = (t + ahead) / every;
      return { level: 0.5, beat: x % 1, bar: Math.floor(x) % 4, ...(clock ? { clock: true } : {}), ...(told ? { ahead } : {}) };
    });
  };
  it("a drum finds its beat where the count is told early for a late screen", () => {
    for (const ahead of [0, 0.05, 0.1, 0.15, 0.2]) {
      const out = late(96, ahead, false);
      const at = turned(out).filter((t) => t > 2);
      expect(at.length, `${ahead}`).toBeGreaterThan(12);
      for (const t of at) expect(t % 2.5, `${ahead}: ${t}`).toBeLessThan(0.05);
      const swings = out.at(-1)!.g!.accents.filter((a) => a.over !== 0).length;
      expect(swings, `${ahead}`).toBeGreaterThan(50);
    }
    // (without being told how early it is, a drum would belong to no beat at all)
    expect(turned(late(96, 0.2, false, 40, false)).filter((t) => t > 2 && t % 2.5 < 0.05).length).toBeLessThan(8);
  });
  it("a beat that was struck when it was told is not struck again when it is heard, however late the screen is", () => {
    for (const ahead of [0, 0.1, 0.3, 0.45]) {
      const g = late(100, ahead, true, 24).at(-1)!.g!;
      // (forty beats in twenty-four seconds)
      expect(g.accents.length, `${ahead}`).toBeGreaterThan(36);
      expect(g.accents.length, `${ahead}`).toBeLessThan(42);
    }
  });

  /** What is counted while it plays: the bars at the end of `seconds`. */
  const countOf = (seconds: number, sound: (t: number) => object) => {
    const g = new LiveGroove();
    const lengths = new Set<number>();
    for (let i = 0; i < seconds * 60; i++) {
      g.update({ level: 0, bass: 0, onset: 0, ...sound(i / 60) }, 50 + i / 60);
      if (g.counts && i > 240) lengths.add(g.counts.bars.length);
    }
    return { count: g.counts, starts: (g.counts?.bars.starts ?? []).map((t) => t - 50), lengths: [...lengths] };
  };
  const beating = (bpm: number, one = 0) => (t: number) => ({ clock: true, beat: ((t * bpm) / 60) % 1, bar: (one + Math.floor((t * bpm) / 60)) % 4 });
  it("the bars of a count are known as they fall, and none is counted in advance", () => {
    const { count, starts } = countOf(16.2, beating(120, 1));
    expect(count!.bars.length).toBeCloseTo(2, 1);
    // (it begins on a second beat: the ones are at 1.5, 3.5…)
    starts.forEach((t, i) => expect(t).toBeCloseTo(1.5 + 2 * i, 1));
    expect(starts.length).toBe(8);
    expect(count!.at - 50).toBeLessThan(16.2 + 0.13);
    expect(count!.at - 50).toBeGreaterThan(16);
  });
  it("where the count stops, or the band does, so do its bars", () => {
    const stopped = countOf(20, (t) => (t < 8.1 ? beating(120)(t) : {}));
    expect(stopped.starts.length).toBe(5);
    expect(stopped.count!.at - 50).toBeLessThan(8.2);
    // (a microphone that is open, taps that go on, and nobody playing)
    const silent = countOf(20, (t) => ({ ...beating(120)(t), clock: undefined, level: t < 8.1 ? 0.6 : 0 }));
    expect(silent.starts.length).toBe(5);
    expect(silent.count!.at - 50).toBeLessThan(8.2);
  });
  it("a hand that wavers does not change how its bars are taken", () => {
    // (160 a minute, where a bar lasts as long as the shortest thing plates are counted in)
    let x = 0;
    let before = 0;
    const { lengths } = countOf(60, (t) => {
      x += ((t - before) * 160 * (1 + 0.04 * Math.sin(t * 1.7))) / 60;
      before = t;
      return { clock: true, beat: x % 1, bar: Math.floor(x) % 4 };
    });
    expect(lengths.length).toBe(1);
  });
  it("a count that is put right after a one is the same bar", () => {
    const { starts } = countOf(16.2, (t) => beating(120, t > 8.6 ? 3 : 0)(t));
    starts.slice(1).forEach((t, i) => expect(t - starts[i], `${t}`).toBeGreaterThan(1.1));
    expect(starts.at(-1)! % 2).toBeCloseTo(0.5, 1);
  });
  it("where nobody counts, the hits it turns on stand for the bars", () => {
    const drums = Array.from({ length: 40 }, (_, i) => ({ t: 0.5 + i * 0.5, onset: 0.8, bass: i % 2 ? 0.1 : 0.8 }));
    const g = new LiveGroove();
    const poses: number[] = [];
    for (let i = 0; i < 20 * 60; i++) {
      const t = i / 60;
      const ring = (k: "onset" | "bass") => drums.reduce((m, h) => (t >= h.t - 1e-6 ? Math.max(m, h[k] * Math.exp(-(t - h.t) / 0.06)) : m), 0.05);
      const was = poses.length ? g.counts!.bars.starts.length : 0;
      g.update({ level: 0.9, bass: ring("bass"), onset: ring("onset") }, t);
      if ((g.counts?.bars.starts.length ?? 0) > was) poses.push(t);
    }
    expect(poses.length).toBeGreaterThan(8);
    expect(g.counts!.bars.starts).toEqual(poses);
    expect(g.counts!.at).toBe(poses.at(-1));
    expect(new LiveGroove().counts).toBeNull();
  });
  it("with a clock every beat is struck, whatever the drums do just before it", () => {
    for (const bpm of [96, 130, 136, 177]) {
      const p = 60 / bpm;
      // (a kick or a snare on every beat and something on the sixteenth before the next)
      const drums = Array.from({ length: Math.floor(24 / p) }, (_, i) => [
        { t: 0.02 + i * p, onset: 0.8, bass: i % 2 ? 0.1 : 0.8 },
        { t: 0.02 + (i + 0.72) * p, onset: 0.9, bass: 0.6 },
      ]).flat();
      const out = play(drums, 24, (t) => ({ level: 0.9, clock: true, beat: (t / p) % 1, bar: Math.floor(t / p) % 4 }));
      const struck = new Set(out.flatMap((o) => o.g!.accents.map((a) => a.t - 100)));
      for (let i = 4; i * p < 23; i++) expect([...struck].some((t) => t >= i * p - 1e-6 && t < i * p + 0.03), `${bpm} bpm, beat ${i}`).toBe(true);
    }
  });
  it("a sheet that has been up for minutes still knows every pose it has been through", () => {
    const out = counting(120, 300, () => ({ expect: 1 }));
    const g = out.at(-1)!.g!;
    expect(g.poses.length).toBeGreaterThan(120);
    expect(g.poses[0].t).toBeLessThan(54);
    expect(standing(g, 350, 50, Infinity).n).toBe(standing(out.at(-60)!.g!, 349, 50, Infinity).n + (g.poses.at(-1)!.t > 349 ? 1 : 0));
  });
  it("a sheet that has been up for a while counts its hits as far as it goes, and takes none of them back", () => {
    const out = play(Array.from({ length: 60 }, (_, i) => ({ t: 1 + i * 0.4, onset: 0.9, bass: 0.8 })), 26);
    let last = { n: 0, out: 0 };
    let most = 0;
    for (const { t, g } of out) {
      const s = standing(g, 100 + t, 100, Infinity);
      if (s.n === last.n) expect(s.out, `${t}`).toBeGreaterThanOrEqual(last.out);
      else expect(s.n).toBe(last.n + 1);
      most = Math.max(most, s.out);
      last = s;
    }
    expect(last.n).toBeGreaterThan(6);
    expect(most).toBeGreaterThan(0.6);
  });
});
