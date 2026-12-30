import { describe, expect, it } from "vitest";
import { buildProgramFragment, PROGRAM_CONTRACT_DOC, PROGRAM_PRELUDE, PROGRAM_UNIFORMS, RELATION_CODE, SECTION_KIND_CODE } from "./contract";
import { EXAMPLE_PROGRAMS, instantiateExample } from "./examples";
import { activeProgram, canvasZone, keyMomentOf, normalizeSceneProgram, normalizeZone, programSection, sectionComposition } from "./model";
import { blendProgramDraw, cutsOver, openness, programFrame, type ProgramFrameInput } from "./runtime";
import { MAX_LOOP_ITERATIONS, stripComments, validateProgram } from "./validate";
import { FALL } from "../change";
import { createDemoProject } from "../demo";
import { resolveLook } from "../resolve";
import { initialStageState } from "../protocol";
import { composeSculptureProgram } from "../sculpture/compose";
import { openOf } from "../sculpture/pose";
import { NO_PLACE, stepPlace, uvBox } from "../words-place";
import { posterProject } from "../../poster/view";
import { sectionIndexAt } from "../../timeline";

const OK_BODY = `
float wave(vec2 p) { return sin(p.x * 8.0 + uTime) * 0.5 + 0.5; }
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float v = 0.0;
  for (int i = 0; i < 4; i++) { v += wave(uv * float(i + 1)) * 0.25; }
  gFront = step(0.5, uv.x);
  return mix(uBg, uPri, v) + uAcc * typeGlow(uv, 0.01) * 0.2;
}`;

const bad = (src: string) => {
  const r = validateProgram(src);
  expect(r.ok).toBe(false);
  return r.ok ? [] : r.errors.join("\n");
};

describe("scene program validator", () => {
  it("accepts a well-formed program and strips comments (non-ASCII allowed only in comments)", () => {
    const r = validateProgram(`// 夜航：註解可以寫中文\n${OK_BODY}\n/* 區塊註解 */`);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.code).not.toMatch(/夜航|區塊/);
      expect(r.code).toContain("vec3 scene(vec2 fc)");
    }
  });

  it("refuses preprocessor directives, extensions and version lines", () => {
    expect(bad(`#extension GL_OES_standard_derivatives : enable\n${OK_BODY}`)).toMatch(/前處理/);
    expect(bad(`#define X 1.0\n${OK_BODY}`)).toMatch(/前處理/);
    expect(bad(`#version 300 es\n${OK_BODY}`)).toMatch(/前處理/);
  });

  it("refuses interface declarations, raw texture lookups and main()", () => {
    expect(bad(`uniform float uEvil;\n${OK_BODY}`)).toMatch(/uniform/);
    expect(bad(`${OK_BODY}\nvec4 peek() { return texture2D(uType, vec2(0.5)); }`)).toMatch(/取樣/);
    expect(bad(`${OK_BODY}\nvec4 peek() { return texture(uType, vec2(0.5)); }`)).toMatch(/取樣/);
    expect(bad(`${OK_BODY}\nvoid main() {}`)).toMatch(/main/);
    expect(bad(`${OK_BODY}\nfloat f() { return gl_FragCoord.x; }`)).toMatch(/gl_/);
    expect(bad(`sampler2D s;\n${OK_BODY}`)).toMatch(/取樣器/);
    expect(bad(`precision highp float;\n${OK_BODY}`)).toMatch(/精度/);
    expect(bad(`out vec4 o;\n${OK_BODY}`)).toMatch(/in／out/);
  });

  it("allows in / out qualifiers on function parameters", () => {
    expect(validateProgram(`void two(in float a, out float b) { b = a * 2.0; }\n${OK_BODY}`).ok).toBe(true);
  });

  it("refuses unbounded and oversized loops", () => {
    expect(bad(OK_BODY.replace("for (int i = 0; i < 4; i++) { v += wave(uv * float(i + 1)) * 0.25; }", "while (v < 1.0) { v += 0.1; }"))).toMatch(/while/);
    expect(bad(OK_BODY.replace("i < 4", "i < 400"))).toMatch(new RegExp(`上限 ${MAX_LOOP_ITERATIONS}`));
    expect(bad(OK_BODY.replace("i < 4", "i < int(uTime)"))).toMatch(/常數/);
    expect(bad(OK_BODY.replace("i++", "i--"))).toMatch(/無限/);
    const nested = OK_BODY.replace("for (int i = 0; i < 4; i++) {", "for (int j = 0; j < 40; j++) { for (int i = 0; i < 40; i++) {").replace("* 0.25; }", "* 0.25; } }");
    expect(bad(nested)).toMatch(/巢狀/);
    expect(bad(OK_BODY.replace("i < 4; i++", "i < 4; i += 0"))).toMatch(/步長/);
  });

  it("keeps the WebGL1 subset: no ES 3.00-only builtins, uint, bit operations or %", () => {
    expect(bad(`${OK_BODY}\nfloat r(float x) { return round(x); }`)).toMatch(/round/);
    expect(bad(`${OK_BODY}\nfloat r(float x) { return tanh(x); }`)).toMatch(/tanh/);
    expect(bad(`${OK_BODY}\nint r(int x) { return x % 2; }`)).toMatch(/%/);
    expect(bad(`${OK_BODY}\nint r(int x) { return x & 1; }`)).toMatch(/位元/);
    expect(bad(`${OK_BODY}\nuint r() { return 1u; }`)).toMatch(/uint|無號/);
    expect(bad(`${OK_BODY}\nfloat r(float x) { return dFdx(x); }`)).toMatch(/導數/);
  });

  it("requires exactly one vec3 scene(vec2) and forbids redefining the prelude", () => {
    expect(bad("vec3 other(vec2 fc) { return vec3(0.0); }")).toMatch(/缺少/);
    expect(bad("vec4 scene(vec2 fc) { return vec4(0.0); }")).toMatch(/vec3 scene/);
    expect(bad(`${OK_BODY}\nvec3 scene(vec2 q) { return vec3(1.0); }`)).toMatch(/不只一次/);
    expect(bad(`float hash12(vec2 p) { return 0.0; }\n${OK_BODY}`)).toMatch(/hash12/);
    expect(bad(`float uTime = 1.0;\n${OK_BODY}`)).toMatch(/uTime/);
  });

  it("refuses non-ASCII code, unbalanced braces and oversized sources", () => {
    expect(bad(OK_BODY.replace("float v", "float 值"))).toMatch(/ASCII/);
    expect(bad(OK_BODY.slice(0, -1))).toMatch(/大括號/);
    expect(bad(`${OK_BODY}\n${"// x\n".repeat(10)}${"float pad0 = 1.0;\n".repeat(1200)}`)).toMatch(/太長/);
    expect(bad("")).toMatch(/沒有程式碼/);
  });

  it("strips comments without joining lines", () => {
    expect(stripComments("a // b\nc /* d\ne */ f").split("\n")).toHaveLength(3);
  });
});

