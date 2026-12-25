// Round 46: from one state of the song into the next. A build used to be undone on the first frame of the chorus it led
// to (the subject fell back to a verse's size and then opened): now it opens from where it had come.

import { describe, expect, it } from "vitest";
import type { Zone } from "../../types";
import type { RGB } from "../color";
import type { ProgramDraw } from "../gl/renderer";
import { changeProgress } from "../change";
import { composedCode, stateBetween, type ProgramState } from "./between";
import { composeSceneProgram, FORM_IDS, type FormId } from "./composer";
import { EXAMPLE_PROGRAMS, instantiateExample } from "./examples";
import { compileForCpu, type Uniforms } from "./glsl-eval";
import { canvasZone, programCode } from "./model";
import { blendProgramDraw, cutsOver } from "./runtime";
import { programKey, validateProgram } from "./validate";

const PAL: RGB[] = [
  [0.03, 0.04, 0.06],
  [0.2, 0.45, 0.7],
  [0.95, 0.55, 0.2],
  [0.95, 0.95, 0.95],
  [0.7, 0.6, 0.5],
  [0.08, 0.08, 0.12],
];
const RES: [number, number] = [1920, 1080];
const COLS = 24;
const ROWS = 14;

const draw = (over: Partial<ProgramDraw>): ProgramDraw => ({
  key: "k",
  code: "",
  composed: true,
  songTime: 30,
  songProgress: 0.4,
  bar: 0.3,
  tempo: 2,
  master: 1,
  section: 2,
  sectionKind: 3,
  sectionEnergy: 0.8,
  sectionProgress: 0.01,
  mode: 2,
  params: [0.7, 0.6, 0.7, 0.5],
  ink: [0.95, 0.95, 0.95],
  palette: PAL as ProgramDraw["palette"],
  zone: [0.08, 0.3, 0.46, 0.8],
  relation: 0,
  typeBox: [0, 0, 0, 0],
  typeAmt: 0,
  ...over,
});

const uniforms = (pd: ProgramDraw): Uniforms => ({
  uRes: RES,
  uTime: 14,
  uClock: 14,
  uSongTime: pd.songTime,
  uSongProgress: pd.songProgress,
  uSeed: 137,
  uBeat: 0.3,
  uBeatN: 40,
  uBar: pd.bar,
  uTempo: pd.tempo,
  uPulse: 0,
  uEnergy: pd.sectionEnergy,
  uLevel: 0.3,
  uBass: 0.3,
  uOnset: 0,
  uIntensity: 0.9,
  uMaster: 1,
  uReact: 0.5,
  uSection: pd.section,
  uSectionKind: pd.sectionKind,
  uSectionEnergy: pd.sectionEnergy,
  uSectionProgress: pd.sectionProgress,
  uMode: pd.mode,
  uParams: pd.params,
  uBg: PAL[0],
  uPri: PAL[1],
  uAcc: PAL[2],
  uInk: pd.ink,
  uPal: PAL,
  uZone: pd.zone,
  uRelation: pd.relation,
  uTypeBox: pd.typeBox,
  uTypeAmt: 0,
});

const SECTIONS = [
  { id: "a", kind: "verse" as const, energy: 0.4 },
  { id: "b", kind: "pre-chorus" as const, energy: 0.6 },
  { id: "c", kind: "chorus" as const, energy: 0.8 },
  { id: "d", kind: "bridge" as const, energy: 0.4 },
  { id: "e", kind: "chorus" as const, energy: 0.9 },
];

const written = (form: FormId, over: Partial<Parameters<typeof composeSceneProgram>[0]> = {}) => {
  const p = composeSceneProgram({ seed: 4242, forms: [form], weights: { [form]: 1 }, sections: SECTIONS, title: "t", ...over });
  const v = validateProgram(p.source);
  if (!v.ok) throw new Error(v.errors.join("; "));
  return { program: p, code: v.code };
};

function picture(code: string, pd: ProgramDraw): number[] {
  const c = compileForCpu(code, uniforms(pd));
  const out: number[] = [];
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) out.push(...(c.scene([((i + 0.5) / COLS) * RES[0], ((j + 0.5) / ROWS) * RES[1]]).color as number[]));
  return out;
}

