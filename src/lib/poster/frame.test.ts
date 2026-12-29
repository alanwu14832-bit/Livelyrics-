// 音樂祭看板: the picture under the words, frame by frame over whole songs.

import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { AUDIT_SONGS, auditLyrics } from "../server/designer/testing/audit-songs";
import { createDemoAnalysis, createDemoPlan, createDemoProject, DEMO_DURATION } from "../stage/demo";
import { parseHex, type RGB } from "../stage/color";
import { grooveAt, STILL, type Groove, type LiveCount, type Posed } from "../stage/groove";
import { HALF_AT, TORN, type PaperEdge } from "../stage/poster/edge";
import { decodeBaked } from "../stage/sculpture/baked/file";
import { LIBRARY_IDS, libraryModel } from "../stage/sculpture/library";
import type { SculptureMesh } from "../stage/sculpture/mesh";
import { barsOf } from "../audio/bars";
import { beatPhaseAt, lineAmong, lineIndexAt, sectionIndexAt, type SectionRange } from "../timeline";
import { mixUnit } from "../type/rng";
import { DEFAULT_OUTPUT } from "../output";
import { poseSculpture, stageRoom } from "../stage/sculpture/pose";
import type { LyricLine, LyricSafeArea, Project } from "../types";
import { DOT_PITCH, fieldColor, markColor, photoFit, posterFrame, PRINT_FPS, printedModel, slender, WIPE_SECONDS, type PosterDraw, posterRoom, splitOf } from "./frame";
import { apart, INK_SET_IDS, INK_SETS, INK_STATES } from "./inks";
import { AT_REST, REACH } from "./moves";
import { giantDress, NEAR, plateAt, WHOLE, WIDE } from "./plates";
import { POSTER_STYLES, type Poster } from "./spec";
import { posterProject, posterViewOf } from "./view";

const PLAN = createDemoPlan();
const BEATS = createDemoAnalysis();
const T = DEMO_DURATION;