describe("uniform contract and prelude", () => {
  it("declares every contract uniform exactly once and documents it for Claude", () => {
    for (const u of PROGRAM_UNIFORMS) {
      const decl = new RegExp(`uniform\\s+\\w+\\s+${u};`, "g");
      expect(PROGRAM_PRELUDE.match(decl)?.length ?? 0, u).toBe(1);
      expect(PROGRAM_CONTRACT_DOC, u).toContain(u);
    }
    expect(Object.keys(SECTION_KIND_CODE)).toHaveLength(9);
    expect(RELATION_CODE).toEqual({ plain: 0, knockout: 1, behind: 2, lit: 3 });
  });

  it("wraps the body: header first, the prelude, the body after #line 1, main() last; alpha carries 1 − gFront", () => {
    const gl2 = buildProgramFragment("vec3 scene(vec2 fc) { return uBg; }", true);
    expect(gl2.startsWith("#version 300 es")).toBe(true);
    expect(gl2.indexOf("uniform vec2 uRes;")).toBeLessThan(gl2.indexOf("#line 1"));
    expect(gl2.indexOf("#line 1")).toBeLessThan(gl2.indexOf("vec3 scene(vec2 fc)"));
    expect(gl2.trim().endsWith("}")).toBe(true);
    expect(gl2).toMatch(/1\.0 - clamp\(gFront, 0\.0, 1\.0\)/);
    const gl1 = buildProgramFragment("vec3 scene(vec2 fc) { return uBg; }", false);
    expect(gl1).toContain("gl_FragColor");
    expect(gl1).not.toContain("#version");
  });
});

