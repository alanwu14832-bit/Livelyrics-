import { describe, expect, it } from "vitest";
import { compileForCpu, type Uniforms } from "../program/glsl-eval";
import { FINISH_FRAGMENT } from "../monument/shader";
import { PROGRAM_PRELUDE } from "../program/contract";
import { LAY_FRAGMENT } from "../sculpture/shader";
import { CAMERA_FRAGMENT } from "./camera";
import { FINISH_COMPOSE_FRAGMENT } from "./finish";
import { MEDIA_FRAGMENT } from "./media";
import { CLEAR_OF_WORDS, clearOfWords, WORDS_FALL, WORDS_MASK, wordsMaskAt } from "./words-mask";

const RES = [1280, 720];
const ASPECT = RES[0] / RES[1];
/** a line of words, uv, y up */
const BOX = [0.55, 0.4, 0.85, 0.62];
const at = (x: number, y: number, soft = 0.05, amount = 1) => wordsMaskAt([x, y], soft, BOX, amount, ASPECT);

describe("wordsMask: how the picture makes way for the words", () => {
  it("is all of it over the words and nothing with no line", () => {
    for (const [x, y] of [
      [0.55, 0.4],
      [0.85, 0.62],
      [0.7, 0.5],
      [0.56, 0.61],
    ])
      expect(at(x, y)).toBe(1);
    expect(at(0.7, 0.5, 0.05, 0)).toBe(0);
    expect(at(0.7, 0.5, 0.05, 0.4)).toBeCloseTo(0.4, 9);
    expect(wordsMaskAt([0.5, 0.5], 0.05, [0, 0, 0, 0], 1, ASPECT)).toBe(0);
  });

  it("falls away in heights of the frame, the same to the side as above", () => {
    for (const d of [0.03, 0.08, 0.15, 0.25]) expect(at(0.85 + d / ASPECT, 0.5)).toBeCloseTo(at(0.7, 0.62 + d), 9);
  });

  it("has no corners: the line where the light is half back is round there, not square", () => {
    const half = (dx: number, dy: number) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        const m = (lo + hi) / 2;
        if (at(0.85 + (dx * m) / ASPECT, 0.62 + dy * m) > 0.5) lo = m;
        else hi = m;
      }
      return lo;
    };
    const side = half(1, 0);
    const corner = half(Math.SQRT1_2, Math.SQRT1_2);
    expect(corner).toBeCloseTo(side, 6);
  });

  it("has no edge anybody can point at: over broad light it never changes by more than a twentieth in a hundredth of the height", () => {
    let last = 1;
    for (let d = 0; d <= 0.7; d += 0.01) {
      const v = at(0.7, 0.62 + d);
      expect(v).toBeLessThanOrEqual(last);
      expect(last - v).toBeLessThan(0.05);
      last = v;
    }
    expect(last).toBeLessThan(0.001);
  });

  it("stays closer to the words when asked for something tight, and never gets wider than the widest", () => {
    expect(at(0.7, 0.72, 0.02)).toBeLessThan(at(0.7, 0.72, 0.05));
    expect(at(0.7, 0.72, 0.3)).toBeCloseTo(Math.exp(-((0.1 / WORDS_FALL.most) ** 2)), 9);
  });

  it("is the shader's own text, word for word, on the CPU", () => {
    const still = Object.fromEntries(["uTime", "uClock", "uSongTime", "uSongProgress", "uSeed", "uBeat", "uBeatN", "uBar", "uTempo", "uPulse", "uEnergy", "uLevel", "uBass", "uOnset", "uReact", "uSection", "uSectionKind", "uSectionEnergy", "uSectionProgress", "uMode", "uRelation"].map((k) => [k, 0]));
    const u = { ...still, uIntensity: 1, uMaster: 1, uRes: RES, uParams: [0, 0, 0, 0], uBg: [0, 0, 0], uPri: [1, 1, 1], uAcc: [1, 1, 1], uInk: [1, 1, 1], uPal: [[0, 0, 0]], uZone: [0, 0, 1, 1], uTypeBox: BOX, uTypeAmt: 0.8 } as unknown as Uniforms;
    for (const soft of ["0.0", "0.03", "0.05", "0.14"]) {
      const prog = compileForCpu(`${WORDS_MASK.replace("float wordsMask(", "float maskShader(")}\nvec3 scene(vec2 fc) { return vec3(maskShader(fc / uRes, ${soft}), wordsMask(fc / uRes, ${soft}), 0.0); }\n`, u);
      for (const [x, y] of [
        [0.7, 0.5],
        [0.5, 0.3],
        [0.9, 0.7],
        [0.2, 0.9],
        [0.7, 0.68],
      ]) {
        const c = prog.scene([x * RES[0], y * RES[1]]).color;
        const own = wordsMaskAt([x, y], Number(soft), BOX, 0.8, ASPECT);
        expect(c[0]).toBeCloseTo(own, 9);
        expect(c[1]).toBeCloseTo(own, 9);
      }
    }
  });

  it("the light that is added on top keeps clear by the same fall as broad light in the picture", () => {
    for (const [x, y] of [
      [0.7, 0.5],
      [0.7, 0.7],
      [0.95, 0.72],
      [0.4, 0.2],
      [0.02, 0.98],
    ])
      expect(clearOfWords([x, y], BOX, 0.7, ASPECT)).toBeCloseTo(1 - 0.7 * at(x, y, 0.06), 9);
    for (const src of [FINISH_COMPOSE_FRAGMENT, CAMERA_FRAGMENT]) {
      expect(src).toContain(CLEAR_OF_WORDS);
      expect(src).toContain("float clear = clearOf(uv);");
      for (const u of ["uniform vec2 uRes;", "uniform vec4 uBox;", "uniform float uBoxAmt;"]) expect(src.indexOf(u)).toBeLessThan(src.indexOf("float clearOf("));
    }
    expect(CLEAR_OF_WORDS).toContain(`/ ${(WORDS_FALL.most ** 2).toFixed(4)})`);
  });

  it("every shader that makes way has it, each with a width over height it really knows", () => {
    for (const [name, src] of Object.entries({ PROGRAM_PRELUDE, MEDIA_FRAGMENT, LAY_FRAGMENT })) {
      expect(src, name).toContain(WORDS_MASK);
      expect(src, name).toMatch(/uniform vec2 uRes;/);
    }
    expect(FINISH_FRAGMENT).toContain("vec2(uPx.y / uPx.x, 1.0)");
    expect(FINISH_FRAGMENT).toContain("uniform vec2 uPx;");
    expect(FINISH_FRAGMENT).not.toContain("uRes");
  });
});
