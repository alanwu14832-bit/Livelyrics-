// 後製 (round 35): one finish over every frame, between the picture (scene, transition, media, the
// AI 背景圖) and the words. A flat procedural shape reads as a drawing; the same shape with light
// spilling off it and one tone curve over the whole frame reads as something lit and photographed.
//
//   down      the picture → a quarter-size target, keeping only its light above a soft knee
//             (linear light, stored as a square root so 8 bits hold the dark end). The alpha channel
//             carries all of its light, the dim part too, through the same blurs (round 46)
//   blur      a separable 9-tap Gaussian (5 bilinear fetches), run on the quarter-size target (the
//             glow: tight, around the lit shapes) and again on a sixteenth-size copy (the mist:
//             wide, soft light across the frame)
//   center    (round 40) where the frame's light is: the light-weighted centre of the mist and how
//             gathered it is around it, in a 2 × 1 target (16 bits a coordinate)
//   shaft     (round 40) light carried by the air: from every pixel a walk toward that centre through
//             the un-blurred quarter-size light, so the light streams away from its source and a dark
//             shape in the way cuts its shadow into it. Nothing when the light is spread all over the
//             frame (a city's windows have no one source)
//   compose   picture + glow + mist + shafts as a screen (never past white). Only the light that is not
//             already there is added (blurred light minus the pixel's own): a halo off a lit
//             shape into the dark beside it, nothing on a flat field, so an evenly lit frame is
//             left as it was. Where light is already dense the spread backs off (FINISH_DENSITY).
//             A thin bright thing (a tube, a rim) gets a hotter core, a wide field does not.
//             律動 (round 46): on every hit what is lit burns brighter, the more the less light there
//             is around it (a neon line by half, a broad body hardly, however dim), and throws more of it.
//             The spread light leans to the look's accent; then the grade: a toe that
//             deepens the low tones, the shadows leaning to the look's ground colour, a little
//             more saturation in the mids, and a dither against banding in the soft light
//
// The words stay out of it: the type pass and the DOM lyrics come after, and inside the lyric box
// the added light is taken out (it comes back round and wide outside it, words-mask.ts), so nothing gets brighter behind them. The LED safety
// pass comes after everything, as before.
//
// `finishPixel` in src/lib/stage/finish.ts mirrors the compose maths for the unit tests.

import { CLEAR_OF_WORDS } from "./words-mask";

/** Linear luma where the picture starts and finishes to give light to the glow (sRGB about 0.19 and 0.55). */
export const FINISH_KNEE: readonly [number, number] = [0.035, 0.3];
/** How far the spread light leans to the tint (0 = its own colour). */
export const FINISH_TINT_MIX = 0.35;
/**
 * How fast the spread light backs off where a lot of light is already around (gain = 1 / (1 + this ×
 * the wide blur's luma)): a busy, bright frame is lifted less than a lone shape in the dark. It only
 * softens the case it was first written for: a field of small lights (a city's windows) still gets a
 * haze between them, because a glow wider than the gaps fills them whatever its strength.
 */
export const FINISH_DENSITY = 6;
/**
 * The spread light's floor (linear luma): below it the added light fades to nothing. The display is
 * gamma-encoded, so a faint tail of a wide blur (0.002 linear) would lift black by ten levels across
 * the frame; an LED wall's black is its best asset, and a projector's is already grey.
 */
export const FINISH_FLOOR = 0.02;

/** The shafts: how many steps the walk takes, how far of the way it goes, and what is left at its end. */
export const FINISH_SHAFT_STEPS = 24;
export const FINISH_SHAFT_REACH = 0.92;
export const FINISH_SHAFT_DECAY = 0.93;
/** How gathered the light must be (the spread of its weight round the centre, in frame heights): full shafts at the first, none at the second. */
export const FINISH_SHAFT_SPREAD: readonly [number, number] = [0.14, 0.38];
/** How far a thin light's core goes toward its own white. */
export const FINISH_CORE = 0.28;
/**
 * 律動: how much brighter what is lit burns on a full hit (of its own linear light), and how much light there may be
 * around it for that and for the light the hit throws (the luma of all the light around, wide; beyond it both are
 * less, in the same measure). An LED wall may not flash: a field of the wall counts as changed when its light moves by
 * a tenth, and an even one is burnt up here by no more than most × room = 0.017; the camera's side light, the model's
 * own hits and the last beat's hush come on top. The light around is measured with the dim part in it, not as the glow
 * has it (only what is above the knee): a broad lantern at 0.15 gives hardly any glow, and used to take the whole of
 * this as if it hung in the dark. A lone line in the dark is hardly any light for its field, and does take the whole.
 */
export const FINISH_HIT = { most: 0.42, room: 0.04 } as const;

