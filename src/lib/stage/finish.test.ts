// 後製 (round 35): the finish's parameters and the compose maths (the TypeScript mirror of the
// shader in scenes/finish.ts), and the output switch.

import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT, normalizeOutput, outputPatchOf, patchOutput } from "@/lib/output";
import { applyOutputPatch } from "@/lib/server/validate";
import { brightShare, clearanceAt, finishBetween, finishEnabled, finishFor, finishPixel, leanOf, litBy, streamsFrom, type FinishDraw, type FinishWords } from "./finish";
import { FINISH_BLUR_FRAGMENT, FINISH_CENTER_FRAGMENT, FINISH_SHAFT_FRAGMENT, FINISH_SHAFT_SPREAD, FINISH_COMPOSE_FRAGMENT, FINISH_COMPOSE_UNIFORMS, FINISH_DENSITY, FINISH_DOWN_FRAGMENT, FINISH_FLOOR, FINISH_HIT, FINISH_KNEE } from "./scenes/finish";
import { CLEAR_OF_WORDS } from "./scenes/words-mask";
import { libraryModel } from "./sculpture/library";
import { NO_PLACE } from "./words-place";

type RGB = readonly [number, number, number];
const luma = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const GROUND: RGB = [0.04, 0.05, 0.12];
const PRIMARY: RGB = [0.9, 0.55, 0.2];
const ACCENT: RGB = [0.95, 0.85, 0.3];
const BOX: [number, number, number, number] = [0.2, 0.3, 0.7, 0.6];
const LINE: FinishWords = { place: { ...NO_PLACE, box: BOX }, amount: 1, typeLayer: false };
const finish = (energy = 0.5, words: Partial<FinishWords> = {}): FinishDraw => finishFor({ colorway: [GROUND, PRIMARY, ACCENT], energy, words: { ...LINE, ...words } });
const NONE: RGB = [0, 0, 0];

