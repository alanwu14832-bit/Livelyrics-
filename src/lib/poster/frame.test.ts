// 音樂祭看板: the picture under the words, frame by frame over whole songs.

import { describe, expect, it } from "vitest";
import { AUDIT_SONGS, auditLyrics } from "../server/designer/testing/audit-songs";
import { createDemoAnalysis, createDemoPlan, createDemoProject, DEMO_DURATION } from "../stage/demo";
import type { RGB } from "../stage/color";
import { LIBRARY_IDS } from "../stage/sculpture/library";
import { beatAt, beatStarts } from "../stage/media/model";
import { beatPhaseAt, lineIndexAt, sectionIndexAt } from "../timeline";
import { mixUnit } from "../type/rng";
import { DEFAULT_OUTPUT } from "../output";
import { poseSculpture, stageRoom } from "../stage/sculpture/pose";
import type { LyricLine, LyricSafeArea, Project } from "../types";
import { DOT_PITCH, fieldColor, markColor, photoFit, posterFrame, PRINT_FPS, printedModel, slender, WIPE_SECONDS, type PosterDraw, posterRoom, splitOf } from "./frame";
import { apart, INK_SET_IDS, INK_SETS, INK_STATES, inksFor, printsOn } from "./inks";
import { plateAt } from "./state";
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
function frameAt(p: Project, t: number, over: { off?: boolean; master?: number; title?: boolean; clock?: number; held?: boolean; section?: number; crossed?: boolean; muted?: boolean; grid?: boolean } = {}): PosterDraw | null {
  const plan = p.plan!;
  const line = over.off ? null : lineIndexAt(p.lyrics, t, T);
  const beatIndex = Math.max(0, BEATS.beats.findLastIndex((b) => b <= t));
  // (`grid`: on the song's own beat grid, as a stage that plays the track is)
  const grid = over.grid ? { index: beatAt(BEATS, t)!.index, start: beatStarts(BEATS)! } : null;
  return posterFrame({ grid, view: posterViewOf(plan)!, plan, sectionIndex: over.section ?? sectionIndexAt(plan, t), lineIndex: line, t, clock: over.clock, held: over.held, crossed: over.crossed, muted: over.muted, title: over.title, beat: beatPhaseAt(BEATS, t), beatIndex, master: over.master ?? 1 });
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
          const numbers = [...f.ground, ...f.from, ...f.ink, ...f.light, ...f.dark, ...f.accent, ...f.shape, ...f.vary, f.wipe, f.open, f.songProgress, f.beat];
          // (one check a frame: half a million expects would take a minute)
          if (!numbers.every((x) => x >= 0 && x <= 1)) throw new Error(`out of range: ${at} ${JSON.stringify(f)}`);
          const ticks = f.time * PRINT_FPS;
          if (Math.abs(ticks - Math.round(ticks)) > 1e-6 || f.time > t + 1e-9 || t - f.time > 1 / PRINT_FPS + 1e-9) throw new Error(`the clock: ${at} ${f.time}`);
          if (f.pitch !== DOT_PITCH || !Number.isInteger(f.crop) || f.crop < 0 || f.crop > 5) throw new Error(`pitch or crop: ${at}`);
          if (f.alone && f.words) throw new Error(`alone with words: ${at}`);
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
    // after a jump, on a loop's next pass and in a song that stands still it was not played into: nothing to cover
    for (const dt of [0, 0.1, 0.3]) expect(frameAt(p, start + dt, { crossed: false })!.wipe).toBe(1);
    // words that enter with the section: a plain cut
    const sung = shown([{ id: "l0", text: "讓光進來", start, end: start + 3 }], { style: "print" });
    for (const dt of [0, 0.1, 0.2]) expect(frameAt(sung, start + dt)!.wipe).toBe(1);
  });

  it("a section that follows a sheet whose words were still up comes at once: no strips over a wall the words have just left", () => {
    const start = PLAN.sections[2].start;
    // (sung right up to the chorus: its sheet is on the wall until the section changes)
    const sung = shown([{ id: "l0", text: "等待有人把它點燃", start: start - 3, end: start }], { style: "collage" });
    expect(frameAt(sung, start - 0.1)!.words).toBe(true);
    for (let ms = 0; ms < 320; ms += 20) expect(frameAt(sung, start + ms / 1000)!.wipe, String(ms)).toBe(1);
    // …while a wall that showed the section's own picture is still covered strip by strip
    const quiet = shown([{ id: "l0", text: "等待有人把它點燃", start: start - 9, end: start - 6 }], { style: "collage" });
    expect(frameAt(quiet, start - 0.1)!.words).toBe(false);
    expect(frameAt(quiet, start + 0.1)!.wipe).toBeLessThan(1);
  });

  it("words across the wall stand on a flat ground: no picture under them, not even a pale one, nor after they are gone", { timeout: 60_000 }, () => {
    let crossed = 0;
    for (const style of POSTER_STYLES)
      for (const inks of INK_SET_IDS)
        for (const s of AUDIT_SONGS) {
          const lines = auditLyrics(s).lines;
          const p = shown(lines, { style, inks, subject: "umbrella" });
          for (const l of lines) {
            const f = frameAt(p, l.start! + 0.5)!;
            expect(ratio(f.ink, f.ground), `${style} ${inks} ${l.text}`).toBeGreaterThanOrEqual(4.5);
            if (!f.words || f.side !== 0) continue;
            crossed++;
            expect([f.subject, f.still, f.pictured, f.shapeKind, f.glyph], `${style} ${inks} ${l.text}`).toEqual([null, false, false, 0, ""]);
          }
        }
    expect(crossed).toBeGreaterThan(1000);
  });

  it("a picture is printed at full strength, and its dark side is seen: on the ground, on a shape, or inside a line", { timeout: 60_000 }, () => {
    let seen = 0;
    for (const style of POSTER_STYLES)
      for (const inks of INK_SET_IDS)
        for (const s of AUDIT_SONGS.slice(0, 3)) {
          const p = shown(auditLyrics(s).lines, { style, inks, subject: "umbrella" });
          for (let t = 0.5; t < T; t += 2.5) {
            const f = frameAt(p, t)!;
            if (!f.subject || style === "matrix") continue;
            seen++;
            const at = `${style} ${inks} ${t} side ${f.side} shape ${f.shapeKind}`;
            expect(ratio(f.light, f.dark), at).toBeGreaterThanOrEqual(2.5);
            const under = f.shapeKind >= 2 ? f.shape : f.ground;
            expect(ratio(f.dark, under) >= 2.3 || f.rim > 0 || style === "collage", at).toBe(true);
          }
        }
    expect(seen).toBeGreaterThan(1000);
  });

  it("a print's paper is never the colour of the shape it stands on, in any set (a light thing would sink into it)", { timeout: 60_000 }, () => {
    const hex = (c: RGB) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
    let met = 0;
    for (const inks of INK_SET_IDS)
      for (const style of POSTER_STYLES)
        for (const subject of ["umbrella", "guitar"]) {
          const p = shown(auditLyrics(AUDIT_SONGS[0]).lines, { style, inks, subject });
          for (let t = 0; t < T; t += 0.5) {
            const f = frameAt(p, t)!;
            if (!f.subject || (f.shapeKind === 0 && f.copies === 1 && style !== "collage")) continue;
            met++;
            if (apart(hex(f.light), hex(f.shape)) < 0.14) expect.fail(`${inks} ${style} ${subject} ${t}: ${hex(f.light)} on ${hex(f.shape)}`);
          }
        }
    expect(met).toBeGreaterThan(500);
  });

  it("a photograph fills its room or is seen whole in it, never stretched; a logo's second ink leaves both the ground and the first", () => {
    for (const room of [16 / 9, 0.9, 0.4])
      for (const own of [16 / 9, 1, 4.75, 0.5]) {
        // (one step across the picture is as long on the wall as one step up it)
        for (const whole of [0, 0.62, 1]) {
          const [x, y] = photoFit(room, own, whole);
          expect((room / x) * y).toBeCloseTo(own, 6);
          if (!whole) expect(Math.max(x, y)).toBeCloseTo(1, 9);
          else expect(Math.min(x, y)).toBeCloseTo(1 / whole, 9);
        }
      }
    for (const id of INK_SET_IDS)
      for (const s of INK_STATES) {
        const p = INK_SETS[id][s];
        const c = markColor(p);
        expect(apart(c, p.ground), `${id} ${s}`).toBeGreaterThan(0.14);
        expect(apart(c, p.ink), `${id} ${s}`).toBeGreaterThan(0.14);
      }
  });

  it("words on one side leave the other to the picture; alone it has the wall", () => {
    const p = shown(auditLyrics(AUDIT_SONGS.find((s) => s.key === "ballad")!).lines, { style: "print", subject: "umbrella" });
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
    const alone = frameAt(shown([], { style: "print", subject: "umbrella" }), 43)!;
    expect([alone.side, alone.alone, alone.words, alone.copies]).toEqual([0, true, false, 1]);
  });

  it("alone, one thing stands in the middle of the wall, a little larger than it, whatever it is and however it is turned", () => {
    let met = 0;
    for (const subject of LIBRARY_IDS)
      for (const [style, most] of [["print", 1.27], ["matrix", 0.95]] as const) {
        const p = shown([], { style, subject });
        for (const t of [1, 9, 17, 43]) {
          const f = frameAt(p, t)!;
          if (!f.subject || f.copies > 1) continue;
          expect(f.fill, `${subject} ${style}`).not.toBeNull();
          met++;
          for (const aspect of [16 / 9, 32 / 9, 9 / 16]) {
            const { box } = poseSculpture(f.subject, { time: f.time, open: f.open, light: 0.8, turn: 0, songProgress: f.songProgress, pulse: 0, zone: f.zone, aspect, fill: f.fill });
            const at = `${subject} ${style} ${t} ${aspect.toFixed(2)}: ${box.map((v) => v.toFixed(2)).join()}`;
            expect((box[0] + box[2]) / 2, at).toBeCloseTo(0.5, 2);
            expect((box[1] + box[3]) / 2, at).toBeCloseTo(0.5, 2);
            const [w, h] = [box[2] - box[0], box[3] - box[1]];
            expect(Math.max(w, h), at).toBeLessThanOrEqual(most);
            // …and it takes the wall as far as one of the two lets it
            expect(Math.max(w / f.fill![0], h / f.fill![1]), at).toBeCloseTo(1, 2);
          }
        }
      }
    expect(met).toBeGreaterThan(40);
  });

  it("a slender thing alone stands there three times, or on a narrow board of its own", () => {
    const thin = LIBRARY_IDS.filter((id) => slender(posterViewOf(shown([], { subject: id }).plan)!.subject!));
    expect(thin).toContain("guitar");
    expect(thin).not.toContain("tram");
    for (const id of thin.slice(0, 4)) {
      const f = frameAt(shown([], { style: "print", subject: id }), 43)!;
      expect(f.copies, id).toBe(3);
      // the shader shows the middle third of its picture three times: the model stands in the middle of the wall
      const room = stageRoom(f.zone, 16 / 9);
      expect((room.x0 + room.x1) / 2).toBeCloseTo(0.5, 2);
      const sign = frameAt(shown([], { style: "showtime", subject: id }), 43)!;
      expect([sign.copies, sign.sign < 0.5]).toEqual([1, true]);
      const own = stageRoom(sign.zone, 16 / 9);
      expect(own.x1, id).toBeLessThanOrEqual(sign.sign);
    }
    const wide = frameAt(shown([], { style: "showtime", subject: "tram" }), 43)!;
    expect(wide.sign).toBeGreaterThan(0.5);
    expect(stageRoom(wide.zone, 16 / 9).x1).toBeLessThanOrEqual(wide.sign);
  });

  it("the people in a tram's windows are not printed, and the song's own model is not touched", () => {
    const own = posterViewOf(shown([], { subject: "tram" }).plan)!.subject!;
    const parts = own.parts.length;
    const a = printedModel(own, 1, 1.2);
    expect(own.parts.some((q) => q.mat === "person")).toBe(true);
    expect(a.parts.some((q) => q.mat === "person")).toBe(false);
    expect(own.parts).toHaveLength(parts);
    // (one mesh for every angle)
    expect(printedModel(own, 2, 1.7).parts).toBe(a.parts);
  });

  it("a quiet sheet's lower third is a second colour, told from the ground in every set", () => {
    for (const id of INK_SET_IDS) for (const state of INK_STATES) expect(apart(fieldColor(INK_SETS[id][state]), INK_SETS[id][state].ground), `${id}.${state}`).toBeGreaterThan(0.15);
    const long = shown([{ id: "l0", text: "我們曾經在午夜的高速公路上追逐一盞永遠不會熄滅的燈", start: 10, end: 20 }], { style: "print" });
    expect(frameAt(long, 12)!.field).not.toBeNull();
    expect(frameAt(shown([{ id: "l0", text: "拆掉這面牆", start: 25, end: 30 }], { style: "billboard" }), 26)!.field).toBeNull();
  });

  it("a lamp board shows the picture and the character in turn, and its lamps are counted on the output's shorter side", () => {
    const p = shown([], { style: "matrix", subject: "lantern", glyph: "夜" });
    const seen = new Set(PLAN.sections.map((s) => frameAt(p, s.start + 1)!).map((f) => (f.subject ? "picture" : f.glyph)));
    expect(seen).toEqual(new Set(["picture", "夜"]));
    const lamp = (width: number, height: number) => {
      const q = createDemoProject();
      return frameAt(posterProject({ ...q, output: { ...DEFAULT_OUTPUT, preset: "custom", width, height }, plan: { ...PLAN, poster: { on: true, style: "matrix", inks: "night", subject: "none", glyph: "", vary: 0 } } } as Project), 3)!.lamp * height;
    };
    for (const [w, h] of [[1920, 1080], [1080, 1920], [3840, 2160], [1920, 640]]) expect(lamp(w, h), `${w}x${h}`).toBe(Math.round(w < h ? w / 72 : h / 54));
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

  it("behind one character as tall as the wall there is no disc", () => {
    const kinds = new Set<number>();
    for (let vary = 0; vary < 12; vary++) {
      const p = shown([], { style: "print", subject: "none", glyph: "岸", vary });
      for (let t = 1; t < T; t += 3) kinds.add(frameAt(p, t)!.shapeKind);
    }
    expect(kinds.has(1)).toBe(false);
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
    const a = printedModel(own, 3, 1.24);
    expect(a).not.toBe(own);
    expect(a.size).toBeGreaterThan(own.size);
    expect(a.floor).toBe("none");
    expect(a.camera.yaw).not.toBe(printedModel(own, 4, 1.24).camera.yaw);
    expect(printedModel(own, 3, 1.24)).toBe(a);
    for (let turn = 0; turn < 200; turn++) printedModel(own, turn, 1.7);
    expect(printedModel(own, 3, 1.24)).toEqual(a);
    expect(JSON.stringify(own)).toBe(before);
  });

  it("the operator's master is passed on, and words that are switched off leave the wall to the picture at once", () => {
    const p = shown([{ id: "l0", text: "把燈調暗", start: 10, end: 18 }], { subject: "umbrella" });
    expect(frameAt(p, 12, { master: 0.4 })!.master).toBe(0.4);
    expect(frameAt(p, 12)!.words).toBe(true);
    const off = frameAt(p, 12, { off: true })!;
    expect([off.words, off.alone, off.subject != null]).toEqual([false, true, true]);
    // the first moment of a line already has its words
    expect(frameAt(p, 10)!.words).toBe(true);
  });

  it("a frozen stage holds the picture still, whatever the song does", () => {
    const p = shown([], { subject: "umbrella" });
    expect(frameAt(p, 12, { clock: 3 })!.time).toBe(3);
    expect(frameAt(p, 12.9, { clock: 3 })!.time).toBe(3);
  });

  it("a held section keeps its ground under a line of another one", () => {
    const p = shown([{ id: "l0", text: "拆掉這面牆", start: 25, end: 30 }], {});
    const verse = PLAN.sections.findIndex((s) => s.kind === "verse");
    expect(same(frameAt(p, 26)!.ground, frameAt(p, 26, { section: verse, held: true })!.ground)).toBe(false);
  });
});

