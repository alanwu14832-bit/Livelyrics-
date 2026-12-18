// AI 背景圖: the still never fights the words. The media shader's own behindScene and wordsMask
// (extracted from MEDIA_FRAGMENT) are evaluated on the CPU with the repo's GLSL evaluator, over
// the box scripts/legibility.cjs measures, with its own thresholds and cell metric.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileForCpu, type Uniforms } from "../program/glsl-eval";
import { PROBE_COVER } from "../program/probe";
import { BACKGROUND_FEATHER, BACKGROUND_LUMA_CAP, CLEAR_ATTACK, clearanceUv, PLATE_FEATHER, PLATE_LUMA_CAP, PLATE_SCENE, stepClearance, NO_CLEARANCE, type Box } from "../media/background";
import { MEDIA_FRAGMENT } from "./media";
import { WORDS_MASK } from "./words-mask";

const legibility = createRequire(import.meta.url)("../../../../scripts/legibility.cjs") as { BOX_LIT: number; BOX_EDGE: number; BOX_EDGE_MAX: number; BOX_LIT_MAX: number };
/** legibility.cjs pads the glyphs' box by this fraction of the frame (its BOX_PAD; wordsMask's own pad) */
const BOX_PAD = 0.02;
const W = 1280;
const H = 720;

