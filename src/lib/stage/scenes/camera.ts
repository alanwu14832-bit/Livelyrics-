// 律動 for the cinema look (round 46): the last thing that happens to the picture before the words are laid on it.
// Whatever made it (a built-in scene, a program, a model, a photograph, the finish) it is seen by one camera, a little
// nearer in loud music, and one light answers the hits: it opens on one side of the frame and closes on the other. See
// src/lib/stage/camera.ts for when.
//
// An LED wall may not flash. The limiter counts a field of the wall as changed when its light (relative luminance)
// moves by a tenth, so no pixel's light is ever moved that far here: a dark one is lifted by up to half, a bright one
// by as much as is left of that tenth.
//
// Half as much again of nearly nothing is still nothing, though, and most of these pictures are dark: there two lamps
// above the frame strike down through the air on the same side, in the song's own colour, and swing away as they fade.
// What they add stays under that tenth too (they burn at 0.8 of `most`), and is less the more light there is already.
//
// The picture is enlarged by a few hundredths at most, with a filter that keeps it as sharp as it was (Catmull–Rom in
// five fetches). At rest the pass is not run at all.

import { CLEAR_OF_WORDS } from "./words-mask";

/** How much a pixel is lifted on the light's side: at most this much of itself, and `at` ÷ its light where it is bright. */
export const LIGHT_UP = { most: 0.5, at: 0.032 } as const;
/** …and how much the other side closes. */
export const LIGHT_DOWN = { most: 0.24, at: 0.026 } as const;
/**
 * The two lamps: where they hang (heights of the frame from its middle to the light's side, as a share of its width, and
 * up), which way each looks (radians from straight down, toward the other side), how wide its beam is, how bright, how
 * far it swings away as the light lets go; from where to where its light runs out; and the most light (linear) they add
 * to black.
 */
export const LAMPS = { x: 0.4, y: 1.3, look: [0.26, 0.6], wide: [0.12, 0.07], power: [1, 0.7], away: [0.07, 0.2], near: 0.3, reach: 2.6, most: 0.1 } as const;
/** What is left of the picture (display) at the end of the beat before a louder section… */
export const HUSH = 0.55;
/** …and the most light (linear) it takes from a pixel: a large bright thing would otherwise sink by more than that tenth. What is dark round it sinks all the way. */
export const HUSH_MOST = 0.04;
/** How much of the lamps' light is kept off the words. */
export const LAMPS_CLEAR = 0.55;

export const CAMERA_UNIFORMS = ["uSrc", "uRes", "uZoom", "uLight", "uSide", "uBox", "uBoxAmt", "uWas", "uMove", "uBeam", "uFan", "uTint", "uHush"] as const;

export const CAMERA_FRAGMENT = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform float uZoom;     // the picture is shown this many times its size
uniform float uLight;    // how far the light has opened
uniform float uSide;     // from the left (-1) or from the right (1)
uniform vec4 uBox;       // the words
uniform float uBoxAmt;
uniform vec4 uWas;       // the line before them, and the light's way from there to here
uniform vec2 uMove;
uniform float uBeam;     // how bright the lamps above the frame burn
uniform float uFan;      // how far they have swung away
uniform vec3 uTint;      // their colour (linear)
uniform float uHush;     // how far the picture has sunk before a louder section

vec4 sharp(vec2 uv) {
  vec2 p = uv * uRes - 0.5;
  vec2 f = fract(p);
  vec2 b = floor(p) + 0.5;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (b - 1.0) / uRes;
  vec2 t3 = (b + 2.0) / uRes;
  vec2 t12 = (b + w2 / w12) / uRes;
  // (the four corners weigh next to nothing)
  float n = w12.x * w3.y;
  float s = w12.x * w0.y;
  float w = w0.x * w12.y;
  float e = w3.x * w12.y;
  float m = w12.x * w12.y;
  vec4 c = TEX(uSrc, t12) * m + TEX(uSrc, vec2(t12.x, t3.y)) * n + TEX(uSrc, vec2(t12.x, t0.y)) * s + TEX(uSrc, vec2(t0.x, t12.y)) * w + TEX(uSrc, vec2(t3.x, t12.y)) * e;
  return clamp(c / (n + s + w + e + m), 0.0, 1.0);
}

${CLEAR_OF_WORDS}

float lightGain(float l, vec2 uv, float clear) {
  float near = 0.78 * (0.5 + uSide * (uv.x - 0.5)) + 0.22 * uv.y;
  float lin = l * l + 0.004;
  float up = smoothstep(0.2, 0.95, near) * min(${LIGHT_UP.most.toFixed(3)}, ${LIGHT_UP.at.toFixed(4)} / lin);
  float down = (1.0 - smoothstep(0.0, 0.5, near)) * min(${LIGHT_DOWN.most.toFixed(3)}, ${LIGHT_DOWN.at.toFixed(4)} / lin);
  return 1.0 + uLight * clear * (up - down);
}

float lamps(vec2 uv) {
  float wide = uRes.x / uRes.y;
  vec2 d = vec2(${LAMPS.x.toFixed(3)} * wide - uSide * (uv.x - 0.5) * wide, ${LAMPS.y.toFixed(3)} - uv.y);
  float a = atan(d.x, d.y);
  float one = (a - ${LAMPS.look[0].toFixed(3)} + ${LAMPS.away[0].toFixed(3)} * uFan) / ${LAMPS.wide[0].toFixed(3)};
  float two = (a - ${LAMPS.look[1].toFixed(3)} - ${LAMPS.away[1].toFixed(3)} * uFan) / ${LAMPS.wide[1].toFixed(3)};
  // (a beam in haze: brightest near its lamp, a firm middle and soft sides)
  float fall = smoothstep(${LAMPS.reach.toFixed(2)}, ${LAMPS.near.toFixed(2)}, length(d));
  return fall * (${LAMPS.power[0].toFixed(3)} * exp(-one * one) + ${LAMPS.power[1].toFixed(3)} * exp(-two * two));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 c = uZoom > 1.0002 ? sharp((uv - 0.5) / uZoom + 0.5) : TEX(uSrc, uv);
  if (uLight > 0.002 || uBeam > 0.002) {
    float clear = clearOf(uv);
    float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    c.rgb *= lightGain(l, uv, clear);
    float air = uBeam * lamps(uv) * ${LAMPS.most.toFixed(3)} * ${LAMPS.most.toFixed(3)} / (l * l + ${LAMPS.most.toFixed(3)});
    c.rgb = sqrt(c.rgb * c.rgb + uTint * air * mix(1.0, clear, ${LAMPS_CLEAR.toFixed(2)}));
    // (a dither: soft light in the dark would band)
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    c.rgb += (ign - 0.5) * (1.0 / 255.0) * step(0.003, l + air);
  }
  float lit = dot(c.rgb * c.rgb, vec3(0.2126, 0.7152, 0.0722));
  c.rgb *= sqrt(1.0 - uHush * min(${(1 - HUSH * HUSH).toFixed(4)}, ${HUSH_MOST.toFixed(3)} / max(lit, 0.00001)));
  FRAG = clamp(c, 0.0, 1.0);
}
`;
