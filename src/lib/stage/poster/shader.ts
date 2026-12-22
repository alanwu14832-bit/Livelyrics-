// 音樂祭看板 (round 43): what is under the words. One fragment program per style: a flat ground, what the
// style puts on it, and the printed picture (the song's 3D model as a tone picture, or one giant
// character) screened into two inks. No light, no haze, no gradient: every pixel is one of the sheet's
// inks except along an edge. Common GLSL ES 1.00 / 3.00 subset (TEX and FRAG come from the header).

import type { PosterStyle } from "../../poster/spec";

export const POSTER_UNIFORMS = [
  "uRes", "uT", "uBeat", "uBeatN", "uGround", "uFrom", "uWipe", "uInk", "uLight", "uDark", "uAcc", "uShapeC", "uShape", "uSide", "uSplit", "uWords",
  "uVary", "uPitch", "uCoarse", "uPic", "uPicOn", "uPhoto", "uPhotoOn", "uPhotoFit", "uPhotoBox", "uPhotoLevels", "uGlyph", "uGlyphOn", "uCrop", "uBoard", "uMaster",
] as const;

const COMMON = /* glsl */ `
uniform vec2 uRes;
uniform float uT;        // the printed clock: steps of a twelfth of a second
uniform float uBeat;
uniform float uBeatN;
uniform vec3 uGround;
uniform vec3 uFrom;      // the ground this section covers…
uniform float uWipe;     // …and how far it has (1 = all)
uniform vec3 uInk;
uniform vec3 uLight;     // the picture's paper
uniform vec3 uDark;      // …and its dots
uniform vec3 uAcc;
uniform vec3 uShapeC;
uniform float uShape;    // the plain shape behind the picture (0 none)
uniform float uSide;     // -1 the words on the left, 1 on the right, 0 across
uniform float uSplit;    // where their half ends (uv; up a tall wall)
uniform float uWords;    // words on the wall
uniform vec4 uVary;
uniform float uPitch;    // the screen's pitch (px)
uniform float uCoarse;
uniform sampler2D uPic;  // the model: r light on it, g how light its paint is, a cover (premultiplied)
uniform float uPicOn;
uniform sampler2D uPhoto; // …or a photograph (the band's, or an AI 背景圖), printed like everything else
uniform float uPhotoOn;
uniform vec2 uPhotoFit;   // its cover fit…
uniform vec4 uPhotoBox;   // …into its part of the wall (uv: left, bottom, right, top)
uniform vec2 uPhotoLevels; // its own black and white
uniform sampler2D uGlyph; // one character, white on nothing
uniform float uGlyphOn;
uniform float uCrop;
uniform float uBoard;    // the lamps' pitch (px)
uniform float uMaster;

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { return vnoise(p) * 0.5 + vnoise(p * 2.03 + 7.1) * 0.25 + vnoise(p * 4.01 + 3.7) * 0.125 + vnoise(p * 8.05 + 1.3) * 0.0625; }
// y -0.5 to 0.5, x by the frame's shape
vec2 at(vec2 fc) { return (fc - 0.5 * uRes) / uRes.y; }
float one() { return 1.0 / uRes.y; }
// the wall's two parts: x runs from the words' (below 0) to the picture's, y along the cut. On a tall
// wall the words lie over the picture, so x runs down it.
bool tallWall() { return uRes.x < uRes.y * 0.8; }
vec2 halves(vec2 p) {
  float dir = uSide > 0.5 ? -1.0 : 1.0;
  return tallWall() ? vec2((uSplit - 0.5 - p.y) * dir, p.x) : vec2((p.x - (uSplit - 0.5) * uRes.x / uRes.y) * dir, p.y);
}
// twice the width of the picture's part
float across() { return 2.0 * ((uSide > 0.5) == tallWall() ? 1.0 - uSplit : uSplit) * (tallWall() ? 1.0 : uRes.x / uRes.y); }
float along() { return tallWall() ? uRes.x / uRes.y : 1.0; }
// 1 inside (d < 0), one pixel of edge
float inside(float d) { return 1.0 - smoothstep(-0.75 * one(), 0.75 * one(), d); }
float lum(vec3 c) { return dot(c * c, vec3(0.2126, 0.7152, 0.0722)); }

// ---- the screen: round dots on a turned grid, meeting at half tone, closing into the ink beyond it
float screenAt(vec2 fc, float pitch) {
  vec2 q = vec2(fc.x + fc.y, fc.y - fc.x) * 0.70710678 * 6.28318531 / pitch;
  return 0.5 + 0.25 * (cos(q.x) + cos(q.y));
}
float screened(vec2 fc, float pitch, float d) {
  float w = clamp(1.7 / pitch, 0.015, 0.45);
  float t = mix(1.0 + w, -w, clamp(d, 0.0, 1.0));
  return smoothstep(t - w, t + w, screenAt(fc, pitch));
}

// ---- the picture: how much ink it wants here, and its cover
vec4 picAt(vec2 uv) {
  if (uPhotoOn > 0.5) {
    vec2 r = (uv - uPhotoBox.xy) / max(uPhotoBox.zw - uPhotoBox.xy, vec2(0.001));
    vec3 q = TEX(uPhoto, clamp((r - 0.5) * uPhotoFit + 0.5, 0.0, 1.0)).rgb;
    float l = clamp((dot(q, vec3(0.2126, 0.7152, 0.0722)) - uPhotoLevels.x) / max(uPhotoLevels.y - uPhotoLevels.x, 0.05), 0.0, 1.0);
    vec2 e = 0.75 / uRes;
    vec2 m = smoothstep(uPhotoBox.xy - e, uPhotoBox.xy + e, uv) * (1.0 - smoothstep(uPhotoBox.zw - e, uPhotoBox.zw + e, uv));
    return vec4(mix(0.1, 0.72, l), 1.0, 0.0, m.x * m.y);
  }
  vec4 c = TEX(uPic, clamp(uv, 0.0, 1.0));
  float a = max(c.a, 0.001);
  return vec4(c.r / a, c.g / a, c.b / a, c.a);
}
vec2 cellMid(vec2 fc, float pitch) {
  vec2 q = vec2(fc.x + fc.y, fc.y - fc.x) * 0.70710678 / pitch;
  vec2 c = floor(q + 0.5);
  return vec2(c.x - c.y, c.x + c.y) * 0.70710678 * pitch;
}
float inkOf(vec4 p) {
  float l = p.x * mix(1.0, p.y, 0.62);
  return 1.0 - smoothstep(0.13, 0.6, l);
}
// x ink 0-1, y cover
vec2 picture(vec2 fc) {
  vec4 p = picAt(fc / uRes);
  float d = inkOf(p);
  if (uCoarse > 0.01) {
    vec4 m = picAt(cellMid(fc, uPitch) / uRes);
    if (m.a > 0.4) d = mix(d, inkOf(m), uCoarse);
  }
  return vec2(screened(fc, uPitch, d), smoothstep(0.35, 0.65, p.a));
}
// how near the picture's edge is: 1 on it and within r (height units) of it
float nearPicture(vec2 fc, float r) {
  if (uPhotoOn > 0.5) return 0.0;
  float m = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.52359878;
    vec2 o = vec2(cos(a), sin(a)) * r * uRes.y;
    m = max(m, TEX(uPic, clamp((fc + o) / uRes, 0.0, 1.0)).a);
    m = max(m, TEX(uPic, clamp((fc + o * 0.55) / uRes, 0.0, 1.0)).a);
  }
  return smoothstep(0.35, 0.65, m);
}

// ---- one character, taller than the wall; the crop changes with the beat
float bigGlyph(vec2 p, out float shade) {
  shade = 0.0;
  if (uGlyphOn < 0.5) return 0.0;
  float k = floor(uCrop + 0.5);
  vec2 c = k < 0.5 ? vec2(0.12, 0.05) : k < 1.5 ? vec2(-0.3, -0.18) : k < 2.5 ? vec2(0.36, -0.1) : k < 3.5 ? vec2(-0.05, 0.22) : k < 4.5 ? vec2(0.25, 0.2) : vec2(-0.32, 0.12);
  float s = (k < 2.5 ? 1.5 : 2.1) * (tallWall() ? 0.7 : 1.0);
  vec2 q = (p - c * (tallWall() ? 0.6 : 1.0)) / s + 0.5;
  shade = clamp(0.5 + (p.x + p.y) * 0.5, 0.0, 1.0);
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
  float a = TEX(uGlyph, q).a;
  float w = clamp(0.9 * one() * 1024.0 / s * 0.5, 0.06, 0.5);
  return smoothstep(0.5 - w, 0.5 + w, a);
}

// ---- the plain shapes behind the picture
float shapeOf(vec2 p) {
  vec2 q = halves(p);
  float w = across();
  float h = along();
  if (uSide == 0.0) q = vec2((tallWall() ? -p.y : p.x) + w * 0.25, tallWall() ? p.x : p.y);
  if (uShape < 1.5) return length(vec2(q.x - w * 0.25, q.y - 0.02 * h)) - 0.4 * min(h * 1.1, 1.0);
  if (uShape < 2.5) return 0.012 - q.x;
  if (uShape < 3.5) return max(abs(q.x - w * 0.27) - w * 0.2, abs(q.y) - 0.385 * h);
  return dot(q, vec2(-0.9285, 0.3714)) + 0.03;
}

vec3 laid(vec2 fc, vec3 col) {
  if (uPicOn < 0.5) return col;
  vec2 k = picture(fc);
  return mix(col, mix(uLight, uDark, k.x), k.y);
}
`;