const found = MEDIA_FRAGMENT.match(/vec3 behindScene\(vec3 scene, vec2 uv\) \{[\s\S]*?\n\}/);
const BEHIND = (found?.[0] ?? "")
  .replace("TEX(uBackground, photoUv)", "photoAt(photoUv)")
  .replace(/uBackgroundScale/g, "vec2(1.0)")
  .replace(/uBackgroundPrimary/g, "uPri")
  .replace(/uBackgroundAccent/g, "uAcc")
  // the opacity: carried in a scalar the evaluator has
  .replace(/uBackgroundAmt/g, "uIntensity")
  // round 36, the plate amount: another scalar the evaluator has (0 unless a test sets it)
  .replace(/uBackgroundPlate/g, "uReact")
  // the shader's own wordsMask text, not the evaluator's built-in one
  .replace(/wordsMask\(/g, "wordsMaskShader(");
const MASK = WORDS_MASK.replace("float wordsMask(", "float wordsMaskShader(");

const PHOTO = {
  white: "vec4 photoAt(vec2 uv) { return vec4(1.0); }",
  // the busiest still there is for legibility.cjs: black / white cells aligned to its 7-px cells
  checker: `vec4 photoAt(vec2 uv) { vec2 c = floor(uv * vec2(${(W / 7).toFixed(4)}, ${(H / 7).toFixed(4)})); return vec4(vec3(mod(c.x + c.y, 2.0)), 1.0); }`,
  clear: "vec4 photoAt(vec2 uv) { return vec4(1.0, 1.0, 1.0, 0.0); }",
};
type Rgb = [number, number, number];

function uniforms(o: Partial<Uniforms>): Uniforms {
  return {
    uRes: [W, H],
    uTime: 0,
    uClock: 0,
    uSongTime: 0,
    uSongProgress: 0,
    uSeed: 0,
    uBeat: 0,
    uBeatN: 0,
    uBar: 0,
    uTempo: 2,
    uPulse: 0,
    uEnergy: 0,
    uLevel: 0,
    uBass: 0,
    uOnset: 0,
    uIntensity: 1,
    uMaster: 1,
    uReact: 0,
    uSection: 0,
    uSectionKind: 0,
    uSectionEnergy: 0,
    uSectionProgress: 0,
    uMode: 0,
    uParams: [0.5, 0.5, 0.5, 0.5],
    uBg: [0, 0, 0],
    uPri: [1, 1, 1],
    uAcc: [1, 1, 1],
    uInk: [1, 1, 1],
    uPal: [[0, 0, 0]],
    uZone: [0, 0, 1, 1],
    uRelation: 0,
    uTypeBox: [0, 0, 0, 0],
    uTypeAmt: 0,
    ...o,
  };
}

/** The still over `scene` (a GLSL vec3 expression); returns (u, v) → rgb with v y-DOWN (as legibility.cjs). */
function render(photo: keyof typeof PHOTO, scene: string, o: { box?: Box | null; clear?: number; amount?: number; pri?: Rgb; acc?: Rgb; plate?: number } = {}) {
  // the clearance as the stage sends it: the words' box (y down) after the attack, grown by the feather
  const c = o.box ? clearanceUv({ box: o.box, amount: o.clear ?? 1 }) : { box: [0, 0, 0, 0] as Box, amount: 0 };
  const code = `${PHOTO[photo]}\n${MASK}\n${BEHIND}\nvec3 scene(vec2 fc) { vec2 uv = fc / uRes; return behindScene(${scene}, uv); }\n`;
  const prog = compileForCpu(code, uniforms({ uPri: o.pri ?? [1, 1, 1], uAcc: o.acc ?? [1, 1, 1], uTypeBox: c.box, uTypeAmt: c.amount, uIntensity: o.amount ?? 1, uReact: o.plate ?? 0 }));
  return (u: number, v: number) => prog.scene([u * W, (1 - v) * H]).color;
}
const luma = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const pad = (b: Box): Box => [b[0] - BOX_PAD, b[1] - BOX_PAD, b[2] + BOX_PAD, b[3] + BOX_PAD];

/** legibility.cjs's behind-the-words metric over the padded box: ~1 % cells (7 px at 720 p), lit share and edge share. */
function boxMetric(at: (u: number, v: number) => number[], box: Box) {
  const [x0, y0, x1, y1] = pad(box);
  const cs = Math.max(4, Math.round(Math.min(W, H) * 0.01));
  const bx0 = Math.max(0, Math.floor(x0 * W));
  const by0 = Math.max(0, Math.floor(y0 * H));
  const ncx = Math.max(1, Math.floor((Math.min(W, Math.ceil(x1 * W)) - bx0) / cs));
  const ncy = Math.max(1, Math.floor((Math.min(H, Math.ceil(y1 * H)) - by0) / cs));
  const mean: number[] = [];
  let lit = 0;
  let n = 0;
  let max = 0;
  for (let j = 0; j < ncy; j++)
    for (let i = 0; i < ncx; i++) {
      // a 2 × 2 sample of each cell (the still is evaluated per pixel; the cell is 7 × 7)
      let sum = 0;
      for (const [dx, dy] of [
        [1.5, 1.5],
        [5.5, 1.5],
        [1.5, 5.5],
        [5.5, 5.5],
      ]) {
        const px = at((bx0 + i * cs + dx) / W, (by0 + j * cs + dy) / H);
        const l = luma(px);
        sum += l;
        n++;
        if (l > legibility.BOX_LIT) lit++;
        max = Math.max(max, px[0], px[1], px[2]);
      }
      mean.push(sum / 4);
    }
  let edges = 0;
  let pairs = 0;
  for (let j = 0; j < ncy; j++)
    for (let i = 0; i < ncx; i++) {
      const k = j * ncx + i;
      for (const m of [i + 1 < ncx ? k + 1 : -1, j + 1 < ncy ? k + ncx : -1]) {
        if (m < 0) continue;
        pairs++;
        if (Math.abs(mean[m] - mean[k]) > legibility.BOX_EDGE) edges++;
      }
    }
  return { lit: lit / n, edge: pairs ? edges / pairs : 0, max };
}

const BOXES: Record<string, Box> = {
  line: [0.2, 0.44, 0.8, 0.52],
  thinLine: [0.3, 0.47, 0.7, 0.5],
  shortWord: [0.45, 0.45, 0.55, 0.51],
  smallBox: [0.4, 0.47, 0.6, 0.51],
  column: [0.47, 0.2, 0.53, 0.8],
  poster: [0.06, 0.3, 0.94, 0.7],
  topLine: [0.3, 0.05, 0.7, 0.2],
};
const PALETTES: Array<[Rgb, Rgb]> = [
  [
    [1, 1, 1],
    [1, 1, 1],
  ],
  [
    [0.92, 0.88, 0.78],
    [1, 0.85, 0.4],
  ],
  [
    [0.16, 0.23, 0.34],
    [0.34, 0.48, 0.67],
  ],
];

describe("AI 背景圖: the still never fights the words (the media shader on the CPU)", () => {
  it("reads the compositor's own GLSL", () => {
    expect(found).not.toBeNull();
    expect(BEHIND).toContain("photoAt(photoUv)");
    expect(BEHIND).toContain("wordsMaskShader(uv, 0.055)");
    expect(BEHIND).toContain("uIntensity");
    expect(MEDIA_FRAGMENT).toContain(WORDS_MASK);
    expect(BACKGROUND_FEATHER).toBe(0.055);
    expect(BEHIND).toContain(`${BACKGROUND_LUMA_CAP} / max(luma(ink)`);
  });

  it("inside the padded lyric box the still adds nothing once the clearance has attacked (any box, any palette)", () => {
    for (const [name, box] of Object.entries(BOXES))
      for (const [pri, acc] of PALETTES) {
        const at = render("white", "vec3(0.0)", { box, pri, acc });
        const [x0, y0, x1, y1] = pad(box);
        for (let j = 0; j <= 10; j++)
          for (let i = 0; i <= 10; i++) {
            const px = at(x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * j) / 10);
            expect(Math.max(...px), `${name} at ${i},${j}`).toBeLessThan(0.5 / 255);
          }
        // …and the still is back outside: just past the feather it is at full strength
        const out = 2 * BACKGROUND_FEATHER + 0.01;
        const [u, v] = x1 + out < 1 ? [x1 + out, (y0 + y1) / 2] : y1 + out < 1 ? [(x0 + x1) / 2, y1 + out] : [(x0 + x1) / 2, y0 - out];
        expect(luma(at(u, v)), name).toBeGreaterThan(0.05);
      }
  });

  it("passes legibility.cjs's behind-the-words check over the busiest possible still, small and thin boxes included", () => {
    for (const [name, box] of Object.entries(BOXES)) {
      const r = boxMetric(render("checker", "vec3(0.0)", { box }), box);
      expect(r.lit, name).toBeLessThanOrEqual(legibility.BOX_LIT_MAX);
      expect(r.edge, name).toBeLessThanOrEqual(legibility.BOX_EDGE_MAX);
      expect(r.max, name).toBeLessThan(0.5 / 255);
    }
  });

  it("with the old feather (starting inside the text box) a short word fails that check: the test can see it", () => {
    // the box as sent before (not grown by the feather): the rim keeps the still inside the measured box
    const box = BOXES.shortWord;
    const old = `${PHOTO.checker}\n${MASK}\n${BEHIND}\nvec3 scene(vec2 fc) { vec2 uv = fc / uRes; return behindScene(vec3(0.0), uv); }\n`;
    const prog = compileForCpu(old, uniforms({ uTypeBox: [box[0], 1 - box[3], box[2], 1 - box[1]], uTypeAmt: 1 }));
    const r = boxMetric((u, v) => prog.scene([u * W, (1 - v) * H]).color, box);
    expect(r.max).toBeGreaterThan(0.05);
  });

  it("mid-attack (the first frames of a line) the still is already mostly gone under the words", () => {
    // after 3 frames at 60 fps the clearance is above 0.6: what is left under the words is below a quarter of the cap
    let c = NO_CLEARANCE;
    for (let f = 0; f < 3; f++) c = stepClearance(c, BOXES.line, true, 1 / 60);
    expect(c.amount).toBeGreaterThan(1 - Math.exp(-3 / 60 / CLEAR_ATTACK) - 1e-9);
    const at = render("white", "vec3(0.0)", { box: BOXES.line, clear: c.amount });
    expect(luma(at(0.5, 0.48))).toBeLessThan(BACKGROUND_LUMA_CAP * 0.4);
  });

  it("is never lit on its own and never near-white: at most the cap, anywhere, over any dark scene", () => {
    for (const [pri, acc] of PALETTES) {
      const at = render("white", "vec3(0.0)", { pri, acc });
      for (let j = 0; j < 9; j++)
        for (let i = 0; i < 16; i++) {
          const px = at((i + 0.5) / 16, (j + 0.5) / 9);
          expect(luma(px)).toBeLessThanOrEqual(BACKGROUND_LUMA_CAP + 1e-6);
          expect(Math.max(...px)).toBeLessThanOrEqual(0.25 + 1e-6);
        }
    }
    expect(BACKGROUND_LUMA_CAP).toBeLessThan(PROBE_COVER);
    // over a dim scene the result never passes the cap either (lit = PROBE_COVER on the wall)
    for (const scene of ["vec3(0.05)", "vec3(0.12)", "vec3(0.3, 0.0, 0.0)", "vec3(0.0, 0.0, 0.6)", "vec3(0.06, 0.16, 0.24)"]) {
      const out = luma(render("white", scene)(0.5, 0.5));
      expect(out, scene).toBeLessThan(PROBE_COVER);
    }
  });

  it("adds by luma headroom: monotonic in the scene, the scene's hue kept, bright scene pixels untouched", () => {
    // a grey sweep: the output never darkens as the scene brightens and never goes under the scene
    let last = -1;
    for (let g = 0; g <= 0.3; g += 0.01) {
      const out = luma(render("white", `vec3(${g.toFixed(3)})`)(0.5, 0.5));
      expect(out).toBeGreaterThanOrEqual(last - 1e-9);
      expect(out).toBeGreaterThanOrEqual(g * (0.2126 + 0.7152 + 0.0722) - 1e-9);
      last = out;
    }
    // a dim blue field under a warm still keeps its blue (it used to turn mauve)
    const blue: Rgb = [16 / 255, 41 / 255, 61 / 255];
    const out = render("white", `vec3(${blue.join(", ")})`, { pri: [0.9, 0.5, 0.2], acc: [0.2, 0.6, 0.9] })(0.5, 0.5);
    expect(out[2]).toBeGreaterThan(out[0]);
    expect(Math.abs(out[0] - blue[0])).toBeLessThan(0.02);
    // a lit scene pixel keeps its colour exactly
    expect(render("white", "vec3(0.6, 0.5, 0.4)")(0.5, 0.5)).toEqual([0.6, 0.5, 0.4]);
  });

  it("the opacity scales the lift: 0 leaves the scene exactly, half lifts half", () => {
    const full = luma(render("white", "vec3(0.0)", { amount: 1 })(0.5, 0.5));
    expect(render("white", "vec3(0.02)", { amount: 0 })(0.3, 0.3)).toEqual([0.02, 0.02, 0.02]);
    expect(luma(render("white", "vec3(0.0)", { amount: 0.5 })(0.5, 0.5))).toBeCloseTo(full / 2, 6);
  });

  it("a transparent still leaves the scene exactly as it was", () => {
    expect(render("clear", "vec3(0.01)")(0.5, 0.9)).toEqual([0.01, 0.01, 0.01]);
  });
});

