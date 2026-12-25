// 電影感 (round 46): the words light up as they are sung.
import { describe, expect, it } from "vitest";
import type { LyricLine } from "@/lib/types";
import { AHEAD, AHEAD_SOFT, aheadOf, LEAD, RISE, lightAt, lightsKey, lightsOf, litByVoice } from "./sung";
import { LEVELS } from "../stage/groove";
import { prepareLine } from "../stage/lyrics/model";

const line = (text: string, start: number | null, end: number | null = null, words?: LyricLine["words"]): LyricLine => ({ id: `l${start}`, text, start, end, words }) as LyricLine;
/** the text of each unit of a line, as the lights count them */
const units = (l: LyricLine) => prepareLine([l], 0, { maxChars: 16, maxLines: 2, songDuration: 60, emphasis: [] })!.units.map((u) => u.text);
/** half a second a beat, the first one at 0.2 s */
const beat = (t: number) => 0.2 + Math.floor((t - 0.2) / 0.5 + 1e-6) * 0.5;

describe("a line whose words have no times of their own", () => {
  const l = line("我們的歌會找到方向", 10.2, 14.2);
  const at = lightsOf([l], 0, { duration: 60, beat })!;

  it("comes up in the order it is read, a word at a time, each on a beat", () => {
    expect(at).toHaveLength(9);
    expect(at[0]).toBe(0);
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeGreaterThanOrEqual(at[i - 1]);
    // the characters of a word together
    const text = units(l);
    const of = (w: string) => [...w].map((_, k) => at[text.join("").indexOf(w) + k]);
    for (const w of ["我們", "方向"]) expect(new Set(of(w)).size, w).toBe(1);
    // several of them, and every one on the grid
    expect(new Set(at).size).toBeGreaterThanOrEqual(4);
    for (const t of at) expect(((10.2 + t - 0.2) / 0.5) % 1).toBeCloseTo(0, 5);
  });

  it("is up well before the line has been sung, never late", () => {
    const p = prepareLine([l], 0, { maxChars: 16, maxLines: 2, songDuration: 60, emphasis: [] })!;
    p.units.forEach((u, i) => expect(at[i]).toBeLessThanOrEqual(u.t0 * 0.75 + 1e-6));
  });

  it("keeps an even pace without a grid", () => {
    const even = lightsOf([l], 0, { duration: 60 })!;
    const p = prepareLine([l], 0, { maxChars: 16, maxLines: 2, songDuration: 60, emphasis: [] })!;
    expect(even[0]).toBe(0);
    expect(even[8]).toBeCloseTo(p.units[7].t0 * 0.6, 5);
  });

  it("gives a mark to the word it stands by: a closing one to the word before, an opening one to the word after", () => {
    const q = line("他說：「不要走」 我就留下", 0.2, 6.2);
    const text = units(q);
    const lit = lightsOf([q], 0, { duration: 60, beat })!;
    const i = text.indexOf("「");
    expect(lit[i]).toBe(lit[i + 1]);
    expect(lit[text.indexOf("：")]).toBe(lit[text.indexOf("：") - 1]);
    expect(lit[text.indexOf("」")]).toBe(lit[text.indexOf("」") - 1]);
  });

  it("does not stretch a few words over the silence after them: they are up at the pace they are spoken", () => {
    // the last line before a long instrumental, at several tempi
    const l = line("再見了我的愛", 17);
    for (const bpm of [72, 100, 128]) {
      const period = 60 / bpm;
      const at = lightsOf([l, line("我們再見", 45)], 0, { duration: 60, beat: (t) => Math.floor(t / period + 1e-6) * period })!;
      expect(Math.max(...at), `${bpm}`).toBeLessThan(1.5);
      expect(Math.max(...at), `${bpm}`).toBeGreaterThan(0.6);
    }
    // the same words with little time are not held back by that
    const quick = lightsOf([line("再見了我的愛", 17, 18.2)], 0, { duration: 60 })!;
    expect(Math.max(...quick)).toBeLessThan(0.8);
  });

  it("is all up before the line goes, however short its time is", () => {
    for (const end of [10.5, 11, 12]) for (const t of lightsOf([line("我們的歌會找到方向", 10.2, end)], 0, { duration: 60, beat })!) expect(10.2 + t).toBeLessThanOrEqual(Math.max(10.2, end - 0.4) + 1e-6);
  });
});

