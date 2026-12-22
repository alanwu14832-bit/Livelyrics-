// 音樂祭看板: the picture under the words, frame by frame over whole songs.

import { describe, expect, it } from "vitest";
import { AUDIT_SONGS, auditLyrics } from "../server/designer/testing/audit-songs";
import { createDemoAnalysis, createDemoPlan, createDemoProject, DEMO_DURATION } from "../stage/demo";
import type { RGB } from "../stage/color";
import { LIBRARY_IDS } from "../stage/sculpture/library";
import { beatPhaseAt, lineIndexAt, sectionIndexAt } from "../timeline";
import { DEFAULT_OUTPUT } from "../output";
import { stageRoom } from "../stage/sculpture/pose";
import type { LyricLine, LyricSafeArea, Project } from "../types";
import { posterFrame, PRINT_FPS, printedModel, WIPE_SECONDS, type PosterDraw, posterRoom, splitOf } from "./frame";
import { INK_SET_IDS } from "./inks";
import { POSTER_STYLES, type Poster } from "./spec";
import { posterProject, posterViewOf } from "./view";

const PLAN = createDemoPlan();
const BEATS = createDemoAnalysis();
const T = DEMO_DURATION;

function shown(lines: LyricLine[], poster: Partial<Poster>, lyricSafe?: LyricSafeArea): Project {
  const p = createDemoProject();
  return posterProject({ ...p, ...(lyricSafe ? { output: { ...DEFAULT_OUTPUT, lyricSafe } } : {}), lyrics: { source: "user", synced: true, lines }, plan: { ...PLAN, poster: { on: true, style: "print", inks: "ember", subject: LIBRARY_IDS[0], glyph: "", vary: 0, ...poster } } });
}
/** One frame as the stage asks for it (the words are there while their line is). */
function frameAt(p: Project, t: number, over: { words?: number; master?: number } = {}): PosterDraw | null {
  const plan = p.plan!;
  const line = lineIndexAt(p.lyrics, t, T);
  const beatIndex = Math.max(0, BEATS.beats.findLastIndex((b) => b <= t));
  return posterFrame({ view: posterViewOf(plan)!, plan, sectionIndex: sectionIndexAt(plan, t), lineIndex: line, t, beat: beatPhaseAt(BEATS, t), beatIndex, master: over.master ?? 1, words: over.words ?? (line == null ? 0 : 1) });
}
const lum = (c: RGB) => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const same = (a: RGB, b: RGB) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

