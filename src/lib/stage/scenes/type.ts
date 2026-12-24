// 字體藝術 (phase 6) type pass: composites the type layer (TypePainter's plates texture) over the
// rendered scene + band media, before the LED safety pass — so the brightness cap, the soften
// shoulder and the flash limiter's measurement all include the type.
//
// uType channels (premultiplied, as painted): r = ink plate (lyric colour), g = accent plate, b =
// spot plate (a knockout window mask, or the seal when uSeal = 1), a = the plates plus a soft halo
// around readable glyphs (a − max(r, g, b) is the halo).
//
// Effects: noise wobble (ink), glitch slices, RGB split, ink bleed (blur + noisy threshold), dry
// brush 飛白 streaks, erosion by the scene, grain, the legibility halo (darkens the scene under the
// text), glow (the halo turned to light), knockout (a plate around the word, the scene seen through
// the window glyphs, lifted so the letters read; round 17: the fill is a plate around the window
// word, never the whole frame), overprint (a misregistered accent plate, screen).
// uLayer = 1 renders the type alone over transparent (premultiplied) for the export's lyric layer.
// 可讀性保證 (phase 7): for every relation the picture under a dilated mask of the readable glyphs
// is attenuated until the lyric colour meets the contrast target (legibility.ts).
// 字卡質感 (round 39): uMaterial is a picture of the title card's lettering restyled by an image model
// (frame uv). It is only ever the *colour of the ink plate*: the glyph shapes stay TypePainter's. The
// fill's luminance on the wall has a floor (materialFloor) and the legibility guarantee protects that
// floor instead of the plain ink, so the darkest stroke of a material still meets the contrast
// target; a dark ink is only shaded. Where the model's picture is black (its surround, or lettering that
// drifted off the real glyphs) the plain ink shows.
// Common GLSL ES 1.00 / 3.00 subset.

import { MOST_BOARDS } from "../../poster/signs";
import { SIGNS_GLSL } from "../poster/signs";
import { WIPE_GLSL } from "./composite";
import { DISPLAY_TARGET, LEGIBILITY_GLSL, LEGIBLE_TARGET, MATERIAL_FLOOR } from "./legibility";

/** The type pass' contrast targets (the renderer sets the uniforms from these). */
export const TYPE_TARGETS = { readable: LEGIBLE_TARGET, display: DISPLAY_TARGET } as const;

export const TYPE_UNIFORMS = [
  "uRes",
  "uScene",
  "uType",
  "uInk",
  "uAccent",
  "uSpot",
  "uFill",
  "uAlpha",
  "uLayer",
  "uTime",
  "uSeed",
  "uGlitch",
  "uBleed",
  "uAhead",
  "uDry",
  "uWobble",
  "uRgb",
  "uGrain",
  "uEat",
  "uWindow",
  "uGlow",
  "uSeal",
  "uOverprint",
  "uVertical",
  "uHalo",
  "uPx",
  "uSoften",
  "uGain",
  "uRelation",
  "uTypeArea",
  "uDisplayBox",
  "uTarget",
  "uDisplayTarget",
  "uTransition",
  "uTransitionP",
  "uMaterial",
  "uMaterialK",
  "uFlat",
  "uDots",
  "uPrintBox",
  "uWarpN",
  "uWarpBase[0]",
  "uWarpShown[0]",
  "uWarpOpen[0]",
  "uWarpBox",
  "uWarpWave",
  "uSignN",
  "uSign[0]",
  "uSignP[0]",
  "uMarch",
  "uChevAt",
  "uChevN",
  "uChevB",
] as const;

