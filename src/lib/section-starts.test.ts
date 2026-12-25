// Where a section begins: on the bar it belongs to, and with every line it had.

import { describe, expect, it } from "vitest";
import { onBars, planOnBars } from "./section-starts";
import { sectionIndexForLine } from "./timeline";
import type { AudioAnalysis, DesignPlan, LyricLine } from "./types";

const RATE = 20;
/** A song at 120 beats a minute, a bar two seconds long and the first of them at 0: a kick with a crash on every one. */
function song(seconds = 48, over: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const n = seconds * RATE;
  const onset = new Array<number>(n).fill(0.02);
  const bass = new Array<number>(n).fill(0.1);
  const brightness = new Array<number>(n).fill(0.3);
  const beats = Array.from({ length: seconds * 2 }, (_, i) => i * 0.5);
  beats.forEach((t, i) => {
    const j = Math.round(t * RATE);
    onset[j] = 0.9;
    for (let k = 0; k < 3 && j + k < n; k++) {
      if (i % 2 === 0) bass[j + k] = 0.8 - 0.2 * k;
      if (i % 2 || i % 4 === 0) brightness[j + k] = 0.85 - 0.15 * k;
    }
  });
  return { duration: seconds, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: RATE, energy: onset.map(() => 0.5), onset, bass, brightness, peaks: [], sections: [], ...over };
}
/** Sections that begin at these times (s), the last one up to the end of the song. */
const spans = (...starts: number[]) => starts.map((start, i) => ({ id: `s${i}`, start, end: starts[i + 1] ?? 48 }));
const starts = (all: readonly { start: number }[]) => all.map((s) => s.start);
const line = (id: string, start: number, end: number): LyricLine => ({ id, text: "一句歌詞", start, end });

describe("onBars", () => {
  it("a section that was marked where the singer comes in begins on the bar before, and a pickup before it", () => {
    const had = spans(0, 8.6, 16.3, 31.4);
    const now = onBars(had, song(), [line("a", 8.6, 11), line("b", 16.3, 19)], 48);
    expect(starts(now)).toEqual([0, 8, 16, 32]);
    // without a gap, in the same order, as long as the song, and the rest of each as it was
    now.forEach((s, i) => expect(s).toEqual({ id: `s${i}`, start: starts(now)[i], end: starts(now)[i + 1] ?? 48 }));
    // (what it was given is not written to)
    expect(starts(had)).toEqual([0, 8.6, 16.3, 31.4]);
  });
  it("asked again it moves nothing, and what is on its bar is left alone to the millisecond", () => {
    const a = song();
    const once = onBars(spans(0, 8.6, 16.3, 31.4), a, [], 48);
    expect(onBars(once, a, [], 48)).toBe(once);
    const near = spans(0, 7.98, 16.02, 32);
    expect(onBars(near, a, [], 48)).toBe(near);
  });
  it("in the middle of a bar it begins on the nearest beat", () => {
    expect(starts(onBars(spans(0, 9.1, 24), song(), [], 48))).toEqual([0, 9, 24]);
  });
  it("no line changes sides: the section begins on the beat before that line, or stays", () => {
    const a = song();
    // (a short line of the verse is sung just behind the bar line: the chorus cannot begin before it)
    const lines = [line("verse", 7.9, 8.3), line("chorus", 8.7, 12)];
    const had = spans(0, 8.6, 24);
    const now = onBars(had, a, lines, 48);
    expect(starts(now)).toEqual([0, 8.5, 24]);
    const plan = (s: readonly { start: number; end: number }[]) => ({ sections: s }) as unknown as DesignPlan;
    for (let i = 0; i < lines.length; i++) expect(sectionIndexForLine(plan(now), lines, i, 48)).toBe(sectionIndexForLine(plan(had), lines, i, 48));
    // (…and where one is sung on either side of that beat as well, it stays where it was)
    expect(onBars(had, a, [line("verse", 7.9, 8.3), line("still the verse", 8.3, 8.82), line("chorus", 9, 12)], 48)).toBe(had);
  });
  it("a section never gets shorter than two and a half seconds, or than it was", () => {
    // (the bar line at 8 would leave 1.9 s of the one before)
    expect(starts(onBars(spans(0, 6.1, 8.7, 24), song(), [], 48))).toEqual([0, 6, 8.5, 24]);
    const short = spans(0, 46.3);
    expect(starts(onBars(short, song(), [], 48))).toEqual([0, 46]);
  });
  it("with no beats to go by it stays as it is", () => {
    const had = spans(0, 8.6, 16.3);
    expect(onBars(had, null, [], 48)).toBe(had);
    expect(onBars(had, song(48, { bpmConfidence: 0.3 }), [], 48)).toBe(had);
    expect(onBars(had, song(48, { beats: [0, 0.5, 1] }), [], 48)).toBe(had);
    expect(onBars(had, song(48, { beats: undefined as unknown as number[] }), [], 48)).toBe(had);
    const one = spans(0);
    expect(onBars(one, song(), [], 48)).toBe(one);
  });
});

describe("planOnBars", () => {
  const plan = (sections: unknown) => ({ title: "t", sections }) as unknown as DesignPlan;
  it("a saved design keeps everything but the times, and is the very same one when they are right", () => {
    const p = plan(spans(0, 8.6, 24));
    const now = planOnBars(p, song(), [], 48);
    expect(starts(now.sections)).toEqual([0, 8, 24]);
    expect(now).toEqual({ ...p, sections: now.sections });
    expect(planOnBars(now, song(), [], 48)).toBe(now);
  });
  it("a file somebody has written into is left as it is", () => {
    for (const sections of [undefined, [], spans(0), spans(0, 24, 8.6), [{ start: 0 }, { start: 8.6, end: 24 }], [{ start: "0", end: 8 }, null]]) {
      const p = plan(sections);
      expect(planOnBars(p, song(), [], 48)).toBe(p);
    }
  });
});
