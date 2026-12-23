// 音樂祭看板 (round 43): what is beside the words, and under them nothing but a flat ground. One fragment
// program per style: the ground, what the style puts on it, and the printed picture (the song's 3D model
// as a tone picture, a photograph, or one giant character) in two inks. No light, no haze, no gradient:
// every pixel is one of the sheet's inks except along an edge. Common GLSL ES 1.00 / 3.00 subset (TEX and
// FRAG come from the header).

import { FIELD_TOP, FIELD_TOP_TALL } from "../../poster/frame";
import type { PosterStyle } from "../../poster/spec";

export const POSTER_UNIFORMS = [
  "uRes", "uT", "uBeat", "uBeatN", "uGround", "uFrom", "uWipe", "uInk", "uLight", "uDark", "uAcc", "uShapeC", "uShape", "uLean", "uField", "uFieldOn", "uRim", "uSide", "uSplit", "uWords", "uAlone",
  "uCopies", "uSign", "uFlip", "uVary", "uPitch", "uPic", "uPicOn", "uPhoto", "uPhotoOn", "uPhotoFit", "uPhotoBox", "uMark", "uGlyph", "uGlyphOn", "uCrop", "uBoard", "uMaster",
] as const;

/**
 * The vertex stage: the wall, and what the photograph on it is like (vPhoto): its own black and white, how much
 * of it is clear, and whether its edge is one flat tone (1; -1 where it is not), in vPlate's colour. Asked of the
 * picture that is drawn, every time: a dim one prints as clearly as a bright one, and a clip that cuts from
 * night to day is right in its first frame, on the wall as in the file.
 */
const VERTEX = /* glsl */ `
ATTR vec2 aPos;
VARY vec4 vPhoto;
VARY vec3 vPlate;
uniform sampler2D uPhoto;
float light(vec4 c) { return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); }
vec2 toneAt(vec2 uv) {
  vec4 c = TEX(uPhoto, uv);
  return vec2(light(c), step(0.5, c.a));
}
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 16; j++) {
    for (int i = 0; i < 16; i++) {
      vec2 t = toneAt((vec2(float(i), float(j)) + 0.5) / 16.0);
      sum += vec3(t.x, t.x * t.x, 1.0) * t.y;
    }
  }
  vec3 rim = vec3(0.0);
  vec3 plate = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float s = (float(i) + 0.5) / 8.0;
    vec4 a = TEX(uPhoto, vec2(s, 0.015));
    vec4 b = TEX(uPhoto, vec2(s, 0.985));
    vec4 c = TEX(uPhoto, vec2(0.015, s));
    vec4 d = TEX(uPhoto, vec2(0.985, s));
    vec4 y = vec4(light(a), light(b), light(c), light(d));
    rim += vec3(dot(y, vec4(1.0)), dot(y, y), dot(step(vec4(0.5), vec4(a.a, b.a, c.a, d.a)), vec4(1.0))) / 32.0;
    plate += (a.rgb + b.rgb + c.rgb + d.rgb) / 32.0;
  }
  vPlate = plate;
  float n = max(sum.z, 1.0);
  float mid = sum.x / n;
  float wide = 1.3 * sqrt(max(sum.y / n - mid * mid, 0.0));
  bool flat_ = rim.z > 0.97 && rim.y - rim.x * rim.x < 0.004;
  vPhoto = sum.z < 2.0 ? vec4(0.0, 0.8, 1.0, -1.0) : vec4(max(mid - wide, 0.0), min(mid + wide, 1.0), 1.0 - sum.z / 256.0, flat_ ? 1.0 : -1.0);
}
`;