/** Each style: `vec3 sheet(vec2 fc)`. */
const SHEETS: Record<PosterStyle, string> = {
  // a cut-out print on a flat ground, now and then a plain shape behind it
  print: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = uGround;
  if (uShape > 0.5) col = mix(col, uShapeC, inside(shapeOf(p)));
  if (uPicOn > 0.5) return laid(fc, col);
  float sh;
  float g = bigGlyph(p, sh);
  if (uWords < 0.5) col = mix(col, uInk, g);
  return col;
}`,
  // words only; alone, bars that change their widths on the beat
  billboard: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = uGround;
  if (uWords > 0.5) return uPicOn > 0.5 ? laid(fc, col) : col;
  if (uPicOn > 0.5) return laid(fc, col);
  float asp = uRes.x / uRes.y;
  float x = p.x / asp + 0.5;
  float n = floor(uBeatN * 0.125);
  float e = 0.0;
  float bar = 0.0;
  for (int i = 0; i < 9; i++) {
    float w = mix(0.03, 0.22, hash12(vec2(float(i), n)));
    float s = step(e, x) * step(x, e + w);
    if (mod(float(i), 2.0) < 0.5) bar += s;
    e += w;
  }
  return mix(col, uInk, clamp(bar, 0.0, 1.0));
}`,
  // a flat ground and the picture as a sticker
  labels: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = uGround;
  if (uPicOn > 0.5) return laid(fc, col);
  float sh;
  float g = bigGlyph(p, sh);
  if (uWords < 0.5) col = mix(col, uInk, g);
  return col;
}`,
  // torn sheets over each other, a white edge where the paper gave way, the picture cut out with scissors
  collage: /* glsl */ `
