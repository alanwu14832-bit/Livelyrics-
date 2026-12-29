// 音樂祭看板: the poster is laid over a design and never written into it.

import { describe, expect, it } from "vitest";
import { composeProjectLine } from "../type/prepare";
import { posterFaces } from "../type/poster";
import { normalizeTypeSystem } from "../type/normalize";
import { resolveLine } from "../type/resolve";
import { approxMeasure } from "../type/text";
import { validateProgram } from "../stage/program/validate";
import { createDemoProject } from "../stage/demo";
import { offlineSceneFrame } from "../stage/offline";
import { LIBRARY_IDS } from "../stage/sculpture/library";
import type { DesignPlan, Project, SceneProgram, TypeSystem } from "../types";
import { lineIndexAt, sectionIndexAt } from "../timeline";
import { posterFrame } from "./frame";
import { INK_SETS } from "./inks";
import { POSTER_STYLES, type Poster } from "./spec";
import { activePoster, POSTER_SOURCE, posterProject, posterState, posterViewOf, wallModel } from "./view";

function freeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) freeze(v);
  }
  return x;
}
const PRINT: Poster = { on: true, style: "print", inks: "cobalt", subject: "none", glyph: "風", vary: 2 };

/** The demo song with a poster over it, frozen: a write anywhere throws. */
function project(poster: unknown = PRINT, change: (p: Project) => void = () => {}): Project {
  const p = createDemoProject();
  p.plan!.poster = poster as DesignPlan["poster"];
  change(p);
  return freeze(p);
}
function withType(p: Project) {
  const { lines } = p.lyrics;
  const { system } = normalizeTypeSystem({ voice: "mv-card" }, { lines, sections: p.plan!.sections, duration: p.meta.duration, voice: "mv-card" });
  const typed: TypeSystem = { ...system, lines: system.lines.map((l, i) => (i === 1 ? { ...l, edit: { dx: 0.12, scale: 0.8 } as never } : l)) };
  p.plan!.typeSystem = typed;
}
const PROGRAM: SceneProgram = {
  version: 1,
  engine: "claude",
  title: "風裡的字",
  concept: "一盞一盞亮起來",
  source: "vec3 scene(vec2 fc) { return uBg; }",
  sections: [],
  keyMoment: null,
  enabled: true,
} as SceneProgram;

