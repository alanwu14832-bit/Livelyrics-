// 音樂祭看板: the run of prints while nobody sings, counted on the song's own bars.

import { describe, expect, it } from "vitest";
import { barsOf, type Bars } from "../audio/bars";
import type { AudioAnalysis, DesignPlan } from "../types";
import { barsPerUnit, giantDress, HOME, NEAR, paceOf, phraseShape, plateAt, WHOLE, WIDE, type Pace, type Plate } from "./plates";
import { INK_SET_IDS, SECTION_INK } from "./inks";
import { BREATH, POSTER_STYLES } from "./spec";
import { posterTable, type AloneSpan } from "./state";

/** bars of `length` seconds, one of them at `first` */
const barsAt = (length: number, first = 0, end = 200): Bars => ({ length, starts: Array.from({ length: Math.ceil(end / length) + 3 }, (_, i) => first + (i - 1) * length) });
const span = (opens: number, closes: number, from = opens, to = closes): AloneSpan => ({ opens, closes, from, to });
/** when each plate of a stretch comes up */
function run(bars: Bars, s: AloneSpan, pace: Pace, letters = 0, step = 0.01): { t: number; plate: Plate }[] {
  const out: { t: number; plate: Plate }[] = [];
  for (let k = 0, t = s.from; t < Math.min(s.to, s.from + 90) - 1e-9; t = s.from + ++k * step) {
    const plate = plateAt(bars, s, pace, t, letters);
    if (!out.length || out[out.length - 1].plate.n !== plate.n) out.push({ t: +t.toFixed(2), plate });
  }
  return out;
}
const times = (r: ReturnType<typeof run>) => r.map((x) => x.t);

describe("the shape of a phrase", () => {
  it("a loud one takes its first half in twos and its second in ones, one that leads somewhere halves its steps, a quiet one turns once", () => {
    expect(phraseShape("loud", 8)).toEqual([2, 2, 1, 1, 1, 1]);
    expect(phraseShape("loud", 4)).toEqual([2, 1, 1]);
    expect(phraseShape("rise", 8)).toEqual([4, 2, 1, 1]);
    expect(phraseShape("rise", 4)).toEqual([2, 1, 1]);
    expect(phraseShape("calm", 8)).toEqual([4, 4]);
    expect(phraseShape("calm", 4)).toEqual([2, 2]);
  });
  it("adds up for any length", () => {
    for (const pace of ["loud", "rise", "calm"] as const)
      for (let n = 1; n <= 10; n++) {
        const shape = phraseShape(pace, n);
        expect(shape.reduce((a, b) => a + b, 0), `${pace} ${n}`).toBe(n);
        expect(shape.every((x) => Number.isInteger(x) && x > 0), `${pace} ${n}`).toBe(true);
        // (it never slows down towards its end)
        if (pace !== "calm") for (let i = 1; i < shape.length; i++) expect(shape[i], `${pace} ${n}`).toBeLessThanOrEqual(shape[i - 1]);
      }
  });
  it("what is counted lasts between one and a half and three seconds at any tempo", () => {
    for (let bpm = 60; bpm <= 220; bpm++) {
      const bar = 240 / bpm;
      const unit = bar * barsPerUnit(bar);
      expect(unit, String(bpm)).toBeGreaterThanOrEqual(1.5 - 1e-9);
      expect(unit, String(bpm)).toBeLessThan(3.01);
    }
  });
  it("a chorus and a solo are loud, what leads to one rises, a verse is quiet", () => {
    expect((["calm", "rise", "loud", "flip"] as const).map((state) => paceOf({ state }))).toEqual(["calm", "rise", "loud", "loud"]);
    // (a verse whose picture had to take the inks of a pre-chorus to be seen is still a verse)
    expect(paceOf({ state: "rise", mood: "calm" })).toBe("calm");
  });
  it("…in every set of inks and every style: what a section goes at is its place in the song, not the inks its picture could be seen in", () => {
    const kinds = ["intro", "verse", "pre-chorus", "chorus", "bridge", "breakdown", "solo", "interlude", "outro"] as const;
    const plan = { sections: kinds.map((kind, i) => ({ kind, start: i * 16, end: (i + 1) * 16 })) } as unknown as DesignPlan;
    const want = kinds.map((kind) => paceOf({ state: SECTION_INK[kind] ?? "calm" }));
    expect(new Set(want).size).toBe(3);
    let moved = 0;
    for (const inks of INK_SET_IDS)
      for (const style of POSTER_STYLES) {
        const looks = posterTable(plan, [], 160, { on: true, style, inks, subject: "none", glyph: "", vary: 0 }).sections;
        expect(looks.map(paceOf), `${style} ${inks}`).toEqual(want);
        moved += looks.filter((l) => l.mood !== l.state).length;
      }
    // (…and in most sets some of them are printed in another state's inks)
    expect(moved).toBeGreaterThan(INK_SET_IDS.length);
  });
});