/** What the grammar says at this state: the subject's growth, how far the grand composition is there, how open or built up. */
function grammar(code: string, pd: ProgramDraw): { grow: number; layout: number; there: number; open: number } {
  const read = (expr: string) => (compileForCpu(code.replace("vec3 scene(vec2 fc) {", `vec3 scene(vec2 fc) { return vec3(${expr});`), uniforms(pd)).scene([960, 540]).color as number[]);
  const [grow, layout, there] = read("GROW() * 0.25, layT(), max(OPEN(), BUILD())");
  return { grow: grow * 4, layout, there, open: read("OPEN(), 0.0, 0.0")[0] };
}

const forms = [...FORM_IDS];
const FRAMES = Array.from({ length: 37 }, (_, i) => i / 36);

describe("a composed picture's text", () => {
  it("is known whatever the form, sung or not, and at the four states it is the picture it was", { timeout: 60_000 }, () => {
    for (const form of forms)
      for (const lyrics of [true, false]) {
        const { code, program } = written(form, { lyrics, layout: 1 });
        const out = composedCode(code);
        expect(out, form).not.toBeNull();
        expect(validateProgram(out!).ok, form).toBe(true);
        for (const mode of [0, 1, 2, 3]) {
          const pd = draw({ mode, sectionProgress: 0.6, section: 4, songProgress: 0.8 });
          expect(picture(out!, pd), `${form} ${mode}`).toEqual(picture(code, pd));
        }
        // …and it stays the same program for everything that knows it by its key
        const stage = programCode(program)!;
        expect(stage).toEqual({ code: out, key: programKey(code), composed: true });
      }
  });

  it("is left alone when somebody else wrote it", () => {
    for (const ex of EXAMPLE_PROGRAMS) {
      const p = instantiateExample(ex, { sections: SECTIONS } as never);
      const v = validateProgram(p.source);
      expect(v.ok && composedCode(v.code)).toBeNull();
      expect(programCode(p)).toMatchObject({ composed: false, code: v.ok ? v.code : "" });
    }
  });

  it("lands a chorus's brush stroke whole, in songs saved before this round too", () => {
    const { code } = written("brush");
    const before = code.replace("max(0.08 + 0.92 * smoothstep(0.0, 0.7, uSectionProgress), OPEN())", "0.08 + 0.92 * smoothstep(0.0, 0.7, uSectionProgress)");
    expect(before).not.toBe(code);
    const first = draw({ mode: 2, sectionProgress: 0.02, params: [1, 0.6, 0.7, 0.5] });
    const last = { ...first, sectionProgress: 0.9 };
    const ink = (fr: number[]) => fr.reduce((a, v) => a + v, 0);
    expect(ink(picture(before, first))).toBeLessThan(ink(picture(before, last)) * 0.8);
    expect(picture(composedCode(before)!, first)).toEqual(picture(composedCode(code)!, first));
    expect(ink(picture(composedCode(before)!, first))).toBeGreaterThan(ink(picture(before, last)) * 0.95);
    // (a verse still writes it over its length)
    const verse = draw({ mode: 0, sectionProgress: 0.02, params: [1, 0.6, 0.7, 0.5] });
    expect(picture(composedCode(before)!, verse)).toEqual(picture(before, verse));
  });
});