describe("AI 背景圖 as the main picture (round 36): the plate never fights the words either", () => {
  const DARK = "vec3(0.0)";
  it("inside the padded lyric box the plate adds nothing once the clearance has attacked (any box, any palette)", () => {
    for (const [name, box] of Object.entries(BOXES)) {
      for (const [pri, acc] of PALETTES) {
        const at = render("white", DARK, { box, pri, acc, plate: 1 });
        const m = boxMetric(at, box);
        expect(m.max, name).toBeLessThan(1 / 255);
        // and over the busiest still there is, legibility.cjs's behind-the-words check holds
        const busy = boxMetric(render("checker", DARK, { box, pri, acc, plate: 1 }), box);
        expect(busy.lit, name).toBeLessThanOrEqual(legibility.BOX_LIT_MAX);
        expect(busy.edge, name).toBeLessThanOrEqual(legibility.BOX_EDGE_MAX);
      }
    }
  });

  it("comes back around the words over a wide, round falloff: no rectangle", () => {
    const box = BOXES.line;
    const at = render("white", DARK, { box, plate: 1 });
    const far = luma(at(0.5, 0.95));
    const edgeV = box[3] + BOX_PAD;
    // straight below the box: nothing at the edge, about half by half the feather, all of it past the feather
    expect(luma(at(0.5, edgeV))).toBeLessThan(0.01);
    const half = luma(at(0.5, edgeV + PLATE_FEATHER / 2));
    expect(half).toBeGreaterThan(far * 0.3);
    expect(half).toBeLessThan(far * 0.7);
    expect(luma(at(0.5, edgeV + PLATE_FEATHER + 0.01))).toBeCloseTo(far, 3);
    // off a corner the same distance is measured along the diagonal: the corner is round
    const dx = (PLATE_FEATHER * 0.8 * H) / W;
    const corner = luma(at(box[2] + BOX_PAD + dx, edgeV + PLATE_FEATHER * 0.8));
    const side = luma(at(0.5, edgeV + PLATE_FEATHER * 0.8));
    expect(corner).toBeGreaterThan(side);
  });

  it("is the main picture but never near-white: at most the plate's cap, over any still and palette", () => {
    for (const [pri, acc] of PALETTES) {
      for (const photo of ["white", "checker"] as const) {
        const at = render(photo, DARK, { pri, acc, plate: 1 });
        let top = 0;
        for (let i = 0; i < 40; i++) top = Math.max(top, luma(at(0.02 + i * 0.024, 0.07 + (i % 7) * 0.13)));
        expect(top).toBeLessThanOrEqual(PLATE_LUMA_CAP + 1e-4);
        expect(top).toBeGreaterThan(BACKGROUND_LUMA_CAP * 2);
      }
    }
  });

  it("the scene rides on it: a brighter scene pixel keeps its place (a little dimmed), a darker one is lifted to the plate and never past it", () => {
    const plate = luma(render("white", DARK, { plate: 1 })(0.5, 0.9));
    let last = -1;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const out = luma(render("white", `vec3(${v.toFixed(2)})`, { plate: 1 })(0.5, 0.9));
      expect(out).toBeGreaterThanOrEqual(last - 1e-6);
      expect(out).toBeLessThanOrEqual(Math.max(plate, v) + 1e-6);
      if (v * PLATE_SCENE > plate) expect(out).toBeCloseTo(v * PLATE_SCENE, 5);
      last = out;
    }
  });

  it("opacity 0, a transparent still or plate 0 leave the picture as the texture mode has it", () => {
    const scene = "vec3(0.3, 0.2, 0.1)";
    expect(render("white", scene, { plate: 1, amount: 0 })(0.3, 0.8)).toEqual([0.3, 0.2, 0.1]);
    expect(render("clear", scene, { plate: 1 })(0.3, 0.8)).toEqual([0.3, 0.2, 0.1]);
    expect(render("white", "vec3(0.02)", { plate: 0 })(0.3, 0.8)).toEqual(render("white", "vec3(0.02)", {})(0.3, 0.8));
    // half-way between the two (the live stage eases a change) is between them
    const tex = luma(render("white", DARK, { plate: 0 })(0.3, 0.8));
    const full = luma(render("white", DARK, { plate: 1 })(0.3, 0.8));
    const mid = luma(render("white", DARK, { plate: 0.5 })(0.3, 0.8));
    expect(mid).toBeGreaterThan(tex);
    expect(mid).toBeLessThan(full);
  });
});