describe("example programs", () => {
  it("every example passes the validator and covers the main kinds", () => {
    for (const ex of EXAMPLE_PROGRAMS) {
      const r = validateProgram(ex.source);
      expect(r.ok ? [] : r.errors, ex.id).toEqual([]);
      expect(ex.byKind.verse && ex.byKind.chorus, ex.id).toBeTruthy();
    }
    expect(EXAMPLE_PROGRAMS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(EXAMPLE_PROGRAMS.map((e) => e.id)).size).toBe(EXAMPLE_PROGRAMS.length);
  });

  it("instantiates onto a plan: one state per section, by kind", () => {
    const demo = createDemoProject();
    const prog = instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!);
    expect(prog.sections.map((s) => s.sectionId)).toEqual(demo.plan!.sections.map((s) => s.id));
    const n = normalizeSceneProgram(prog, { sections: demo.plan!.sections });
    expect(n?.sections).toHaveLength(demo.plan!.sections.length);
  });
});

describe("program normalization and composition", () => {
  const demo = createDemoProject();
  const sections = demo.plan!.sections;

  it("drops a program that fails the validator (the plan keeps its built-in scenes)", () => {
    const repairs: string[] = [];
    expect(normalizeSceneProgram({ source: "#extension X : enable\nvec3 scene(vec2 fc){return vec3(0.0);}", sections: [] }, { sections, repairs })).toBeNull();
    expect(repairs.join()).toMatch(/內建場景/);
    expect(normalizeSceneProgram(null)).toBeNull();
  });

  it("clamps values, fills missing sections by kind, keeps the switch", () => {
    const repairs: string[] = [];
    const n = normalizeSceneProgram(
      { engine: "claude", title: "x", concept: "y", source: OK_BODY, enabled: false, sections: [{ sectionId: sections[0].id, mode: 9, params: [2, -1, 0.5], zone: { x: -1, y: 0.9, w: 0.05, h: 3 }, relation: "nope", note: 3 }] },
      { sections, repairs },
    )!;
    expect(n.enabled).toBe(false);
    expect(n.sections[0].mode).toBe(3);
    expect(n.sections[0].params).toEqual([1, 0, 0.5, KIND_DEFAULTS_OF(sections[0].kind)[3]]);
    expect(n.sections[0].relation).toBe("plain");
    const z = n.sections[0].zone;
    expect(z.x).toBeGreaterThanOrEqual(0.04);
    expect(z.w).toBeGreaterThanOrEqual(0.3);
    expect(z.y + z.h).toBeLessThanOrEqual(0.94 + 1e-9);
    expect(n.sections).toHaveLength(sections.length);
    const chorus = sections.findIndex((s) => s.kind === "chorus");
    expect(n.sections[chorus].mode).toBe(2);
    expect(repairs.join()).toMatch(/補上/);
    expect(activeProgram({ ...demo.plan!, sceneProgram: n })).toBeNull();
    expect(activeProgram({ ...demo.plan!, sceneProgram: { ...n, enabled: true } })).not.toBeNull();
  });

  it("programSection falls back by kind for a section the program does not know (a re-designed plan)", () => {
    const prog = instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!);
    const s = programSection({ ...prog, sections: [] }, { id: "s99", kind: "chorus" }, 99);
    expect(s.mode).toBe(2);
  });

  it("zones: clamped to the canvas; a side zone becomes a band on a tall canvas, alternating top and bottom", () => {
    const z = normalizeZone({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 });
    expect(z.x + z.w).toBeLessThanOrEqual(0.96 + 1e-9);
    expect(z.y + z.h).toBeLessThanOrEqual(0.94 + 1e-9);
    const left = canvasZone({ x: 0.08, y: 0.1, w: 0.4, h: 0.6 }, 9 / 16);
    const right = canvasZone({ x: 0.52, y: 0.1, w: 0.4, h: 0.6 }, 9 / 16);
    expect(left.w).toBeGreaterThan(0.8);
    expect(left.y).toBeLessThan(0.3);
    expect(right.y).toBeGreaterThanOrEqual(0.5);
    expect(canvasZone(left, 16 / 9)).toEqual(left);
  });

  it("the type engine reads the zone only with an active program", () => {
    expect(sectionComposition(demo.plan, 0)).toBeNull();
    const prog = instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!);
    const plan = { ...demo.plan!, sceneProgram: prog };
    expect(sectionComposition(plan, 0)?.zone).toBeTruthy();
    expect(sectionComposition({ ...plan, sceneProgram: { ...prog, enabled: false } }, 0)).toBeNull();
  });

  it("the key moment is the program's own, else 60 % into the first chorus", () => {
    const chorus = sections.find((s) => s.kind === "chorus")!;
    expect(keyMomentOf(demo.plan!, demo.meta.duration)).toBeCloseTo(chorus.start + (chorus.end - chorus.start) * 0.6);
    const prog = { ...instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!), keyMoment: 12 };
    expect(keyMomentOf({ ...demo.plan!, sceneProgram: prog }, demo.meta.duration)).toBe(12);
  });

  it("programFrame: per-section uniforms; an operator scene override or a disabled key shows the built-in scene", () => {
    const prog = instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!);
    const project = { ...demo, plan: { ...demo.plan!, sceneProgram: prog } };
    const chorusIdx = sections.findIndex((s) => s.kind === "chorus");
    const t = sections[chorusIdx].start + 1;
    const state = { ...initialStageState(project.id), t, sectionIndex: chorusIdx };
    const look = resolveLook(project, state, t);
    const pd = programFrame({ project, look, t, beat: 0.5, beatIndex: 6, master: 1, place: stepPlace(NO_PLACE, uvBox([0.1, 0.2, 0.4, 0.3]), 1, 0), typeAmt: 1 })!;
    expect(pd).not.toBeNull();
    expect(pd.mode).toBe(2);
    expect(pd.sectionKind).toBe(SECTION_KIND_CODE.chorus);
    expect(pd.bar).toBeCloseTo((2 + 0.5) / 4);
    // y flips to GL's uv (y up)
    expect(pd.typeBox[1]).toBeCloseTo(0.7);
    expect(pd.typeBox[3]).toBeCloseTo(0.8);
    expect(pd.zone[3]).toBeGreaterThan(pd.zone[1]);
    const forced = resolveLook(project, { ...state, overrides: { ...state.overrides, scene: "rain" } }, t);
    expect(programFrame({ project, look: forced, t, beat: 0, beatIndex: 0, master: 1, place: NO_PLACE, typeAmt: 0 })).toBeNull();
    // 音樂祭看板: its picture follows the beat of the song's own grid, not how many this window has counted
    const wall = posterProject({ ...project, plan: { ...project.plan!, poster: { on: true, style: "print", inks: "ember", subject: "umbrella", glyph: "雨", vary: 0 } } })!;
    // (`count`: this window's own count of beats; `track`: the stage follows the song's own clock)
    const posterAt = (at: number, count: number, track: boolean, still = false) => {
      const section = sectionIndexAt(wall.plan!, at);
      const on = resolveLook(wall, { ...initialStageState(wall.id), t: at, sectionIndex: section }, at);
      return programFrame({ project: wall, look: on, t: at, beat: 0, beatIndex: count, songAt: track ? at : null, still, master: 1, place: NO_PLACE, typeAmt: 0 })!.poster!;
    };
    const mid = sections[chorusIdx].start + 9;
    expect(posterAt(mid, 3, true).crop).toEqual(posterAt(mid, 999, true).crop);
    expect(posterAt(mid, 3, true).subject).toEqual(posterAt(mid, 999, true).subject);
    expect(posterAt(mid, 3, true).plate).toBeGreaterThan(2);
    // a new plate, and a new angle, with the song's bars (poster/plates.ts); one picture for a section is its first
    const yaws = Array.from({ length: 14 }, (_, i) => posterAt(sections[chorusIdx].start + 0.5 + i, 0, true).subject!.camera.yaw);
    expect(yaws.filter((v, i, a) => a.indexOf(v) === i).length).toBeGreaterThan(3);
    expect(posterAt(mid, 3, true, true)).toMatchObject({ plate: 0, subject: posterAt(sections[chorusIdx].start + 0.5, 0, true).subject });
    // without the song's bars (lines cued by hand, a song without a grid) the wall keeps to its first plate and turns with the window's count
    expect(posterAt(mid, 40, false).plate).toBe(0);
    expect(posterAt(mid, 40, false).crop).toEqual(posterAt(mid, 47, false).crop);
    expect(posterAt(mid, 40, false).subject).not.toEqual(posterAt(mid, 8, false).subject);
    expect(programFrame({ project, look, t, beat: 0, beatIndex: 0, master: 1, place: NO_PLACE, typeAmt: 0, disabled: new Set([pd.key]) })).toBeNull();
  });

  it("a picture that is frozen has the song's numbers of the moment it stands at, and one that goes on has the song's (round 46)", () => {
    const project = { ...demo, plan: { ...demo.plan!, sceneProgram: instantiateExample(EXAMPLE_PROGRAMS[0], demo.plan!) } };
    const i = sections.findIndex((s) => s.kind === "chorus");
    const s = sections[i];
    const look = resolveLook(project, { ...initialStageState(project.id), t: s.start + 9, sectionIndex: i }, s.start + 9);
    const of = (t: number, at?: number) => {
      const pd = programFrame({ project, look, t, at, beat: 0, beatIndex: 0, master: 1, place: NO_PLACE, typeAmt: 0 })!;
      return [pd.songTime, pd.songProgress, pd.sectionProgress];
    };
    expect(of(s.start + 9)[2]).toBeCloseTo(9 / (s.end - s.start), 6);
    expect(of(s.start + 9, s.start + 2)).toEqual(of(s.start + 2));
    expect(of(s.start + 9, s.start + 2)).not.toEqual(of(s.start + 9));
  });
});