describe("a build goes up into its chorus", () => {
  for (const arrives of [true, false])
    it(arrives ? "the subject only ever grows from the first frame on" : "…and where the music lets go into it", { timeout: 60_000 }, () => {
      for (const form of forms)
        for (const [from, to] of [
          [1, 2],
          [3, 4],
        ]) {
          const code = composedCode(written(form, { layout: 2 }).code)!;
          const prev = draw({ section: from, sectionKind: 2, mode: 1, sectionProgress: 1, sectionEnergy: 0.6 });
          const cur = draw({ section: to, songProgress: 0.7 });
          const start = grammar(code, prev);
          let last = start;
          for (const x of FRAMES) {
            const pd = blendProgramDraw(prev, { ...cur, sectionProgress: 0.01 + x * 0.03 }, changeProgress(x, arrives), arrives ? 0 : 0.5);
            const now = grammar(code, pd);
            const at = `${form} ${from}→${to} ${x.toFixed(2)}`;
            expect(now.grow, at).toBeGreaterThanOrEqual(last.grow - 1e-6);
            // (the composition had got there with the build, and stays)
            expect(now.layout, at).toBeGreaterThan(0.999);
            expect(now.there, at).toBeGreaterThan(0.999);
            expect(now.open, at).toBeGreaterThanOrEqual(last.open - 1e-6);
            last = now;
          }
          expect(last.grow, form).toBeGreaterThan(start.grow * 1.05);
          expect(last.open, form).toBe(1);
        }
    });

  it("a build that has only begun opens from where it is", () => {
    const code = composedCode(written("horizon").code)!;
    for (const done of [0, 0.3, 0.6]) {
      const prev = draw({ section: 1, mode: 1, sectionProgress: done });
      const first = grammar(code, blendProgramDraw(prev, draw({}), changeProgress(0.001, true), 0));
      expect(first.grow).toBeCloseTo(grammar(code, prev).grow, 1);
      expect(first.grow).toBeGreaterThanOrEqual(grammar(code, prev).grow - 1e-6);
    }
  });

  it("without a break anywhere: no frame of a change is far from the one before it", { timeout: 60_000 }, () => {
    // (every pair of rest, build and release, at 60 frames a second in a change of a second)
    for (const form of ["horizon", "pillars", "gate", "strata"] as FormId[]) {
      const code = composedCode(written(form, { layout: 1 }).code)!;
      for (const from of [0, 1, 2])
        for (const to of [0, 1, 2]) {
          if (from === to) continue;
          const prev = draw({ section: from === 2 ? 2 : 1, mode: from, sectionProgress: 1 });
          const cur = draw({ section: to === 2 ? 4 : 3, mode: to, sectionProgress: 0.04 });
          let last = grammar(code, prev);
          for (let i = 1; i <= 60; i++) {
            const now = grammar(code, blendProgramDraw(prev, cur, i / 60, 0.5));
            const at = `${form} ${from}→${to} frame ${i}`;
            expect(Math.abs(now.grow / last.grow - 1), at).toBeLessThan(0.07);
            expect(Math.abs(now.layout - last.layout), at).toBeLessThan(0.12);
            last = now;
          }
          const end = grammar(code, cur);
          expect(last).toEqual(end);
        }
    }
  });
});

