// 歌詞偏移: the words move, the music does not, and every line stays in the section it was designed for.

import { describe, expect, it } from "vitest";
import { barsOf } from "./audio/bars";
import { movedBy, OFFSET_LIMIT } from "./shift";
import { lineIndexAt, sectionIndexForLine } from "./timeline";
import type { AudioAnalysis, CueNote, LyricLine, Project } from "./types";

const RATE = 20;
const LONG = 60;
/** A minute at 120 beats a minute: a bar every two seconds, a kick with a crash on its first beat. */
function song(over: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const n = LONG * RATE;
  const onset = new Array<number>(n).fill(0.02);
  const bass = new Array<number>(n).fill(0.1);
  const brightness = new Array<number>(n).fill(0.3);
  const beats = Array.from({ length: LONG * 2 }, (_, i) => i * 0.5);
  beats.forEach((t, i) => {
    const j = Math.round(t * RATE);
    onset[j] = 0.9;
    for (let k = 0; k < 3 && j + k < n; k++) {
      if (i % 2 === 0) bass[j + k] = 0.8 - 0.2 * k;
      if (i % 2 || i % 4 === 0) brightness[j + k] = 0.85 - 0.15 * k;
    }
  });
  return { duration: LONG, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: RATE, energy: onset.map(() => 0.5), onset, bass, brightness, peaks: [], sections: [], ...over };
}
const sections = (...starts: number[]) => starts.map((start, i) => ({ id: `s${i}`, kind: "verse", start, end: starts[i + 1] ?? LONG }));
const LINES: LyricLine[] = [
  { id: "a", text: "第一句", start: 4, end: 7, words: [{ text: "第一", start: 4, end: 5 }, { text: "句", start: 5, end: 7 }] },
  { id: "b", text: "第二句", start: 8.4, end: 11 },
  { id: "c", text: "副歌來了", start: 15.7, end: 19 },
  { id: "d", text: "沒有時間", start: null, end: null },
  { id: "e", text: "橋段", start: 24.2, end: 27 },
  { id: "f", text: "尾聲", start: 40.1, end: null },
];
function project(over: { analysis?: AudioAnalysis | null; sections?: ReturnType<typeof sections>; lines?: LyricLine[]; cues?: CueNote[] } = {}): Project {
  return {
    id: "p1",
    meta: { title: "t", artist: "a", duration: LONG },
    analysis: over.analysis === undefined ? song() : over.analysis,
    lyrics: { source: "lrc", synced: true, lines: over.lines ?? LINES },
    plan: { sections: over.sections ?? sections(0, 8, 16, 24, 40), cues: over.cues ?? [], palette: { bg: "#000" } },
    assets: [],
  } as unknown as Project;
}
const startsOf = (p: Project) => p.plan!.sections.map((s) => s.start);

