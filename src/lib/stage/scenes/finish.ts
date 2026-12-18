// 後製 (round 35): one finish over every frame, between the picture (scene, transition, media, the
// AI 背景圖) and the words. A flat procedural shape reads as a drawing; the same shape with light
// spilling off it and one tone curve over the whole frame reads as something lit and photographed.
//
//   down      the picture → a quarter-size target, keeping only its light above a soft knee
//             (linear light, stored as a square root so 8 bits hold the dark end)
//   blur      a separable 9-tap Gaussian (5 bilinear fetches), run on the quarter-size target (the
//             glow: tight, around the lit shapes) and again on a sixteenth-size copy (the mist:
//             wide, soft light across the frame)
//   compose   picture + glow + mist as a screen (never past white). Only the light that is not
//             already there is added (blurred light minus the pixel's own): a halo off a lit
//             shape into the dark beside it, nothing on a flat field, so an evenly lit frame is
//             left as it was. Where light is already dense the spread backs off (FINISH_DENSITY).
//             The spread light leans to the look's accent; then the grade: a toe that
//             deepens the low tones, the shadows leaning to the look's ground colour, a little
//             more saturation in the mids, and a dither against banding in the soft light
//
// The words stay out of it: the type pass and the DOM lyrics come after, and inside the lyric box
// the added light is taken out (feathered), so nothing gets brighter behind them. The LED safety
// pass comes after everything, as before.
//
// `finishPixel` in src/lib/stage/finish.ts mirrors the compose maths for the unit tests.

/** Linear luma where the picture starts and finishes to give light to the glow (sRGB about 0.19 and 0.55). */
export const FINISH_KNEE: readonly [number, number] = [0.035, 0.3];
/** The feather of the words' clearance, in uv. */
export const FINISH_FEATHER = 0.07;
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

export const FINISH_DOWN_UNIFORMS = ["uSrc", "uDst", "uTexel", "uBright"] as const;

/** Four bilinear taps one source texel out: the mean of a 4 × 4 block. uBright 1: the display picture's light above the knee; 0: an encoded glow, averaged. */
export const FINISH_DOWN_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDst;
uniform vec2 uTexel;
uniform float uBright;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 o = (vec2(float(i), float(j)) * 2.0 - 1.0) * uTexel;
      vec3 c = TEX(uSrc, uv + o).rgb;
      vec3 lin = c * c;
      float l = dot(lin, vec3(0.2126, 0.7152, 0.0722));
      float w = mix(1.0, smoothstep(${FINISH_KNEE[0].toFixed(4)}, ${FINISH_KNEE[1].toFixed(4)}, l), uBright);
      acc += lin * w;
    }
  }
  FRAG = vec4(sqrt(acc * 0.25), 1.0);
}
`;

export const FINISH_BLUR_UNIFORMS = ["uSrc", "uDst", "uDir"] as const;

/** One axis of a 9-tap Gaussian in linear light; uDir = the step along the axis in uv. */
export const FINISH_BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDst;
uniform vec2 uDir;
vec3 tap(vec2 uv) { vec3 c = TEX(uSrc, uv).rgb; return c * c; }
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec3 acc = tap(uv) * 0.2270270270;
  acc += (tap(uv + uDir * 1.3846153846) + tap(uv - uDir * 1.3846153846)) * 0.3162162162;
  acc += (tap(uv + uDir * 3.2307692308) + tap(uv - uDir * 3.2307692308)) * 0.0702702703;
  FRAG = vec4(sqrt(acc), 1.0);
}
`;

export const FINISH_COMPOSE_UNIFORMS = ["uRes", "uSrc", "uGlowTex", "uMistTex", "uGlow", "uMist", "uGrade", "uTint", "uShadow", "uBox", "uBoxAmt"] as const;

export const FINISH_COMPOSE_FRAGMENT = /* glsl */ `
uniform vec2 uRes;
uniform sampler2D uSrc;
uniform sampler2D uGlowTex;
uniform sampler2D uMistTex;
uniform float uGlow;
uniform float uMist;
uniform float uGrade;
uniform vec3 uTint;    // the spread light's lean, luma 1
uniform vec3 uShadow;  // the shadows' lean, luma 1
uniform vec4 uBox;     // the words' box in uv (x0, y0, x1, y1; y up)
uniform float uBoxAmt; // 0..1 how much of the added light the box takes out
const vec3 W = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 base = TEX(uSrc, uv).rgb;
  vec3 a = TEX(uGlowTex, uv).rgb;
  vec3 b = TEX(uMistTex, uv).rgb;
  vec3 lin = base * base;
  // only the light this pixel does not already have: a flat field gains nothing
  vec3 spread = max(a * a - lin, 0.0) * uGlow + max(b * b - lin, 0.0) * uMist;
  // busy light backs off: with a lot of light around, the spread lifts the dark less
  spread /= 1.0 + ${FINISH_DENSITY.toFixed(1)} * dot(b * b, W);
  // faint tails fade to nothing: black stays black away from the lit shapes
  spread *= smoothstep(0.0, ${FINISH_FLOOR.toFixed(3)}, dot(spread, W));
  // the words' clearance: no added light inside their box, feathered outside it
  vec2 d = max(uBox.xy - uv, uv - uBox.zw);
  float outside = smoothstep(0.0, ${FINISH_FEATHER.toFixed(3)}, max(d.x, d.y));
  spread *= mix(1.0, outside, uBoxAmt);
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