describe("where the words change sides", () => {
  // (beside each other on a wide wall; a tall one has them as bands, over each other: canvasZone)
  const TALL = 9 / 16;
  const SIDES: [string, ProgramDraw["zone"], ProgramDraw["zone"], number?][] = [
    ["left to right", [0.08, 0.3, 0.46, 0.8], [0.54, 0.3, 0.92, 0.8]],
    ["right to left", [0.5, 0.35, 0.9, 0.7], [0.1, 0.3, 0.48, 0.85]],
    ["a column to a band", [0.07, 0.3, 0.45, 0.8], [0.19, 0.08, 0.81, 0.34]],
    ["up to low", [0.07, 0.54, 0.93, 0.9], [0.07, 0.16, 0.93, 0.5], TALL],
  ];

  it("what stands opposite them goes over in one frame, and with the state", () => {
    const STEPS = 600;
    for (const [name, a, b, aspect] of SIDES)
      for (const composed of [true, false])
        for (const cut of [0, 0.12, 0.5])
          for (const from of [0, 1, 2, 3])
            for (const to of [0, 1, 2, 3]) {
              const at = `${name} ${from}→${to} cut ${cut} ${composed}`;
              const prev = draw({ composed, section: 1, mode: from, sectionProgress: 1, zone: a, aspect });
              const cur = draw({ composed, section: 2, mode: to, sectionProgress: 0.02, zone: b, aspect });
              const seen = Array.from({ length: STEPS }, (_, i) => blendProgramDraw(prev, cur, i / STEPS, cut));
              const over = seen.findIndex((x) => x.zone !== prev.zone);
              seen.forEach((x, i) => expect(x.zone, at).toBe(i < over ? prev.zone : cur.zone));
              if (cut === 0 || from === to || (composed && to === 2 && from < 2)) {
                expect(over, at).toBe(0);
                continue;
              }
              const [last, next] = [seen[over - 1], seen[over]];
              if (composed && from !== 3 && to !== 3) {
                // (it has closed, or gone back to where it began)
                expect(last.mode, at).toBeLessThan(from === 2 ? 1.53 : 1.01);
                expect(last.sectionProgress, at).toBeLessThan(0.02);
              } else {
                // the frame in which code that knows the states by a threshold takes the new one
                const on = (x: ProgramDraw) => (to === 3 ? x.mode > 2.5 : to === 2 ? x.mode >= 1.5 && x.mode < 2.5 : to === 1 ? x.mode >= 0.5 && x.mode < 1.5 : x.mode < 0.5);
                expect([on(last), on(next)], at).toEqual([false, true]);
              }
            }
  });

  it("another side is what the picture's own text makes of the words' place: on a wide wall a band across it is none", () => {
    // (the rule stands twice, in the text a song keeps and in roomOf: words across the wall have the subject in the half
    // that words on the right leave it, however high or low they are)
    const { code } = written("horizon", { layout: 0 });
    const at = code.replace("vec3 scene(vec2 fc) {", "vec3 scene(vec2 fc) { return vec3(focalUv(), 0.0);");
    const ZONES: Zone[] = [
      { x: 0.07, y: 0.14, w: 0.43, h: 0.6 },
      { x: 0.5, y: 0.14, w: 0.43, h: 0.6 },
      { x: 0.07, y: 0.14, w: 0.86, h: 0.36 },
      { x: 0.07, y: 0.54, w: 0.86, h: 0.36 },
      { x: 0.19, y: 0.08, w: 0.62, h: 0.26 },
    ];
    const sides = new Set<boolean>();
    for (const aspect of [16 / 9, 32 / 9, 9 / 16]) {
      const res: [number, number] = [1080 * aspect, 1080];
      const walls = ZONES.map((zone) => {
        const z = canvasZone(zone, aspect);
        const pd = draw({ zone: [z.x, 1 - (z.y + z.h), z.x + z.w, 1 - z.y], aspect, sectionProgress: 1, master: 0.7 });
        const [x, y] = compileForCpu(at, { ...uniforms(pd), uRes: res }).scene([1, 1]).color;
        return { pd, x, y };
      });
      for (const a of walls)
        for (const b of walls) {
          const crosses = Math.abs(a.x - b.x) > 0.2 || (aspect < 1 && Math.abs(a.y - b.y) > 0.2);
          const name = `${aspect.toFixed(2)}: ${a.pd.zone} → ${b.pd.zone}`;
          expect(cutsOver(a.pd, b.pd, 0), name).toBe(crosses);
          expect(cutsOver(a.pd, b.pd, 0.5), name).toBe(false);
          // …and where nothing crosses, nothing goes dark on the way either
          if (!crosses) for (const p of FRAMES) expect(blendProgramDraw(a.pd, b.pd, p, 0.5).master, name).toBeCloseTo(0.7, 9);
          sides.add(crosses);
        }
    }
    expect(sides.size).toBe(2);
  });

  it("…and a picture that Claude wrote is over or under such a band: it is told that the words' place is never on its way", () => {
    const [RIGHT, BAND, LOW]: ProgramDraw["zone"][] = [[0.54, 0.3, 0.92, 0.8], [0.07, 0.5, 0.93, 0.86], [0.07, 0.1, 0.93, 0.46]];
    for (const [a, b] of [[RIGHT, BAND], [BAND, RIGHT], [BAND, LOW]])
      for (const composed of [true, false]) {
        const [prev, cur] = [draw({ composed, zone: a, mode: 2 }), draw({ composed, zone: b, mode: 0 })];
        const way = Array.from({ length: 200 }, (_, i) => blendProgramDraw(prev, cur, i / 200, 0.5));
        const between = way.filter((x) => a.some((v, i) => x.zone[i] !== v) && b.some((v, i) => x.zone[i] !== v));
        expect(cutsOver(prev, cur, 0)).toBe(!composed);
        // (…so it is in the one place or in the other, and goes over in the dark. A composed one's words' place moves along)
        if (composed) expect(between.length).toBeGreaterThan(150);
        else expect(between).toEqual([]);
        expect(Math.min(...way.map((x) => x.master)) < 0.05).toBe(!composed);
      }
  });

  it("where they stay on their side, their box moves along with the change", () => {
    const prev = draw({ mode: 0, zone: [0.08, 0.3, 0.46, 0.8] });
    const cur = draw({ mode: 2, zone: [0.1, 0.42, 0.52, 0.9] });
    let was = prev.zone[1];
    for (const p of FRAMES) {
      const now = blendProgramDraw(prev, cur, p, 0).zone[1];
      expect(now).toBeGreaterThanOrEqual(was);
      expect(now - was).toBeLessThan(0.02);
      was = now;
    }
    expect(was).toBe(cur.zone[1]);
  });

  it("where the music arrives it is a cut: what comes is there whole from the first beat on, in its size and its colours", () => {
    for (const [name, a, b, aspect] of SIDES)
      for (const composed of [true, false])
        for (const from of [0, 1, 2, 3])
          for (const to of [0, 1, 2, 3]) {
            const at = `${name} ${from}→${to} ${composed}`;
            const prev = draw({ composed, section: 1, mode: from, sectionProgress: 1, zone: a, aspect, params: [0.1, 0.2, 0.3, 0.4], ink: [0.2, 0.2, 0.2] });
            const cur = draw({ composed, section: 2, mode: to, sectionProgress: 0.02, zone: b, aspect });
            for (const p of FRAMES) expect(blendProgramDraw(prev, cur, p, 0), at).toBe(cur);
            // (on the same side the one becomes the other, and so it does where the music lets go)
            expect(blendProgramDraw({ ...prev, zone: b }, cur, 0.3, 0).params, at).not.toEqual(cur.params);
            expect(blendProgramDraw(prev, cur, 0.3, 0.5).params, at).not.toEqual(cur.params);
          }
  });
});