/** `fetch`: this machine's vertex stage may read textures (every WebGL 2 one can). */
export function posterVertex(gl2: boolean, fetch = true): string {
  const head = gl2 ? "#version 300 es\n#define ATTR in\n#define VARY out\n#define TEX texture\n" : "#define ATTR attribute\n#define VARY varying\n#define TEX texture2D\n";
  return head + (fetch ? VERTEX : "ATTR vec2 aPos;\nVARY vec4 vPhoto;\nVARY vec3 vPlate;\nvoid main() { gl_Position = vec4(aPos, 0.0, 1.0); vPhoto = vec4(0.04, 0.85, 0.0, -1.0); vPlate = vec3(0.0); }\n");
}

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
uniform float uShape;    // the plain shape behind the picture (0 none, 1 disc, 2 half the wall, 3 on a diagonal)
uniform vec2 uLean;      // the diagonal: x = uLean.x * y + uLean.y (height units from where the halves meet)
uniform vec3 uField;     // a quiet sheet's lower third
uniform float uFieldOn;
uniform float uRim;      // a line round the picture (height units)
uniform float uSide;     // -1 the words on the left, 1 on the right, 0 across
uniform float uSplit;    // where their half ends (uv; up a tall wall)
uniform float uWords;    // words on the wall
uniform float uAlone;    // nothing sung: the picture has the wall
uniform float uCopies;   // how many of it stand side by side
uniform float uSign;     // street signs: where the picture's board ends (uv)…
uniform float uFlip;     // …and whether they hang the other way round (the picture's on the right)
uniform vec4 uVary;
uniform float uPitch;    // the screen's pitch (px)
uniform sampler2D uPic;  // the model: r light on it, g how light its paint is, b how far back, a cover (premultiplied)
uniform float uPicOn;
uniform sampler2D uPhoto; // …or a photograph (the band's, or an AI 背景圖), printed like everything else
uniform float uPhotoOn;   // 0 none, 1 a photograph, 2 a logo
uniform vec2 uPhotoFit;   // how it is fitted…
uniform vec4 uPhotoBox;   // …into its part of the wall (uv: left, bottom, right, top)
uniform vec3 uMark;       // a logo's second ink
VARY vec4 vPhoto;         // what it is like (posterVertex)…
VARY vec3 vPlate;         // …and the plate it stands on
uniform sampler2D uGlyph; // one character, white on nothing
uniform float uGlyphOn;
uniform vec3 uCrop;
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
vec3 lighter(vec3 a, vec3 b) { return lum(a) > lum(b) ? a : b; }

// ---- the picture
// three side by side: each third of the wall shows the middle third of the picture
float third(vec2 uv) { return uCopies > 1.5 ? min(floor(uv.x * 3.0), 2.0) : -1.0; }
vec2 framed(vec2 uv) { return uCopies > 1.5 ? vec2(0.5 + (fract(clamp(uv.x, 0.0, 0.99999) * 3.0) - 0.5) / 3.0, uv.y) : uv; }
vec2 photoUv(vec2 uv) { return ((uv - uPhotoBox.xy) / max(uPhotoBox.zw - uPhotoBox.xy, vec2(0.001)) - 0.5) * uPhotoFit + 0.5; }
vec4 photoAt(vec2 uv) { return TEX(uPhoto, clamp(photoUv(uv), 0.0, 1.0)); }
float grey(vec4 c) { return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); }
// where there is any of it: inside its part of the wall and inside its own edges (times how clear it is there)
float photoRoom(vec2 uv) {
  vec2 e = 0.75 / uRes;
  vec2 m = smoothstep(uPhotoBox.xy - e, uPhotoBox.xy + e, uv) * (1.0 - smoothstep(uPhotoBox.zw - e, uPhotoBox.zw + e, uv));
  vec2 q = abs(photoUv(uv) - 0.5);
  e = e * uPhotoFit / max(uPhotoBox.zw - uPhotoBox.xy, vec2(0.001));
  vec2 own = 1.0 - smoothstep(vec2(0.5), 0.5 + 2.0 * e, q);
  return m.x * m.y * own.x * own.y;
}
vec4 picAt(vec2 uv) {
  if (uPhotoOn > 0.5) {
    // (what is finer than a dot is grain: it would come out as specks)
    vec2 g = 0.2 * uPitch / uRes;
    vec4 c = photoAt(uv);
    float y = 0.4 * grey(c) + 0.15 * (grey(photoAt(uv + g)) + grey(photoAt(uv - g)) + grey(photoAt(uv + vec2(g.x, -g.y))) + grey(photoAt(uv + vec2(-g.x, g.y))));
    // (a picture of one tone, a clip's white frame, has no black and white of its own: it prints as light as it is)
    float own = smoothstep(0.02, 0.1, vPhoto.y - vPhoto.x);
    float black = mix(0.04, vPhoto.x, own);
    float l = clamp((y - black) / max(mix(0.85, vPhoto.y, own) - black, 0.05), 0.0, 1.0);
    return vec4(mix(0.1, 0.72, l), 1.0, 0.0, photoRoom(uv) * c.a);
  }
  vec4 c = TEX(uPic, clamp(framed(uv), 0.0, 1.0));
  float a = max(c.a, 0.001);
  return vec4(c.r / a, c.g / a, c.b / a, c.a);
}
// how much dark ink a spot of it wants (0-1)
float toneOf(vec4 p) { return 1.0 - smoothstep(0.13, 0.6, p.x * mix(1.0, p.y, 0.62)); }