describe("plateAt", () => {
  it("eight bars of a chorus: two, two, and then one with every bar", () => {
    const r = run(barsAt(2), span(24, 40), "loud");
    expect(times(r)).toEqual([24, 28, 32, 34, 36, 38]);
    expect(r.map((x) => x.plate.step)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.map((x) => x.plate.turn)).toEqual([false, false, false, false, false, true]);
  });
  it("eight bars that lead to one, and eight quiet ones", () => {
    expect(times(run(barsAt(2), span(8, 24), "rise"))).toEqual([8, 16, 20, 22]);
    const calm = run(barsAt(2), span(0, 16), "calm");
    expect(times(calm)).toEqual([0, 8]);
    expect(calm.some((x) => x.plate.turn)).toBe(false);
  });
  it("sixteen bars are two phrases, and a rest of a bar or two belongs to the last", () => {
    const r = run(barsAt(2), span(0, 32), "loud");
    expect(r.map((x) => x.plate.phrase)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    expect(times(r).slice(6, 8)).toEqual([16, 20]);
    expect(new Set(run(barsAt(2), span(0, 20), "loud").map((x) => x.plate.phrase)).size).toBe(1);
    expect(new Set(run(barsAt(2), span(0, 28), "loud").map((x) => x.plate.phrase)).size).toBe(2);
  });
  it("twelve bars are four and eight: the phrase that builds comes last; a quiet section takes them in even steps", () => {
    const r = run(barsAt(2), span(0, 24), "loud");
    expect(times(r)).toEqual([0, 4, 6, 8, 12, 16, 18, 20, 22]);
    expect(r.filter((x) => x.plate.turn).map((x) => x.t)).toEqual([6, 22]);
    expect(times(run(barsAt(2), span(0, 24), "calm"))).toEqual([0, 8, 16]);
    // (twenty: eight, four, eight)
    expect(run(barsAt(2), span(0, 40), "loud").filter((x) => x.plate.step === 0).map((x) => x.t)).toEqual([0, 16, 24]);
  });
  it("one count for the whole song: every cut of every section falls on a bar line, wherever the section was marked", () => {
    const bars = barsAt(2, 0.5);
    for (const [opens, closes] of [[0, 24.33], [24.33, 48.67], [48.67, 72], [31.2, 60]])
      for (const pace of ["loud", "rise", "calm"] as const)
        for (const { t } of run(bars, span(opens, closes), pace).slice(1)) expect(Math.abs(((t - 0.5) / 2) % 1) * 2, `${opens} ${t}`).toBeLessThan(0.021);
  });
  it("a section that enters in the middle of a bar keeps the plate it came with to the next one; one marked a moment after its bar began is on it", () => {
    // (bars at 24.5, 26.5 …: the phrase begins at 26.5, and its first cut is two bars later)
    expect(times(run(barsAt(2, 0.5), span(25.2, 42.5), "loud")).slice(0, 2)).toEqual([25.2, 30.5]);
    expect(times(run(barsAt(2), span(24.2, 40), "loud")).slice(0, 2)).toEqual([24.2, 28]);
  });
  it("a fast song counts two bars as one, a slow one half a bar", () => {
    // 176 a minute: a bar is 1.36 s
    const fast = times(run(barsAt(240 / 176), span(0, 43.63), "loud"));
    expect(fast[1] - fast[0]).toBeCloseTo((4 * 240) / 176, 1);
    // 60 a minute: a bar is four seconds
    const slow = times(run(barsAt(4), span(0, 16), "loud"));
    expect(slow).toEqual([0, 4, 8, 10, 12, 14]);
  });
  it("no plate comes within a breath of the picture's own coming or going; one that is about to be due comes with the picture", () => {
    const bars = barsAt(2);
    // the picture is back at 31.1: the plate of 32 is on it already
    const back = run(bars, span(24, 40, 31.1), "loud");
    expect(back.slice(0, 2).map((x) => [x.t, x.plate.step])).toEqual([[31.1, 2], [34, 3]]);
    // a line comes at 38.5: the plate of 38 is left out
    expect(times(run(bars, span(24, 40, 24, 38.5), "loud"))).toEqual([24, 28, 32, 34, 36]);
    for (const s of [span(24, 40, 24.7, 33.3), span(8, 24, 15.6, 21), span(0, 6), span(24, 40, 30.9, 37.2)])
      for (const pace of ["loud", "rise", "calm"] as const)
        for (const { t } of run(bars, s, pace).slice(1)) {
          expect(t - s.from, JSON.stringify(s)).toBeGreaterThanOrEqual(BREATH - 0.011);
          expect(s.to - t, JSON.stringify(s)).toBeGreaterThanOrEqual(BREATH - 0.011);
        }
  });
  it("what is up at a moment does not depend on how one got there: the plates go on counting while a line is sung", () => {
    const bars = barsAt(2);
    const all = run(bars, span(24, 40), "loud");
    for (const { t, plate } of all.slice(1)) expect(plateAt(bars, span(24, 40, t - 1.3), "loud", t + 0.1)).toEqual(plate);
  });
  it("never goes back, on beats as a tracker hears them (the old count jumped to and fro near 80 and 160 a minute)", () => {
    for (const bpm of [80, 160, 120, 97, 176]) {
      const beats: number[] = [];
      // (each beat a hundredth of a second early or late)
      for (let i = 0; i * (60 / bpm) < 120; i++) beats.push((i * 60) / bpm + (((i * 7919) % 21) - 10) / 1000);
      const bars = barsOf({ duration: 120, bpm, beats, beatStrengths: beats.map(() => 0.5), energy: [], energyRate: 10, sections: [] } as unknown as AudioAnalysis)!;
      for (const pace of ["loud", "rise", "calm"] as const) {
        let last = 0;
        const s = span(8, 104, 9);
        for (let t = 9; t < 104; t += 0.02) {
          const { n } = plateAt(bars, s, pace, t);
          expect(n, `${bpm} ${pace} ${t.toFixed(2)}`).toBeGreaterThanOrEqual(last);
          expect(n - last, `${bpm} ${pace} ${t.toFixed(2)}`).toBeLessThanOrEqual(1);
          last = n;
        }
        expect(last).toBeGreaterThan(5);
      }
    }
  });
  it("a section the operator holds is the same until its planned end, the last moment too, and goes on in phrases", () => {
    const bars = barsAt(2, 0.3);
    for (const [opens, closes] of [[24, 40], [24, 48], [24, 47.2], [24.3, 41.9], [8, 14]])
      for (const pace of ["loud", "rise", "calm"] as const)
        for (const letters of [0, 2, 4])
          for (let t = opens; t < closes - 1e-6; t += 0.05)
            // (from the section's start, and for a picture that has just come back from under a line)
            for (const from of [opens, Math.max(opens, t - 0.4)])
              expect(plateAt(bars, span(opens, closes, from, Infinity), pace, t, letters), `${opens}-${closes} ${pace} ${letters} ${t.toFixed(2)}`).toEqual(plateAt(bars, span(opens, closes, from), pace, t, letters));
    const r = run(barsAt(2), span(24, 40, 24, Infinity), "loud");
    expect(times(r).slice(0, 8)).toEqual([24, 28, 32, 34, 36, 38, 40, 44]);
    expect(r[r.length - 1].plate.phrase).toBe(5);
    // (nothing is planned to end it: phrases all the way)
    expect(run(barsAt(2), span(24, Infinity), "loud").at(-1)!.plate.phrase).toBe(5);
    // the picture comes back just before the planned end: it does not turn over a moment later
    const back = run(barsAt(2), span(24, 40, 39.5, Infinity), "loud");
    expect(back[1].t - back[0].t).toBeGreaterThanOrEqual(BREATH);
  });
  it("a section that is played a little slower or faster than the song still ends on its turn, and spells its title", () => {
    for (const [bars, tempos] of [[16, [112, 114, 116, 118, 120, 123, 126]], [24, [117, 120, 122]], [12, [114, 120, 125]], [8, [112, 120, 126]]] as const)
      for (const bpm of tempos) {
        // the song's bars last two seconds; this section's own a little more, or less
        const own = 240 / bpm;
        const starts: number[] = [];
        for (let i = -1; i < 12; i++) starts.push(i * 2);
        for (let i = 0; i < bars; i++) starts.push(24 + i * own);
        const end = 24 + bars * own;
        for (let i = 0; i < 12; i++) starts.push(end + i * 2);
        const r = run({ starts, length: 2 }, span(24, end), "loud", 4);
        expect(r.at(-1)!.plate.turn, `${bars} ${bpm}`).toBe(true);
        expect(r.slice(-4).map((x) => x.plate.letter), `${bars} ${bpm}`).toEqual([0, 1, 2, 3]);
      }
  });
  it("wherever a section ends between two bar lines, its last plate is the turn, and is seen", () => {
    for (const pace of ["loud", "rise"] as const)
      for (const bar of [1.6, 2, 2.6, 3.4])
        for (let end = 24 + 4 * bar; end < 24 + 18 * bar; end += 0.13 * bar) {
          const r = run(barsAt(bar), span(24, end), pace, 0, 0.05);
          const last = r.at(-1)!;
          expect(last.plate.turn, `${pace} ${bar} ${end.toFixed(2)}`).toBe(true);
          expect(end - last.t, `${pace} ${bar} ${end.toFixed(2)}`).toBeGreaterThanOrEqual(BREATH - 0.05);
        }
  });
  it("without bars, or a place to count from, it is the first plate", () => {
    expect(plateAt(null, span(0, 40), "loud", 20)).toBe(HOME);
    expect(plateAt({ starts: [0], length: 0 }, span(0, 40), "loud", 20)).toBe(HOME);
    expect(plateAt(barsAt(2), span(-Infinity, 40), "loud", 20)).toBe(HOME);
  });
});

describe("a title that is spelt", () => {
  const letters = (r: ReturnType<typeof run>) => r.map((x) => x.plate.letter);
  const bars = barsAt(2);
  it("stands on the last plates of a section that is not quiet, in order, its last character on the last", () => {
    expect(letters(run(bars, span(24, 40), "loud", 4))).toEqual([-1, -1, 0, 1, 2, 3]);
    expect(letters(run(bars, span(24, 40), "loud", 3))).toEqual([-1, -1, -1, 0, 1, 2]);
    expect(letters(run(bars, span(24, 40), "loud", 2))).toEqual([-1, -1, 0, 1, 0, 1]);
    expect(letters(run(bars, span(24, 40), "rise", 3))).toEqual([-1, 0, 1, 2]);
    // (four characters fill a last phrase of four plates, where the wall has been home before it)
    expect(letters(run(bars, span(0, 26), "loud", 4)).slice(-4)).toEqual([0, 1, 2, 3]);
    expect(letters(run(bars, span(0, 24), "loud", 4)).slice(-4)).toEqual([0, 1, 2, 3]);
    // (only at the section's end)
    expect(letters(run(bars, span(0, 32), "loud", 3)).slice(0, 6).every((l) => l < 0)).toBe(true);
    expect(letters(run(bars, span(24, 40), "calm", 3)).every((l) => l < 0)).toBe(true);
  });
  it("is not begun where a part of it would be missed: 無人海岸 without its 無 is a sea of people", () => {
    // four characters need four plates after the first
    expect(letters(run(bars, span(24, 32), "loud", 4)).every((l) => l < 0)).toBe(true);
    expect(letters(run(bars, span(24, 32), "loud", 2))).toEqual([-1, 0, 1]);
    // the picture comes back in the middle of it…
    expect(letters(run(bars, span(24, 40, 34.5), "loud", 4)).every((l) => l < 0)).toBe(true);
    // …and leaves before its end
    expect(letters(run(bars, span(24, 40, 24, 38), "loud", 4)).every((l) => l < 0)).toBe(true);
    // back just in time for its first
    expect(letters(run(bars, span(24, 40, 32.5), "loud", 4))).toEqual([0, 1, 2, 3]);
  });
});

describe("the giant character's dress", () => {
  const dressed = (pace: Pace, bars: number, letters = 0, home = 0) => run(barsAt(2), span(0, bars * 2), pace, letters).map((x) => ({ ...giantDress(x.plate, home, pace), plate: x.plate }));
  it("begins wide and in the song's own inks; wide and near take turns; the last plate of a phrase is the one in other inks", () => {
    for (const home of [0, 1, 2]) {
      const d = dressed("loud", 16, 0, home);
      for (const x of d) {
        if (x.plate.step === 0) expect([WIDE.includes(x.crop), x.inks]).toEqual([true, "own"]);
        expect(x.inks === "other").toBe(x.plate.turn);
        expect(NEAR.includes(x.crop)).toBe(x.plate.step % 2 === 1);
      }
      expect(d.filter((x) => x.inks === "other")).toHaveLength(2);
    }
  });
  it("sixteen bars hold no plate twice, in any pace", () => {
    for (const pace of ["loud", "rise", "calm"] as const)
      for (const home of [0, 1, 2]) {
        const d = dressed(pace, 16, 0, home).map((x) => `${x.crop.join()}|${x.inks}`);
        expect(new Set(d).size, `${pace} ${home} ${d.join(" ")}`).toBe(d.length);
      }
  });
  it("a quiet section keeps to its inks, and still shows no plate twice in twenty-four bars", () => {
    const d = dressed("calm", 24);
    expect(d.every((x) => x.inks === "own")).toBe(true);
    expect(new Set(d.map((x) => x.crop.join())).size).toBe(d.length);
  });
  it("a character of the title stands whole, in one place, on the song's own ground", () => {
    const d = dressed("loud", 8, 4).filter((x) => x.plate.letter >= 0);
    expect(d).toHaveLength(4);
    expect(d.every((x) => x.crop === WHOLE)).toBe(true);
    expect(d.map((x) => x.inks)).toEqual(["own", "own", "own", "other"]);
  });
});
