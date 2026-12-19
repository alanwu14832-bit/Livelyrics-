// 可讀性保證 (phase 7): the type pass attenuates the picture under a dilated mask of the readable
// glyphs until the lyric colour meets a WCAG contrast ratio against it — whatever the scene program
// (or a built-in scene) draws there. Light ink darkens the picture around the letters, dark ink
// lifts it. The contrast is aimed at what leaves the wall: the LED safety pass that follows (its
// soften shoulder and brightness cap) is taken into account. The GLSL below and the TypeScript
// mirror use the same sRGB transfer and the same math, so the unit test on the mirror states what
// the shader does.

import { softenChannel } from "../safety";

/** The contrast the type pass aims for (the check asks for ≥ 4.5 : 1; the margin covers the soft
 * edge of the mask and the grain). */
export const LEGIBLE_TARGET = 5.4;
/** The contrast every readable lyric must meet against the picture around it. */
export const LEGIBLE_MIN = 4.5;
/** Display words (the giant / bled / window word the crowd reads from 80 m) aim higher: ≥ 7 : 1 with a margin. */
export const DISPLAY_TARGET = 7.4;
/** …and the check asks ≥ 7 : 1 of them. */
export const DISPLAY_MIN = 7;
/** The dilation ring radii, as fractions of the output's shorter side. */
export const LEGIBLE_RING = [0.006, 0.014] as const;

export type Rgb = readonly [number, number, number];
/** The LED safety pass after the type pass: soften amount and brightness-cap gain (sRGB). */
export interface PostSafety {
  soften: number;
  gain: number;
}
const NO_POST: PostSafety = { soften: 0, gain: 1 };

const toLinC = (c: number) => {
  const x = Math.min(1, Math.max(0, c));
  return x < 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
};
const toSrgbC = (l: number) => {
  const x = Math.min(1, Math.max(0, l));
  return x < 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
};
const lumLin = (l: readonly number[]) => 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];

/** WCAG relative luminance of an sRGB colour (0–1 channels). */
export function relativeLuminance(c: Rgb): number {
  return lumLin(c.map(toLinC));
}

/** WCAG contrast ratio of two sRGB colours (1–21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** A colour as the safety pass puts it out. */
export function afterSafety(c: Rgb, post: PostSafety = NO_POST): [number, number, number] {
  const g = Math.min(1, Math.max(0.05, post.gain));
  return c.map((v) => softenChannel(v, post.soften) * g) as [number, number, number];
}

/** The ink's output luminance, the capped white's, and the split between the two strategies: above
 * it a black picture gives more contrast than the brightest the cap allows. */
function inkState(ink: Rgb, post: PostSafety) {
  const li = relativeLuminance(afterSafety(ink, post));
  // gl: how the cap scales a dark picture (below the shoulder); cw: the brightest output (white
  // through the shoulder and the cap) — a lifted picture or ink reaches at least `pre × cw`
  const gl = toLinC(Math.min(1, Math.max(0.05, post.gain)));
  const cw = relativeLuminance(afterSafety([1, 1, 1], post));
  const split = Math.sqrt(0.05 * (cw + 0.05)) - 0.05;
  return { li, gl, cw, split };
}

/** The ink colour after the guarantee: an ink that could reach the target over neither black nor
 * the capped white (a mid-grey, a mid pink) is lifted until it reads over black (mirror of `legibleInk`). */
export function legibleInk(ink: Rgb, post: PostSafety = NO_POST, target = LEGIBLE_TARGET): [number, number, number] {
  const { li, cw } = inkState(ink, post);
  const light = 0.05 * target - 0.05 + 0.004;
  const dark = (cw + 0.05) / target - 0.05;
  if (li >= light || li <= dark) return [...ink] as [number, number, number];
  const lin = ink.map(toLinC);
  const pre = lumLin(lin);
  const want = Math.min(1, (light / cw) * 1.02);
  const t = Math.max(0, (want - pre) / Math.max(1 - pre, 1e-5));
  return lin.map((v) => toSrgbC(v + (1 - v) * t)) as [number, number, number];
}