describe("posterProject", () => {
  it("gives the project itself when there is no poster, it is off, or its style is unknown", () => {
    for (const p of [project(null), project(PRINT, (x) => delete x.plan!.poster), project({ ...PRINT, on: false }), project({ ...PRINT, style: "neon" }), project(PRINT, (x) => (x.plan = null))]) {
      expect(posterProject(p)).toBe(p);
      expect(posterViewOf(posterProject(p).plan)).toBeNull();
      expect(activePoster(p.plan)).toBeNull();
    }
    expect(posterProject(null)).toBeNull();
  });

  it("gives the same object for the same input, frame after frame, and its own result back", () => {
    const p = project();
    const a = posterProject(p);
    expect(posterProject(p)).toBe(a);
    expect(posterProject(a)).toBe(a);
    // another wrapper of the same plan and lyric (a re-render): the same derived plan
    const b = posterProject(freeze({ ...p }));
    expect(b.plan).toBe(a.plan);
    // …and a new one when the lyric, the title or the plan changed
    expect(posterProject({ ...p, lyrics: { ...p.lyrics, lines: [...p.lyrics.lines] } }).plan).not.toBe(a.plan);
    expect(posterProject({ ...p, meta: { ...p.meta, title: "另一首" } }).plan).not.toBe(a.plan);
    expect(posterProject({ ...p, plan: { ...p.plan!, poster: { ...PRINT, vary: 3 } } }).plan).not.toBe(a.plan);
  });

  it("never changes the project: every style over a frozen one, with and without a type system and a scene program", () => {
    for (const style of POSTER_STYLES)
      for (const full of [false, true]) {
        const p = project({ ...PRINT, style }, (x) => {
          if (!full) return;
          withType(x);
          x.plan!.sceneProgram = structuredClone(PROGRAM);
        });
        const before = JSON.stringify(p);
        const q = posterProject(p);
        expect(q).not.toBe(p);
        expect(q.plan).not.toBe(p.plan);
        expect(JSON.stringify(p)).toBe(before);
        expect(q.plan!.poster).toEqual(p.plan!.poster);
        const v = posterViewOf(q.plan)!;
        expect(v.poster).toEqual({ ...PRINT, style });
        expect(v.table.lines).toHaveLength(p.lyrics.lines.length);
      }
  });

  it("the sections take their sheet's inks and cut from one to the next; times, order and media stay", () => {
    const p = project();
    const q = posterProject(p);
    q.plan!.sections.forEach((s, i) => {
      const own = p.plan!.sections[i];
      const pair = INK_SETS.cobalt[posterViewOf(q.plan)!.table.sections[i].state];
      expect(s).toMatchObject({ id: own.id, kind: own.kind, start: own.start, end: own.end, media: own.media ? { ...own.media, opacity: 1 } : own.media, transitionIn: "cut", lyricColor: pair.ink, colorway: [pair.ground, pair.light, pair.accent] });
    });
    // a photograph the operator let shine through at 40 % is printed like any other
    const faint = posterProject(project(PRINT, (x) => (x.plan!.sections[1].media = { assetId: "a1", treatment: "full", fit: "cover", opacity: 0.4, blend: "normal" } as never)));
    expect(faint.plan!.sections[1].media).toMatchObject({ assetId: "a1", opacity: 1 });
    expect(q.plan!.keyVisual).toBe(p.plan!.keyVisual);
    expect(q.plan!.cues).toBe(p.plan!.cues);
    expect(q.lyrics).toBe(p.lyrics);
  });

  it("the words take the style's faces, without texture, ornaments or a seal", () => {
    for (const style of POSTER_STYLES) {
      const ts = posterProject(project({ ...PRINT, style }, withType)).plan!.typeSystem!;
      const faces = posterFaces(style, INK_SETS[PRINT.inks].heat);
      expect(ts.fonts).toEqual({ cjk: faces.cjk, latin: faces.latin });
      expect(ts.weight).toBe(faces.weight);
      expect([ts.params.texture, ts.params.ornament, ts.ornaments, ts.seal]).toEqual([0, 0, [], ""]);
    }
  });

  it("a calm song's 網點海報 is set in a heavy Ming, a loud one's in a black gothic", () => {
    const face = (inks: string) => posterProject(project({ ...PRINT, inks }, withType)).plan!.typeSystem!.fonts.cjk;
    expect(face("cobalt")).toBe("noto-serif-tc");
    expect(face("ember")).toBe("noto-sans-tc");
  });

  it("keeps what the operator did to a line: the edit reaches the sheet", () => {
    const p = project(PRINT, withType);
    const q = posterProject(p);
    expect(q.plan!.typeSystem!.lines).toEqual(p.plan!.typeSystem!.lines);
    expect(q.plan!.lines).toBe(p.plan!.lines);
    const plan = q.plan as DesignPlan & { typeSystem: TypeSystem };
    const res = resolveLine(plan, q.lyrics.lines, 1, { duration: q.meta.duration })!;
    expect(res.hint.dx).toBeCloseTo(0.12, 6);
    expect(res.hint.scale).toBeCloseTo(0.8, 6);
    const canvas = { width: 1920, height: 1080, safe: q.output!.lyricSafe };
    const edited = composeProjectLine(plan, q.lyrics.lines, 1, canvas, approxMeasure, { duration: q.meta.duration })!.comp;
    const plain = composeProjectLine(plan, q.lyrics.lines, 1, canvas, approxMeasure, { duration: q.meta.duration, generated: true })!.comp;
    expect(edited.poster).toBeDefined();
    expect(edited.minReadable / plain.minReadable).toBeCloseTo(0.8, 4);
    expect(edited.readBounds.x + edited.readBounds.w / 2 - plain.readBounds.x - plain.readBounds.w / 2).toBeCloseTo(0.12 * 1920, 2);
  });

  it("every line of the song is composed as a sheet, in every style", () => {
    for (const style of POSTER_STYLES) {
      const q = posterProject(project({ ...PRINT, style }));
      const plan = q.plan as DesignPlan & { typeSystem: TypeSystem };
      const looks = posterViewOf(plan)!.table.lines;
      q.lyrics.lines.forEach((_, i) => {
        const made = composeProjectLine(plan, q.lyrics.lines, i, { width: 1920, height: 1080, safe: q.output!.lyricSafe }, approxMeasure, { duration: q.meta.duration })!;
        expect(made.comp.poster!.look).toBe(looks[i]);
        expect(made.comp.pieces.length).toBeGreaterThan(0);
      });
    }
  });

  it("the character is the poster's, else the first Han character of the title, else its first letter as a capital", () => {
    const glyph = (g: string, title: string) => posterViewOf(posterProject(project({ ...PRINT, glyph: g }, (p) => (p.meta.title = title))).plan)!.glyph;
    expect(glyph("風", "示範之歌")).toBe("風");
    expect(glyph("", "The 夜 Song")).toBe("夜");
    expect(glyph("", "River Stones")).toBe("R");
    expect(glyph("", "«ánimo»")).toBe("Á");
    expect(glyph("", "…")).toBe("");
  });

  it("what is printed: a library model by its id, nothing when asked for nothing or the song has no model", () => {
    const subject = (s: string) => posterViewOf(posterProject(project({ ...PRINT, subject: s })).plan)!.subject;
    expect(subject("none")).toBeNull();
    expect(subject("own")).toBeNull();
    for (const id of LIBRARY_IDS) expect(subject(id), id).not.toBeNull();
  });

  it("the model on the wall is the same one asked of the stored design as of the poster over it, and the design's own without one", () => {
    const own = { ...PROGRAM, sculpture: { library: "lantern" } } as SceneProgram;
    const names = (poster: unknown, change: (p: Project) => void = () => {}) => {
      const p = project(poster, (x) => {
        x.plan!.sceneProgram = structuredClone(own);
        change(x);
      });
      return [wallModel(p.plan)?.baked, wallModel(posterProject(p).plan)?.baked];
    };
    expect(names({ ...PRINT, subject: "umbrella" })).toEqual(["umbrella", "umbrella"]);
    expect(names({ ...PRINT, subject: "own" })).toEqual(["lantern", "lantern"]);
    expect(names(PRINT)).toEqual([undefined, undefined]);
    // 電影感: the design's picture, as long as it is on
    expect(names({ ...PRINT, subject: "umbrella", on: false })).toEqual(["lantern", "lantern"]);
    expect(names(null, (p) => (p.plan!.sceneProgram!.enabled = false))).toEqual([undefined, undefined]);
    expect(names(null, (p) => delete p.plan!.sceneProgram!.sculpture)).toEqual([undefined, undefined]);
    expect(wallModel(null)).toBeNull();
  });

  it("a song without lyrics or a duration still has its sheets", () => {
    const p = project(PRINT, (x) => {
      x.lyrics = { source: "none", synced: false, lines: [] };
      x.meta.duration = 0;
      x.analysis = null;
    });
    const v = posterViewOf(posterProject(p).plan)!;
    expect(v.duration).toBe(p.plan!.sections.at(-1)!.end);
    expect(v.table.lines).toEqual([]);
    expect(v.table.sections).toHaveLength(p.plan!.sections.length);
  });

  it("knows every beat of the song, from its start to its end, and takes a new analysis for a new song", () => {
    const beats = Array.from({ length: 60 }, (_, i) => 3.1 + i * 0.5);
    const p = project(PRINT, (q) => {
      q.analysis = { ...q.analysis!, bpm: 120, beats };
    });
    const got = posterViewOf(posterProject(p).plan)!.beats;
    // (the grid goes on before the first beat that was heard and after the last)
    expect(got[0]).toBeLessThanOrEqual(0);
    expect(got[0]).toBeGreaterThan(-0.5);
    expect(got[got.length - 1]).toBeGreaterThan(p.meta.duration - 0.5);
    expect(got[got.length - 1]).toBeLessThanOrEqual(p.meta.duration);
    for (let i = 1; i < got.length; i++) expect(got[i] - got[i - 1]).toBeCloseTo(0.5, 6);
    for (const b of beats) expect(got.some((x) => Math.abs(x - b) < 1e-9)).toBe(true);
    // the same design with another analysis of the song: its own beats
    const again = posterViewOf(posterProject({ ...p, analysis: { ...p.analysis!, bpm: 100, beats: [] } }).plan)!.beats;
    expect(again[1] - again[0]).toBeCloseTo(0.6, 6);
    // …and none where the song has no tempo
    expect(posterViewOf(posterProject({ ...p, analysis: { ...p.analysis!, bpm: 0, beats: [] } }).plan)!.beats).toEqual([]);
    expect(posterViewOf(posterProject({ ...p, analysis: null } as Project).plan)!.beats).toEqual([]);
  });

  it("a line that turns its page does so on a beat of the song, wherever the line stands in it", () => {
    const text = "就算整個世界都睡著了 我們還醒著 在這條路上一直開一直開";
    const at = (start: number, beats: number[]) => {
      const p = project({ ...PRINT, style: "billboard" }, (q) => {
        const loud = q.plan!.sections.find((s) => s.energy >= 0.8)!;
        q.lyrics = { source: "user", synced: true, lines: [{ id: "l0", text, start: loud.start + start, end: loud.start + start + 9 }] };
        q.analysis = { ...q.analysis!, bpm: beats.length ? 120 : 0, beats: beats.map((b) => loud.start + start + b) };
      });
      const q = posterProject(p);
      const plan = q.plan as Parameters<typeof composeProjectLine>[0];
      return composeProjectLine(plan, q.lyrics.lines, 0, { width: 1920, height: 1080, safe: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } }, approxMeasure, { duration: q.meta.duration, songTitle: q.meta.title })!.comp.poster!.then;
    };
    const free = at(0.5, []);
    if (!free) throw new Error("the line fits on one sheet: the test needs a longer one");
    // (a grid shifted against the line by a tenth of a second at a time: the page turns on it each time, before the word)
    for (let shift = 0; shift < 0.5; shift += 0.1) {
      const beats = Array.from({ length: 20 }, (_, i) => shift + i * 0.5);
      const turn = at(0.5, beats)!.at;
      const near = Math.min(...beats.map((b) => Math.abs(b - turn)));
      expect(near < 1e-6 || Math.abs(turn - free.at) < 1e-6, `${shift}: ${turn}`).toBe(true);
      expect(Math.abs(turn - free.at)).toBeLessThan(0.36);
    }
  });

  it("the flat program behind it keeps the scene program's contract, one entry per section, and the design's own words", () => {
    const checked = validateProgram(POSTER_SOURCE);
    expect(checked).toMatchObject({ ok: true, warnings: [] });
    const bare = posterProject(project()).plan!;
    expect(bare.sceneProgram!.source).toBe(POSTER_SOURCE);
    expect(bare.sceneProgram!.enabled).toBe(true);
    expect(bare.sceneProgram!.sections.map((s) => s.sectionId)).toEqual(bare.sections.map((s) => s.id));
    const full = posterProject(project(PRINT, (p) => (p.plan!.sceneProgram = structuredClone(PROGRAM)))).plan!;
    expect(full.sceneProgram).toMatchObject({ title: PROGRAM.title, concept: PROGRAM.concept, engine: "claude", source: POSTER_SOURCE });
  });
});