float tear(vec2 p, vec2 n, float d, float seed) {
  float s = dot(p, vec2(-n.y, n.x));
  float rough = (vnoise(vec2(s * 3.1, seed)) - 0.5) * 0.09 + (vnoise(vec2(s * 11.0, seed + 5.0)) - 0.5) * 0.028 + (vnoise(vec2(s * 47.0, seed + 9.0)) - 0.5) * 0.009;
  return dot(p, n) - d + rough;
}
vec3 over(vec3 col, float d, vec3 paper, float seed, vec2 p) {
  float rim = 0.011 + 0.012 * vnoise(vec2(p.x * 23.0 + p.y * 19.0, seed));
  col = mix(col, vec3(0.965, 0.95, 0.915), inside(d - rim));
  return mix(col, paper, inside(d));
}
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  float s = floor(uVary.x * 91.0);
  vec3 col = uGround;
  vec2 q = halves(p);
  bool photo = uPhotoOn > 0.5 && uPicOn > 0.5;
  // a photograph is itself one of the sheets: torn, under the others
  if (photo && uSide == 0.0) col = laid(fc, col);
  if (uSide != 0.0) {
    col = over(col, tear(q, normalize(vec2(-1.0, 0.12 * (uVary.y - 0.5))), -0.045, s), photo ? laid(fc, uShapeC) : uShapeC, s, p);
    col = over(col, tear(q, normalize(vec2(-0.42, uVary.z > 0.5 ? 1.0 : -1.0)), (-0.33 - 0.09 * uVary.w) * mix(along(), 1.0, 0.2), s + 3.0), uAcc, s + 3.0, p);
  } else if (photo && uWords < 0.5) {
    col = over(col, tear(p, normalize(vec2(0.8, 0.5)), -0.6, s + 3.0), uAcc, s + 3.0, p);
    col = over(col, tear(p, normalize(vec2(-0.34, 1.0)), -0.4, s), uGround, s, p);
  } else if (uWords < 0.5) {
    col = over(col, tear(p, normalize(vec2(-0.5, 1.0)), -0.12, s), uShapeC, s, p);
    col = over(col, tear(p, normalize(vec2(0.8, 0.5)), -0.52, s + 3.0), uAcc, s + 3.0, p);
  } else {
    col = over(col, tear(p, vec2(0.05, 0.9987), -0.455, s), uShapeC, s, p);
  }
  // the paper's fibres
  col *= 0.985 + 0.03 * vnoise(fc / uRes.y * vec2(420.0, 190.0));
  if (photo) return col;
  if (uPicOn > 0.5) {
    float edge = nearPicture(fc, 0.0125);
    if (uWords < 0.5 || uSide != 0.0) col = mix(col, vec3(0.975, 0.965, 0.94), edge);
    return laid(fc, col);
  }
  float sh;
  float g = bigGlyph(p, sh);
  if (uWords < 0.5) col = mix(col, uInk, g);
  return col;
}`,
  // a board of lamps: the picture is shown by them, a loud sheet lights them all
  matrix: /* glsl */ `