/** The picture colour after the guarantee (mirror of the GLSL `legibleBg`). */
export function legibleBackground(bg: Rgb, ink: Rgb, target = LEGIBLE_TARGET, post: PostSafety = NO_POST): [number, number, number] {
  let lin = bg.map(toLinC) as [number, number, number];
  const lb = lumLin(lin);
  const { li, gl, cw, split } = inkState(ink, post);
  if (li > split) {
    const maxB = ((li + 0.05) / target - 0.05) / gl;
    if (lb > maxB) {
      const k = Math.max(maxB, 0) / Math.max(lb, 1e-5);
      lin = lin.map((v) => v * k) as [number, number, number];
    }
  } else {
    const minB = Math.min(1, (target * (li + 0.05) - 0.05) / cw);
    if (lb < minB) {
      const t = (minB - lb) / Math.max(1 - lb, 1e-5);
      lin = lin.map((v) => v + (1 - v) * t) as [number, number, number];
    }
  }
  return lin.map(toSrgbC) as [number, number, number];
}

/**
 * A display word's ink over the knockout fill (B3): the ink colour itself, pushed towards white
 * (or black, over a light fill) in linear light until it meets `target` against the fill — never
 * the dimmed picture seen through the letters (mirror of the GLSL `displayInk`).
 */
export function displayInkOver(ink: Rgb, fill: Rgb, target = DISPLAY_TARGET): [number, number, number] {
  const il = ink.map(toLinC) as [number, number, number];
  const li = lumLin(il);
  const lf = relativeLuminance(fill);
  // over a dark fill the ink goes light, over a light fill dark (the side that can reach the target)
  const lighter = lf < Math.sqrt(0.05 * 1.05) - 0.05;
  if (lighter) {
    const need = Math.min(1, target * (lf + 0.05) - 0.05);
    if (li >= need) return [...ink] as [number, number, number];
    const t = Math.max(0, (need - li) / Math.max(1 - li, 1e-5));
    return il.map((v) => toSrgbC(v + (1 - v) * t)) as [number, number, number];
  }
  const need = Math.max(0, (lf + 0.05) / target - 0.05);
  if (li <= need) return [...ink] as [number, number, number];
  const k = need / Math.max(li, 1e-5);
  return il.map((v) => toSrgbC(v * k)) as [number, number, number];
}

// ---------------------------------------------------------------------------
// 字卡質感 (round 39): a material as the colour of the title card's letters
// ---------------------------------------------------------------------------
//
// Everything is decided on the luminance that leaves the wall (after the safety pass' shoulder and
// cap), because that is where contrast is measured and where a saturated colour loses more than a
// grey of the same luminance. The output luminance of a colour is concave along a straight line in
// linear light (linear below the shoulder, rolled off above it), so mixing towards a brighter colour
// by the chord's fraction always reaches at least the luminance asked for.

/**
 * How far (linear light) a material may take light letters below the lyric colour before the floor
 * holds them. The picture under the card is attenuated for that floor instead of the plain ink, so
 * the guarantee still holds for the darkest stroke; a lower value shows more of the material's
 * shading and darkens the picture under the card more. A dark ink is only ever shaded, by the same
 * factor at most.
 */
export const MATERIAL_FLOOR = 0.55;

/** Light ink: the side the guarantee darkens the picture for (mirror of the GLSL `materialLight`). */
export function materialIsLight(ink: Rgb, post: PostSafety = NO_POST): boolean {
  const { li, split } = inkState(ink, post);
  return li > split;
}

const outLum = (lin: readonly number[], post: PostSafety) => relativeLuminance(afterSafety(lin.map(toSrgbC) as [number, number, number], post));

/**
 * The darkest fill a material may give light letters: the ink at MATERIAL_FLOOR of its light, brought
 * back towards the ink until it is on the light side and can reach the target over black; never
 * brighter than the ink (mirror of the GLSL `materialFloor`). This is the colour the guarantee
 * protects while a material is on.
 */
