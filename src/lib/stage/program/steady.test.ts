// Round 46: two of the composer's pictures are made of bright lines, and what the drums and an opening chorus did to
// them changed light and dark over half the wall. The songs saved before get the steadier words as they are read.

import { describe, expect, it } from "vitest";
import type { RGB } from "../color";
import { SURGE } from "../camera";
import { composedCode, stateBetween } from "./between";
import { composeSceneProgram, FORM_IDS, type FormId } from "./composer";
import { compileForCpu, type Uniforms } from "./glsl-eval";
import { programCode } from "./model";
import { steadied, STEADY } from "./steady";
import { validateProgram } from "./validate";

/** The rays, as the songs of the rounds before hold them (no comments: that is how a stored text is read)… */
const RAYS = `  float s = ang / TAU * K_N + T() * K_SPIN * K_N;
  float id = floor(s);
  float fr = fract(s);
  float duty = (0.22 + 0.4 * hash11(id * 2.3 + uSeed)) * (0.7 + 0.5 * openT);
  float present = step(1.0 - (0.28 + 0.7 * openT + 0.07 * ESC() * OPEN()), hash11(id * 7.1 + 3.0));
  float L = (0.14 + 0.85 * hash11(id * 3.3 + 1.0)) * SC() * (0.55 + 0.85 * openT) * (1.0 + 0.2 * ESC() * OPEN());
`;
/** …and the row of gates. */
const GATES = `  float slide = fract(gateRun() / K_GAP) * openT;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float z = z0 + (fi - slide) * K_GAP;
    float t = (z - ro.z) / max(rd.z, 0.001);
    if (rd.z < 0.001 || t < 0.0 || t > tmax) continue;
    vec2 q = ro.xy + rd.xy * t;
    float a = turned * (0.12 * fi + 0.2 * uSectionProgress);
    q = vec2(0.0, h) + rot(a) * (q - vec2(0.0, h));
    float on = i == 0 ? mix(1.0, smoothstep(0.35, 0.9, z), openT) : openT * (0.9 - 0.085 * fi) * (0.6 + 0.4 * uParams.z);
    if (i == 0) on *= 1.0 - openT * smoothstep(0.75, 1.0, slide) * 0.6;
`;

const SECTIONS = [
  { id: "a", kind: "verse" as const, energy: 0.4 },
  { id: "b", kind: "pre-chorus" as const, energy: 0.6 },
  { id: "c", kind: "chorus" as const, energy: 0.8 },
  { id: "d", kind: "bridge" as const, energy: 0.4 },
  { id: "e", kind: "chorus" as const, energy: 0.9 },
];
const composed = (form: FormId, seed = 4242) => composeSceneProgram({ seed, forms: [form], weights: { [form]: 1 }, sections: SECTIONS, title: "t" });
const written = (form: FormId, seed?: number) => {
  const v = validateProgram(composed(form, seed).source);
  if (!v.ok) throw new Error(v.errors.join("; "));
  return v.code;
};
/** the text of a song saved before */
const saved = (form: "burst" | "gate", seed?: number) => {
  const old = form === "burst" ? RAYS : GATES;
  const code = written(form, seed);
  expect(code.split(steadied(old)), `${form}: what the composer writes now`).toHaveLength(2);
  return code.split(steadied(old)).join(old);
};