// the tint: one size of round dot on a turned grid
float dotsAt(vec2 fc) {
  vec2 q = vec2(fc.x + fc.y, fc.y - fc.x) * 0.70710678 * 6.28318531 / uPitch;
  float s = 0.5 + 0.25 * (cos(q.x) + cos(q.y));
  float w = clamp(1.7 / uPitch, 0.015, 0.45);
  return smoothstep(0.6 - w, 0.6 + w, s);
}
// a thin line of ink where one part of the model stands before another: in flat colours two light parts
// that overlap would be one shape. (Along a sloping part the depth changes evenly, which is no edge.)
float seam(vec2 fc) {
  if (uPhotoOn > 0.5) return 0.0;
  vec4 c = picAt(fc / uRes);
  if (c.a < 0.9) return 0.0;
  float r = max(0.0019 * uRes.y, 1.0);
  float m = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 0.78539816;
    vec2 o = vec2(cos(a), sin(a)) * r;
    vec4 p = picAt((fc + o) / uRes);
    vec4 q = picAt((fc - o) / uRes);
    if (p.a > 0.9 && q.a > 0.9) m = max(m, abs(p.z + q.z - 2.0 * c.z));
  }
  return smoothstep(0.03, 0.05, m);
}
// the print has three flat steps — paper, a tint of dots, the full ink — and their borders are cut clean:
// a screen that ran through every border gave the edges teeth. A part as thin as a dot (a rib, a wire, the
// seam between light and shade) takes no dots either, which would break it into dashes: it goes with what
// lies round it. x the ink, y the cover
vec2 around(float i) { return i < 0.5 ? vec2(-0.375, -0.125) : i < 1.5 ? vec2(0.125, -0.375) : i < 2.5 ? vec2(0.375, 0.125) : vec2(-0.125, 0.375); }
vec2 picture(vec2 fc) {
  float tint = 0.0;
  float dark = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 p = picAt((fc + around(float(i)) * uPitch * 1.35) / uRes);
    float d = toneOf(p);
    if (p.a > 0.5) {
      tint += d > 0.3 && d <= 0.68 ? 1.0 : 0.0;
      dark += d > 0.68 ? 1.0 : d < 0.3 ? -1.0 : 0.0;
    }
  }
  float mid = tint > 1.5 ? dotsAt(fc) : step(0.0, dark - 0.5);
  vec2 k = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 p = picAt((fc + around(float(i))) / uRes);
    float d = toneOf(p);
    k += vec2(d > 0.68 ? 1.0 : d > 0.3 ? mid : 0.0, smoothstep(0.35, 0.65, p.a));
  }
  k *= 0.25;
  return vec2(max(k.x, seam(fc)), k.y);
}
float coverAt(vec2 uv) { return uPhotoOn > 0.5 ? photoRoom(uv) * photoAt(uv).a : TEX(uPic, clamp(framed(uv), 0.0, 1.0)).a; }
// how near the picture's edge is: 1 on it and within r (height units) of it (a whole photograph has none)
float nearPicture(vec2 fc, float r) {
  if (uPhotoOn > 0.5 && vPhoto.z < 0.02) return 0.0;
  float m = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.52359878;
    vec2 o = vec2(cos(a), sin(a)) * r * uRes.y;
    m = max(m, max(coverAt((fc + o) / uRes), coverAt((fc + o * 0.55) / uRes)));
  }
  return smoothstep(0.35, 0.65, m);
}
// a logo is printed in flat ink, whole. x where it is, y where it takes the second ink: one of light and dark
// parts would lose half of itself in a single one. On a plate of one flat tone the plate is left out: what is of
// another colour is the logo (red on black is hardly lighter than it)
vec2 logoAt(vec2 uv) {
  vec4 c = photoAt(uv);
  float on = photoRoom(uv) * c.a;
  float y = grey(c);
  if (vPhoto.w > 0.0) return vec2(on * smoothstep(0.15, 0.32, distance(c.rgb, vPlate)), 0.0);
  float half_ = 0.5 * (vPhoto.x + vPhoto.y);
  return vec2(smoothstep(0.35, 0.65, on), vPhoto.y - vPhoto.x > 0.4 ? smoothstep(half_ - 0.06, half_ + 0.06, y) : 0.0);
}
vec3 logo(vec2 fc, vec3 col, vec3 ink, vec3 second) {
  vec2 k = logoAt(fc / uRes);
  return mix(col, mix(ink, second, k.y), k.x);
}
vec3 printed(vec2 fc, vec3 col, vec3 paper) {
  if (uPicOn < 0.5) return col;
  if (uRim > 0.0) col = mix(col, paper, nearPicture(fc, uRim));
  vec2 k = picture(fc);
  return mix(col, mix(paper, uDark, k.x), k.y);
}