describe("movedBy", () => {
  it("without an offset it is the very same project", () => {
    const p = project();
    for (const none of [0, Number.NaN, Number.POSITIVE_INFINITY]) expect(movedBy(p, none)).toBe(p);
    expect(movedBy(null, 1)).toBeNull();
  });

  it("every line and every word comes that much earlier, and what has no time gets none", () => {
    const p = project();
    const now = movedBy(p, 0.5);
    expect(now.lyrics.lines.map((l) => l.start)).toEqual([3.5, 7.9, 15.2, null, 23.7, 39.6]);
    expect(now.lyrics.lines.map((l) => l.end)).toEqual([6.5, 10.5, 18.5, null, 26.5, null]);
    expect(now.lyrics.lines[0].words).toEqual([{ text: "第一", start: 3.5, end: 4.5 }, { text: "句", start: 4.5, end: 6.5 }]);
    // (the song itself, and the file, are as they were)
    expect(now.analysis).toBe(p.analysis);
    expect(now.meta).toBe(p.meta);
    expect(p.lyrics.lines).toBe(LINES);
    expect(LINES[0].start).toBe(4);
    // a line is on the wall exactly when it was with the offset added to the clock
    for (const by of [0.5, -0.8, 3, -7]) {
      const moved = movedBy(p, by);
      for (let t = 0.05; t < LONG; t += 0.1) expect(lineIndexAt(moved.lyrics, t, LONG)).toBe(lineIndexAt(p.lyrics, t + by, LONG));
    }
  });

  it("asked again it answers with the same object, and with the bars that were counted already", () => {
    const p = project();
    const now = movedBy(p, 0.3);
    expect(movedBy(p, 0.3)).toBe(now);
    expect(movedBy(p, 0.35)).not.toBe(now);
    // words that are a little early move no section: the very same list, so the same count of bars
    expect(now.plan!.sections).toBe(p.plan!.sections);
    expect(barsOf(now.analysis, now.plan!.sections)).toBe(barsOf(p.analysis, p.plan!.sections));
  });

  it("a small offset leaves the sections where the music changes, with or without a beat to count", () => {
    for (const analysis of [song(), song({ bpmConfidence: 0.2 }), null])
      for (const by of [0.25, -0.25, 0.6, -0.6]) expect(startsOf(movedBy(project({ analysis }), by))).toEqual([0, 8, 16, 24, 40]);
  });

  it("a large one takes them along, onto the bar they then belong to", () => {
    // (a file that was timed to a recording with a longer intro)
    expect(startsOf(movedBy(project(), 2.2))).toEqual([0, 6, 14, 22, 38]);
    expect(startsOf(movedBy(project(), -3.9))).toEqual([0, 12, 20, 28, 44]);
    const now = movedBy(project(), 2.2).plan!.sections;
    now.forEach((s, i) => expect(s).toEqual({ id: `s${i}`, kind: "verse", start: startsOf(movedBy(project(), 2.2))[i], end: now[i + 1]?.start ?? LONG }));
    // nobody can say where the bars are: exactly as far as the words
    expect(startsOf(movedBy(project({ analysis: null }), 2.5))).toEqual([0, 5.5, 13.5, 21.5, 37.5]);
  });

  it("every line keeps its section, whatever the offset", () => {
    const wishes = [0.05, 0.3, 0.45, 0.6, 0.61, 0.9, 1.4, 2, 2.7, 3.3, 5, 7.5, 10];
    const plans = [sections(0, 8, 16, 24, 40), sections(0, 8.5, 15.5, 24, 40), sections(0, 3.9, 9, 11.2, 24, 38, 44), sections(2, 16)];
    for (const analysis of [song(), null])
      for (const had of plans)
        for (const by of [...wishes, ...wishes.map((w) => -w)]) {
          const p = project({ analysis, sections: had });
          const now = movedBy(p, by);
          const list = now.plan!.sections;
          list.forEach((s, i) => {
            expect(s.end).toBeGreaterThanOrEqual(s.start);
            if (i > 0) expect(s.start).toBe(list[i - 1].end);
            expect(s.start).toBeGreaterThanOrEqual(had[0].start);
          });
          expect(list[0].start).toBe(had[0].start);
          LINES.forEach((line, i) => {
            // (a line that is now sung before the song begins, or after it is over, is nobody's)
            const at = line.start == null ? null : line.start - by;
            if (at == null || at < had[0].start || at > LONG - 3) return;
            expect(`${by} ${line.id}: ${sectionIndexForLine(now.plan, now.lyrics.lines, i, LONG)}`).toBe(`${by} ${line.id}: ${sectionIndexForLine(p.plan, p.lyrics.lines, i, LONG)}`);
          });
        }
  });

  it("sections that are over before the song begins, or that it ends before, are out of the way", () => {
    const early = movedBy(project({ sections: sections(0, 3, 7, 30) }), 10).plan!.sections;
    expect(early.map((s) => [s.start, s.end])).toEqual([[0, 0], [0, 0], [0, 20], [20, LONG]]);
    const late = movedBy(project({ sections: sections(0, 30, 53, 56) }), -9).plan!.sections;
    expect(late[2].start).toBe(LONG);
    expect(late[3]).toMatchObject({ start: LONG, end: LONG });
  });

  it("a note for the operator goes with its section, any other with the words", () => {
    const cue = (time: number): CueNote => ({ time, text: "x", kind: "scene" }) as unknown as CueNote;
    const cues = [cue(3.5), cue(16), cue(23.8), cue(30)];
    expect(movedBy(project({ cues }), 0.4).plan!.cues.map((c) => c.time)).toEqual([3.1, 16, 23.8, 29.6]);
    const far = movedBy(project({ cues }), 2.2).plan!.cues.map((c) => c.time);
    [1.3, 14, 21.8, 27.8].forEach((t, i) => expect(far[i]).toBeCloseTo(t, 9));
  });

  it("no more than the console can ask for, and nothing it has to have", () => {
    expect(movedBy(project(), 99).lyrics.lines[4].start).toBeCloseTo(24.2 - OFFSET_LIMIT, 9);
    const bare = { id: "p2", meta: {}, analysis: null, lyrics: { lines: [] }, plan: null } as unknown as Project;
    expect(movedBy(bare, 1)).toMatchObject({ id: "p2", plan: null, lyrics: { lines: [] } });
    const odd = { id: "p3", analysis: null, plan: {} } as unknown as Project;
    expect(() => movedBy(odd, -1)).not.toThrow();
  });
});