function shown(lines: LyricLine[], poster: Partial<Poster>, lyricSafe?: LyricSafeArea, title?: string): Project {
  const p = createDemoProject();
  const meta = title == null ? p.meta : { ...p.meta, title };
  return posterProject({ ...p, meta, ...(lyricSafe ? { output: { ...DEFAULT_OUTPUT, lyricSafe } } : {}), lyrics: { source: "user", synced: true, lines }, plan: { ...PLAN, poster: { on: true, style: "print", inks: "ember", subject: LIBRARY_IDS[0], glyph: "", vary: 0, ...poster } } });
}
/** One frame as the stage asks for it (the words are there while their line is). */
function frameAt(p: Project, t: number, over: { up?: { at: number; now: number; count?: LiveCount | null }; off?: boolean; master?: number; title?: boolean; clock?: number; held?: boolean; section?: number; crossed?: boolean; muted?: boolean; bars?: boolean; still?: boolean; running?: boolean; card?: boolean; groove?: Groove; among?: SectionRange | null; aspect?: number } = {}): PosterDraw | null {
  const plan = p.plan!;
  const line = over.off ? null : lineAmong(plan, p.lyrics, t, T, over.among ?? null);
  const beatIndex = Math.max(0, BEATS.beats.findLastIndex((b) => b <= t));
  // (`bars`: on the song's own clock, as a stage that plays the track is)
  const bars = over.bars ? barsOf(BEATS, plan.sections) : null;
  return posterFrame({ groove: over.groove, up: over.up, bars, still: over.still, running: over.running, view: over.aspect ? { ...posterViewOf(plan)!, aspect: over.aspect } : posterViewOf(plan)!, plan, sectionIndex: over.section ?? sectionIndexAt(plan, t), lineIndex: line, t, clock: over.clock, held: over.held, among: over.among, crossed: over.crossed, muted: over.muted, title: over.title, beat: beatPhaseAt(BEATS, t), beatIndex, master: over.master ?? 1 });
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
          if (f.pitch !== DOT_PITCH || Math.abs(f.crop[0]) > 0.4 || Math.abs(f.crop[1]) > 0.3 || !(f.crop[2] >= 0.7 && f.crop[2] <= 2.2)) throw new Error(`pitch or crop: ${at}`);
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
    // …and so do words that come before the last strip has: the wall would be covered twice in a moment
    const soon = shown([{ id: "l0", text: "讓光進來", start: start + 0.2, end: start + 3 }], { style: "print" });
    for (const dt of [0, 0.1, 0.19, 0.25]) expect(frameAt(soon, start + dt)!.wipe, String(dt)).toBe(1);
    // …or within a breath of the last strip
    const near = shown([{ id: "l0", text: "讓光進來", start: start + 0.9, end: start + 3 }], { style: "print" });
    for (const dt of [0, 0.1, 0.25]) expect(frameAt(near, start + dt)!.wipe, String(dt)).toBe(1);
    const later = shown([{ id: "l0", text: "讓光進來", start: start + 2, end: start + 5 }], { style: "print" });
    expect(frameAt(later, start + 0.1)!.wipe).toBeLessThan(1);
    // street signs fill the wall: the bare ground that strips leave was never on it, so there too it is a plain cut
    for (const dt of [0, 0.1, 0.3]) expect(frameAt(shown([], { style: "showtime" }), start + dt)!.wipe).toBe(1);
    // …but not words that nobody sees: there one picture takes over from another
    const poster: Poster = { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 };
    const mute = posterProject({ ...createDemoProject(), lyrics: sung.lyrics, plan: { ...PLAN, poster, lines: [{ lineId: "l0", emphasis: [], styleOverride: "hidden", note: "" }] } } as Project);
    expect(frameAt(mute, start + 0.1, { off: true })!.wipe).toBeCloseTo(0.1 / WIPE_SECONDS, 6);
  });

  it("what the strips cover is the plate the section before went out with, in the inks that one had", () => {
    const lum = (c: readonly number[]) => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;
    let turned = 0;
    let cut = 0;
    for (const inks of INK_SET_IDS)
      for (const [style, subject] of [["print", "tram"], ["monolith", "none"]] as const) {
        const p = shown([], { style, inks, subject });
        for (let i = 1; i < PLAN.sections.length; i++) {
          const start = PLAN.sections[i].start;
          const last = frameAt(p, start - 0.05, { bars: true })!;
          const now = frameAt(p, start + 0.08, { bars: true })!;
          const at = `${style} ${inks} ${i}`;
          if (same(last.ground, now.ground)) {
            expect(now.wipe, at).toBe(1);
            continue;
          }
          const over = [now.ground, now.ink, now.light, now.dark, now.accent, now.mark, now.shape].map((c) => lum(c) - lum(last.ground));
          // (a sheet that is lighter here and darker there than the ground it covers would send the wall back and
          // forth with every strip: it comes at once)
          if (now.wipe === 1) {
            expect(Math.min(...over) < -0.05 && Math.max(...over) > 0.05, at).toBe(true);
            cut++;
            continue;
          }
          expect(Math.min(...over) > -0.07 || Math.max(...over) < 0.07, at).toBe(true);
          expect(same(now.from, last.ground), at).toBe(true);
          if (last.plate > 0 && !same(last.ground, frameAt(p, start - 0.05)!.ground)) turned++;
        }
      }
    // (plates in other inks than the section's own were among them)
    expect(turned).toBeGreaterThan(5);
    expect(cut).toBeGreaterThan(5);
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

  it("a section that begins while the song's title card is up is there in one piece when the card goes: no strips of a ground nobody saw", () => {
    // (the card goes at 8.8, a chorus begins 0.2 s before that)
    const plan = { ...PLAN, sections: PLAN.sections.map((s, i) => (i === 0 ? { ...s, end: 8.6 } : i === 1 ? { ...s, kind: "chorus" as const, start: 8.6 } : s)) };
    let differ = 0;
    for (const style of POSTER_STYLES)
      for (const inks of INK_SET_IDS) {
        const p = shown([], { style, inks });
        const view = { ...posterViewOf(posterProject({ ...p, plan: { ...plan, poster: p.plan!.poster } } as Project).plan!)!, card: [0.8, 8.8] as [number, number] };
        const at = (t: number, title: boolean) => posterFrame({ bars: barsOf(BEATS, plan.sections), view, plan: { ...p.plan!, sections: plan.sections } as Project["plan"] & object, sectionIndex: sectionIndexAt({ ...p.plan!, sections: plan.sections } as Project["plan"] & object, t), lineIndex: null, t, beat: 0, beatIndex: 0, beatPhase: 0, master: 1, title } as never)!;
        for (const t of [8.8, 8.85, 8.9]) expect(at(t, false).wipe, `${style} ${inks} ${t}`).toBe(1);
        // (without the card the same change is covered strip by strip, where the two grounds differ)
        const open = posterFrame({ bars: barsOf(BEATS, plan.sections), view: { ...view, card: null }, plan: { ...p.plan!, sections: plan.sections } as Project["plan"] & object, sectionIndex: 1, lineIndex: null, t: 8.7, beat: 0, beatIndex: 0, beatPhase: 0, master: 1 } as never)!;
        if (open.wipe < 1) differ++;
      }
    expect(differ).toBeGreaterThan(10);
  });

  it("holding a section changes nothing on the wall until its planned end", { timeout: 60_000 }, () => {
    for (const style of ["print", "monolith", "matrix", "showtime"] as const) {
      const p = shown([], { style });
      const chorus = PLAN.sections[2];
      for (let t = chorus.start + 0.4; t < chorus.end - 1e-6; t += 0.1) {
        const free = frameAt(p, t, { bars: true, section: 2 })!;
        const held = frameAt(p, t, { bars: true, section: 2, held: true })!;
        expect([held.plate, held.ground, held.ink, held.crop], `${style} ${t.toFixed(1)}`).toEqual([free.plate, free.ground, free.ink, free.crop]);
      }
    }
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

  /** The model's outline on the wall (uv), as the stage draws it on this sheet from its file. */
  const files = new Map<string, SculptureMesh>();
  const outline = (f: PosterDraw, aspect: number) => {
    const id = f.subject!.baked!;
    if (!files.has(id)) files.set(id, decodeBaked(new Uint8Array(inflateSync(readFileSync(path.join(process.cwd(), "public", "models", `${id}.bin`)))), libraryModel(id)!.sculpture));
    return poseSculpture(f.subject!, { time: f.time, open: f.open, light: 0.8, turn: 0, songProgress: f.songProgress, pulse: 0, zone: f.zone, aspect, fill: f.fill }, files.get(id)).box;
  };

  it("a slender thing alone stands there three times, all of it in its third of the wall and most of the wall high", () => {
    const thin = LIBRARY_IDS.filter((id) => slender(posterViewOf(shown([], { subject: id }).plan)!.subject!));
    expect(thin).toContain("guitar");
    expect(thin).not.toContain("tram");
    for (const id of thin)
      for (const aspect of [16 / 9, 16 / 10, 4 / 3]) {
        const at = `${id} ${aspect.toFixed(2)}`;
        const f = frameAt(shown([], { style: "print", subject: id }), 43, { aspect })!;
        if (aspect > 1.7) expect(f.copies, at).toBe(3);
        // (three small ones in tall empty panels are no picture: there it has the wall alone)
        if (f.copies === 1) {
          expect(f.fill![0], at).toBeGreaterThan(1);
          continue;
        }
        // the shader shows the middle third of its picture three times
        const [x0, y0, x1, y1] = outline(f, aspect);
        expect((x0 + x1) / 2, at).toBeCloseTo(0.5, 2);
        expect(x1 - x0, at).toBeLessThanOrEqual(0.351);
        expect(y1 - y0, at).toBeGreaterThan(0.5);
      }
    expect(frameAt(shown([], { style: "print", subject: "guitar" }), 43, { aspect: 4 / 3 })!.copies).toBe(1);
  });

  it("a street sign's board is as wide as what hangs on it: nothing slender loses a side at the wall's edge", () => {
    const boards = new Set<number>();
    for (const id of LIBRARY_IDS)
      for (const aspect of [16 / 9, 4 / 3, 32 / 9])
        for (const t of [1, 17, 43]) {
          const at = `${id} ${aspect.toFixed(2)} ${t}`;
          const f = frameAt(shown([], { style: "showtime", subject: id }), t, { aspect })!;
          if (!f.alone || !f.subject) continue;
          boards.add(f.sign);
          expect(f.copies, at).toBe(1);
          const room = stageRoom(f.zone, aspect);
          const [from, to] = f.flip ? [1 - f.sign, 1] : [0, f.sign];
          expect(room.x0, at).toBeGreaterThanOrEqual(from);
          expect(room.x1, at).toBeLessThanOrEqual(to);
          if (!slender(f.subject)) continue;
          const [x0, , x1] = outline(f, aspect);
          // (by its outline's box: what is cut of the thing itself is less)
          expect((Math.max(0, from - x0) + Math.max(0, x1 - to)) / (x1 - x0), at).toBeLessThan(aspect > 1.5 ? 0.12 : 0.2);
        }
    expect([...boards].sort()).toEqual([0.4, 0.64]);
    const board = (subject: string, aspect = 16 / 9) => frameAt(shown([], { style: "showtime", subject }), 43, { aspect })!.sign;
    expect(["microphone", "lantern", "guitar", "neon", "tram"].map((id) => board(id) < 0.5)).toEqual([true, true, false, false, false]);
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
  const BARS = barsOf(BEATS, PLAN.sections)!;
  /** every plate of a stretch, at the moment it comes up: a song without words, on its own bars */
  const run = (poster: Partial<Poster>, from = 0, to = T, title?: string) => {
    const p = shown([], poster, undefined, title);
    const out: PosterDraw[] = [];
    for (let t = from; t < to; t += 0.05) {
      const f = frameAt(p, t, { bars: true })!;
      if (!out.length || out[out.length - 1].plate !== f.plate || !same(out[out.length - 1].ground, f.ground)) out.push(f);
    }
    return out;
  };
  const chorus = PLAN.sections[2];
  const bare = (f: PosterDraw) => ({ ...f, time: 0, beat: 0, beatIndex: 0, songProgress: 0 });

  it("the wall is a run of plates, cut on the song's bars: a new one when the schedule says so, and the first is the sheet as it always was", () => {
    const p = shown([], { style: "print", subject: "tram" });
    const still = frameAt(p, chorus.start + 0.5, { still: true })!;
    for (let t = chorus.start + 0.5; t < chorus.end - 0.1; t += 0.25) {
      const f = frameAt(p, t, { bars: true })!;
      const want = plateAt(BARS, { opens: chorus.start, from: chorus.start, to: chorus.end, closes: chorus.end }, "loud", t);
      expect(f.plate, String(t)).toBe(want.n);
      if (f.plate === 0) expect(bare(f)).toEqual(bare(still));
      // …and the first is what every still picture shows, whenever it is taken
      expect(bare(frameAt(p, t, { bars: true, still: true })!), String(t)).toEqual(bare(still));
    }
    // eight bars of a chorus: two, two, and one with every bar
    const cuts = run({ style: "print", subject: "tram" }, chorus.start, chorus.end);
    expect(cuts).toHaveLength(6);
  });

  it("the giant character: wide and near in turn, home first, ground and character turned over in the song's own inks, the other inks for a phrase's last plate alone", () => {
    let turned = 0;
    let other = 0;
    for (const inks of INK_SET_IDS) {
      const plates = run({ style: "monolith", inks, subject: "none" }, chorus.start, chorus.end, "我們曾經在這裡");
      expect(plates).toHaveLength(6);
      const own = plates[0];
      plates.forEach((f, i) => {
        const at = `${inks} ${i}`;
        expect(f.plate, at).toBe(i);
        expect((i % 2 === 0 ? WIDE : NEAR).includes(f.crop as never), at).toBe(true);
        if (i) expect(f.crop, at).not.toEqual(plates[i - 1].crop);
        // (whatever it is printed in, it is read)
        expect(ratio(f.ink, f.ground), at).toBeGreaterThanOrEqual(3);
        if (f.shapeKind) expect(ratio(f.ink, f.shape), at).toBeGreaterThanOrEqual(1.7);
        if (i === 0 || i === 1 || i === 3) expect(same(f.ground, own.ground), at).toBe(true);
        else if (i < 5) {
          // turned over, or — where the wall would be one white light — parted
          if (same(f.ground, own.ink)) {
            expect(same(f.ink, own.ground), at).toBe(true);
            turned++;
          } else expect(same(f.ground, own.ground), at).toBe(true);
        } else if (!same(f.ground, own.ground)) other++;
      });
    }
    expect(turned).toBeGreaterThan(INK_SET_IDS.length / 2);
    expect(other).toBeGreaterThan(INK_SET_IDS.length / 2);
  });

  it("no plate is a wall of white light: ground and character change places only where the character is not nearly white", () => {
    for (const inks of INK_SET_IDS)
      for (const style of ["monolith", "billboard", "concrete"] as const)
        for (const s of PLAN.sections) {
          const [first, ...rest] = run({ style, inks, subject: "none" }, s.start, s.end, "我們曾經在這裡");
          for (const f of rest) if (!same(f.ground, first.ground) && same(f.ground, first.ink)) expect(lum(f.ground), `${style} ${inks} ${s.kind} ${f.plate}`).toBeLessThanOrEqual(0.63);
        }
  });

  it("a short title is spelt at the end of a section, in its own order, each character whole; a long one keeps to the song's own", () => {
    const plates = run({ style: "monolith", subject: "none" }, chorus.start, chorus.end, "無人海岸");
    expect(plates.map((f) => f.glyph).slice(-4)).toEqual(["無", "人", "海", "岸"]);
    for (const f of plates.slice(-4)) expect(f.crop).toEqual(WHOLE);
    expect(plates[0].glyph).toBe(plates[1].glyph);
    const long = run({ style: "monolith", subject: "none" }, chorus.start, chorus.end, "我們曾經在這裡");
    expect(new Set(long.map((f) => f.glyph)).size).toBe(1);
    // (a quiet section says it nowhere)
    const verse = PLAN.sections[1];
    expect(new Set(run({ style: "monolith", subject: "none" }, verse.start, verse.end, "無人海岸").map((f) => f.glyph)).size).toBe(1);
  });

  it("a picture keeps the song's own inks, and is printed in others only on a phrase's last plate — where its dark side is seen on those", () => {
    let other = 0;
    for (const inks of INK_SET_IDS)
      for (const style of ["print", "billboard", "matrix"] as const) {
        const plates = run({ style, inks, subject: "tram" }, chorus.start, chorus.end, "我們曾經在這裡");
        plates.forEach((f, i) => {
          const at = `${style} ${inks} ${i}`;
          if (style === "matrix" && !f.subject) return;
          if (i < plates.length - 1) expect(same(f.ground, plates[0].ground), at).toBe(true);
          else if (!same(f.ground, plates[0].ground)) other++;
          if (style !== "matrix") expect(ratio(f.dark, f.shapeKind >= 2 ? f.shape : f.ground) >= 2.3 || f.rim > 0, at).toBe(true);
        });
      }
    expect(other).toBeGreaterThan(20);
  });

  it("a model takes a new angle with every plate; on every second one all of it is seen, and it is never nearer than its first", () => {
    const plates = run({ style: "print", subject: "tram" }, chorus.start, chorus.end);
    expect(plates).toHaveLength(6);
    plates.forEach((f, i) => {
      if (i % 2) expect(Math.max(...f.fill!), String(i)).toBeLessThan(0.9);
      else expect(f.fill, String(i)).toEqual(plates[0].fill);
      if (i) expect(f.subject!.camera.yaw, String(i)).not.toBe(plates[i - 1].subject!.camera.yaw);
      // (all of it seen, on nothing, is a small thing on a large wall)
      if (i % 2) expect(f.shapeKind, String(i)).toBeGreaterThan(0);
    });
    // a board of lamps has few of them: the whole outline, always
    for (const f of run({ style: "matrix", subject: "tram" }, chorus.start, chorus.end)) if (f.fill) expect(f.fill[0]).toBeLessThan(1);
  });

  it("a slender thing stands there three times and once, in turn; the one has a half of the wall in the other colour", () => {
    const plates = run({ style: "print", subject: "guitar" }, chorus.start, chorus.end);
    expect(plates.map((f) => f.copies)).toEqual([3, 1, 3, 1, 3, 1]);
    for (const f of plates) if (f.copies === 1) expect(f.shapeKind).toBeGreaterThanOrEqual(2);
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

  it("without the song's bars the wall keeps to its first plate, and the picture turns with the stage's count as it did", () => {
    const p = shown([], { style: "monolith", subject: "none" });
    const crops = new Set<string>();
    for (let t = chorus.start + 0.5; t < chorus.end; t += 0.5) {
      const f = frameAt(p, t)!;
      expect(f.plate).toBe(0);
      expect(f.glyph).toBe(posterViewOf(p.plan)!.glyph);
      crops.add(f.crop.join());
    }
    expect(crops.size).toBeGreaterThan(1);
  });

  it("a song that is paused keeps the plate that is up; one whose lines are cued by hand has none", () => {
    for (const poster of [{ style: "monolith", subject: "none" }, { style: "print", subject: "tram" }] as const) {
      const p = shown([{ id: "l0", text: "拆掉這面牆", start: 26, end: 30 }], poster);
      for (const t of [3, 24.4, 33, 35.5, 39.5]) expect(bare(frameAt(p, t, { bars: true, running: false })!), String(t)).toEqual(bare(frameAt(p, t, { bars: true })!));
      expect(frameAt(p, 39.5, { bars: true })!.plate).toBeGreaterThan(2);
      expect(frameAt(p, 39.5, { running: false })!.plate).toBe(0);
    }
  });

  it("on a tall wall the character lies nearer the middle, and smaller", () => {
    const dress = giantDress({ n: 1, phrase: 0, step: 1, of: 6, turn: false, letter: -1 }, 0, "loud");
    expect(NEAR).toContain(dress.crop);
    const q = createDemoProject();
    const p = posterProject({ ...q, meta: { ...q.meta, title: "我們曾經在這裡" }, output: { ...DEFAULT_OUTPUT, preset: "custom", width: 1080, height: 1920 }, lyrics: { source: "user", synced: true, lines: [] }, plan: { ...PLAN, poster: { on: true, style: "monolith", inks: "ember", subject: "none", glyph: "", vary: 0 } } } as Project);
    for (let t = chorus.start + 0.2; t < chorus.end; t += 1) {
      const f = frameAt(p, t, { bars: true })!;
      expect(f.crop[2]).toBeLessThanOrEqual(2.1 * 0.7 + 1e-9);
      expect(Math.abs(f.crop[0])).toBeLessThanOrEqual(0.2);
    }
  });

  it("a title that is spelt is seen whole on every wall: no character is wider than it, or higher", () => {
    const q = createDemoProject();
    for (const [width, height] of [[1920, 1080], [1080, 1080], [1080, 1350], [1080, 1440], [1080, 1920], [3840, 1080]]) {
      const p = posterProject({ ...q, meta: { ...q.meta, title: "海岸" }, output: { ...DEFAULT_OUTPUT, preset: "custom", width, height }, lyrics: { source: "user", synced: true, lines: [] }, plan: { ...PLAN, poster: { on: true, style: "monolith", inks: "ember", subject: "none", glyph: "", vary: 0 } } } as Project);
      const said: string[] = [];
      for (let t = chorus.start + 0.2; t < chorus.end; t += 0.5) {
        const f = frameAt(p, t, { bars: true })!;
        if (f.plate < 2) continue;
        if (said.at(-1) !== f.glyph) said.push(f.glyph);
        // (the square it is drawn in, 0.98 of which it fills)
        expect(f.crop[2] * 0.98, `${width}x${height} ${t}`).toBeLessThanOrEqual(Math.min(1, width / height) + 1e-9);
        expect([f.crop[0], f.crop[1]]).toEqual([0, 0]);
      }
      expect(said.join(""), `${width}x${height}`).toBe("海岸海岸");
    }
  });

  it("a section that is held while the song is played from the top goes through its plates on the way there, and begins with its own first", () => {
    for (const style of ["monolith", "print", "showtime"] as const) {
      const p = shown([], { style });
      const plates: { t: number; n: number }[] = [];
      for (let t = 0; t < chorus.end - 0.01; t += 0.05) {
        const { plate } = frameAt(p, t, { bars: true, section: 2, held: true })!;
        if (plates.at(-1)?.n !== plate) plates.push({ t, n: plate });
      }
      const early = plates.filter((x) => x.t < chorus.start - 1e-6);
      expect(early.length, style).toBeGreaterThan(5);
      // no picture stands for more than two units, and none changes within a breath of the section's own start
      for (let i = 1; i < plates.length; i++) {
        expect(plates[i].t - plates[i - 1].t, `${style} ${plates[i].t}`).toBeLessThanOrEqual(4.1);
        expect(plates[i].t - plates[i - 1].t, `${style} ${plates[i].t}`).toBeGreaterThanOrEqual(1.19);
      }
      const begins = plates.find((x) => x.t >= chorus.start - 1e-6)!;
      expect(begins.n, style).toBe(0);
      expect(begins.t).toBeCloseTo(chorus.start, 1);
    }
  });

  it("while a line is sung there are no plates: its sheet is one print", () => {
    const p = shown([{ id: "l0", text: "拆掉這面牆", start: 26, end: 36 }], { style: "print", subject: "tram" });
    for (let t = 26.1; t < 36; t += 0.5) expect(frameAt(p, t, { bars: true })!.plate, String(t)).toBe(0);
    // (…and the picture that comes back afterwards is not the one that left)
    expect(frameAt(p, 39.5, { bars: true })!.plate).toBeGreaterThan(0);
  });

  it("beside words a model's accompaniment ends where the words' half begins: a tram keeps the rails it stands on", () => {
    const own = posterViewOf(shown([], { subject: "tram" }).plan)!.subject!;
    expect(own.parts.some((q) => q.aside)).toBe(true);
    const q = createDemoProject();
    const lines = [{ id: "l0", text: "把燈調暗", start: 10, end: 14 }];
    for (const [width, height] of [[1920, 1080], [3840, 1080], [1080, 1920]]) {
      const p = posterProject({ ...q, output: { ...DEFAULT_OUTPUT, preset: "custom", width, height }, lyrics: { source: "user", synced: true, lines }, plan: { ...PLAN, poster: { on: true, style: "print", inks: "ember", subject: "tram", glyph: "", vary: 0 } } });
      const f = frameAt(p, 11)!;
      expect(f.side).not.toBe(0);
      expect(f.subject!.parts.some((q) => q.aside)).toBe(true);
      const { words, free } = posterRoom(f.side, width / height, f.split);
      // (on a paper of its own it ends in that paper's edge: below)
      if (Array.isArray(f.aside)) expect(f.aside).toEqual(free);
      else expect(f.shapeKind, `${width}x${height}`).toBeGreaterThan(1);
      // (the two do not meet)
      const between = width < height ? Math.max(free[1] - words[3], words[1] - free[3]) : Math.max(free[0] - words[2], words[0] - free[2]);
      expect(between, `${width}x${height}`).toBeGreaterThan(0.01);
      // alone it has the wall: the rails lead out of it
      expect(frameAt(p, 4)!.aside).toBeNull();
    }
  });

  it("…and on a paper of its own it ends in the very line that paper does: a half, a slant, a torn sheet, a sticker's white edge", () => {
    const lines = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ id: `l${i}`, text: "把燈調暗", start: 6 + i * 13, end: 10 + i * 13 }));
    const seen: Record<string, number> = {};
    for (const style of POSTER_STYLES)
      for (const [width, height] of [[1920, 1080], [1080, 1920]])
        for (let vary = 0; vary < 6; vary++) {
          const q = createDemoProject();
          const p = posterProject({ ...q, output: { ...DEFAULT_OUTPUT, preset: "custom", width, height }, lyrics: { source: "user", synced: true, lines }, plan: { ...PLAN, poster: { on: true, style, inks: "ember", subject: "tram", glyph: "", vary } } });
          for (const l of lines) {
            const f = frameAt(p, l.start + 1)!;
            const at = `${style} ${width}x${height} ${vary} ${l.id}`;
            if (f.side === 0) {
              expect(f.aside, at).toBeNull();
              continue;
            }
            const kind = style === "collage" ? "torn" : f.shapeKind === 2 ? "half" : f.shapeKind === 3 ? "slant" : "sheet";
            seen[kind] = (seen[kind] ?? 0) + 1;
            if (Array.isArray(f.aside)) {
              expect(kind, at).toBe("sheet");
              continue;
            }
            const e = f.aside as PaperEdge;
            expect(kind, at).not.toBe("sheet");
            expect(e.side, at).toBe(f.side);
            expect(e.split, at).toBe(f.split[height > width ? 1 : 0]);
            expect(Math.hypot(...e.normal), at).toBeCloseTo(1, 9);
            // the same distances as in poster/shader.ts: shapeOf() for the plain shapes, tear() for the torn sheet
            for (const [x, y] of [[-0.3, -0.5], [0.02, 0], [0.1, 0.31], [0.6, 0.5], [0, -0.2]]) {
              const d = x * e.normal[0] + y * e.normal[1] - e.distance;
              if (kind === "torn") {
                const slope = TORN.lean * (f.vary[1] - 0.5);
                expect(d, at).toBeCloseTo((slope * y - x) / Math.hypot(1, slope) + TORN.at, 9);
                expect(e.tear, at).toBe(Math.floor(f.vary[0] * 91));
              } else {
                expect(d, at).toBeCloseTo((kind === "half" ? HALF_AT - x : (f.lean[0] * y + f.lean[1] - x) / Math.hypot(1, f.lean[0])) + f.rim, 9);
                expect(e.tear, at).toBe(-1);
              }
            }
          }
        }
    for (const kind of ["torn", "half", "slant", "sheet"]) expect(seen[kind], kind).toBeGreaterThan(3);
  });

  it("a plate larger than the wall keeps to the side its model is best seen from; one that shows all of it may turn further", () => {
    const own = posterViewOf(shown([], { subject: "tram" }).plan)!.subject!;
    const p = shown([], { style: "print", subject: "tram" });
    const turned = { near: 0, whole: 0 };
    let met = 0;
    for (let t = 0.1; t < 70; t += 0.4) {
      const f = frameAt(p, t, { bars: true })!;
      if (!f.subject || !f.fill || f.copies > 1) continue;
      const by = Math.abs(f.subject.camera.yaw - own.camera.yaw);
      const kind = f.fill[0] > 1 ? "near" : "whole";
      turned[kind] = Math.max(turned[kind], by);
      if (kind === "near") met++;
      // (from the side it is one flat colour with a few lines in it)
      if (kind === "near") expect(Math.abs(f.subject.camera.yaw), String(t)).toBeGreaterThan(18);
    }
    expect(met).toBeGreaterThan(5);
    expect(turned.near).toBeLessThanOrEqual(13);
    expect(turned.whole).toBeGreaterThan(13);
    expect(turned.whole).toBeLessThanOrEqual(32);
  });
});

describe("律動: what the music's hits do to the sheet (round 46)", () => {
  // (low hits half a second apart, the last of them a moment ago; one of them has struck a pose)
  const struck = (t: number): Posed => ({ t, weight: 1, low: 1, high: 0, side: 1, loud: 0.5, attack: 0, swing: 1, next: t + 2 });
  const hitAt = (t: number, poses = [struck(t - 0.05)]): Groove => {
    const last = poses[poses.length - 1].t;
    const accents = [-3, -2, -1, 0, 1, 2, 3].map((k, n) => ({ ...struck(last + k / 2), n, beat: (k + 4) % 4, over: 0 as const, pose: 3, drive: n + 1, rest: n / 2, posed: poses[0] }));
    return { ...STILL, press: 0.7, loud: 0.5, pose: 3, swing: 1, poses, accents, recent: accents.filter((a) => a.t <= t) };
  };
  const words = () => shown(auditLyrics(AUDIT_SONGS[0]).lines, { style: "print" });
  /** A line that stays long enough to be turned, and a moment well inside it. */
  const held = (p: ReturnType<typeof words>) => {
    const line = p.lyrics!.lines.find((l) => l.text.trim() && l.start != null && l.end != null && l.end - l.start! > 3)!;
    return { line, t: line.start! + 1.5 };
  };

  it("a frame carries them, further where the picture is alone; a wall that hears nothing rests, and so does a picture that stands for its section", () => {
    const p = words();
    const { t } = held(p);
    const hit = hitAt(t);
    const beside = frameAt(p, t, { groove: hit })!;
    const alone = frameAt(p, t, { groove: hit, off: true })!;
    expect(beside.words).toBe(true);
    expect(alone.alone).toBe(true);
    expect(beside.moves.zoom).toBeGreaterThan(1.02);
    expect(beside.moves.out).toBeGreaterThan(0.35);
    expect(beside.moves.pose[0]).not.toBe(0);
    expect(Math.hypot(...alone.moves.trail)).toBeGreaterThan(Math.hypot(...beside.moves.trail));
    expect(frameAt(p, t)!.moves).toBe(AT_REST);
    expect(frameAt(p, t, { groove: hit, still: true })!.moves).toBe(AT_REST);
    // everything else of the frame is the same with and without them (but the ink of what is thrown out, and, in a song
    // without bars, how the picture is cropped: that goes with its poses)
    expect({ ...beside, moves: null, trail: null, crop: null }).toEqual({ ...frameAt(p, t)!, moves: null, trail: null, crop: null });
  });

  it("a section's first words come onto the sheet that is up already: what the hits have set out there stays out", () => {
    // (the verse begins at 8 s, the chorus at 24; the words a little later than the section's first beat)
    for (const [open, late] of [[8, 0.6], [8, 1.1], [24, 0.6], [24, 1.1]] as const)
      for (const style of ["print", "collage"] as const) {
        const line = (id: string, text: string, start: number, end: number): LyricLine => ({ id, text, start, end });
        const p = shown([...(open === 24 ? [line("a", "把燈調暗", 10, 12)] : []), line("b", "我們把名字寫進風裡面", open + late, open + late + 4)], { style });
        const at = (t: number) => frameAt(p, t, { bars: true, groove: grooveAt(BEATS, p.plan!, t, true) ?? undefined })!;
        const empty = at(open + late - 0.02);
        const sung = at(open + late + 0.01);
        expect([empty.words, empty.alone, sung.words]).toEqual([false, false, true]);
        const name = `${style} ${open} ${late}`;
        expect(empty.moves.out, name).toBeGreaterThan(0.3);
        expect(sung.moves.out, name).toBeCloseTo(empty.moves.out, 1);
        expect(Math.abs(sung.moves.zoom - empty.moves.zoom), name).toBeLessThan(0.012);
        // …and it only ever grows until the sheet is turned
        const run = Array.from({ length: 20 }, (_, k) => at(open + late + 0.01 + k / 20));
        run.slice(1).forEach((f, i) => run[i].moves.print === f.moves.print && expect(f.moves.out, `${name} ${i}`).toBeGreaterThanOrEqual(run[i].moves.out - 0.05));
      }
  });

  it("pressing 循環段落 is not seen: until the next section's early word would have come, every frame is the one it was (round 46)", () => {
    const line = (id: string, text: string, start: number, end: number): LyricLine => ({ id, text, start, end });
    // the chorus is 24 to 40 s; the section after it is sung a second before its bar line
    const next = line("z", "再靠近一點", 39, 44);
    const songs = { bare: [line("a", "把燈調暗", 12, 15), next], sung: [line("a", "把燈調暗", 25, 27), line("b", "等待有人把它點燃", 34.5, 37.6), next] };
    for (const style of POSTER_STYLES)
      for (const [name, lines] of Object.entries(songs)) {
        const p = shown(lines, { style });
        const at = (t: number, among: SectionRange | null) => frameAt(p, t, { bars: true, groove: grooveAt(BEATS, p.plan!, t, true) ?? undefined, among });
        for (let t = 24; t < 39; t += 0.4) expect(at(t, [0, 2]), `${style} ${name} ${t.toFixed(1)}`).toEqual(at(t, null));
      }
  });

  it("a sheet that has just come is not turned at once; the hit it comes on, and every one after it, sets out a print", () => {
    const p = words();
    const { line } = held(p);
    const t = line.start! + 0.2;
    // (the bar begins 0.15 s after the line did: too near its coming)
    const near = frameAt(p, t, { groove: hitAt(t, [struck(line.start! + 0.15)]) })!;
    expect(near.moves.pose).toEqual([0, 0, 0]);
    expect(near.moves.zoom).toBeLessThan(1.02);
    expect(near.moves.out).toBeGreaterThan(0.35);
    const outs = [0, 0.5, 1, 1.5].map((k) => frameAt(p, t + k, { groove: hitAt(t + k, [struck(line.start! + 0.02)]) })!.moves.out);
    outs.slice(1).forEach((o, i) => expect(o).toBeGreaterThan(outs[i] + 0.3));
    // …and on a live stage it is as old as the wall says, whatever the song's clock is
    const live = frameAt(p, t, { groove: hitAt(503, [struck(502)]), up: { at: 500, now: 503 } })!;
    expect(live.moves.pose[0]).not.toBe(0);
    expect(frameAt(p, t, { groove: hitAt(503, [struck(502)]), up: { at: 501.5, now: 503 } })!.moves.pose).toEqual([0, 0, 0]);
  });

  it("a band on stage: the wall goes through its plates on the bars that are counted there, and keeps the one it has when nobody counts", () => {
    const p = shown([], { style: "print" });
    const chorus = p.plan!.sections.findIndex((s) => s.kind === "chorus");
    const t = p.plan!.sections[chorus].start;
    // (the sheet has been up since 500; the bars have fallen every two seconds from 501 on)
    const starts = Array.from({ length: 40 }, (_, i) => 501 + 2 * i);
    const at = (now: number, until = now) => {
      const known = starts.filter((s) => s <= until);
      const count = known.length ? { bars: { starts: known, length: 2 }, at: Math.min(now, until) } : null;
      return frameAt(p, t, { section: chorus, running: false, up: { at: 500, now, count } })!;
    };
    expect(at(500.5).plate).toBe(0);
    const plates = Array.from({ length: 320 }, (_, i) => ({ now: 501 + i / 5, n: at(501 + i / 5).plate }));
    const cuts = plates.filter((x, i) => i > 0 && x.n !== plates[i - 1].n);
    // (a phrase of a loud section: two twos and four ones, and every plate begins with a bar)
    expect(cuts.slice(0, 6).map((c) => c.now - 501)).toEqual([4, 8, 10, 12, 14, 16].map((x) => expect.closeTo(x, 6)));
    cuts.forEach((c, i) => expect(c.n).toBe(i + 1));
    // …each of them another print, as they are where the song is played
    expect(new Set(plates.map((x) => x.n)).size).toBeGreaterThan(20);
    expect(at(505.1).subject).not.toBe(at(503).subject);
    // the count stops at the sixth bar: a minute later the wall still has that bar's plate
    expect(at(572, 511.4).plate).toBe(at(511.4).plate);
    // nobody has counted yet, or words are up: nothing of all this
    expect(frameAt(p, t, { section: chorus, running: false, up: { at: 500, now: 560 } })!.plate).toBe(0);
    // (a picture that has been up for a bar is turned by a hit as it is on a song's own plates, not in the first moment of one)
    const pose = (now: number, hit: number) => frameAt(p, t, { section: chorus, running: false, groove: hitAt(now, [struck(hit)]), up: { at: 500, now, count: { bars: { starts: starts.filter((s) => s <= now), length: 2 }, at: now } } })!.moves.pose[0];
    expect(pose(507.4, 507)).not.toBe(0);
    expect(pose(505.9, 505.5)).toBe(0);
  });

  it("what is thrown out is printed in an ink the sheet has, seen on its ground", () => {
    const p = words();
    const { t } = held(p);
    const f = frameAt(p, t, { groove: hitAt(t) })!;
    expect(f.moves.trailInk).not.toBeNull();
    expect(f.trail).toEqual(parseHex(f.moves.trailInk!));
    expect(f.trail).not.toEqual(f.ground);
  });

  it("one large character takes the smallest step", () => {
    const p = shown([], { style: "print", subject: undefined, glyph: "海" });
    const f = frameAt(p, 20, { groove: hitAt(20, [struck(19.98)]) })!;
    expect(f.moves.zoom).toBeGreaterThan(1);
    expect(f.moves.zoom).toBeLessThanOrEqual(1 + REACH.near.letter + 0.01);
  });

  it("the designer's own number says how much (audioReactivity 0: nothing)", () => {
    const p = words();
    const quiet = { ...p, plan: { ...p.plan!, sections: p.plan!.sections.map((s) => ({ ...s, sceneParams: { ...s.sceneParams, audioReactivity: 0 } })) } };
    expect(frameAt(quiet, 20, { groove: hitAt(20) })!.moves).toBe(AT_REST);
  });
});