// ---- one character, taller than the wall: where its middle lies and how high its square is (poster/plates.ts)
float glyphAt(vec2 q, float s) {
  if (uGlyphOn < 0.5 || q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
  float w = clamp(0.45 * one() * 1024.0 / s, 0.06, 0.5);
  return smoothstep(0.5 - w, 0.5 + w, TEX(uGlyph, q).a);
}
float bigGlyph(vec2 p) { return glyphAt((p - uCrop.xy) / uCrop.z + 0.5, uCrop.z); }

// ---- the plain shapes behind the picture
float shapeOf(vec2 p) {
  vec2 q = halves(p);
  float w = across();
  float h = along();
  if (uSide == 0.0) q = vec2((tallWall() ? -p.y : p.x) + w * 0.22, tallWall() ? p.x : p.y);
  if (uShape < 1.5) {
    // (beside words the disc keeps to its own half, however far the other edge of the wall cuts it)
    float r = 0.52 * min(h * 1.1, 1.0);
    return length(vec2(q.x - (uSide == 0.0 ? w * 0.26 : max(w * 0.26, r + 0.025)), q.y)) - r;
  }
  if (uShape < 2.5) return 0.012 - q.x;
  return (uLean.x * q.y + uLean.y - q.x) / sqrt(1.0 + uLean.x * uLean.x);
}
// the sheet: flat, a quiet one with its lower third in the second colour
float fieldTop() { return tallWall() ? ${(0.5 - FIELD_TOP_TALL).toFixed(4)} : ${(0.5 - FIELD_TOP).toFixed(4)}; }
vec3 groundAt(vec2 p) {
  return uFieldOn > 0.5 ? mix(uGround, uField, inside(p.y - fieldTop())) : uGround;
}
// …and what stands on it
vec3 poster(vec2 fc) {
  vec2 p = at(fc);
  vec3 col = groundAt(p);
  if (uPhotoOn > 1.5) return logo(fc, col, uInk, uMark);
  vec3 paper = uLight;
  if (uCopies > 1.5) {
    // three of one thing, each on its own ground
    float k = mod(third(fc / uRes) + floor(uVary.x * 3.0), 3.0);
    bool odd = distance(uAcc, uShapeC) > 0.15 && distance(uAcc, uGround) > 0.15 && lum(uAcc) > lum(uDark) + 0.12;
    col = k > 0.5 && k < 1.5 ? uShapeC : k > 1.5 && odd ? uAcc : uGround;
    paper = k > 0.5 && k < 1.5 ? lighter(uInk, uGround) : uShapeC;
    // (a whole photograph has its half of the wall to itself: a disc or a slant would only peep out from under it)
  } else if (uShape > 0.5 && (uPhotoOn < 0.5 || vPhoto.z > 0.02)) col = mix(col, uShapeC, inside(shapeOf(p)));
  if (uPicOn > 0.5) return printed(fc, col, paper);
  return mix(col, uInk, bigGlyph(p));
}
`;

const PLAIN = /* glsl */ `
vec3 sheet(vec2 fc) { return poster(fc); }`;

/** Each style: `vec3 sheet(vec2 fc)`. */
const SHEETS: Record<PosterStyle, string> = {
  // a cut-out print on a flat ground, most often with a second flat colour behind it
  print: PLAIN,
  // words only; alone, the song's character cut by the wall
  billboard: PLAIN,
  // the picture is a sticker: its paper runs round it
  labels: PLAIN,
  monolith: PLAIN,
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
  if (uPhotoOn > 1.5) return poster(fc);
  bool photo = uPhotoOn > 0.5 && uPicOn > 0.5;
  // a photograph is itself one of the sheets: torn, under the others
  if (photo && uSide == 0.0) col = printed(fc, col, uLight);
  if (uSide != 0.0) {
    // (its edge wanders by a twentieth of the height: never as far as the words)
    col = over(col, tear(q, normalize(vec2(-1.0, 0.12 * (uVary.y - 0.5))), -0.09, s), photo ? printed(fc, uShapeC, uLight) : uShapeC, s, p);
    col = over(col, tear(q, normalize(vec2(-0.42, uVary.z > 0.5 ? 1.0 : -1.0)), (-0.5 - 0.06 * uVary.w) * mix(along(), 1.0, 0.2), s + 3.0), uAcc, s + 3.0, p);
  } else if (photo && uAlone > 0.5) {
    col = over(col, tear(p, normalize(vec2(0.8, 0.5)), -0.6, s + 3.0), uAcc, s + 3.0, p);
    col = over(col, tear(p, normalize(vec2(-0.34, 1.0)), -0.4, s), uGround, s, p);
  } else if (uAlone > 0.5) {
    col = over(col, tear(p, normalize(vec2(-0.5, 1.0)), -0.12, s), uShapeC, s, p);
    col = over(col, tear(p, normalize(vec2(0.8, 0.5)), -0.52, s + 3.0), uAcc, s + 3.0, p);
  } else if (uFieldOn > 0.5) {
    col = over(col, tear(p, vec2(0.03, 0.99955), fieldTop() - 0.045, s), uField, s, p);
  }
  // the paper's fibres
  col *= 0.985 + 0.03 * vnoise(fc / uRes.y * vec2(420.0, 190.0));
  if (photo) return col;
  if (uPicOn > 0.5) {
    col = mix(col, vec3(0.975, 0.965, 0.94), nearPicture(fc, 0.0125));
    vec2 k = picture(fc);
    return mix(col, mix(uLight, uDark, k.x), k.y);
  }
  return mix(col, uInk, bigGlyph(p));
}`,
  // a board of lamps, black wherever none is lit: a picture is three brightnesses of lamp
  matrix: /* glsl */ `
vec3 sheet(vec2 fc) {
  // (a logo is small for a board of lamps: its part of the wall has them twice as close)
  vec2 fine = step(uPhotoBox.xy * uRes, fc) * step(fc, uPhotoBox.zw * uRes);
  float b = max(uBoard * (uPhotoOn > 1.5 ? 1.0 - 0.5 * fine.x * fine.y : 1.0), 2.0);
  vec2 mid = (floor(fc / b) + 0.5) * b;
  float w = clamp(0.8 / b, 0.02, 0.4);
  float lamp = 1.0 - smoothstep(0.35 - w, 0.35 + w, length(fc - mid) / b);
  float k = 0.0;
  if (uPhotoOn > 1.5) {
    vec2 m = logoAt(mid / uRes);
    k = m.x > 0.45 ? 1.0 - 0.45 * m.y : 0.0;
  } else if (uPicOn > 0.5) {
    vec4 q = picAt(mid / uRes);
    float d = toneOf(q);
    k = q.a < 0.5 ? 0.0 : d > 0.68 ? 0.24 : d > 0.3 ? 0.55 : 1.0;
  } else k = bigGlyph(at(mid)) > 0.45 ? 1.0 : 0.0;
  // (the lamps that are off are only just seen)
  return mix(uGround, mix(mix(uGround, uLight, 0.075), uLight, k), lamp);
}`,
  // street signs: flat boards that touch, one thin line inside each. With words the type layer sets them;
  // alone, the picture has the largest, the song's character the next
  showtime: /* glsl */ `
vec3 board(vec2 p, vec4 b, vec3 col, vec3 paper, vec3 line, inout float in_) {
  vec2 c = 0.5 * (b.xy + b.zw) * vec2(uFlip > 0.5 ? -1.0 : 1.0, 1.0);
  vec2 h = 0.5 * (b.zw - b.xy);
  vec2 q = abs(p - c) - h;
  float d = max(q.x, q.y);
  in_ = inside(d);
  col = mix(col, paper, in_);
  return mix(col, line, inside(abs(d + 0.0175) - 0.003) * in_);
}
// an arrow as long as its board is wide, at the picture's: what a sign without words says (type/poster-layouts.ts sets the same)
float arrow(vec2 p, vec4 b, float way) {
  vec2 h = 0.5 * (b.zw - b.xy);
  vec2 q = p - 0.5 * (b.xy + b.zw) * vec2(way, 1.0);
  q = vec2(-way * q.x, abs(q.y));
  float tip = h.x - 0.055;
  float t = 0.13 * h.y;
  vec2 s = vec2(tip - q.x - q.y, tip - q.x + q.y) * 0.70710678;
  float head = max(abs(s.x - t) - t, s.y - 0.76 * h.y - t);
  float shaft = max(abs(q.x + 0.7 * t) - tip + 0.7 * t, q.y - t);
  return inside(min(head, shaft));
}
vec3 sheet(vec2 fc) {
  if (uAlone < 0.5 || uSide != 0.0 || tallWall()) return poster(fc);
  vec2 p = at(fc);
  float half_ = 0.5 * uRes.x / uRes.y;
  float way = uFlip > 0.5 ? -1.0 : 1.0;
  float cut = mix(-half_, half_, uSign);
  float low = mix(-0.5, 0.5, 0.3 + 0.08 * uVary.y);
  float on;
  vec3 dark = lum(uInk) < lum(uGround) ? uInk : uDark;
  vec3 light = lighter(uInk, uGround);
  vec3 col = board(p, vec4(-half_, -0.5, cut, 0.5), uGround, uShapeC, dark, on);
  light = distance(light, uShapeC) > 0.15 ? light : uGround;
  if (uPhotoOn > 1.5) col = mix(col, logo(fc, col, dark, light), on);
  else if (uPicOn > 0.5) col = mix(col, printed(fc, col, light), on);
  else col = mix(col, dark, bigGlyph(p - vec2(way * 0.5 * (cut - half_), 0.0)) * on);
  col = board(p, vec4(cut, low, half_, 0.5), col, uAcc, dark, on);
  // the character fills its board
  float s = min(half_ - cut, 0.5 - low) * 0.86;
  col = mix(col, dark, glyphAt((p - vec2(way * 0.5 * (cut + half_), 0.5 * (low + 0.5))) / s + 0.5, s) * on);
  vec4 spare = vec4(cut, -0.5, half_, low);
  col = board(p, spare, col, uGround, uInk, on);
  return mix(col, uInk, arrow(p, spare, way) * on);
}`,
  // a flat ground; alone, the wave itself
  wave: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec2 p = at(fc);
  if (uAlone < 0.5 || uPhotoOn > 1.5) return poster(fc);
  float asp = uRes.x / uRes.y;
  float y = p.y + 0.085 * sin(6.2831853 * (p.x / asp * 1.15 + uT * 0.12 + uVary.x)) + 0.03 * sin(6.2831853 * (p.x / asp * 2.3 - uT * 0.09));
  float n = 4.5;
  float e = n * one() * 1.4;
  float k = smoothstep(0.25 - e, 0.25 + e, abs(fract(y * n) - 0.5));
  vec3 col = mix(uGround, uShapeC, k);
  if (uPicOn > 0.5) {
    vec3 paper = lighter(uInk, uGround);
    return printed(fc, mix(col, paper, nearPicture(fc, 0.012)), paper);
  }
  return mix(col, uInk, bigGlyph(p));
}`,
  // a cast wall: flat, one joint where the words' panel ends
  concrete: /* glsl */ `
vec3 sheet(vec2 fc) {
  vec3 col = poster(fc);
  if (uSide == 0.0 || uShape > 0.5) return col;
  float d = abs(halves(at(fc)).x) - 0.0016;
  return mix(col, mix(uGround, uDark, 0.28), inside(d) * (1.0 - (uPhotoOn > 1.5 ? logoAt(fc / uRes).x : uPicOn > 0.5 ? picture(fc).y : 0.0)));
}`,
};

/** The section before, still covered strip by strip; the operator's master. */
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

/** The style whose program draws this one: several differ only in what they are given, and share it (one to compile, not four). */
export const programStyle = (style: PosterStyle): PosterStyle => (SHEETS[style] === PLAIN ? "print" : style);

export function posterFragment(style: PosterStyle): string {
  return `${COMMON}${SHEETS[style]}\n${MAIN}`;
}