vec3 sheet(vec2 fc) {
  float b = max(uBoard, 2.0);
  vec2 cell = floor(fc / b);
  vec2 mid = (cell + 0.5) * b;
  float r = length(fc - mid) / b;
  float w = clamp(0.8 / b, 0.02, 0.4);
  bool lit = lum(uGround) > 0.12;
  float lamp = 1.0 - smoothstep(0.42 - w, 0.42 + w, r);
  // the lamps that are off are only just seen; a lit board has dark seams
  vec3 off = lit ? uGround : mix(uGround, uLight, 0.085);
  vec3 col = lit ? uGround * mix(0.62, 1.0, 1.0 - smoothstep(0.44 - w, 0.47 + w, r)) : mix(uGround, off, lamp);
  float k = 0.0;
  if (uPicOn > 0.5) {
    vec4 q = picAt(mid / uRes);
    k = smoothstep(0.35, 0.65, q.a) * (lit ? inkOf(q) : 1.0 - inkOf(q));
    if (!lit) k = max(k, smoothstep(0.35, 0.65, q.a) * 0.12);
    if (uWords > 0.5 && uSide == 0.0) k *= lit ? 0.0 : 0.2;
  } else if (uWords < 0.5) {
    float sh;
    k = bigGlyph(at(mid), sh);
  }
  float size = 0.46 * sqrt(clamp(k, 0.0, 1.0));
  vec3 on = lit ? uInk : uLight;
  return mix(col, on, (1.0 - smoothstep(size - w, size + w, r)) * step(0.02, k));
}`,
  // the show: rays, diamonds or awning stripes that move one notch a beat, a chase of bulbs along the edges
  showtime: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  float asp = uRes.x / uRes.y;
  // the stripes lean away from the words: deeper under light ones, paler under dark ones
  vec3 deep = lum(uInk) > lum(uGround) ? uGround * 0.8 : mix(uGround, vec3(1.0), 0.24);
  float notch = uBeatN + 1.0 - pow(1.0 - clamp(uBeat * 4.0, 0.0, 1.0), 3.0);
  float v = floor(uVary.x * 2.999);
  float m;
  if (v < 0.5) {
    vec2 q = p + vec2(0.0, 0.62 * step(0.5, uVary.y));
    float a = atan(q.y, q.x) / 6.28318531 * 18.0 + notch * 0.25;
    float f = abs(fract(a) - 0.5);
    m = smoothstep(0.25 - 0.012 / max(length(q), 0.05), 0.25 + 0.012 / max(length(q), 0.05), f);
  } else if (v < 1.5) {
    vec2 q = abs(fract(vec2(p.x + notch * 0.02, p.y) / vec2(0.26, 0.36) + 0.5) - 0.5);
    float d = q.x + q.y - 0.5;
    m = smoothstep(-0.006, 0.006, d);
  } else {
    float f = abs(fract(p.x / 0.3 + notch * 0.125) - 0.5);
    m = smoothstep(0.25 - 0.004, 0.25 + 0.004, f);
  }
  vec3 col = mix(uGround, deep, m);
  if (uPicOn > 0.5 && uWords < 0.5) {
    col = mix(col, uInk, nearPicture(fc, 0.014));
    col = laid(fc, col);
  }
  // bulbs: along the top and the bottom, every other one lit, changing over on the beat
  float s = 0.062;
  float n = floor(p.x / s + 0.5);
  float row = 0.5 - 0.026;
  float d = length(vec2(p.x - n * s, abs(p.y) - row)) - 0.0145;
  float on = mod(n + uBeatN + (p.y > 0.0 ? 0.0 : 1.0), 2.0) < 0.5 ? 1.0 : 0.0;
  vec3 bulb = mix(mix(uInk, uDark, 0.5), mix(uInk, vec3(1.0), 0.45), on);
  return mix(col, bulb, inside(d));
}`,
  // a flat ground; alone, the wave itself
  wave: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = uGround;
  if (uWords > 0.5) return uPicOn > 0.5 ? laid(fc, col) : col;
  float asp = uRes.x / uRes.y;
  float y = p.y + 0.085 * sin(6.2831853 * (p.x / asp * 1.15 + uT * 0.12 + uVary.x)) + 0.03 * sin(6.2831853 * (p.x / asp * 2.3 - uT * 0.09));
  float n = 7.0;
  float f = y * n;
  float e = n * one() * 1.4;
  float k = smoothstep(0.25 - e, 0.25 + e, abs(fract(f) - 0.5));
  col = mix(uGround, uShapeC, k);
  if (uPicOn > 0.5) {
    col = mix(col, uInk, nearPicture(fc, 0.012));
    col = laid(fc, col);
  }
  return col;
}`,
  // cast concrete: panel joints, the tie holes, stains; the picture is stencilled on it
  concrete: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc) + vec2(uVary.x * 0.4, 0.0);
  float stain = fbm(p * vec2(2.1, 3.0) + uVary.y * 9.0) - 0.47;
  float fine = vnoise(p * 210.0) - 0.5;
  float run = (vnoise(vec2(p.x * 26.0, p.y * 1.3)) - 0.5) * smoothstep(-0.4, 0.5, p.y);
  float g = 1.0 + 0.2 * stain + 0.035 * fine + 0.06 * run;
  vec2 cell = vec2(0.92, 0.5);
  vec2 q = p / cell;
  vec2 f = abs(fract(q) - 0.5) * cell;
  vec2 joint = 0.5 * cell - f;
  float line = 1.0 - smoothstep(0.0012, 0.0032, min(joint.x, joint.y));
  g *= 1.0 - 0.3 * line;
  vec2 h = abs(fract(q) - 0.5) * cell - vec2(0.28, 0.135);
  float hole = length(h);
  g *= 1.0 - 0.45 * (1.0 - smoothstep(0.0085, 0.0105, hole));
  g += 0.1 * (1.0 - smoothstep(0.0, 0.0022, abs(hole - 0.0118)));
  vec2 pore = floor(p * 95.0);
  float hp = hash12(pore + 3.0);
  if (hp > 0.985) g *= 1.0 - 0.3 * (1.0 - smoothstep(0.1, 0.32, length(fract(p * 95.0) - 0.5)));
  vec3 col = uGround * g;
  if (uPicOn > 0.5) {
    vec2 k = picture(fc);
    float worn = 0.86 + 0.14 * smoothstep(0.3, 0.6, vnoise(p * 60.0));
    return mix(col, mix(col * mix(vec3(1.0), uLight / max(uGround, vec3(0.05)), 0.5), uDark, k.x * worn), k.y);
  }
  return col;
}`,
  // nothing under the words; alone, the character
  monolith: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = uGround;
  if (uWords > 0.5) return col;
  float sh;
  float g = bigGlyph(p, sh);
  if (uGlyphOn > 0.5) return mix(col, uInk, g);
  return laid(fc, col);
}`,
};

/** The section before, still covered strip by strip; the operator's master; a hair of dither. */
const MAIN = /* glsl */ `
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec3 col = sheet(fc);
  if (uWipe < 1.0) {
    vec2 uv = fc / uRes;
    float n = floor(uv.x * 9.0);
    float k = clamp(uWipe * 1.7 - 0.7 * hash11(n + floor(uVary.x * 40.0)), 0.0, 1.0);
    k = 1.0 - pow(1.0 - k, 3.0);
    float y = mod(n, 2.0) < 0.5 ? uv.y : 1.0 - uv.y;
    col = mix(uFrom, col, step(1.0 - k, y));
  }
  FRAG = vec4(clamp(col * clamp(uMaster, 0.0, 1.0), 0.0, 1.0), 1.0);
}
`;

export function posterFragment(style: PosterStyle): string {
  return `${COMMON}${SHEETS[style]}\n${MAIN}`;
}