export const FINISH_DOWN_UNIFORMS = ["uSrc", "uDst", "uTexel", "uBright"] as const;

/** Four bilinear taps one source texel out: the mean of a 4 × 4 block. uBright 1: the display picture's light above the knee, all of its light in alpha; 0: an encoded glow, averaged. */
export const FINISH_DOWN_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDst;
uniform vec2 uTexel;
uniform float uBright;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec3 acc = vec3(0.0);
  float all = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 o = (vec2(float(i), float(j)) * 2.0 - 1.0) * uTexel;
      vec4 c = TEX(uSrc, uv + o);
      vec3 lin = c.rgb * c.rgb;
      float l = dot(lin, vec3(0.2126, 0.7152, 0.0722));
      float w = mix(1.0, smoothstep(${FINISH_KNEE[0].toFixed(4)}, ${FINISH_KNEE[1].toFixed(4)}, l), uBright);
      acc += lin * w;
      all += mix(c.a * c.a, l, uBright);
    }
  }
  FRAG = vec4(sqrt(acc * 0.25), sqrt(all * 0.25));
}
`;

export const FINISH_BLUR_UNIFORMS = ["uSrc", "uDst", "uDir"] as const;

/** One axis of a 9-tap Gaussian in linear light, all four channels; uDir = the step along the axis in uv. */
export const FINISH_BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDst;
uniform vec2 uDir;
vec4 tap(vec2 uv) { vec4 c = TEX(uSrc, uv); return c * c; }
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec4 acc = tap(uv) * 0.2270270270;
  acc += (tap(uv + uDir * 1.3846153846) + tap(uv - uDir * 1.3846153846)) * 0.3162162162;
  acc += (tap(uv + uDir * 3.2307692308) + tap(uv - uDir * 3.2307692308)) * 0.0702702703;
  FRAG = sqrt(acc);
}
`;

export const FINISH_CENTER_UNIFORMS = ["uSrc", "uDst"] as const;

/** Into a 2 × 1 target: left the centre (x in rg, y in ba, 16 bits each), right how gathered the light is (r). uDst = the frame's (width, height) / height. */
export const FINISH_CENTER_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDst;
vec2 pack16(float v) { v = clamp(v, 0.0, 1.0) * 255.0; float a = floor(v); return vec2(a / 255.0, v - a); }
void main() {
  vec3 acc = vec3(0.0);
  float sq = 0.0;
  for (int j = 0; j < 9; j++) {
    for (int i = 0; i < 16; i++) {
      vec2 uv = (vec2(float(i), float(j)) + 0.5) / vec2(16.0, 9.0);
      vec3 c = TEX(uSrc, uv).rgb;
      // the brightest light leads: weight = its linear luma squared
      float w = dot(c * c, vec3(0.2126, 0.7152, 0.0722));
      w *= w;
      vec2 q = uv * uDst;
      acc += vec3(q * w, w);
      sq += dot(q, q) * w;
    }
  }
  vec2 m = acc.z > 0.0000001 ? acc.xy / acc.z : 0.5 * uDst;
  float spread = acc.z > 0.0000001 ? sqrt(max(sq / acc.z - dot(m, m), 0.0)) : 9.0;
  float gathered = 1.0 - smoothstep(${FINISH_SHAFT_SPREAD[0].toFixed(3)}, ${FINISH_SHAFT_SPREAD[1].toFixed(3)}, spread);
  vec2 c = m / uDst;
  FRAG = gl_FragCoord.x < 1.0 ? vec4(pack16(c.x), pack16(c.y)) : vec4(gathered, 0.0, 0.0, 1.0);
}
`;

export const FINISH_SHAFT_UNIFORMS = ["uSrc", "uDst", "uCenterTex"] as const;

/** The walk toward the light; the start of each pixel's walk is dithered, and the two blurs after it take the grain out. */
export const FINISH_SHAFT_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform sampler2D uCenterTex;
uniform vec2 uDst;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec4 c = TEX(uCenterTex, vec2(0.25, 0.5));
  float gathered = TEX(uCenterTex, vec2(0.75, 0.5)).r;
  vec2 at = vec2(c.r * 255.0 + c.g, c.b * 255.0 + c.a) / 255.0;
  vec2 step1 = (at - uv) * ${(FINISH_SHAFT_REACH / FINISH_SHAFT_STEPS).toFixed(5)};
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0);
  float w = 1.0;
  float sum = 0.0;
  for (int i = 0; i < ${FINISH_SHAFT_STEPS}; i++) {
    vec3 s = TEX(uSrc, uv + step1 * (float(i) + ign)).rgb;
    acc += s * s * w;
    sum += w;
    w *= ${FINISH_SHAFT_DECAY.toFixed(3)};
  }
  // streaks, not haze: only what stands out of the walk's own faint average is kept; nothing at the
  // source itself (a lit thing keeps its dark side), and it thins out with the distance
  acc /= sum;
  float l = dot(acc, vec3(0.2126, 0.7152, 0.0722));
  acc *= smoothstep(0.012, 0.16, l);
  float far = length((at - uv) * vec2(uDst.x / uDst.y, 1.0));
  FRAG = vec4(sqrt(acc * gathered * smoothstep(0.14, 0.42, far) / (1.0 + 1.6 * far * far)), 1.0);
}
`;