const PAL: RGB[] = [
  [0.03, 0.04, 0.06],
  [0.2, 0.45, 0.7],
  [0.95, 0.55, 0.2],
  [0.95, 0.95, 0.95],
  [0.7, 0.6, 0.5],
  [0.08, 0.08, 0.12],
];
const [W, H] = [1920, 1080];
const uniforms = (over: Partial<Uniforms>): Uniforms => ({
  uRes: [W, H],
  uTime: 14,
  uClock: 14,
  uSongTime: 30,
  uSongProgress: 0.4,
  uSeed: 137,
  uBeat: 0.3,
  uBeatN: 40,
  uBar: 0.3,
  uTempo: 2,
  uPulse: 0,
  uEnergy: 0.8,
  uLevel: 0.3,
  uBass: 0.3,
  uOnset: 0,
  uIntensity: 0.9,
  uMaster: 1,
  uReact: 0.5,
  uSection: 2,
  uSectionKind: 3,
  uSectionEnergy: 0.8,
  uSectionProgress: 0.4,
  uMode: 2,
  uParams: [0.7, 0.6, 0.7, 0.5],
  uBg: PAL[0],
  uPri: PAL[1],
  uAcc: PAL[2],
  uInk: [0.95, 0.95, 0.95],
  uPal: PAL,
  uZone: [0.08, 0.3, 0.46, 0.8],
  uRelation: 0,
  uTypeBox: [0, 0, 0, 0],
  uTypeAmt: 0,
  ...over,
});
const linear = (c: number) => {
  const x = Math.min(1, Math.max(0, c));
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

/** The wall's light by the cells the flash limiter goes by (safety.ts: 32 × 18), each from four points. */
function wall(code: string, over: Partial<Uniforms> = {}): number[] {
  const c = compileForCpu(code, uniforms(over));
  const out: number[] = [];
  for (let j = 0; j < 18; j++)
    for (let i = 0; i < 32; i++) {
      let sum = 0;
      for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [r, g, b] = c.scene([((i + x) / 32) * W, ((j + y) / 18) * H]).color as number[];
        sum += 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      }
      out.push(sum / 4);
    }
  return out;
}
/** how many cells came up, and how many went down, by what the limiter calls a change */
const turned = (a: number[], b: number[]) => ({ up: a.filter((v, i) => b[i] - v >= 0.1).length, down: a.filter((v, i) => v - b[i] >= 0.1).length });
/** what one hit does to the wall: it pushes the scene clock on (camera.ts) */
const hit = (code: string, t: number) => {
  const { up, down } = turned(wall(code, { uTime: t }), wall(code, { uTime: t + SURGE }));
  return up + down;
};

/** The first third of a second of a chorus that opens out of its build, in frames. */
function opening(code: string, from: number): number[][] {
  return Array.from({ length: 7 }, (_, i) => {
    const x = i / 6;
    const s = stateBetween({ mode: 1, sectionProgress: 1, section: 1 }, { mode: 2, sectionProgress: 0.01, section: 2 }, x, 0, true);
    return wall(code, { uTime: from + 0.35 * x, uMode: s.mode, uSectionProgress: s.sectionProgress, uSection: s.section });
  });
}