describe("posterFrame", () => {
  it("over whole songs in every style: always a frame, its numbers in range, its clock in twelfths of a second", { timeout: 60_000 }, () => {
    for (const style of POSTER_STYLES)
      for (const s of AUDIT_SONGS) {
        const p = shown(auditLyrics(s).lines, { style });
        for (let k = 0; k <= T * 10; k++) {
          const t = k / 10;
          const f = frameAt(p, t)!;
          const at = `${style} ${s.key} ${t}`;
          if (!f) throw new Error(`no frame: ${at}`);
          const numbers = [...f.ground, ...f.from, ...f.ink, ...f.light, ...f.dark, ...f.accent, ...f.shape, ...f.vary, f.wipe, f.coarse, f.open, f.songProgress, f.beat];
          // (one check a frame: half a million expects would take a minute)
          if (!numbers.every((x) => x >= 0 && x <= 1)) throw new Error(`out of range: ${at} ${JSON.stringify(f)}`);
          const ticks = f.time * PRINT_FPS;
          if (Math.abs(ticks - Math.round(ticks)) > 1e-6 || f.time > t + 1e-9 || t - f.time > 1 / PRINT_FPS + 1e-9) throw new Error(`the clock: ${at} ${f.time}`);
          if (f.pitch < 1 / 78 - 1e-9 || f.pitch > 1 / 26 + 1e-9 || !Number.isInteger(f.crop) || f.crop < 0 || f.crop > 5) throw new Error(`pitch or crop: ${at}`);
          if (f.words !== (lineIndexAt(p.lyrics, t, T) != null)) throw new Error(`words: ${at}`);
        }
      }
  });

  it("a section comes over the one before in a third of a second, once, and never under words", () => {
    const p = shown([], { style: "print" });
    const start = PLAN.sections[2].start;
    let before = 0;
    for (let ms = 0; ms < 320; ms += 10) {
      const f = frameAt(p, start + ms / 1000)!;
      expect(f.wipe).toBeGreaterThanOrEqual(before);
      expect(f.wipe).toBeCloseTo(ms / 1000 / WIPE_SECONDS, 6);
      expect(same(f.from, frameAt(p, start - 0.05)!.ground)).toBe(true);
      expect(same(f.from, f.ground)).toBe(false);
      before = f.wipe;
    }
    for (const t of [start + WIPE_SECONDS, start + 1, 0, 0.1]) expect(frameAt(p, t)!.wipe).toBe(1);
    // the same ground on both sides: nothing to cover (verse → chorus differ, two calm sections do not)
    const calm = { ...p, plan: { ...PLAN, poster: { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 }, sections: PLAN.sections.map((s) => ({ ...s, kind: "verse" as const })) } } as Project;
    expect(frameAt(posterProject(calm), start + 0.1)!.wipe).toBe(1);
    // words that enter with the section: a plain cut
    const sung = shown([{ id: "l0", text: "讓光進來", start, end: start + 3 }], { style: "print" });
    for (const dt of [0, 0.1, 0.2]) expect(frameAt(sung, start + dt)!.wipe).toBe(1);
  });

  it("a picture that words cross is a tint they read on: 4.5 : 1 with the ink, in every style and ink set", { timeout: 60_000 }, () => {
    let crossed = 0;
    for (const style of POSTER_STYLES)
      for (const inks of INK_SET_IDS)
        for (const s of AUDIT_SONGS) {
          const lines = auditLyrics(s).lines;
          const p = shown(lines, { style, inks });
          for (const l of lines) {
            const f = frameAt(p, l.start! + 0.5)!;
            expect(ratio(f.ink, f.ground), `${style} ${inks} ${l.text}`).toBeGreaterThanOrEqual(4.5);
            if (!f.words || f.side !== 0) continue;
            crossed++;
            for (const part of ["light", "dark"] as const) expect(ratio(f.ink, f[part]), `${style} ${inks} ${l.text} ${part}`).toBeGreaterThanOrEqual(4.5);
            // no plain shape under them, and the picture can still be seen
            expect(f.shapeKind).toBe(0);
            expect(same(f.light, f.dark), `${style} ${inks} ${l.text}`).toBe(false);
          }
        }
    expect(crossed).toBeGreaterThan(1000);
  });

  it("words on one side leave the other to the picture; alone it takes the middle and its dots grow", () => {
    const p = shown(auditLyrics(AUDIT_SONGS.find((s) => s.key === "ballad")!).lines, { style: "print" });
    const sides = new Set<number>();
    for (let t = 0; t < T; t += 0.5) {
      const f = frameAt(p, t)!;
      if (f.words) sides.add(f.side);
      // beside each other on a wide wall, over each other on a tall one: the picture's room and the words' never meet
      for (const aspect of [32 / 9, 16 / 9, 4 / 3, 9 / 16]) {
        const { words, free } = posterRoom(f.side, aspect, f.split);
        for (const r of [words, free]) {
          expect(r[0]).toBeLessThan(r[2]);
          expect(r[1]).toBeLessThan(r[3]);
        }
        if (f.side === 0) expect(free).toEqual([0, 0, 1, 1]);
        else expect(Math.min(words[2], free[2]) <= Math.max(words[0], free[0]) + 0.001 || Math.min(words[3], free[3]) <= Math.max(words[1], free[1]) + 0.001).toBe(true);
      }
    }
    expect(sides.has(-1) || sides.has(1)).toBe(true);
    const alone = frameAt(shown([], { style: "print" }), 43)!;
    expect(alone.side).toBe(0);
    expect(alone.coarse).toBe(1);
    expect(alone.pitch).toBeCloseTo(1 / 26, 6);
  });

  it("a wall whose one side is hidden: the halves meet in the middle of what is seen, and the model stays beside the words", () => {
    for (const [left, right] of [[0.05, 0.05], [0.02, 0.3], [0.3, 0.02], [0.3, 0.3], [0, 0.3]])
      for (const [top, bottom] of [[0.05, 0.05], [0, 0.3], [0.3, 0], [0.3, 0.3]]) {
        const split = splitOf({ top, right, bottom, left });
        expect(split[0]).toBeCloseTo(left + (1 - left - right) / 2, 6);
        expect(split[1]).toBeGreaterThan(0.3);
        expect(split[1]).toBeLessThan(0.75);
        for (const aspect of [32 / 9, 16 / 9, 4 / 3])
          for (const side of [-1, 1]) {
            const { words, free } = posterRoom(side, aspect, split);
            const room = stageRoom(words, aspect);
            expect(room.side, `${left} ${right} ${side}`).toBe(-side);
            expect(room.x0).toBeGreaterThanOrEqual(free[0] - 0.001);
            expect(room.x1).toBeLessThanOrEqual(free[2] + 0.001);
          }
      }
    // the song's own margins reach the frame
    const p = shown(auditLyrics(AUDIT_SONGS[0]).lines, { style: "print" }, { top: 0.05, right: 0.3, bottom: 0.05, left: 0.02 });
    expect(frameAt(p, 20)!.split[0]).toBeCloseTo(0.36, 6);
    expect(frameAt(shown(auditLyrics(AUDIT_SONGS[0]).lines, { style: "print" }), 20)!.split[0]).toBeCloseTo(0.5, 6);
  });

  it("behind one character as tall as the wall there is no disc and no box", () => {
    const kinds = new Set<number>();
    for (let vary = 0; vary < 12; vary++) {
      const p = shown([], { style: "print", subject: "none", glyph: "岸", vary });
      for (let t = 1; t < T; t += 3) kinds.add(frameAt(p, t)!.shapeKind);
    }
    expect([...kinds].filter((k) => k % 2 === 1)).toEqual([]);
    expect(kinds.size).toBeGreaterThan(1);
  });

  it("the same moment gives the same frame, whatever was drawn before (live and in the export)", () => {
    const lines = auditLyrics(AUDIT_SONGS.find((s) => s.key === "punk")!).lines;
    for (const t of [0, 10.1, 24.2, 43.7, 61.3, 72.9]) {
      const a = frameAt(shown(lines, { style: "collage", inks: "moss" }), t);
      const p = shown(lines, { style: "collage", inks: "moss" });
      for (const other of [70, 3, 30]) frameAt(p, other);
      expect(frameAt(p, t)).toEqual(a);
    }
  });

  it("the picture holds still within a sheet and between two twelfths of a second", () => {
    const p = shown([{ id: "l0", text: "把燈調暗", start: 10, end: 18 }], { style: "print" });
    const a = frameAt(p, 10.01)!;
    for (let t = 10.01; t < 18; t += 0.37) {
      const f = frameAt(p, t)!;
      expect(f.subject).toBe(a.subject);
      expect(f.vary).toEqual(a.vary);
    }
    expect(frameAt(p, 12.001)!.time).toBe(frameAt(p, 12.08)!.time);
    expect(frameAt(p, 12.001)!.time).not.toBe(frameAt(p, 12.09)!.time);
  });

  it("the printed model is the song's own, larger and turned, the one it was made from untouched", () => {
    const view = posterViewOf(shown([], {}).plan)!;
    const own = view.subject!;
    const before = JSON.stringify(own);
    const a = printedModel(own, 3, -1);
    expect(a).not.toBe(own);
    expect(a.size).toBeGreaterThan(own.size);
    expect(a.floor).toBe("none");
    expect(a.camera.yaw).not.toBe(printedModel(own, 4, -1).camera.yaw);
    expect(printedModel(own, 3, -1)).toBe(a);
    for (let turn = 0; turn < 200; turn++) printedModel(own, turn, 0);
    expect(printedModel(own, 3, -1)).toEqual(a);
    expect(JSON.stringify(own)).toBe(before);
  });

  it("the operator's master is passed on, and faded words leave the sheet to the picture", () => {
    const p = shown([{ id: "l0", text: "把燈調暗", start: 10, end: 18 }], {});
    expect(frameAt(p, 12, { master: 0.4 })!.master).toBe(0.4);
    expect(frameAt(p, 12, { words: 0 })!.words).toBe(false);
    expect(frameAt(p, 12, { words: 1 })!.words).toBe(true);
  });
});