describe("立體主角 where a section comes (round 47)", () => {
  const demo = createDemoProject();
  const sections = demo.plan!.sections;
  const project = { ...demo, plan: { ...demo.plan!, sceneProgram: composeSculptureProgram({ model: "peony", sections: sections.map(({ id, kind, energy }) => ({ id, kind, energy })), seed: 11 }) } };
  const at = (t: number, i: number, more: Partial<ProgramFrameInput> = {}, song = project) =>
    programFrame({ project: song, look: resolveLook(song, { ...initialStageState(song.id), t, sectionIndex: i }, t), t, beat: 0, beatIndex: 0, master: 1, place: NO_PLACE, typeAmt: 0, songAt: t, ...more })!;
  const open = (i: number) => at(sections[i].end - 0.1, i).params[0];
  const chorus = sections.findIndex((s) => s.kind === "chorus");
  const { start } = sections[chorus];

  it("a chorus is lit and framed with its first beat, and the model opens over the bar that follows", () => {
    // (the demo song has 120 beats a minute: a bar is two seconds)
    expect(at(start, chorus).unfolding).toEqual({ parts: openOf(open(chorus - 1)), frame: open(chorus) });
    const way = Array.from({ length: 60 }, (_, k) => at(start + k / 30, chorus).unfolding!.parts);
    // (at an even pace: each of its parts eases its own stretch)
    way.forEach((x, k) => expect(x, `frame ${k}`).toBeCloseTo(way[0] + ((openOf(open(chorus)) - way[0]) * k) / 60, 5));
    expect(at(start + 2, chorus).unfolding).toBeUndefined();
    // its light and its colours are there with its framing: a lantern as large as the chorus, still in the verse's green on
    // its way to blue, was a flash of green ahead of the chorus
    const [was, is] = [at(start, chorus - 1), at(start + 0.05, chorus)];
    expect(cutsOver(was, is, 0)).toBe(true);
    expect(blendProgramDraw(was, is, 0.05, 0)).toBe(is);
    // (where the music lets go nothing is cut to)
    expect(cutsOver(was, is, 0.5)).toBe(false);
  });

  it("a louder section that is framed as the one before it goes there softly: its light and colours on the way, its opening on its own", () => {
    const i = sections.findIndex((_, k) => k > 0 && at(sections[k].start + 0.05, k).unfolding && at(sections[k].start + 0.05, k).unfolding!.frame == null && Math.abs(open(k) - open(k - 1)) > 0.01);
    expect(i).toBeGreaterThan(0);
    const [was, is] = [at(sections[i].start, i - 1), at(sections[i].start + 0.05, i)];
    expect(cutsOver(was, is, 0)).toBe(false);
    const now = blendProgramDraw(was, is, 0.3, 0);
    expect(now.params[0]).toBeGreaterThan(Math.min(open(i - 1), open(i)));
    expect(now.params[0]).toBeLessThan(Math.max(open(i - 1), open(i)));
    expect(now.unfolding).toEqual(is.unfolding);
  });

  it("a slow song's bar is held to two seconds and a fast one's to 1.6, and a short section has it open by its middle", () => {
    const bpm = (n: number) => ({ ...project, analysis: { ...project.analysis!, bpm: n } });
    const over = (song: typeof project) => Array.from({ length: 90 }, (_, k) => k / 30).find((s) => !at(start + s, chorus, {}, song).unfolding);
    expect(over(bpm(60))).toBeCloseTo(2, 1);
    expect(over(bpm(135))).toBeCloseTo(240 / 135, 1);
    expect(over(bpm(230))).toBeCloseTo(1.6, 1);
    const short = { ...project, plan: { ...project.plan, sections: sections.map((s, i) => (i === chorus ? { ...s, end: s.start + 1.6 } : s)) } };
    expect(over(short)).toBeCloseTo(0.8, 1);
  });

  it("nothing of it where the music lets go, where the section is cut to, and in one picture that stands for the section", () => {
    const falls = sections.findIndex((s, i) => i > 0 && sections[i - 1].energy - s.energy >= FALL);
    expect(at(sections[falls].start + 0.3, falls).unfolding).toBeUndefined();
    const cut = { ...project, plan: { ...project.plan, sections: sections.map((s, i) => (i === chorus ? { ...s, transitionIn: "cut" as const } : s)) } };
    expect(at(start, chorus, {}, cut).unfolding).toBeUndefined();
    expect(at(start, chorus, { still: true }).unfolding).toBeUndefined();
    expect(at(sections[0].start, 0).unfolding).toBeUndefined();
    // (a verse that is hardly more open than the one before it is not cut to)
    const verse = sections.findIndex((s) => s.kind === "verse");
    expect(openOf(open(verse)) - openOf(open(verse - 1))).toBeLessThan(0.5);
    expect(at(sections[verse].start + 0.5, verse).unfolding?.frame).toBeUndefined();
  });

  it("cued by hand, or held, it goes by how long the section has been on the stage", () => {
    const came = { ago: 1, from: 0.2 };
    expect(at(start + 12, chorus, { songAt: null, came }).unfolding!.parts).toBeCloseTo(0.6, 5);
    expect(at(start + 12, chorus, { songAt: null, came: { ...came, ago: 2.5 } }).unfolding).toBeUndefined();
    expect(at(start + 12, chorus, { songAt: null }).unfolding).toBeUndefined();
    expect(at(start + 1, chorus, { kept: true, came }).unfolding!.parts).toBeCloseTo(0.6, 5);
    expect(at(start + 1, chorus, { kept: true, came: { ago: 14, from: 0 } }).unfolding).toBeUndefined();
  });

  it("a stage that saw the section come goes by that where the song plays too: by its own time and by what stood on its wall", () => {
    // (the song is paused at the chorus's start; it was gone back to from a chorus that stood open)
    expect(at(start, chorus, { came: { ago: 1, from: 0 } }).unfolding!.parts).toBeCloseTo(openOf(open(chorus)) / 2, 5);
    expect(at(start, chorus, { came: { ago: 2, from: 0 } }).unfolding).toBeUndefined();
    expect(at(start, chorus, { came: { ago: 0, from: openOf(open(chorus)) } }).unfolding).toBeUndefined();
  });

  it("what closes goes with the change, also into a section that is hardly quieter", () => {
    const level = { ...project, plan: { ...project.plan, sections: sections.map((s, i) => (i === chorus ? { ...s, energy: 0.8 } : i === chorus + 1 ? { ...s, energy: 0.72 } : s)) } };
    const next = sections[chorus + 1];
    expect(resolveLook(level, { ...initialStageState(level.id), t: next.start, sectionIndex: chorus + 1 }, next.start).change.arrives).toBe(true);
    expect(openOf(open(chorus + 1))).toBeLessThan(openOf(open(chorus)));
    expect(at(next.start + 0.1, chorus + 1, {}, level).unfolding).toBeUndefined();
    expect(at(next.start + 0.1, chorus + 1, { came: { ago: 0.1, from: 1 } }, level).unfolding).toBeUndefined();
  });

  it("a chorus that is taken back while its subject opens closes from where it stands", () => {
    const [was, is] = [at(start + 0.8, chorus), at(sections[chorus - 1].start + 5, chorus - 1)];
    const parts = was.unfolding!.parts;
    expect(parts).toBeLessThan(0.9 * openOf(open(chorus)));
    const way = [0, 0.02, 0.25, 0.5, 0.75, 0.98].map((p) => openness(blendProgramDraw(was, is, p, 0.5)));
    expect(way[0]).toBeCloseTo(parts, 5);
    way.forEach((x, k) => k && expect(x, `${k}`).toBeLessThanOrEqual(way[k - 1]));
    expect(way.at(-1)!).toBeCloseTo(openness(is), 1);
    // (the same section in another look is not closed: it goes on opening)
    expect(blendProgramDraw(was, { ...at(start + 0.9, chorus), params: [0.9, 0.5, 0.5, 0.5] }, 0.5, 0.5).unfolding!.parts).toBeGreaterThan(parts);
  });
});

import { KIND_DEFAULTS } from "./model";
function KIND_DEFAULTS_OF(kind: keyof typeof KIND_DEFAULTS) {
  return KIND_DEFAULTS[kind].params;
}