export function materialFloor(ink: Rgb, post: PostSafety = NO_POST, target = LEGIBLE_TARGET): [number, number, number] {
  const full = ink.map(toLinC);
  let il = full.map((v) => v * MATERIAL_FLOOR);
  const { li, split } = inkState(ink, post);
  const need = Math.min(li, Math.max(0.05 * target - 0.05 + 0.004, split) * 1.04);
  const lo = outLum(il, post);
  if (lo < need) {
    const t = Math.min(1, (need - lo) / Math.max(li - lo, 1e-5));
    il = il.map((v, i) => v + (full[i] - v) * t);
  }
  return il.map(toSrgbC) as [number, number, number];
}

/**
 * The ink plate's colour with a material `m` under it (mirror of the GLSL `materialInk`). Light ink:
 * the material's hue and shading, lifted towards white until it leaves the wall at least as bright
 * as the floor. Dark ink: the ink itself, shaded by the material (never lighter, no hue). The
 * model's black surround gives the plain ink.
 */
export function materialInk(ink: Rgb, floor: Rgb, m: Rgb, k = 1, light = true, post: PostSafety = NO_POST): [number, number, number] {
  const il = ink.map(toLinC);
  const ml = m.map(toLinC);
  const li = lumLin(il);
  const lm = lumLin(ml);
  const s = Math.min(1, Math.max(0, (lm - 0.004) / (0.03 - 0.004)));
  const present = s * s * (3 - 2 * s) * Math.min(1, Math.max(0, k));
  if (!light) {
    const shade = MATERIAL_FLOOR + (1 - MATERIAL_FLOOR) * Math.sqrt(Math.min(1, Math.max(0, lm)));
    return il.map((v) => toSrgbC(v + (v * shade - v) * present)) as [number, number, number];
  }
  const lo = Math.min(li, relativeLuminance(floor));
  const lt = Math.min(1, Math.max(lo, lm));
  let c = ml.map((v) => v * (lt / Math.max(lm, 1e-4)));
  const mx = Math.max(...c);
  if (mx > 1) {
    const t = (1 - lt) / Math.max(mx - lt, 1e-5);
    c = c.map((v) => lt + (v - lt) * t);
  }
  let out = il.map((v, i) => v + (Math.min(1, Math.max(0, c[i])) - v) * present);
  // on the wall: at least the floor's luminance (a saturated fill loses more to the shoulder)
  const want = relativeLuminance(afterSafety(floor, post));
  const got = outLum(out, post);
  if (got < want) {
    const cw = relativeLuminance(afterSafety([1, 1, 1], post));
    const t = Math.min(1, (want - got) / Math.max(cw - got, 1e-5));
    out = out.map((v) => v + (1 - v) * t);
  }
  return out.map(toSrgbC) as [number, number, number];
}

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** GLSL helpers for the type pass (needs uRes, uType, softenC and the TEX macro). */
export const LEGIBILITY_GLSL = /* glsl */ `
vec3 legToLin(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 legToSrgb(vec3 l) {
  l = clamp(l, 0.0, 1.0);
  return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), l));
}
float legLum(vec3 lin) { return dot(lin, vec3(0.2126, 0.7152, 0.0722)); }
// the ink's luminance as it leaves the wall (after the safety pass' soften and cap)
float legInkOut(vec3 ink, float soft, float gain) { return legLum(legToLin(softenC(ink, soft) * clamp(gain, 0.05, 1.0))); }
// how the cap scales a dark picture (below the shoulder)
float legCapLum(float gain) { return legLum(legToLin(vec3(clamp(gain, 0.05, 1.0)))); }
// an ink that could reach the target over neither black nor the capped white is lifted
vec3 legibleInkT(vec3 ink, float soft, float gain, float target) {
  float li = legInkOut(ink, soft, gain);
  float cw = legInkOut(vec3(1.0), soft, gain);
  float light = 0.05 * target - 0.05 + 0.004;
  float dark = (cw + 0.05) / target - 0.05;
  if (li >= light || li <= dark) return ink;
  vec3 il = legToLin(ink);
  float pre = legLum(il);
  float want = min(1.0, light / cw * 1.02);
  return legToSrgb(il + (1.0 - il) * max(0.0, (want - pre) / max(1.0 - pre, 1e-5)));
}
vec3 legibleInk(vec3 ink, float soft, float gain) { return legibleInkT(ink, soft, gain, ${f(LEGIBLE_TARGET)}); }
// the picture under the letters, attenuated until the ink meets the target contrast against it
vec3 legibleBgT(vec3 bg, vec3 ink, float soft, float gain, float target) {
  vec3 bl = legToLin(bg);
  float lb = legLum(bl);
  float li = legInkOut(ink, soft, gain);
  float gl = legCapLum(gain);
  // the brightest output (white through the shoulder and the cap)
  float cw = legInkOut(vec3(1.0), soft, gain);
  float split = sqrt(0.05 * (cw + 0.05)) - 0.05;
  if (li > split) {
    float maxB = ((li + 0.05) / target - 0.05) / gl;
    if (lb > maxB) bl *= max(maxB, 0.0) / max(lb, 1e-5);
  } else {
    float minB = min(1.0, (target * (li + 0.05) - 0.05) / cw);
    if (lb < minB) bl += (1.0 - bl) * ((minB - lb) / max(1.0 - lb, 1e-5));
  }
  return legToSrgb(bl);
}
vec3 legibleBg(vec3 bg, vec3 ink, float soft, float gain) { return legibleBgT(bg, ink, soft, gain, ${f(LEGIBLE_TARGET)}); }
// a display word's ink over the knockout fill: the ink colour pushed towards white (or black over
// a light fill) until it meets the display target against the fill (never the picture through the letters)
vec3 displayInk(vec3 ink, vec3 fill) {
  vec3 il = legToLin(ink);
  float li = legLum(il);
  float lf = legLum(legToLin(fill));
  if (lf < 0.1791) {
    float need = min(1.0, ${f(DISPLAY_TARGET)} * (lf + 0.05) - 0.05);
    if (li >= need) return ink;
    return legToSrgb(il + (1.0 - il) * max(0.0, (need - li) / max(1.0 - li, 1e-5)));
  }
  float needD = max(0.0, (lf + 0.05) / ${f(DISPLAY_TARGET)} - 0.05);
  if (li <= needD) return ink;
  return legToSrgb(il * (needD / max(li, 1e-5)));
}
// the readable glyphs dilated: rings of ink / accent taps plus the painter's halo (which already
// follows each glyph's size; giant display glyphs have no halo, the rings cover them). x: around
// the ink and accent plates (the picture), y: around the ink alone (the type's own accent layers —
// a glitch echo, an overprint — behind the readable letters)
vec2 legibleCover(vec2 uv, float halo) {
  float r1 = ${f(LEGIBLE_RING[0])} * min(uRes.x, uRes.y);
  float r2 = ${f(LEGIBLE_RING[1])} * min(uRes.x, uRes.y);
  vec2 px = 1.0 / uRes;
  float m = 0.0;
  float mi = 0.0;
  // 6 taps on the inner ring, 10 on the outer (so a thin stroke between two outer taps is not missed)
  for (int i = 0; i < 6; i++) {
    float an = float(i) * 1.047198;
    vec4 t1 = TEX(uType, clamp(uv + vec2(cos(an), sin(an)) * r1 * px, 0.0, 1.0));
    m = max(m, max(t1.r, t1.g));
    mi = max(mi, t1.r);
  }
  for (int i = 0; i < 10; i++) {
    float an = float(i) * 0.628319 + 0.31;
    vec4 t2 = TEX(uType, clamp(uv + vec2(cos(an), sin(an)) * r2 * px, 0.0, 1.0));
    m = max(m, max(t2.r, t2.g) * 0.85);
    mi = max(mi, t2.r * 0.85);
  }
  float h = smoothstep(0.02, 0.3, halo);
  return vec2(max(smoothstep(0.04, 0.45, m), h), smoothstep(0.04, 0.45, mi));
}
`;