export const FINISH_COMPOSE_UNIFORMS = ["uRes", "uSrc", "uGlowTex", "uMistTex", "uShaftTex", "uShaft", "uGlow", "uMist", "uMore", "uHit", "uGrade", "uTint", "uShadow", "uBox", "uBoxAmt", "uWas", "uMove"] as const;

export const FINISH_COMPOSE_FRAGMENT = /* glsl */ `
uniform vec2 uRes;
uniform sampler2D uSrc;
uniform sampler2D uGlowTex;
uniform sampler2D uMistTex;
uniform sampler2D uShaftTex;
uniform float uShaft;
uniform float uGlow;
uniform float uMist;
uniform vec3 uMore;    // what the last hits add to the glow, the mist and the shafts
uniform float uHit;    // 0..1 how hard the last one still presses
uniform float uGrade;
uniform vec3 uTint;    // the spread light's lean, luma 1
uniform vec3 uShadow;  // the shadows' lean, luma 1
uniform vec4 uBox;     // the words' box in uv (x0, y0, x1, y1; y up)
uniform float uBoxAmt; // 0..1 how much of the added light the box takes out
uniform vec4 uWas;     // where the line before them was, and the light's way from there to here (words-mask.ts)
uniform vec2 uMove;
const vec3 W = vec3(0.2126, 0.7152, 0.0722);
${CLEAR_OF_WORDS}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 base = TEX(uSrc, uv).rgb;
  vec3 a = TEX(uGlowTex, uv).rgb;
  vec4 mist = TEX(uMistTex, uv);
  vec3 b = mist.rgb;
  vec3 s = TEX(uShaftTex, uv).rgb;
  vec3 lin = base * base;
  // the words' clearance: nothing gets brighter inside their box, and the light comes back softly outside it
  float clear = clearOf(uv);
  // the hit: what is lit burns brighter, the more the less light there is around it (all of it, not only the glow's)
  float around = dot(b * b, W);
  float alone = min(1.0, ${FINISH_HIT.room.toFixed(4)} / (mist.a * mist.a + 0.0005));
  lin = min(lin * (1.0 + uHit * clear * ${FINISH_HIT.most.toFixed(3)} * alone * smoothstep(0.003, 0.05, dot(lin, W))), 1.0);
  // a thin light (much brighter than what surrounds it) burns hotter in its core
  float core = smoothstep(0.08, 0.5, dot(lin, W) - 1.6 * around);
  lin = mix(lin, vec3(max(lin.r, max(lin.g, lin.b))), ${FINISH_CORE.toFixed(2)} * uGrade * core);
  // only the light this pixel does not already have: a flat field gains nothing
  vec3 spread = max(a * a - lin, 0.0) * (uGlow + uMore.x * alone) + max(b * b - lin, 0.0) * (uMist + uMore.y * alone) + max(s * s - lin, 0.0) * (uShaft + uMore.z * alone);
  // busy light backs off: with a lot of light around, the spread lifts the dark less
  spread /= 1.0 + ${FINISH_DENSITY.toFixed(1)} * around;
  // faint tails fade to nothing: black stays black away from the lit shapes
  spread *= smoothstep(0.0, ${FINISH_FLOOR.toFixed(3)}, dot(spread, W));
  spread *= clear;
  spread = mix(spread, dot(spread, W) * uTint, ${FINISH_TINT_MIX.toFixed(2)});
  lin += spread * (1.0 - lin);
  vec3 col = sqrt(clamp(lin, 0.0, 1.0));
  // the grade
  float l = dot(col, W);
  float low = 1.0 - smoothstep(0.25, 0.55, l);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.26 * uGrade * low);
  l = dot(col, W);
  float lean = smoothstep(0.015, 0.10, l) * (1.0 - smoothstep(0.22, 0.50, l));
  col = mix(col, l * uShadow, 0.16 * uGrade * lean);
  col = mix(vec3(dot(col, W)), col, 1.0 + 0.10 * uGrade);
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  col += (ign - 0.5) * (1.0 / 255.0) * step(0.004, dot(col, W));
  FRAG = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