describe("the steadier words", () => {
  it("a song saved before gets exactly what the composer writes now; everything else is left alone", () => {
    for (const form of ["burst", "gate"] as const)
      for (const seed of [4242, 7, 99]) {
        const old = saved(form, seed);
        expect(old).not.toBe(written(form, seed));
        expect(steadied(old), `${form} ${seed}`).toBe(written(form, seed));
        // …where the stage reads it, too
        expect(composedCode(old)).toBe(composedCode(written(form, seed)));
        const program = composed(form, seed);
        expect(programCode({ ...program, source: old })?.code).toBe(programCode({ ...program, source: written(form, seed) })?.code);
      }
    for (const form of FORM_IDS) expect(steadied(written(form)), form).toBe(written(form));
    // every line of the table is one the old texts had
    for (const [was] of STEADY) expect(RAYS.includes(was) || GATES.includes(was), was).toBe(true);
  });

  it("the rays: a hit throws them outward and turns the fan by little, where it used to swap light and dark", { timeout: 60_000 }, () => {
    const [old, now] = [composedOld("burst"), composedCode(written("burst"))!];
    for (const t of [14, 17.1]) expect(hit(now, t), `at ${t}`).toBeLessThan(0.7 * hit(old, t));
    // (as long as the hit rings, the rays are longer: light is added, none is taken)
    for (const t of [14, 17.1]) {
      const { up, down } = turned(wall(now, { uTime: t }), wall(now, { uTime: t, uPulse: 1, uReact: 1 }));
      expect(up).toBeGreaterThan(0);
      expect(down).toBe(0);
    }
  });

  it("the rays: the circle has no seam, neither where the count begins nor as the fan goes round", { timeout: 60_000 }, () => {
    for (const seed of [4242, 7, 99]) {
      const code = composedCode(written("burst", seed))!;
      // (the picture without its print, a hair above and a hair below where the angle starts over)
      const beside = (d: string) => `vec2 pv = K_LAY > 2.5 ? vec2(toP(focalUv()).x, -0.62) : toP(focalUv()) + mo(); vec2 p = pv + vec2(-fc.x, ${d}); return form(fc, vec2(0.5) + p * min(uRes.x, uRes.y) / uRes, p);`;
      const [over, under] = ["1e-5", "-1e-5"].map((d) => code.replace("vec3 scene(vec2 fc) {", `vec3 scene(vec2 fc) { ${beside(d)}`));
      let lit = 0;
      for (const t of [14, 15.3, 16.1, 17.7, 19.6]) {
        const [a, b] = [over, under].map((text) => compileForCpu(text, uniforms({ uTime: t })));
        for (const r of [0.05, 0.1, 0.16, 0.24]) {
          const [x, y] = [a, b].map((c) => c.scene([r, 0]).color as number[]);
          lit = Math.max(lit, ...x);
          expect(Math.max(...x.map((v, i) => Math.abs(v - y[i]))), `${seed} ${t} ${r}`).toBeLessThan(0.01);
        }
      }
      expect(lit).toBeGreaterThan(0.2);
    }
  });

  it("the rays: a chorus that opens only ever adds light", { timeout: 60_000 }, () => {
    const frames = opening(composedCode(written("burst"))!, 14);
    for (let i = 1; i < frames.length; i++) expect(turned(frames[i - 1], frames[i]).down, `frame ${i}`).toBe(0);
    expect(turned(frames[0], frames[frames.length - 1]).up).toBeGreaterThan(60);
  });

  it("the gates: at rest the picture it was; the first one stands still whatever the row behind it does", { timeout: 60_000 }, () => {
    const [old, now] = [composedOld("gate"), composedCode(written("gate"))!];
    const rest = { uMode: 0, uSectionProgress: 0.6 };
    expect(wall(now, rest)).toEqual(wall(old, rest));
    // (only the first gate drawn, at two phases of the row)
    const first = (code: string, t: number) => wall(code.split("i < 8").join("i < 1"), { uTime: t });
    const still = turned(first(now, 14), first(now, 19));
    // (the camera breathes)
    expect(still.up + still.down).toBeLessThan(6);
    const swept = turned(first(old, 14), first(old, 19));
    expect(swept.up + swept.down).toBeGreaterThan(20);
    for (const t of [14, 17.1]) {
      expect(hit(now, t), `a hit at ${t}`).toBeLessThan(0.02 * 576);
      expect(hit(old, t), `a hit at ${t}, before`).toBeGreaterThan(0.06 * 576);
    }
  });

  it("the gates: the row goes on without a jump where the next one takes the place of the last", { timeout: 60_000 }, () => {
    const code = composedCode(written("gate"))!;
    const constant = (name: string) => Number(new RegExp(`const float ${name} = ([\\d.]+);`).exec(code)?.[1]);
    const lap = constant("K_GAP") / (0.16 * constant("K_SPEED"));
    expect(lap).toBeGreaterThan(5);
    const [a, b] = [-0.002, 0.002].map((d) => wall(code, { uTime: 2 * lap + d }));
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i])))).toBeLessThan(0.02);
  });
});

/** What the stage drew of a saved song before these words (the state's own upgrade, without them). */
function composedOld(form: "burst" | "gate"): string {
  const now = composedCode(written(form))!;
  const old = form === "burst" ? RAYS : GATES;
  expect(now.split(steadied(old))).toHaveLength(2);
  return now.split(steadied(old)).join(old);
}