describe("the finish's parameters", () => {
  it("a chorus spills more light than a verse, within bounds", () => {
    const verse = finish(0.1);
    const chorus = finish(0.95);
    expect(chorus.glow).toBeGreaterThan(verse.glow);
    expect(chorus.mist).toBeGreaterThan(verse.mist);
    for (const f of [verse, chorus, finish(9), finish(Number.NaN), finish(-3)]) {
      expect(f.glow).toBeGreaterThan(0.5);
      expect(f.glow).toBeLessThanOrEqual(1.15);
      expect(f.mist).toBeLessThanOrEqual(0.55);
      expect(f.grade).toBe(1);
    }
  });

  it("the words drawn by the type pass take out less of the light than DOM lyrics, and no words take out none", () => {
    expect(finish().lyricAmount).toBe(1);
    expect(finish(0.5, { typeLayer: true }).lyricAmount).toBeCloseTo(0.7, 9);
    expect(finish(0.5, { amount: 0 }).lyricAmount).toBe(0);
    expect(finish(0.5, { amount: 5 }).lyricAmount).toBe(1);
    expect(finish(0.5, { place: NO_PLACE })).toMatchObject({ lyricBox: [0, 0, 0, 0], lyricAmount: 0 });
  });

  it("a lean keeps the luma, stays neutral for grey or black, and never turns a saturated colour neon", () => {
    for (const c of [GROUND, PRIMARY, ACCENT, [0, 0, 1], [1, 0, 0], [0.01, 0.9, 0.02]] as RGB[]) {
      const lean = leanOf(c);
      expect(luma(lean)).toBeCloseTo(1, 6);
      expect(Math.max(...lean)).toBeLessThan(2.8);
      expect(Math.min(...lean)).toBeGreaterThan(0.2);
    }
    expect(leanOf([0.3, 0.3, 0.3])).toEqual([1, 1, 1]);
    expect(leanOf([0, 0, 0])).toEqual([1, 1, 1]);
    expect(leanOf([0.001, 0.001, 0.002])).toEqual([1, 1, 1]);
    // a blue ground leans the shadows blue, a warm accent leans the light warm
    const blue = leanOf(GROUND);
    expect(blue[2]).toBeGreaterThan(blue[0]);
    const warm = leanOf(ACCENT);
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });

  it("light streams from what shines, not from what is lit", () => {
    // no model on the wall, and a model with a lamp of its own (the lantern's flame), throw beams…
    expect(streamsFrom(null)).toBe(1);
    expect(streamsFrom(undefined)).toBe(1);
    expect(streamsFrom(libraryModel("lantern")!.sculpture)).toBe(1);
    // …a guitar's white plate does not
    expect(streamsFrom(libraryModel("guitar")!.sculpture)).toBe(0);
    const look = { colorway: [GROUND, PRIMARY, ACCENT] as const, energy: 0.9 };
    const lit = { ...look, streams: 0 };
    expect(finishBetween(look, null, null, LINE).shaft).toBeGreaterThan(0.5);
    expect(finishBetween(lit, null, null, LINE)).toEqual({ ...finishBetween(look, null, null, LINE), shaft: 0 });
    // a hit adds nothing to beams that are not there
    expect(litBy(finishBetween(lit, null, null, LINE), { low: 1, high: 1 }).more[2]).toBe(0);
    // from one to the other along the change, without a step
    const at = (p: number) => finishBetween(lit, look, p, LINE).shaft;
    expect(at(0)).toBeCloseTo(finishBetween(look, null, null, LINE).shaft, 9);
    expect(at(0.5)).toBeCloseTo(at(0) / 2, 9);
    expect(at(1)).toBe(0);
  });

  it("a section change meets in the middle instead of stepping", () => {
    const a = { colorway: [GROUND, PRIMARY, ACCENT] as const, energy: 0.2 };
    const b = { colorway: [[0.1, 0.02, 0.02], [0.2, 0.8, 0.9], [0.3, 0.9, 1]] as unknown as readonly [RGB, RGB, RGB], energy: 0.9 };
    const lyric = LINE;
    const start = finishBetween(b, a, 0, lyric);
    const mid = finishBetween(b, a, 0.5, lyric);
    const end = finishBetween(b, a, 1, lyric);
    expect(start.glow).toBeCloseTo(finishBetween(a, null, null, lyric).glow, 9);
    const alone = finishBetween(b, null, null, lyric);
    expect(end.glow).toBeCloseTo(alone.glow, 9);
    expect(end.mist).toBeCloseTo(alone.mist, 9);
    for (let i = 0; i < 3; i++) {
      expect(end.tint[i]).toBeCloseTo(alone.tint[i], 9);
      expect(end.shadow[i]).toBeCloseTo(alone.shadow[i], 9);
    }
    expect(mid.glow).toBeGreaterThan(start.glow);
    expect(mid.glow).toBeLessThan(end.glow);
    expect(mid.tint[2]).toBeGreaterThan(start.tint[2]);
    expect(mid.tint[2]).toBeLessThan(end.tint[2]);
  });
});

describe("which light spreads", () => {
  it("a near-black ground gives none, a lit shape gives all of it", () => {
    expect(brightShare(0)).toBe(0);
    expect(brightShare(FINISH_KNEE[0])).toBe(0);
    // the darkest ground a plan may use (sRGB about 0.15)
    expect(brightShare(0.15 * 0.15)).toBe(0);
    expect(brightShare(FINISH_KNEE[1])).toBe(1);
    expect(brightShare(1)).toBe(1);
    let last = 0;
    for (let l = 0; l <= 1; l += 0.01) {
      expect(brightShare(l)).toBeGreaterThanOrEqual(last);
      last = brightShare(l);
    }
  });
});