describe("posterFrame: the plates of a wall nobody sings on", () => {
  /** every plate of a section, at the moment it comes up: a song without words, on its own grid */
  const run = (poster: Partial<Poster>, from = 0, to = T) => {
    const p = shown([], poster);
    const out: PosterDraw[] = [];
    for (let t = from; t < to; t += 0.05) {
      const f = frameAt(p, t, { grid: true })!;
      if (!out.length || out[out.length - 1].plate !== f.plate || !same(out[out.length - 1].ground, f.ground)) out.push(f);
    }
    return out;
  };
  const chorus = PLAN.sections[2];

  it("the wall is a run of plates, cut on the bar: a new one when the timeline says so, and the first is the sheet as it always was", () => {
    const p = shown([], { style: "billboard", subject: "none" });
    const view = posterViewOf(p.plan)!;
    const still = frameAt(p, chorus.start + 0.5)!;
    for (let t = chorus.start + 0.5; t < chorus.end - 0.1; t += 0.25) {
      const f = frameAt(p, t, { grid: true })!;
      const want = plateAt({ index: beatAt(BEATS, t)!.index, start: beatStarts(BEATS)! }, { opens: chorus.start, from: chorus.start, to: chorus.end }, true);
      expect(f.plate, String(t)).toBe(want);
      // (the first plate is what a stage without the song's grid shows all through, and what every still picture is)
      if (f.plate === 0) expect({ ...f, time: 0, beat: 0, beatIndex: 0, songProgress: 0 }).toEqual({ ...still, time: 0, beat: 0, beatIndex: 0, songProgress: 0 });
    }
    expect(frameAt(p, chorus.end - 0.5, { grid: true })!.plate).toBeGreaterThan(4);
    expect(view.glyphs[0]).toBe(view.glyph);
  });

  it("the giant character is cropped anew with every plate, wide and near in turn, and the title's other characters take its place two plates each", () => {
    const plates = run({ style: "monolith", subject: "none" }, chorus.start, chorus.end);
    const view = posterViewOf(shown([], { style: "monolith", subject: "none" }).plan)!;
    expect(view.glyphs.length).toBeGreaterThan(1);
    expect(plates.length).toBeGreaterThan(5);
    plates.forEach((f, i) => {
      expect(f.plate).toBe(i);
      expect(f.glyph, String(i)).toBe(view.glyphs[(i >> 1) % view.glyphs.length]);
      if (i) expect(f.crop, String(i)).not.toBe(plates[i - 1].crop);
      // (the crops 0–2 show the character whole, 3–5 from nearer)
      if (i) expect(f.crop < 3, String(i)).toBe(!(plates[i - 1].crop < 3));
    });
  });

  it("two plates in the sheet's own inks, two in its other ones — where the picture's dark ink is seen on those", () => {
    let other = 0;
    for (const inks of INK_SET_IDS)
      for (const style of ["print", "billboard", "matrix"] as const) {
        const plates = run({ style, inks, subject: style === "billboard" ? "none" : LIBRARY_IDS[0] }, chorus.start, chorus.end);
        const set = inksFor(style, inks);
        plates.forEach((f, i) => {
          const at = `${style} ${inks} ${i}`;
          const pair = Object.values(set).find((q) => typeof q === "object" && same(f.ground, [1, 3, 5].map((k) => parseInt(q.ground.slice(k, k + 2), 16) / 255) as RGB)) as { ground: string; dark: string } | undefined;
          expect(pair, at).toBeDefined();
          if (style !== "matrix") expect(printsOn(pair as never), at).toBe(true);
          if ((i >> 1) % 2 === 0) expect(same(f.ground, plates[0].ground), at).toBe(true);
          else if (!same(f.ground, plates[0].ground)) other++;
        });
      }
    expect(other).toBeGreaterThan(20);
  });

  it("a model takes a new angle with every plate, and every second one is printed from nearer", () => {
    const plates = run({ style: "print", subject: "tram" }, chorus.start, chorus.end);
    expect(plates.length).toBeGreaterThan(5);
    plates.forEach((f, i) => {
      expect(f.fill![0] > 1.3, String(i)).toBe(i % 2 === 1);
      if (i) expect(f.subject!.camera.yaw, String(i)).not.toBe(plates[i - 1].subject!.camera.yaw);
      // (never past knowing what it is)
      expect(f.fill![0]).toBeLessThan(1.6);
    });
    // a board of lamps has few of them: the whole outline, always
    for (const f of run({ style: "matrix", subject: "tram" }, chorus.start, chorus.end)) if (f.fill) expect(f.fill[0]).toBeLessThan(1);
  });

  it("the street signs hang the other way round on every second plate, and the picture stays on its own board", () => {
    for (const subject of ["guitar", "tram"]) {
      const plates = run({ style: "showtime", subject }, chorus.start, chorus.end);
      expect(plates.length).toBeGreaterThan(5);
      plates.forEach((f, i) => {
        const at = `${subject} ${i}`;
        expect(f.flip, at).toBe(i % 2 === 1);
        const room = stageRoom(f.zone, 16 / 9);
        if (f.flip) expect(room.x0, at).toBeGreaterThanOrEqual(1 - f.sign);
        else expect(room.x1, at).toBeLessThanOrEqual(f.sign);
      });
    }
    // (every other style has one picture: nothing to turn round)
    expect(run({ style: "print", subject: "tram" }, chorus.start, chorus.end).some((f) => f.flip)).toBe(false);
  });

  it("every plate is another print: torn edges, boards and grounds are laid anew", () => {
    const p = shown([], { style: "collage", vary: 3 });
    const plates = run({ style: "collage", vary: 3 }, chorus.start, chorus.end);
    const seed = posterViewOf(p.plan)!.table.sections[2].seed;
    expect(plates[0].vary).toEqual([0, 1, 2, 3].map((i) => mixUnit(`v|3|${seed}|${i}`)));
    for (let i = 1; i < plates.length; i++) expect(plates[i].vary, String(i)).not.toEqual(plates[i - 1].vary);
  });

  it("without the song's own grid the wall keeps to its first plate, and the picture turns with the stage's count as it did", () => {
    const p = shown([], { style: "monolith", subject: "none" });
    const crops = new Set<number>();
    for (let t = chorus.start + 0.5; t < chorus.end; t += 0.5) {
      const f = frameAt(p, t)!;
      expect(f.plate).toBe(0);
      expect(f.glyph).toBe(posterViewOf(p.plan)!.glyph);
      crops.add(f.crop);
    }
    expect(crops.size).toBeGreaterThan(1);
    // …and a song that stands still, or whose lines are cued by hand, has none either
    const view = posterViewOf(p.plan)!;
    const f = posterFrame({ view, plan: p.plan!, sectionIndex: 2, lineIndex: null, t: chorus.start + 9, running: false, beat: 0, beatIndex: 40, grid: { index: beatAt(BEATS, chorus.start + 9)!.index, start: beatStarts(BEATS)! }, master: 1 })!;
    expect(f.plate).toBe(0);
  });

  it("while a line is sung there are no plates: its sheet is one print", () => {
    const p = shown([{ id: "l0", text: "拆掉這面牆", start: 26, end: 36 }], { style: "print", subject: "tram" });
    for (let t = 26.1; t < 36; t += 0.5) expect(frameAt(p, t, { grid: true })!.plate, String(t)).toBe(0);
    // (…and the picture that comes back afterwards is not the one that left)
    expect(frameAt(p, 39.5, { grid: true })!.plate).toBeGreaterThan(0);
  });

  it("beside words a model's accompaniment is left out: a tram's rails and its wire ran on across the words' half", () => {
    const own = posterViewOf(shown([], { subject: "tram" }).plan)!.subject!;
    expect(own.parts.some((q) => q.aside)).toBe(true);
    const beside = printedModel(own, 1, 1.24, false);
    expect(beside.parts.some((q) => q.aside)).toBe(false);
    expect(beside.parts.some((q) => q.mat === "person")).toBe(false);
    expect(beside.parts.length).toBeGreaterThan(3);
    // alone it has the wall: the rails lead out of it
    expect(printedModel(own, 1, 1.3).parts.some((q) => q.aside)).toBe(true);
    // (one mesh for every angle of each)
    expect(printedModel(own, 2, 1.24, false).parts).toBe(beside.parts);
    const p = shown([{ id: "l0", text: "把燈調暗", start: 10, end: 14 }], { style: "print", subject: "tram" });
    const f = frameAt(p, 11)!;
    expect(f.side).not.toBe(0);
    expect(f.subject!.parts.some((q) => q.aside)).toBe(false);
    expect(frameAt(p, 4)!.subject!.parts.some((q) => q.aside)).toBe(true);
  });
});