export const TYPE_FRAGMENT = /* glsl */ `
uniform vec2 uRes;
uniform sampler2D uScene;
uniform sampler2D uType;
uniform vec3 uInk;
uniform vec3 uAccent;
uniform vec3 uSpot;
uniform vec3 uFill;
uniform float uAlpha;     // lyrics-visible ramp
uniform float uLayer;     // 1 = the type alone over transparent (export)
uniform float uTime;
uniform float uSeed;
uniform float uGlitch;
uniform float uBleed;
uniform float uAhead;     // 電影感 (round 46): how strongly the words to come are printed (1 = the whole line is up)
uniform float uDry;
uniform float uWobble;
uniform float uRgb;
uniform float uGrain;
uniform float uEat;
uniform float uWindow;    // how much of the frame is filled around the window glyphs
uniform float uGlow;
uniform float uSeal;      // the spot plate is the seal colour
uniform float uOverprint;
uniform float uVertical;  // dry-brush streaks run down vertical text
uniform float uHalo;
uniform float uPx;        // canvas px per output px (effect radii follow the design)
uniform float uSoften;    // layer mode: the safety pass' soften and cap
uniform float uGain;
uniform float uRelation;  // 專屬畫面: 0 plain, 1 knockout, 2 behind, 3 lit (how the words meet the image)
uniform vec4 uTypeArea;   // where the type can be (uv, y up, padded): the legibility taps run only there
uniform vec4 uDisplayBox; // the display word's box (uv, y up, padded; x1 <= x0 = none): the full ink colour and uDisplayTarget there
uniform float uTarget;        // the legibility target around readable text (WCAG ratio)
uniform float uDisplayTarget; // …and around the display word
uniform float uTransition;    // round 12: the section transition the words enter with (0 none, 1 fade, 2 flash, 3 wipe, 4 bloom)
uniform float uTransitionP;   // …and its progress 0–1
uniform sampler2D uMaterial;  // 字卡質感: the title card's lettering as a material (frame uv, y up)
uniform float uMaterialK;     // 0 = no material
uniform float uFlat;          // 音樂祭看板 (round 43): printed type — the three plates as flat inks, nothing around them
uniform float uDots;          // …shown by the lamps of a board this far apart (px; 0 = printed)
uniform vec4 uPrintBox;       // …but for the small second row, too small for them (uv, y up)
uniform float uWarpN;         // …rows whose edges move (0 = none)
uniform float uWarpBase[6];   // where the edges are painted (uv, y up, top edge first)
uniform float uWarpShown[6];  // …and where they are shown
uniform float uWarpOpen[6];   // …and how far row i (1 = the first) is uncovered from the left (uv x)
uniform vec2 uWarpBox;        // the block's sides (uv x)
uniform vec3 uWarpWave;       // the inner edges' wave: height (uv), waves across the block, phase (mirror: type/poster.ts waveAt)
// 街頭招牌 (round 46, poster/signs.ts; heights from the middle of the wall, y up): the lines inside the boards run with the music
uniform float uSignN;         // how many boards (0 = the lines stand as they are painted)
uniform vec4 uSign[${MOST_BOARDS}];        // …the outer edge of each line: its middle and half its size
uniform float uSignP[${MOST_BOARDS}];      // …and what is under it: 0 the ground, 1 ink, 2 accent, 3 spot; 4 more: it is cut out
uniform vec4 uMarch;          // how thick it is, from dash to dash, how much of that is dash, how far they have come (of that)
uniform vec4 uChevAt;         // the chevrons on a board without words: the first one's middle, half its height, from one to the next
uniform vec3 uChevN;          // …how many there are (0 = none), which way they point, whether they are cut out
uniform vec4 uChevB;          // …and how broad the four beats' are

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 softenC(vec3 x, float s) {
  x = clamp(x, 0.0, 1.0);
  if (s <= 0.0) return x;
  float k = 1.0 - 0.55 * s;
  float top = 1.0 - 0.25 * s;
  float span = top - k;
  vec3 over = max(x - k, 0.0);
  vec3 rolled = k + span * (1.0 - exp(-over / span));
  return mix(x, rolled, step(vec3(k), x));
}

// a point of the shown rows, back on the painted ones (x < -1: nothing is painted there yet)
vec2 rowWarp(vec2 uv) {
  float s0 = uWarpShown[0];
  float b0 = uWarpBase[0];
  if (uv.y > s0) return uv.x > uWarpOpen[1] ? vec2(-2.0) : uv;
  float x = (uv.x - uWarpBox.x) / max(uWarpBox.y - uWarpBox.x, 0.001);
  for (int i = 1; i < 6; i++) {
    if (float(i) > uWarpN + 0.5) break;
    float s = uWarpShown[i];
    float b = uWarpBase[i];
    if (float(i) < uWarpN - 0.5) s += uWarpWave.x * sin(6.28318531 * (uWarpWave.y * x + uWarpWave.z + float(i) * 0.37));
    if (uv.y >= s) return uv.x > uWarpOpen[i] ? vec2(-2.0) : vec2(uv.x, mix(b0, b, (s0 - uv.y) / max(s0 - s, 0.00001)));
    s0 = s;
    b0 = b;
  }
  return uv;
}
vec4 plates(vec2 uv) {
  if (uWarpN > 0.5) {
    uv = rowWarp(uv);
    if (uv.x < -1.0) return vec4(0.0);
  }
  return TEX(uType, clamp(uv, 0.0, 1.0));
}
${LEGIBILITY_GLSL}
${WIPE_GLSL}

// 字卡質感 (mirrors in legibility.ts: materialIsLight, materialFloor, materialInk). Everything is
// decided on the luminance that leaves the wall; that luminance is concave along a line in linear
// light, so mixing towards a brighter colour by the chord's fraction reaches at least what is asked.
bool materialLight(vec3 ink, float soft, float gain) {
  float cw = legInkOut(vec3(1.0), soft, gain);
  return legInkOut(ink, soft, gain) > sqrt(0.05 * (cw + 0.05)) - 0.05;
}
// the darkest fill a material may give light letters: the ink at MATERIAL_FLOOR of its light,
// brought back towards the ink until it is on the light side and can reach the target over black
vec3 materialFloor(vec3 ink, float soft, float gain, float target) {
  vec3 full = legToLin(ink);
  vec3 il = full * ${MATERIAL_FLOOR.toFixed(3)};
  float cw = legInkOut(vec3(1.0), soft, gain);
  float li = legInkOut(ink, soft, gain);
  float need = min(li, max(0.05 * target - 0.05 + 0.004, sqrt(0.05 * (cw + 0.05)) - 0.05) * 1.04);
  float lo = legInkOut(legToSrgb(il), soft, gain);
  if (lo < need) il = mix(il, full, min(1.0, (need - lo) / max(li - lo, 1e-5)));
  return legToSrgb(il);
}
// the ink plate's colour with a material. Light ink: the material's hue and shading, lifted towards
// white until it leaves the wall at least as bright as the floor. Dark ink: the ink shaded by the
// material (never lighter, no hue). The model's black surround gives the plain ink.
vec3 materialInk(vec3 ink, vec3 floorC, vec3 m, float k, bool light, float soft, float gain) {
  vec3 il = legToLin(ink);
  vec3 ml = legToLin(m);
  float li = legLum(il);
  float lm = legLum(ml);
  float present = smoothstep(0.004, 0.03, lm) * clamp(k, 0.0, 1.0);
  if (!light) {
    float shade = mix(${MATERIAL_FLOOR.toFixed(3)}, 1.0, sqrt(clamp(lm, 0.0, 1.0)));
    return legToSrgb(mix(il, il * shade, present));
  }
  float lo = min(li, legLum(legToLin(floorC)));
  float lt = clamp(lm, lo, 1.0);
  vec3 c = ml * (lt / max(lm, 1e-4));
  // a channel past 1 keeps the luminance and gives up saturation
  float mx = max(c.r, max(c.g, c.b));
  if (mx > 1.0) c = mix(vec3(lt), c, (1.0 - lt) / max(mx - lt, 1e-5));
  vec3 o = mix(il, clamp(c, 0.0, 1.0), present);
  float want = legInkOut(floorC, soft, gain);
  float got = legInkOut(legToSrgb(o), soft, gain);
  if (got < want) o = mix(o, vec3(1.0), min(1.0, (want - got) / max(legInkOut(vec3(1.0), soft, gain) - got, 1e-5)));
  return legToSrgb(o);
}

// 音樂祭看板: the plates as flat inks. A board shows them by its lamps.
bool printed(vec2 uv) { return uDots < 1.0 || (uv.x > uPrintBox.x && uv.y > uPrintBox.y && uv.x < uPrintBox.z && uv.y < uPrintBox.w); }
vec4 flatPlates(vec2 fc) {
  if (printed(fc / uRes)) return plates(fc / uRes);
  // a lamp is on when the letter covers near half of its cell (nine spots of it), and all lamps are one size
  vec2 mid = (floor(fc / uDots) + 0.5) * uDots;
  vec4 t = vec4(0.0);
  for (int i = 0; i < 9; i++) t += plates((mid + (vec2(mod(float(i), 3.0), floor(float(i) / 3.0)) - 1.0) * uDots * 0.32) / uRes);
  t /= 9.0;
  // (letters cut out of a lit strip are all three plates at once: lamps that are off)
  vec3 c = t.rgb - min(t.r, min(t.g, t.b));
  float k = c.r + c.g + c.b;
  float w = clamp(0.8 / uDots, 0.02, 0.4);
  float lamp = (1.0 - smoothstep(0.35 - w, 0.35 + w, length(fc - mid) / uDots)) * step(0.45, k);
  return vec4(c / max(k, 0.001) * lamp, lamp);
}
${SIGNS_GLSL}
// what runs on street signs, over the plates as they are painted
vec4 running(vec2 fc, vec4 T) {
  if (uSignN < 0.5) return T;
  vec2 p = (fc - 0.5 * uRes) / uRes.y;
  float e = 1.0 / uRes.y;
  for (int i = 0; i < ${MOST_BOARDS}; i++) {
    if (float(i) > uSignN - 0.5) break;
    vec4 b = uSign[i];
    vec2 q = p - b.xy;
    if (abs(q.x) > b.z + e || abs(q.y) > b.w + e) continue;
    float paper = uSignP[i];
    float cut_ = step(3.5, paper);
    paper -= 4.0 * cut_;
    vec2 r = rimAt(q, b.zw, uMarch, mod(float(i), 2.0) < 0.5 ? 1.0 : -1.0, e);
    vec4 under = vec4(step(abs(paper - 1.0), 0.5), step(abs(paper - 2.0), 0.5), step(abs(paper - 3.0), 0.5), step(0.5, paper));
    T = mix(T, mix(under, vec4(1.0, cut_, cut_, 1.0), r.y), r.x);
  }
  if (uChevN.x > 0.5) {
    vec2 q = p - uChevAt.xy;
    T = mix(T, vec4(1.0, uChevN.z, uChevN.z, 1.0), rowAt(vec2(q.x * uChevN.y, q.y), vec3(uChevAt.zw, uChevN.x), uChevB, e));
  }
  return T;
}
void flatType(vec2 fc) {
  vec2 uv = fc / uRes;
  vec4 T = running(fc, flatPlates(fc)) * clamp(uAlpha, 0.0, 1.0);
  // all three plates at once: the sheet's own ground (letters cut out of a block)
  float g = min(T.r, min(T.g, T.b));
  T.rgb -= g;
  float k = min(1.0, T.r + T.g + T.b + g);
  vec3 inks = uInk * T.r + uAccent * T.g + uSpot * T.b + uFill * g;
  if (uLayer > 0.5) {
    vec3 c = softenC(inks / max(k, 0.0001), uSoften) * uGain * k;
    FRAG = vec4(clamp(c, 0.0, 1.0), k);
    return;
  }
  vec3 col = TEX(uScene, uv).rgb;
  // the legibility guarantee, printed: where what lies under the words is too near the ink, the letters
  // get an edge of the plain ground
  if (printed(uv) && uv.x >= uTypeArea.x && uv.y >= uTypeArea.y && uv.x <= uTypeArea.z && uv.y <= uTypeArea.w) {
    float a = legInkOut(col, uSoften, uGain);
    float b = legInkOut(uInk, uSoften, uGain);
    if ((max(a, b) + 0.05) / (min(a, b) + 0.05) < uTarget) {
      float r = 0.011 * min(uRes.x, uRes.y);
      float m = 0.0;
      for (int i = 0; i < 8; i++) {
        float an = float(i) * 0.78539816;
        vec4 q = plates((fc + vec2(cos(an), sin(an)) * r) / uRes);
        m = max(m, q.r);
      }
      col = mix(col, uFill, smoothstep(0.3, 0.6, m) * clamp(uAlpha, 0.0, 1.0));
    }
  }
  FRAG = vec4(clamp(col * (1.0 - k) + inks, 0.0, 1.0), 1.0);
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  if (uFlat > 0.5) {
    flatType(fc);
    return;
  }
  vec2 uv = fc / uRes;
  vec2 px = 1.0 / uRes;
  float s = max(uPx, 0.05);
  vec2 tuv = uv;
  // ink wobble: a slow low-frequency drift of the glyph edges
  if (uWobble > 0.001) {
    vec2 q = fc / (90.0 * s);
    tuv += (vec2(vnoise(q + uTime * 0.13), vnoise(q.yx - uTime * 0.11)) - 0.5) * uWobble * 3.2 * s * px;
  }
  // glitch slices: some horizontal bands jump sideways
  if (uGlitch > 0.001) {
    float band = floor(fc.y / (26.0 * s) + hash12(vec2(uSeed, 1.7)) * 9.0);
    float on = step(1.0 - 0.32 * uGlitch, hash12(vec2(band, uSeed + 0.37)));
    // round 18: over a bright picture the readable letters hold still (a sliced band leaves the
    // legibility plate of its neighbours broken, and the picture shows through the gaps)
    bool readableS = uv.x >= uTypeArea.x && uv.y >= uTypeArea.y && uv.x <= uTypeArea.z && uv.y <= uTypeArea.w;
    float calm = readableS ? 1.0 - smoothstep(0.25, 0.55, luma(TEX(uScene, uv).rgb)) : 1.0;
    tuv.x += (hash12(vec2(band * 1.7, uSeed + 3.1)) - 0.5) * 0.05 * uGlitch * on * calm;
  }
  vec4 T = plates(tuv);
  float ink = T.r;
  float acc = T.g;
  float spot = T.b;
  float halo = clamp(T.a - max(max(T.r, T.g), T.b), 0.0, 1.0);
  float inkR = ink;
  float inkB = ink;
  if (uRgb > 0.001) {
    vec2 o = vec2(uRgb * 7.0 * s * px.x, uRgb * 1.5 * s * px.y);
    inkR = plates(tuv + o).r;
    inkB = plates(tuv - o).r;
  }
  // ink bleed: blur, then a noisy threshold (the edge feathers like wet ink on paper)
  if (uBleed > 0.001) {
    vec2 r1 = 1.6 * s * px;
    float n0 = plates(tuv + vec2(r1.x, 0.0)).r;
    float n1 = plates(tuv - vec2(r1.x, 0.0)).r;
    float n2 = plates(tuv + vec2(0.0, r1.y)).r;
    float n3 = plates(tuv - vec2(0.0, r1.y)).r;
    float b = ink * 0.36 + n0 * 0.16 + n1 * 0.16 + n2 * 0.16 + n3 * 0.16;
    // (a word still to come is the same wet ink, only thinner: its edge is found at its own strength, or it falls into patches)
    float full = uAhead < 1.0 ? clamp(max(ink, max(max(n0, n1), max(n2, n3))), uAhead, 1.0) : 1.0;
    float th = 0.5 + (vnoise(fc / (5.0 * s)) - 0.5) * 0.5;
    float bled = smoothstep(th - 0.22, th + 0.16, b * 1.25 / full) * full;
    ink = mix(ink, max(ink * 0.85, bled), uBleed);
    inkR = mix(inkR, ink, uBleed);
    inkB = mix(inkB, ink, uBleed);
  }
  // dry brush (飛白): streaks along the stroke direction where the brush ran out of ink
  if (uDry > 0.001) {
    vec2 sp = uVertical > 0.5 ? vec2(fc.x / (2.2 * s), fc.y / (46.0 * s)) : vec2(fc.x / (46.0 * s), fc.y / (2.2 * s));
    float streak = vnoise(sp) * 0.7 + vnoise(sp * 2.3 + 7.0) * 0.3;
    float keep = mix(1.0, smoothstep(0.16, 0.5, streak + 0.12), uDry * 0.8);
    ink *= keep;
    inkR *= keep;
    inkB *= keep;
  }
  vec4 sceneA = TEX(uScene, uv);
  vec3 scene = sceneA.rgb;
  float keepF = 1.0;
  float haloRaw = halo;
  // behind: the scene program's foreground shape (1 - alpha) covers the words
  if (uRelation > 1.5 && uRelation < 2.5) {
    keepF = 1.0 - smoothstep(0.1, 0.9, 1.0 - sceneA.a);
    ink *= keepF;
    inkR *= keepF;
    inkB *= keepF;
    acc *= keepF;
    spot *= keepF;
    halo *= keepF;
  }
  // characters eaten by the scene: blocks of the glyphs give way where the picture is bright —
  // round 18: only outside the readable area (ornaments, display type beyond it) and the accent
  // layers; the readable letters keep the legibility guarantee over any picture
  if (uEat > 0.001) {
    // round 22 (m7): a soft, full-resolution erosion — two octaves of value noise with a feathered
    // threshold — instead of 16 px hashed blocks, which turned the echo trails into a blocky mosaic
    vec2 en = fc / (9.0 * s) + vec2(uSeed * 3.1, uSeed);
    float grain = vnoise(en) * 0.62 + vnoise(en * 2.7 + 5.3) * 0.38;
    float th = 0.7 - uEat * 0.2;
    float e = smoothstep(th - 0.07, th + 0.07, grain) * (0.55 + 0.45 * smoothstep(0.2, 0.7, luma(scene)));
    bool readable = uv.x >= uTypeArea.x && uv.y >= uTypeArea.y && uv.x <= uTypeArea.z && uv.y <= uTypeArea.w;
    float eI = readable ? 0.0 : e;
    ink *= 1.0 - eI;
    inkR *= 1.0 - eI;
    inkB *= 1.0 - eI;
    acc *= 1.0 - e * 0.8;
  }
  // the section transition reaches the words that enter with it: a wipe reveals them along the
  // picture's edge, a fade brings them in with it, a flash or bloom flares their halo and settles
  // (LED 安全模式 already turned flash and bloom into fades upstream, so no new light appears there)
  float tGlow = 0.0;
  if (uTransition > 0.5 && uTransitionP < 1.0) {
    float tp = clamp(uTransitionP, 0.0, 1.0);
    float keep = 1.0;
    if (uTransition < 1.5) {
      keep = smoothstep(0.0, 0.75, tp);
    } else if (uTransition < 2.5) {
      tGlow = pow(1.0 - tp, 2.0) * 0.9;
    } else if (uTransition < 3.5) {
      vec2 wf = wipeFront(uv, uRes.x / uRes.y, tp);
      keep = smoothstep(wf.y + WIPE_SOFT, wf.y - WIPE_SOFT, wf.x);
      tGlow = exp(-abs(wf.x - wf.y) * 32.0) * sin(tp * 3.14159265) * 0.6;
    } else {
      keep = smoothstep(0.0, 0.6, tp);
      tGlow = sin(tp * 3.14159265) * 0.6;
    }
    ink *= keep;
    inkR *= keep;
    inkB *= keep;
    acc *= keep;
    spot *= keep;
    halo *= keep;
    haloRaw *= keep;
  }
  float a = clamp(uAlpha, 0.0, 1.0);
  ink *= a;
  inkR *= a;
  inkB *= a;
  acc *= a;
  spot *= a;
  halo *= a;
  float win = uSeal > 0.5 ? 0.0 : clamp(uWindow, 0.0, 1.0) * a;
  float windowMask = uSeal > 0.5 ? 0.0 : spot;
  // round 17: the fill is a plate around the window word only (its padded display box, feathered),
  // never the whole frame — the picture keeps the rest of the stage (a 鏤空窗 chorus entry used to
  // put the demo on a near-black wall)
  float plateK = 0.0;
  if (win > 0.001 && uDisplayBox.z > uDisplayBox.x) {
    vec2 fe = vec2(0.03, 0.03 * uRes.x / max(uRes.y, 1.0));
    vec2 lo = uDisplayBox.xy - fe;
    vec2 hi = uDisplayBox.zw + fe;
    vec2 inLo = smoothstep(lo - fe, lo, uv);
    vec2 inHi = 1.0 - smoothstep(hi, hi + fe, uv);
    plateK = inLo.x * inLo.y * inHi.x * inHi.y;
  }
  float seal = uSeal > 0.5 ? spot : 0.0;
  float grain = (hash12(fc + fract(uTime * 7.3) * 91.0) - 0.5) * uGrain * 0.22;
  // 字卡質感: the material under this pixel (only ever used as the ink plate's colour)
  bool matOn = uMaterialK > 0.001;
  vec3 matC = matOn ? TEX(uMaterial, uv).rgb : vec3(0.0);

  if (uLayer > 0.5) {
    // the type alone, premultiplied, for the export's lyric layer
    vec3 c = vec3(0.0);
    float al = 0.0;
    float fillA = win * plateK * (1.0 - windowMask);
    c = uFill * fillA;
    al = fillA;
    al = max(al, halo * uHalo * 0.6);
    c = c * (1.0 - acc) + uAccent * acc;
    al = max(al, acc);
    vec3 inkM = vec3(inkR, ink, inkB);
    vec3 inkL = uInk;
    if (matOn) inkL = materialInk(uInk, materialFloor(uInk, uSoften, uGain, uTarget), matC, uMaterialK, materialLight(uInk, uSoften, uGain), uSoften, uGain);
    c = c * (1.0 - inkM) + inkL * inkM;
    al = max(al, max(ink, max(inkR, inkB)));
    c = c * (1.0 - seal) + uSpot * seal;
    al = max(al, seal);
    c += grain * al;
    c = softenC(c / max(al, 1e-4), uSoften) * uGain * al;
    FRAG = vec4(clamp(c, 0.0, 1.0), clamp(al, 0.0, 1.0));
    return;
  }

  vec3 col = scene;
  float sl = luma(scene);
  vec3 inkC = uInk;
  float haloScale = 1.0;
  if (uRelation > 2.5) {
    // lit: the image lights the words (the letters take the hue and light of what is behind them)
    float m = max(max(scene.r, scene.g), max(scene.b, 0.04));
    vec3 hueC = scene / m;
    float lightK = smoothstep(0.04, 0.45, sl);
    inkC = mix(uInk, mix(uInk, hueC, 0.55) * (0.82 + 0.3 * lightK), 0.35 + 0.45 * lightK);
    inkC = mix(inkC, vec3(1.0), 0.12 * lightK);
  }
  bool inArea = uv.x >= uTypeArea.x && uv.y >= uTypeArea.y && uv.x <= uTypeArea.z && uv.y <= uTypeArea.w;
  // the display word (B3): the full ink colour, no hue from the picture, and a higher contrast target around it
  bool inDisplay = uDisplayBox.z > uDisplayBox.x && uv.x >= uDisplayBox.x && uv.y >= uDisplayBox.y && uv.x <= uDisplayBox.z && uv.y <= uDisplayBox.w;
  // round 18: an RGB split and glitch slices eat into the glyphs' edges (the fringe channels go dark),
  // so the plate under glitchy type aims higher to keep the measured contrast at the target
  float target = (inDisplay ? uDisplayTarget : uTarget) * (1.0 + 0.35 * clamp(uRgb + uGlitch, 0.0, 1.0));
  if (inDisplay) inkC = uInk;
  if (inArea) inkC = legibleInkT(inkC, uSoften, uGain, target);
  // 字卡質感: the guarantee protects the darkest fill the material may take (inkRef), the letters are
  // filled with the material held above it (inkF)
  vec3 inkRef = inkC;
  vec3 inkF = inkC;
  if (matOn) {
    bool lightInk = materialLight(inkC, uSoften, uGain);
    if (lightInk) inkRef = materialFloor(inkC, uSoften, uGain, target);
    inkF = materialInk(inkC, inkRef, matC, uMaterialK, lightInk, uSoften, uGain);
  }
  // the legibility halo: the stage darkens softly under readable text (no box, no scrim), more
  // where the picture is bright (light type on a light scene still reads from the back of the hall)
  float haloK = clamp(uHalo * (0.6 + 0.75 * smoothstep(0.25, 0.75, sl)), 0.0, 0.96) * haloScale;
  col = mix(col, uFill * 0.55 + col * 0.12, halo * haloK * (1.0 - uGlow));
  // the legibility guarantee: whatever the picture does under the words, the ink reads against it
  // (every relation: plain, lit, the uncovered part of behind, knockout)
  vec2 covers = inArea ? legibleCover(tuv, haloRaw) * a * keepF : vec2(0.0);
  float cover = covers.x;
  // knockout: the words cut a clean window out of the image's shapes — around the letters the
  // picture gives way to the background tone (a printed knockout), the letters keep the lyric colour
  if (uRelation > 0.5 && uRelation < 1.5) col = mix(col, uFill * 0.9 + col * 0.06, cover * 0.9);
  if (cover > 0.001) col = mix(col, legibleBgT(col, inkRef, uSoften, uGain, target), cover);
  // glow: the halo turned into light (bloom entrances, 光, the transition's flare; a lit relation glows a little)
  col += inkC * halo * (uGlow * 0.55 + tGlow * 0.5 + (uRelation > 2.5 ? 0.16 : 0.0));
  // 鏤空窗: a plate of the background tone around the window word (its box only); the letters are
  // windows onto the picture — its hue and texture show through them, lifted toward the full ink
  // colour (pushed until it meets the display target against the plate) so they always read (B3)
  if (win > 0.001) {
    vec3 fill = mix(scene * 0.16, uFill, 0.9);
    vec3 inkW = displayInk(uInk, fill);
    float lightW = step(0.5, luma(inkW));
    vec3 lifted = clamp(scene * 1.35 + vec3(0.05), 0.0, 1.0);
    vec3 through = mix(inkW, lifted, 0.5);
    // never much darker (light ink) / lighter (dark ink) than the ink itself
    vec3 inside = mix(min(through, inkW + (1.0 - inkW) * 0.22), max(through, inkW * 0.78), lightW);
    inside = clamp(inside, 0.0, 1.0);
    col = mix(col, fill, win * plateK * (1.0 - windowMask));
    col = mix(col, inside, windowMask);
  }
  // overprint: a misregistered second plate screened over the picture — the accent plate, and a
  // ghost of the ink letters in the accent colour (the colour accent is the offset copy, never the fill)
  if (uOverprint > 0.001) {
    vec4 off = plates(tuv + vec2(3.0 * s * px.x, -2.0 * s * px.y));
    float accO = max(off.g, off.r * 0.6) * a;
    col = 1.0 - (1.0 - col) * (1.0 - uAccent * accO * uOverprint * 0.85);
    acc *= 1.0 - uOverprint * 0.35;
  }
  col = mix(col, uAccent, acc);
  // the type's own accent layers (a glitch echo stack, an overprint) behind the readable letters
  // meet the same contrast right around the letters (further out they keep their colour)
  float ghost = covers.y * min(1.0, acc * 3.0);
  if (ghost > 0.001) col = mix(col, legibleBgT(col, inkRef, uSoften, uGain, target), ghost);
  // the RGB split stays a fringe: the base glyph keeps (most of) the ink in every channel
  vec3 inkM = vec3(max(inkR, ink * 0.88), ink, max(inkB, ink * 0.88));
  col = col * (1.0 - inkM) + inkF * inkM;
  col = mix(col, uSpot, seal);
  col += grain * max(ink, acc);
  FRAG = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