describe("the compose pass", () => {
  const f = finish();

  it("black stays black and nothing leaves the range", () => {
    expect(finishPixel([0, 0, 0], NONE, NONE, f)).toEqual([0, 0, 0]);
    for (const base of [[1, 1, 1], [0.9, 0.2, 0.1], [0.5, 0.5, 0.5]] as RGB[]) {
      for (const light of [NONE, [1, 1, 1], [0.4, 0.2, 0.05]] as RGB[]) {
        for (const c of finishPixel(base, light, light, f)) {
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("without spread light the grade leaves the bright end alone and only deepens the low tones a little", () => {
    for (const v of [0.6, 0.75, 0.9, 1]) expect(finishPixel([v, v, v], NONE, NONE, f)[1]).toBeCloseTo(v, 6);
    for (const v of [0.08, 0.15, 0.25, 0.35]) {
      const out = luma(finishPixel([v, v, v], NONE, NONE, f));
      expect(out).toBeLessThanOrEqual(v + 1e-9);
      expect(out).toBeGreaterThan(v * 0.78);
    }
    // the order of tones is kept: a darker pixel never comes out lighter than a brighter one
    let last = -1;
    for (let v = 0; v <= 1.0001; v += 0.01) {
      const out = luma(finishPixel([v, v, v], NONE, NONE, f));
      expect(out).toBeGreaterThanOrEqual(last - 1e-9);
      last = out;
    }
  });

  it("the shadows lean to the ground colour without getting brighter", () => {
    const grey: RGB = [0.2, 0.2, 0.2];
    const out = finishPixel(grey, NONE, NONE, f);
    expect(out[2]).toBeGreaterThan(out[0]);
    expect(luma(out)).toBeLessThanOrEqual(0.2 + 1e-9);
    // a neutral ground leaves a grey shadow grey
    const neutral = finishPixel(grey, NONE, NONE, { ...f, shadow: [1, 1, 1] });
    expect(neutral[0]).toBeCloseTo(neutral[2], 9);
  });

  it("spread light adds to the dark around a shape, little to what is already bright, and never past white", () => {
    const light: RGB = [0.3, 0.2, 0.05];
    const dark = finishPixel([0.1, 0.1, 0.12], light, light, f);
    expect(luma(dark)).toBeGreaterThan(luma(finishPixel([0.1, 0.1, 0.12], NONE, NONE, f)) + 0.2);
    const bright = finishPixel([0.92, 0.9, 0.85], light, light, f);
    expect(luma(bright) - luma(finishPixel([0.92, 0.9, 0.85], NONE, NONE, f))).toBeLessThan(0.06);
    expect(Math.max(...finishPixel([1, 1, 1], [1, 1, 1], [1, 1, 1], f))).toBeLessThanOrEqual(1);
    // more glow, more light
    expect(luma(finishPixel([0.1, 0.1, 0.12], light, light, { ...f, glow: f.glow * 1.3 }))).toBeGreaterThan(luma(dark));
  });

  it("a flat field gains nothing: only light a pixel does not already have is added", () => {
    // on an evenly lit frame the blurred light is at most the pixel's own, so the frame is left as it was
    for (const v of [0.2, 0.5, 0.8, 1]) {
      const own: RGB = [v * v, v * v, v * v];
      const share: RGB = [own[0] * brightShare(v * v), own[1] * brightShare(v * v), own[2] * brightShare(v * v)];
      expect(finishPixel([v, v, v], own, own, f)).toEqual(finishPixel([v, v, v], NONE, NONE, f));
      expect(finishPixel([v, v, v], share, share, f)).toEqual(finishPixel([v, v, v], NONE, NONE, f));
    }
    // the shader subtracts the pixel's own light too
    expect(FINISH_COMPOSE_FRAGMENT).toContain("max(a * a - lin, 0.0) * (uGlow + uMore.x * alone) + max(b * b - lin, 0.0) * (uMist + uMore.y * alone)");
  });

  it("busy light backs off: with a lot of light around, the same glow lifts the dark less", () => {
    const dark: RGB = [0.05, 0.05, 0.06];
    const halo: RGB = [0.25, 0.2, 0.08];
    // the same tight glow, once with little light around (a lone shape) and once in a field of lights
    const lone = luma(finishPixel(dark, halo, [0.01, 0.01, 0.01], f));
    const field = luma(finishPixel(dark, halo, [0.2, 0.16, 0.06], f));
    expect(field).toBeLessThan(lone);
    // and the lift never runs away with the light around it: ten times the wide light, far less than ten times the lift
    const base = luma(finishPixel(dark, NONE, NONE, f));
    expect(luma(finishPixel(dark, NONE, [0.5, 0.5, 0.5], f)) - base).toBeLessThan(5 * (luma(finishPixel(dark, NONE, [0.05, 0.05, 0.05], f)) - base));
    expect(FINISH_COMPOSE_FRAGMENT).toContain(`spread /= 1.0 + ${FINISH_DENSITY.toFixed(1)} * around;`);
    expect(FINISH_COMPOSE_FRAGMENT).toContain("float around = dot(b * b, W);");
  });

  it("a faint tail of the wide blur does not lift black: the spread fades out under its floor", () => {
    // 0.002 of linear light on black would be thirteen display levels without the floor; with it, under four
    const faint: RGB = [0.002, 0.002, 0.002];
    const lifted = luma(finishPixel([0, 0, 0], faint, faint, { ...f, grade: 0 }));
    expect(lifted).toBeLessThan(4 / 255);
    expect(Math.sqrt(0.002 * (f.glow + f.mist))).toBeGreaterThan(12 / 255);
    // a real halo next to a lit shape comes through
    const halo: RGB = [0.2, 0.16, 0.06];
    expect(luma(finishPixel([0, 0, 0], halo, NONE, { ...f, grade: 0 }))).toBeGreaterThan(0.25);
    expect(FINISH_COMPOSE_FRAGMENT).toContain(`spread *= smoothstep(0.0, ${FINISH_FLOOR.toFixed(3)}, dot(spread, W));`);
  });

  it("the spread light leans to the accent", () => {
    const white: RGB = [0.2, 0.2, 0.2];
    const out = finishPixel([0, 0, 0], white, white, { ...f, grade: 0 });
    // the accent is a warm yellow: red and green over blue
    expect(out[0]).toBeGreaterThan(out[2]);
    expect(out[1]).toBeGreaterThan(out[2]);
  });

  it("inside the words' box no light is added; it comes back outside, as softly as the picture's own light does", () => {
    expect(clearanceAt(f, 0.45, 0.45)).toBe(0);
    expect(clearanceAt(f, 0.2, 0.3)).toBe(0);
    // beside the box (0.1 of the height out) most of it is still gone, a third of the height out nearly all of it is back
    expect(clearanceAt(f, 0.7 + (0.1 * 9) / 16, 0.45)).toBeCloseTo(1 - Math.exp(-0.25), 6);
    expect(clearanceAt(f, 0.7 + (0.33 * 9) / 16, 0.45)).toBeGreaterThan(0.9);
    expect(clearanceAt(f, 0.45, 0.6 + 0.33)).toBeGreaterThan(0.9);
    // on a very wide wall it is as far in heights of the frame, not in widths
    expect(clearanceAt(f, 0.7 + 0.1 / 4, 0.45, 4)).toBeCloseTo(1 - Math.exp(-0.25), 6);
    // with the clearance at 0 the pixel is exactly the picture with the grade alone
    const light: RGB = [0.5, 0.4, 0.2];
    const base: RGB = [0.12, 0.1, 0.2];
    expect(finishPixel(base, light, light, f, clearanceAt(f, 0.45, 0.45))).toEqual(finishPixel(base, NONE, NONE, f));
    // no line on screen: nothing is cleared anywhere
    expect(clearanceAt({ lyricBox: BOX, lyricAmount: 0 }, 0.45, 0.45)).toBe(1);
    // the type pass keeps its own contrast: its words take out most, not all
    expect(clearanceAt(finish(0.5, { typeLayer: true }), 0.45, 0.45)).toBeCloseTo(0.3, 9);
  });
});

describe("律動: the light takes the hits", () => {
  const f = finish();
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const light = (c: RGB) => luma(c.map(linear) as unknown as RGB);

  it("a kick swells wide and soft, a snare flares close and down the shafts, and without a hit the light is as it was", () => {
    expect(litBy(f, null)).toEqual({ glow: f.glow, mist: f.mist, shaft: f.shaft, more: [0, 0, 0], hit: 0 });
    expect(litBy(f, { low: 0, high: 0 })).toEqual(litBy(f, null));
    const kick = litBy(f, { low: 1, high: 0 });
    const snare = litBy(f, { low: 0, high: 1 });
    expect(kick.more[1]).toBeGreaterThan(f.mist);
    expect(kick.more[1]).toBeGreaterThan(snare.more[1]);
    expect(snare.more[2]).toBeGreaterThan(kick.more[2]);
    expect(snare.more[0]).toBeGreaterThan(0.7 * f.glow);
    for (const l of [kick, snare]) expect([l.glow, l.mist, l.shaft]).toEqual([f.glow, f.mist, f.shaft]);
    expect([kick.hit, snare.hit]).toEqual([1, 1]);
    expect(litBy(f, { low: 9, high: 9 })).toEqual(litBy(f, { low: 1, high: 1 }));
    expect(litBy(f, { low: Number.NaN, high: -1 }).hit).toBe(0);
  });

  it("a line in the dark burns clearly brighter, and no field of the wall by a tenth, however bright it is: nothing it does counts as a flash", () => {
    const thin = (v: number, hit: number) => light(finishPixel([v, v, v], NONE, NONE, { ...f, grade: 0, hit }));
    for (const v of [0.35, 0.5, 0.7]) expect(thin(v, 1) / thin(v, 0)).toBeGreaterThan(1.3);
    expect(thin(0.5, 0.5)).toBeGreaterThan(thin(0.5, 0));
    let most = 0;
    for (let v = 0; v <= 1.0001; v += 1 / 128) {
      const own = v * v;
      const around = own * brightShare(own);
      const field = (hit: number) => light(finishPixel([v, v, v], NONE, [around, around, around], { ...f, hit }, 1, NONE, own));
      const by = field(1) - field(0);
      expect(by).toBeGreaterThanOrEqual(-1e-9);
      most = Math.max(most, by);
    }
    // (the camera's side light, the model's hits and the hush come on top of it: camera.test.ts adds them up)
    expect(most).toBeLessThan(FINISH_HIT.most * FINISH_HIT.room * 1.25);
  });

  it("a broad body too dim for the glow is still a broad body: its own light counts as light around it", () => {
    // a lantern at 0.15 (linear) across a third of the wall: nearly nothing of it is above the knee's end
    const v = Math.sqrt(0.15);
    const dim = 0.15 * brightShare(0.15);
    const by = (all: number) => light(finishPixel([v, v, v], NONE, [dim, dim, dim], { ...f, hit: 1 }, 1, NONE, all)) - light(finishPixel([v, v, v], NONE, [dim, dim, dim], f, 1, NONE, all));
    expect(by(0.15)).toBeLessThan(0.02);
    // the same light as a thin line in the dark takes the whole of the hit
    expect(by(0.01)).toBeGreaterThan(2.5 * by(0.15));
    // the light around it comes down the passes in their alpha channel, the dim part with the rest
    expect(FINISH_DOWN_FRAGMENT).toContain("all += mix(c.a * c.a, l, uBright);");
    expect(FINISH_BLUR_FRAGMENT).toContain("FRAG = sqrt(acc);");
  });

  it("throws its light into the dark round a lone lamp, and hardly any more into the gaps of a broad bright thing", () => {
    // a dark gap with lit paper on both sides, and the dark beside a thin tube: the same glow reaches both
    const glow: RGB = [0.2, 0.16, 0.1];
    const wide: RGB = [0.05, 0.04, 0.025];
    const by = (all: number) => light(finishPixel([0.1, 0.1, 0.1], glow, wide, { ...f, ...litBy(f, { low: 1, high: 0 }) }, 1, NONE, all)) - light(finishPixel([0.1, 0.1, 0.1], glow, wide, f, 1, NONE, all));
    expect(by(0.03)).toBeGreaterThan(0.06);
    expect(by(0.25)).toBeLessThan(0.025);
  });

  it("leaves black black, and the words alone", () => {
    expect(finishPixel([0, 0, 0], NONE, NONE, { ...f, hit: 1 })).toEqual([0, 0, 0]);
    expect(finishPixel([0.5, 0.4, 0.2], NONE, NONE, { ...f, hit: 1 }, 0)).toEqual(finishPixel([0.5, 0.4, 0.2], NONE, NONE, f, 0));
    for (const c of finishPixel([1, 0.9, 0.2], [1, 1, 1], [1, 1, 1], { ...f, hit: 1 })) expect(c).toBeLessThanOrEqual(1);
  });

  it("is the same in the shader", () => {
    expect(FINISH_COMPOSE_FRAGMENT).toContain(`float alone = min(1.0, ${FINISH_HIT.room.toFixed(4)} / (mist.a * mist.a + 0.0005));`);
    expect(FINISH_COMPOSE_FRAGMENT).toContain(`uHit * clear * ${FINISH_HIT.most.toFixed(3)} * alone * smoothstep(0.003, 0.05, dot(lin, W))`);
    for (const u of ["uHit", "uMore"]) expect(FINISH_COMPOSE_UNIFORMS).toContain(u);
  });
});

describe("the shaders and the mirror stay in step", () => {
  it("round 40: a thin light burns hotter in its core, a wide field of the same light does not, and neither gets darker", () => {
    const f = { ...finish(), glow: 0, mist: 0, shaft: 0, grade: 1 };
    const tube: RGB = [0.95, 0.5, 0.2];
    const lin = tube.map((v) => v * v) as unknown as RGB;
    const thin = finishPixel(tube, NONE, NONE, f);
    const wide = finishPixel(tube, NONE, lin, f);
    const sat = (c: RGB) => (Math.max(...c) - Math.min(...c)) / Math.max(...c);
    expect(sat(thin)).toBeLessThan(sat(wide) - 0.05);
    expect(luma(thin)).toBeGreaterThan(luma(wide));
    // it keeps its hue: still an orange, never white
    expect(thin[0]).toBeGreaterThan(thin[1]);
    expect(thin[1]).toBeGreaterThan(thin[2] + 0.1);
  });

  it("round 40: carried light reaches the dark, backs off inside the words' box, and adds nothing where there is none", () => {
    const f = finish(0.9);
    const dark: RGB = [0.05, 0.05, 0.08];
    const beam: RGB = [0.12, 0.09, 0.03];
    const bare = finishPixel(dark, NONE, NONE, f, 1);
    const lit = finishPixel(dark, NONE, NONE, f, 1, beam);
    const words = finishPixel(dark, NONE, NONE, f, clearanceAt({ lyricBox: BOX, lyricAmount: 1 }, 0.45, 0.45), beam);
    expect(luma(lit)).toBeGreaterThan(luma(bare) + 0.05);
    expect(luma(words)).toBeCloseTo(luma(bare), 6);
    expect(finish(0.1).shaft).toBeLessThan(f.shaft);
    expect(f.shaft).toBeLessThanOrEqual(0.7);
  });

  it("round 40: the shaft passes find the light in 16-bit coordinates and stop when it is spread over the frame", () => {
    expect(FINISH_CENTER_FRAGMENT).toContain("pack16");
    expect(FINISH_SHAFT_FRAGMENT).toContain("gathered");
    expect(FINISH_SHAFT_SPREAD[0]).toBeLessThan(FINISH_SHAFT_SPREAD[1]);
    // the packing round-trips well under a pixel of a 4K frame
    for (const v of [0, 0.1234, 0.5, 0.99999, 1]) {
      const x = v * 255;
      const a = Math.floor(x);
      const stored = [Math.round((a / 255) * 255) / 255, Math.round((x - a) * 255) / 255];
      expect(Math.abs((stored[0] * 255 + stored[1]) / 255 - v)).toBeLessThan(1 / 3840 / 4);
    }
    for (const u of ["uShaftTex", "uShaft"]) expect(FINISH_COMPOSE_UNIFORMS).toContain(u);
  });

  it("the shader carries the same constants as the mirror", () => {
    expect(FINISH_DOWN_FRAGMENT).toContain(`smoothstep(${FINISH_KNEE[0].toFixed(4)}, ${FINISH_KNEE[1].toFixed(4)}, l)`);
    expect(FINISH_COMPOSE_FRAGMENT).toContain(CLEAR_OF_WORDS);
    for (const piece of ["smoothstep(0.25, 0.55, l)", "0.26 * uGrade * low", "smoothstep(0.015, 0.10, l)", "smoothstep(0.22, 0.50, l)", "0.16 * uGrade * lean", "1.0 + 0.10 * uGrade", "lin += spread * (1.0 - lin)"]) {
      expect(FINISH_COMPOSE_FRAGMENT).toContain(piece);
    }
    for (const u of FINISH_COMPOSE_UNIFORMS) expect(FINISH_COMPOSE_FRAGMENT).toContain(u);
  });
});

describe("the output switch", () => {
  it("is on unless the song turned it off, and only the off state is stored", () => {
    expect(finishEnabled(DEFAULT_OUTPUT)).toBe(true);
    expect(finishEnabled(null)).toBe(true);
    expect("finish" in normalizeOutput({})).toBe(false);
    expect("finish" in normalizeOutput({ finish: true })).toBe(false);
    expect("finish" in normalizeOutput({ finish: "no" })).toBe(false);
    const off = normalizeOutput({ finish: false });
    expect(off.finish).toBe(false);
    expect(finishEnabled(off)).toBe(false);
    // a preset keeps the switch
    expect(normalizeOutput({ preset: "4k", finish: false }).finish).toBe(false);
  });

  it("the console's whole-output save says on explicitly, so turning it back on reaches the server", () => {
    const stored = patchOutput(DEFAULT_OUTPUT, { finish: false });
    // the console holds the on state as an output without the key …
    const local = patchOutput(stored, { finish: true });
    expect("finish" in local).toBe(false);
    // … sent as it is, the server would keep its stored `false`
    expect(patchOutput(stored, local).finish).toBe(false);
    // the body the console sends spells it out, through the server's own schema
    expect(outputPatchOf(local).finish).toBe(true);
    expect("finish" in applyOutputPatch(stored, outputPatchOf(local))).toBe(false);
    expect(applyOutputPatch(DEFAULT_OUTPUT, outputPatchOf(stored)).finish).toBe(false);
  });

  it("a patch turns it off and on again and leaves it alone otherwise", () => {
    const off = patchOutput(DEFAULT_OUTPUT, { finish: false });
    expect(off.finish).toBe(false);
    expect(patchOutput(off, { preset: "4k" }).finish).toBe(false);
    expect(patchOutput(off, { lyricSafe: { top: 0.1 } }).finish).toBe(false);
    const on = patchOutput(off, { finish: true });
    expect("finish" in on).toBe(false);
    expect(applyOutputPatch(DEFAULT_OUTPUT, { finish: false }).finish).toBe(false);
    expect(() => applyOutputPatch(DEFAULT_OUTPUT, { finish: "off" })).toThrow();
  });
});