describe("posterState", () => {
  const p = project(PRINT, (x) => {
    x.lyrics.lines = [
      { id: "l0", text: "把燈調暗", start: 10, end: 12 },
      { id: "l1", text: "夜太長", start: 12.8, end: 14 },
    ];
  });
  const at = (t: number, over: object = {}) => ({ mode: "track" as const, lineIndex: null, sectionIndex: 1, t, ...over });

  it("keeps the line just sung on the wall until the next sheet is up", () => {
    const wall = posterProject(p);
    expect(posterState(wall, at(12.4), 12.4).lineIndex).toBe(0);
    expect(posterState(wall, at(20), 20).lineIndex).toBeNull();
    // the section is found from the time where the state names none
    expect(posterState(wall, at(12.4, { sectionIndex: null }), 12.4).lineIndex).toBe(0);
    // the export asks the same
    expect(offlineSceneFrame(wall, 12.4, { at: () => 0, raw: () => 0, energyAt: () => 0, ahead: () => 0 }).state.lineIndex).toBe(0);
  });

  it("a live stage shows the same sheets as the file, one after the other, although what it is told is up to 33 ms old", { timeout: 60_000 }, () => {
    // lines that end before the next one starts, a ♪, a line sung into the chorus and one right at its start
    const sung = (gap: number) => {
      const starts = [8.3, 10.9, 13.1, 15.7, 18.2, 20.6, 22.9, 25.21, 27.9, 30.3, 33.1, 36.4, 41.2, 48.6, 51.3, 54.1];
      return starts.map((start, i) => ({ id: `l${i}`, text: i === 4 ? "♪" : `第${i}句把燈調暗`, start, end: i === 6 ? 24.4 : (starts[i + 1] ?? 57) - gap }));
    };
    for (const style of ["print", "billboard", "matrix"] as const)
      for (const gap of [0.1, 0.35, 0.9, 1.6]) {
        const wall = posterProject(project({ ...PRINT, style }, (x) => (x.lyrics.lines = sung(gap))))!;
        const plan = wall.plan!;
        const view = posterViewOf(plan)!;
        const T = wall.meta.duration;
        const told = (t: number) => ({ mode: "track" as const, playing: true, t, lineIndex: lineIndexAt(wall.lyrics, t, T), sectionIndex: sectionIndexAt(plan, t) });
        const seen = (state: ReturnType<typeof told>, t: number) => {
          const s = posterState(wall, state, state.t);
          const f = posterFrame({ view, plan, sectionIndex: s.sectionIndex, lineIndex: s.lineIndex, t, read: state.t, beat: 0, beatIndex: 0, master: 1 })!;
          return `${s.sectionIndex} ${s.lineIndex} ${f.alone ? "alone" : f.words ? "words" : "empty"} ${f.ground.map((v) => v.toFixed(2)).join()}`;
        };
        const live: string[] = [];
        const file: string[] = [];
        let state = told(0);
        for (let k = 0; k < 57 * 60; k++) {
          const t = k / 60 + 0.0071;
          if (t - state.t >= 0.033) state = told(t);
          const [a, b] = [seen(state, t), seen(told(t), t)];
          if (a !== live.at(-1)) live.push(a);
          if (b !== file.at(-1)) file.push(b);
        }
        expect(live, `${style} ${gap}`).toEqual(file);
        expect(live.length).toBeGreaterThan(sung(gap).length);
      }
  });

  it("changes nothing of a line that is sung, of what is cued by hand, or without a poster", () => {
    const wall = posterProject(p);
    for (const s of [at(12.4, { lineIndex: 1 }), at(12.4, { mode: "live" })]) expect(posterState(wall, s, 12.4)).toBe(s);
    const s = at(12.4);
    expect(posterState(project({ ...PRINT, on: false }), s, 12.4)).toBe(s);
    expect(posterState(null, s, 12.4)).toBe(s);
  });
});
