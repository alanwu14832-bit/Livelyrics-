import { describe, expect, it } from "vitest";
import { compileForCpu, type Uniforms } from "../program/glsl-eval";
import { FINISH_FRAGMENT } from "../monument/shader";
import { PROGRAM_PRELUDE } from "../program/contract";
import { LAY_FRAGMENT } from "../sculpture/shader";
import { CAMERA_FRAGMENT } from "./camera";
import { FINISH_COMPOSE_FRAGMENT } from "./finish";
import { MEDIA_FRAGMENT } from "./media";
import { EXAMPLE_PROGRAMS } from "../program/examples";
import { composeSceneProgram } from "../program/composer";
import { CLEAR_OF_WORDS, clearOfWords, KO_GAPS, KO_MASK, WORDS_FALL, WORDS_MASK, wordsMaskAt, withWordsMask, type HandOver } from "./words-mask";

const RES = [1280, 720];
const ASPECT = RES[0] / RES[1];
/** a line of words, uv, y up */
const BOX = [0.55, 0.4, 0.85, 0.62] as const;
const at = (x: number, y: number, soft = 0.05, amount = 1) => wordsMaskAt([x, y], soft, BOX, amount, ASPECT);
/** the line before it stood low on the left; the light is half way over */
const OVER: HandOver = { was: [0.1, 0.1, 0.4, 0.25], move: [0.5, 0.8] };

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

  it("is over both places for a moment while one line takes over from another, and never darker than over one", () => {
    const over = (x: number, y: number, move: HandOver["move"]) => wordsMaskAt([x, y], 0.05, BOX, 1, ASPECT, { ...OVER, move });
    expect(over(0.7, 0.5, [0.5, 0.8])).toBeCloseTo(0.5, 2);
    expect(over(0.2, 0.2, [0.5, 0.8])).toBeCloseTo(0.8, 2);
    // what stands between the two keeps its light: nothing travels over it
    expect(over(0.47, 0.32, [1, 1])).toBeLessThan(at(0.47, 0.32) + wordsMaskAt([0.47, 0.32], 0.05, OVER.was, 1, ASPECT));
    // two lines in one place: it stays as it is while they change
    for (const k of [0, 0.3, 0.6, 1]) expect(wordsMaskAt([0.7, 0.5], 0.05, BOX, 0.9, ASPECT, { was: BOX, move: [k, 1] })).toBeCloseTo(0.9, 9);
    expect(over(0.7, 0.5, [1, 0])).toBe(at(0.7, 0.5));
  });

  it("is what a picture composed before it gets too, in place of the box it carried, every line of it where it was", () => {
    const old = `float koMask(vec2 uv) {
  if (uTypeAmt < 0.002 || uTypeBox.z <= uTypeBox.x || uTypeBox.w <= uTypeBox.y) return 0.0;
  vec2 pad = vec2(0.022, 0.035);
  vec2 fe = vec2(0.1 / max(aspect(), 1.0), 0.1);
  vec2 lo = uTypeBox.xy - pad;
  vec2 hi = uTypeBox.zw + pad;
  vec2 a = smoothstep(lo - fe, lo, uv);
  vec2 b = 1.0 - smoothstep(hi, hi + fe, uv);
  return a.x * a.y * b.x * b.y * uTypeAmt;
}
vec3 scene(vec2 fc) { vec2 cuv = fc / uRes; float under = 1.0; float id = 1.0; float sy = 2.0; return vec3(koMask(cuv), 1.0 - under * step(hash11(id * 2.9 + floor(sy) * 1.3), uTypeAmt), 0.0); }`;
    const now = withWordsMask(old);
    expect(now.split("\n")).toHaveLength(old.split("\n").length);
    expect(now).toContain(KO_MASK);
    expect(now).toContain(`1.0 - ${KO_GAPS}, 0.0)`);
    expect(now).not.toContain("uTypeBox");
    // …nothing else is touched, and what is composed now has it already
    const own = "float koMask(vec2 uv) { return 0.0; }\nvec3 scene(vec2 fc) { return uBg; }";
    expect(withWordsMask(own)).toBe(own);
    const sections = [0, 1, 2].map((i) => ({ id: `s${i}`, start: i * 20, end: i * 20 + 20, kind: (["verse", "chorus", "outro"] as const)[i], energy: 0.5, placement: "center" as const }));
    for (const src of [...EXAMPLE_PROGRAMS.map((e) => e.source), composeSceneProgram({ seed: 4242, forms: ["bars"], sections, voice: "glitch" }).source]) {
      expect(src).toContain(KO_MASK);
      expect(src).not.toContain("uTypeBox");
      expect(withWordsMask(src)).toBe(src);
    }
  });

  it("is the shader's own text, word for word, on the CPU", () => {
    const still = Object.fromEntries(["uTime", "uClock", "uSongTime", "uSongProgress", "uSeed", "uBeat", "uBeatN", "uBar", "uTempo", "uPulse", "uEnergy", "uLevel", "uBass", "uOnset", "uReact", "uSection", "uSectionKind", "uSectionEnergy", "uSectionProgress", "uMode", "uRelation"].map((k) => [k, 0]));
    const u = { ...still, uIntensity: 1, uMaster: 1, uRes: RES, uParams: [0, 0, 0, 0], uBg: [0, 0, 0], uPri: [1, 1, 1], uAcc: [1, 1, 1], uInk: [1, 1, 1], uPal: [[0, 0, 0]], uZone: [0, 0, 1, 1], uTypeBox: BOX, uTypeAmt: 0.8, uTypeWas: OVER.was, uTypeMove: OVER.move } as unknown as Uniforms;
    for (const soft of ["0.0", "0.03", "0.05", "0.14"]) {
      const prog = compileForCpu(`${WORDS_MASK.replace("float wordsMask(", "float maskShader(")}\nvec3 scene(vec2 fc) { return vec3(maskShader(fc / uRes, ${soft}), wordsMask(fc / uRes, ${soft}), 0.0); }\n`, u);
      for (const [x, y] of [
        [0.7, 0.5],
        [0.5, 0.3],
        [0.9, 0.7],
        [0.2, 0.9],
        [0.7, 0.68],
        [0.2, 0.2],
      ]) {
        const c = prog.scene([x * RES[0], y * RES[1]]).color;
        const own = wordsMaskAt([x, y], Number(soft), BOX, 0.8, ASPECT, OVER);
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
    ]) {
      expect(clearOfWords([x, y], BOX, 0.7, ASPECT)).toBeCloseTo(1 - 0.7 * at(x, y, 0.06), 9);
      expect(clearOfWords([x, y], BOX, 0.7, ASPECT, OVER)).toBeCloseTo(1 - 0.7 * wordsMaskAt([x, y], 0.06, BOX, 1, ASPECT, OVER), 9);
    }
    for (const src of [FINISH_COMPOSE_FRAGMENT, CAMERA_FRAGMENT]) {
      expect(src).toContain(CLEAR_OF_WORDS);
      expect(src).toContain("float clear = clearOf(uv);");
      for (const u of ["uniform vec2 uRes;", "uniform vec4 uBox;", "uniform float uBoxAmt;", "uniform vec4 uWas;", "uniform vec2 uMove;"]) expect(src.indexOf(u)).toBeLessThan(src.indexOf("float clearOf("));
    }
    expect(CLEAR_OF_WORDS).toContain(`/ ${WORDS_FALL.most.toFixed(2)};`);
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