describe("a line that knows when its words are sung", () => {
  const words = [
    { text: "River", start: 20.0, end: 20.6 },
    { text: "stones", start: 21.4, end: 22.0 },
    { text: "sing", start: 23.1, end: 23.9 },
  ];
  const l = line("River stones, sing", 20, 24.5, words);

  it("lights each a moment before it is heard, on no grid", () => {
    const at = lightsOf([l], 0, { duration: 60, beat })!;
    const text = units(l);
    expect(at[0]).toBe(0);
    expect(at[text.indexOf("stones")]).toBeCloseTo(1.4 - LEAD, 5);
    expect(at[text.indexOf(",")]).toBeCloseTo(1.4 - LEAD, 5);
    expect(at[text.indexOf("sing")]).toBeCloseTo(3.1 - LEAD, 5);
  });

  it("does not let a time that is wrong leave a word dark to the end", () => {
    const late = line("River stones, sing", 20, 24.5, [...words.slice(0, 2), { text: "sing", start: 31, end: 32 }]);
    expect(Math.max(...lightsOf([late], 0, { duration: 60 })!)).toBeLessThanOrEqual(4.5 - 0.4 + 1e-6);
  });
});

describe("the light", () => {
  it("a line cued by hand has none: nobody knows where the voice is", () => {
    expect(lightsOf([line("沒有時間的一行", null)], 0, { duration: 60, beat })).toBeNull();
    expect(lightsOf([], 0, { duration: 60 })).toBeNull();
  });

  it("goes from the strength of what is to come to full, once, without a step back", () => {
    for (const ahead of [AHEAD, AHEAD_SOFT]) {
      expect(lightAt(2, 0, ahead)).toBeCloseTo(ahead, 6);
      expect(lightAt(2, 2, ahead)).toBeCloseTo(ahead, 6);
      expect(lightAt(2, 2 + RISE, ahead)).toBe(1);
      let was = 0;
      for (let t = 1.9; t < 2.4; t += 1 / 60) {
        const k = lightAt(2, t, ahead);
        expect(k).toBeGreaterThanOrEqual(was);
        was = k;
      }
    }
  });

  it("asks for a new picture while a word comes up, and for none between two words", () => {
    const at = [0, 1, 1, 2];
    expect(lightsKey(at, 0.5)).toBe(lightsKey(at, 0.9));
    expect(lightsKey(at, 1.05)).not.toBe(lightsKey(at, 1.07));
    expect(lightsKey(at, 1.5)).not.toBe(lightsKey(at, 0.9));
    expect(lightsKey(at, 3)).toBe(lightsKey(at, 9));
    // …and when the words that wait are printed at another strength; once all of them are up nothing waits
    expect(lightsKey(at, 0.5, AHEAD_SOFT)).not.toBe(lightsKey(at, 0.5, AHEAD));
    expect(lightsKey(at, 9, AHEAD_SOFT)).toBe(lightsKey(at, 9, AHEAD));
  });

  it("is not for a line that is written as it is sung, nor for a sheet", () => {
    expect(litByVoice({ enter: "fade" })).toBe(true);
    expect(litByVoice({ enter: "cut" })).toBe(true);
    expect(litByVoice({ enter: "write" })).toBe(false);
    expect(litByVoice({ enter: "cut", poster: {} as never })).toBe(false);
  });
});

describe("aheadOf", () => {
  it("is the setting's own strength at each of its three places and slides between them", () => {
    expect(aheadOf(1)).toBeCloseTo(AHEAD, 9);
    expect(aheadOf(LEVELS.soft)).toBeCloseTo(AHEAD_SOFT, 9);
    expect(aheadOf(0)).toBeCloseTo(1, 9);
    for (let x = 0; x < 1; x += 0.05) {
      expect(aheadOf(x + 0.05)).toBeLessThan(aheadOf(x));
      expect(aheadOf(x) - aheadOf(x + 0.05)).toBeLessThan(0.03);
    }
    for (const x of [-1, 2]) expect(aheadOf(x)).toBeGreaterThanOrEqual(AHEAD - 1e-9);
  });
});