describe("a picture that goes to the other side where the music lets go", () => {
  const LEFT: ProgramDraw["zone"] = [0.08, 0.3, 0.46, 0.8];
  const RIGHT: ProgramDraw["zone"] = [0.54, 0.3, 0.92, 0.8];
  const STEPS = 300;
  const seen = (prev: ProgramDraw, cur: ProgramDraw, cut: number) => Array.from({ length: STEPS + 1 }, (_, i) => blendProgramDraw(prev, cur, i / STEPS, cut));

  it("goes dark on the one side, over in the dark, and comes up on the other", () => {
    for (const composed of [true, false])
      for (const from of [0, 1, 2, 3])
        for (const to of [0, 1, 2, 3]) {
          const at = `${from}→${to} ${composed}`;
          const prev = draw({ composed, section: 1, mode: from, sectionProgress: 1, zone: LEFT, master: 0.8 });
          const cur = draw({ composed, section: 2, mode: to, sectionProgress: 0.02, zone: RIGHT, master: 0.8 });
          const all = seen(prev, cur, 0.5);
          const over = all.findIndex((x) => x.zone === cur.zone);
          expect(all[STEPS].master, at).toBeCloseTo(0.8, 5);
          if (over === 0) {
            // (the state goes on as itself, or the chorus opens where it will stand: nothing crosses the wall)
            for (const x of all) expect(x.master, at).toBeCloseTo(0.8, 5);
            continue;
          }
          expect(all[0].master, at).toBeCloseTo(0.8, 2);
          expect(all[over - 1].master, at).toBeLessThan(0.02);
          expect(all[over].master, at).toBeLessThan(0.02);
          for (let i = 1; i <= STEPS; i++) {
            const step = all[i].master - all[i - 1].master;
            if (i < over) expect(step, at).toBeLessThanOrEqual(1e-9);
            if (i > over) expect(step, at).toBeGreaterThanOrEqual(-1e-9);
            // no jump of its light, at the crossing least of all
            expect(Math.abs(step), at).toBeLessThan(0.05);
          }
        }
  });

  it("keeps its light where it stays on its side, and where the music arrives", () => {
    for (const composed of [true, false])
      for (const from of [0, 1, 2, 3])
        for (const to of [0, 1, 2, 3]) {
          const prev = draw({ composed, section: 1, mode: from, sectionProgress: 1, zone: LEFT, master: 0.7 });
          const near = draw({ composed, section: 2, mode: to, sectionProgress: 0.02, zone: [0.1, 0.42, 0.52, 0.9], master: 0.7 });
          const far = draw({ composed, section: 2, mode: to, sectionProgress: 0.02, zone: RIGHT, master: 0.7 });
          for (const x of [...seen(prev, near, 0.5), ...seen(prev, near, 0), ...seen(prev, far, 0)]) expect(x.master, `${from}→${to} ${composed}`).toBeCloseTo(0.7, 5);
        }
  });

  it("leaves a sculpture and a poster alone: those have ways of their own", () => {
    const pose = { open: 1, lit: 1, back: 0, surge: 0 };
    const own: [string, Partial<ProgramDraw>][] = [
      ["a sculpture", { monument: { pose, beats: 0, seed: 1 } as unknown as ProgramDraw["monument"] }],
      ["a poster", { poster: {} as ProgramDraw["poster"] }],
    ];
    for (const [name, of] of own) {
      const prev = draw({ section: 1, mode: 2, sectionProgress: 1, zone: LEFT, master: 0.9, ...of });
      const cur = draw({ section: 2, mode: 0, sectionProgress: 0.02, zone: RIGHT, master: 0.9, ...of });
      for (const p of FRAMES) expect(blendProgramDraw(prev, cur, p, 0.5).master, name).toBeCloseTo(0.9, 5);
    }
  });
});

describe("the state between two sections", () => {
  const s = (mode: number, sectionProgress: number, section: number): ProgramState => ({ mode, sectionProgress, section });

  it("ends as the new section, whatever it was", () => {
    for (const from of [0, 1, 2, 3])
      for (const to of [0, 1, 2, 3])
        for (const composed of [true, false])
          for (const cut of [0, 0.12, 0.5]) {
            expect(stateBetween(s(from, 1, 1), s(to, 0.02, 2), 1, cut, composed)).toEqual(s(to, 0.02, 2));
            expect(stateBetween(s(from, 1, 1), s(to, 0.02, 2), Number.NaN, cut, composed)).toEqual(s(to, 0.02, 2));
          }
  });

  it("never shows one state at another one's progress", () => {
    // what a program may ask of uMode and uSectionProgress: the end of a section belongs to the state that ends
    for (const composed of [true, false])
      for (const cut of [0, 0.12, 0.5])
        for (const from of [0, 1, 2, 3])
          for (const to of [0, 1, 2, 3]) {
            if (from === to) continue;
            for (const p of FRAMES.slice(1, -1)) {
              const x = stateBetween(s(from, 1, 1), s(to, 0.02, 2), p, cut, composed);
              const at = `${from}→${to} at ${p.toFixed(2)} cut ${cut} ${composed}`;
              // a turn is only ever itself: never on the way between two other states
              expect(x.mode > 2.5, at).toBe(x.mode === 3);
              if (x.mode === 3) expect(x.sectionProgress, at).toBe(from === 3 ? 1 : 0.02);
              if (!composed && x.mode >= 1.5 && x.mode <= 2 && to === 2) expect(x.sectionProgress, at).toBe(0.02);
              if (!composed && x.mode === 1 && to === 1) expect(x.sectionProgress, at).toBe(0.02);
              expect(x.sectionProgress).toBeGreaterThanOrEqual(0);
              expect(x.sectionProgress).toBeLessThanOrEqual(1);
            }
          }
  });

  it("code that knows the states by a threshold changes on the beat where the music arrives, else in the middle", () => {
    const first = (from: number, to: number, cut: number) => {
      const on = (x: ProgramState) => (to === 3 ? x.mode > 2.5 : to === 2 ? x.mode >= 1.5 && x.mode < 2.5 : to === 1 ? x.mode >= 0.5 && x.mode < 1.5 : x.mode < 0.5);
      for (let i = 1; i <= 1000; i++) if (on(stateBetween(s(from, 1, 1), s(to, 0, 2), i / 1000, cut, false))) return i / 1000;
      return NaN;
    };
    for (const from of [0, 1, 2, 3])
      for (const to of [0, 1, 2, 3]) {
        if (from === to) continue;
        expect(first(from, to, 0), `${from}→${to}`).toBe(0.001);
        expect(first(from, to, 0.5), `${from}→${to}`).toBeCloseTo(0.5, 2);
      }
    // …and what it had built up is about what it opens from
    expect(stateBetween(s(1, 1, 1), s(2, 0, 2), 0.001, 0, false).mode).toBeGreaterThan(1.7);
    expect(stateBetween(s(0, 1, 1), s(2, 0, 2), 0.001, 0, false).mode).toBeLessThan(1.6);
  });

  it("the last chorus closes at its own size: its number goes with it", () => {
    const close = (p: number) => stateBetween(s(2, 1, 4), s(0, 0, 5), p, 0.5, true);
    expect(close(0.2)).toMatchObject({ section: 4 });
    expect(close(0.2).mode).toBeGreaterThan(1.5);
    expect(close(0.9)).toMatchObject({ section: 5, mode: 0 });
    // (of code nobody here wrote nothing is known: it hears of the new section at once, as before)
    expect(stateBetween(s(2, 1, 4), s(0, 0, 5), 0.2, 0.5, false).section).toBe(5);
  });
});
