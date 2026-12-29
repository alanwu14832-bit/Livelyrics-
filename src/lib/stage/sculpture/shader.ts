// 立體主角: the light. A small physically-minded shader for one object in a dark room: a large key lamp
// with soft shadows, a coloured rim lamp from behind, a studio (soft boxes) mirrored in whatever is
// polished, light through paper and petals, lamps inside the model, ambient light that knows its
// creases (the baked vertex occlusion and a wide shadow from straight above). Worked in linear light
// and exposed once with the space kit's shoulder: a highlight keeps its hue and never clips to white.

import { EDGE_GLSL, NOISE_GLSL } from "../poster/edge";
import { WORDS_MASK } from "../scenes/words-mask";
import { LIT_ROOM } from "./pose";

export const MAX_MATERIALS = 10;

const io = (gl2: boolean) => ({
  vs: gl2 ? "#version 300 es\n#define ATTR in\n#define VARY out\n" : "#define ATTR attribute\n#define VARY varying\n",
  fs: gl2
    ? "#version 300 es\nprecision highp float;\nprecision highp int;\nout vec4 fragOut;\n#define FRAG fragOut\n#define TEX texture\n#define VARY in\n"
    : "precision highp float;\nprecision highp int;\n#define FRAG gl_FragColor\n#define TEX texture2D\n#define VARY varying\n",
});

export const PACK_GLSL = `
vec4 packDepth(float d) {
  vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0));
  return e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
float unpackDepth(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
`;

/** Both shadow maps: depth from a lamp, packed into RGBA8 (works on WebGL1 and 2 alike). */
export const depthShader = (gl2: boolean) => ({
  vs: `${io(gl2).vs}
ATTR vec3 aP;
uniform mat4 uLight;
uniform mat4 uNode;
VARY float vZ;
void main() {
  gl_Position = uLight * uNode * vec4(aP, 1.0);
  vZ = gl_Position.z * 0.5 + 0.5;
}`,
  fs: `${io(gl2).fs}${PACK_GLSL}
VARY float vZ;
void main() { FRAG = packDepth(clamp(vZ, 0.0, 0.99999)); }`,
});

export const DEPTH_UNIFORMS = ["uLight", "uNode"] as const;

/** The lamps, their shadows, the exposure: shared with the models made in Blender (baked/shader.ts). */
export const LIGHT_GLSL = `
uniform sampler2D uKeyMap;
uniform sampler2D uTopMap;
uniform mat4 uKeyLight;
uniform mat4 uTopLight;
uniform vec3 uKeyDir;
uniform vec3 uRimDir;
uniform vec3 uKeyCol;
uniform vec3 uRimCol;
uniform vec3 uFillCol;
uniform vec3 uBgLin;
uniform vec3 uEye;
uniform vec4 uLampA;
uniform vec4 uLampB;
uniform vec3 uLampColA;
uniform vec3 uLampColB;
uniform float uGlowK;
uniform vec3 uStruck; // 律動: how much more light the last hits get out of the key lamp, the rim lamp, the model's own
uniform float uSize;
uniform float uAmt;
${PACK_GLSL}
// what they add to a broad surface, held to what a wall may do: the brighter it is without them, the less
vec3 held(vec3 hit, vec3 lit) {
  const vec3 w = vec3(0.2126, 0.7152, 0.0722);
  float room = ${LIT_ROOM.most.toFixed(3)} * (1.0 - ${LIT_ROOM.less.toFixed(2)} * smoothstep(${LIT_ROOM.from.toFixed(2)}, ${LIT_ROOM.to.toFixed(2)}, dot(lit, w)));
  return hit * min(1.0, room / max(dot(hit, w), 0.00001));
}
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
// the share of the lamp a point sees: twenty taps on a turned disc, wider = softer
float shadowOf(sampler2D map, vec4 q, float spread, float bias, float turn) {
  vec3 c = q.xyz * 0.5 + 0.5;
  if (c.x < 0.002 || c.y < 0.002 || c.x > 0.998 || c.y > 0.998 || c.z > 1.0) return 1.0;
  float s = 0.0;
  for (int i = 0; i < 20; i++) {
    float r = sqrt((float(i) + 0.5) / 20.0) * spread;
    float a = float(i) * 2.399963 + turn;
    s += step(c.z - bias * (1.0 + 60.0 * r), unpackDepth(TEX(map, c.xy + vec2(cos(a), sin(a)) * r)));
  }
  return s / 20.0;
}
// exposure: straight to 0.45, then a shoulder that never passes 0.86; the hue is kept
vec3 show(vec3 c) {
  c = max(c, 0.0);
  float m = max(c.r, max(c.g, c.b));
  float s = m < 0.45 ? m : 0.45 + 0.41 * (1.0 - exp(-(m - 0.45) / 0.41));
  c *= s / max(m, 0.00001);
  return sqrt(mix(c, vec3(s), 0.32 * smoothstep(1.1, 8.0, m)));
}
`;

export const sculptureShader = (gl2: boolean) => ({
  vs: `${io(gl2).vs}
ATTR vec3 aP;
ATTR vec3 aN;
ATTR vec4 aX;
uniform mat4 uView;
uniform mat4 uNode;
uniform float uMirror;
uniform float uRipple;
uniform vec4 uBase[${MAX_MATERIALS}];
uniform vec4 uTip[${MAX_MATERIALS}];
uniform vec4 uFeel[${MAX_MATERIALS}];
VARY vec3 vP;
VARY vec3 vN;
VARY vec3 vR;
VARY vec4 vBase;
VARY vec4 vFeel;
VARY vec4 vX;
void main() {
  vec4 w = uNode * vec4(aP, 1.0);
  vP = w.xyz;
  vN = mat3(uNode[0].xyz, uNode[1].xyz, uNode[2].xyz) * aN;
  vR = aP;
  int m = int(aX.z + 0.5);
  vBase = mix(uBase[m], uTip[m], aX.y);
  vFeel = uFeel[m];
  vX = vec4(aX.x, aX.y, aX.w, uTip[m].w);
  if (uMirror > 0.5) {
    // the reflection: the model upside down under its floor; water shakes it sideways
    w.x += sin(w.y * 17.0 + uRipple * 1.3) * 0.018 * uRipple / max(abs(uRipple), 0.001) * min(w.y * 2.0, 1.0) * step(0.001, abs(uRipple));
    w.y = -w.y;
  }
  gl_Position = uView * w;
}`,
  fs: `${io(gl2).fs}${LIGHT_GLSL}
uniform float uMirror;
uniform float uFade;
uniform float uPrint; // 0, or 1 + how far the eye is from the middle of the model
// 音樂祭看板: what only accompanies the model ends where the paper under the picture does (poster/edge.ts)
uniform float uAside; // this part does: 1 + which print of the sheet it is
uniform vec4 uHalf;   // the wall (px), the words' side of it, where its halves meet
uniform vec4 uEdge;   // the paper's edge: its normal, its distance, how it is torn (below 0: cut straight)
${NOISE_GLSL}${EDGE_GLSL}
VARY vec3 vP;
VARY vec3 vN;
VARY vec3 vR;
VARY vec4 vBase;
VARY vec4 vFeel;
VARY vec4 vX;
// what a polished surface mirrors: a soft box overhead on the key's side, a tall strip on the rim's,
// a low horizon; a rough surface sees them blurred. struck: what the last hits add to it
vec3 studio(vec3 d, float rough, out vec3 struck) {
  float b = 0.04 + 0.5 * rough;
  vec3 kx = normalize(vec3(uKeyDir.x, 0.0, uKeyDir.z));
  vec3 rx = normalize(vec3(uRimDir.x, 0.0, uRimDir.z));
  vec3 h = normalize(vec3(d.x, 0.0, d.z) + vec3(0.0001));
  float box = smoothstep(0.62 - b, 0.62 + b, dot(d, normalize(uKeyDir + vec3(0.0, 0.35, 0.0))));
  float bar = smoothstep(0.0, 0.05 + b, 0.06 - abs(d.y - 0.78)) * smoothstep(0.2, 0.9, dot(h, kx));
  float strip = smoothstep(0.93 - b * 0.4, 0.95 + b * 0.1, dot(h, rx)) * smoothstep(1.0, 0.55, abs(d.y - 0.2));
  float side = smoothstep(0.97 - b * 0.4, 0.985, dot(h, normalize(kx + rx * 0.35))) * smoothstep(0.95, 0.4, abs(d.y - 0.1));
  float sky = smoothstep(-0.15 - b, 0.9, d.y);
  float horizon = exp(-abs(d.y) * mix(9.0, 2.5, rough));
  float soft = 1.0 / (1.0 + 2.2 * rough);
  vec3 key = uKeyCol * (box * 0.95 + bar * 0.5) * soft;
  vec3 rim = uRimCol * (strip * 0.9 + side * 0.22) * soft;
  struck = key * uStruck.x + rim * uStruck.y;
  return key + rim + uFillCol * (0.7 * sky + 0.9 * horizon) + uBgLin * 0.35;
}
float ggx(vec3 n, vec3 v, vec3 l, float rough) {
  vec3 h = normalize(v + l);
  float a = max(rough * rough, 0.004);
  float a2 = a * a;
  float nh = max(dot(n, h), 0.0);
  float nl = max(dot(n, l), 0.0);
  float nv = max(dot(n, v), 0.001);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  return min(a2 / max(3.14159 * d * d, 0.00001) / (4.0 * (nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)), 16.0) * nl;
}
vec3 lampOn(vec4 lamp, vec3 lc, vec3 n, vec3 p, vec3 v, float thru) {
  if (lamp.w <= 0.0) return vec3(0.0);
  vec3 q = lamp.xyz - p;
  float d2 = dot(q, q) / max(uSize * uSize, 0.0001);
  vec3 l = normalize(q);
  float c = dot(n, l);
  // through paper the lamp shows where one looks toward it: a bright heart, darker edges
  float heart = pow(max(dot(-v, l), 0.0), 3.0);
  // a little of it wraps round an edge, but never through wood or steel (a lamp behind a shut door)
  float round = 0.06 * max(smoothstep(-0.2, 0.35, c), thru);
  return lc * lamp.w * (max(c, 0.0) + thru * max(-c, 0.0) * (0.25 + 1.5 * heart) + round) * 0.16 / (0.02 + d2 * 1.6);
}
void main() {
  if (uAside > 0.5) {
    vec2 q = halvesOf((gl_FragCoord.xy - 0.5 * uHalf.xy) / uHalf.y, uHalf.xy, uHalf.z, uHalf.w);
    if ((uEdge.w < 0.0 ? dot(q, uEdge.xy) - uEdge.z : tear(q, uEdge.xy, uEdge.z, uEdge.w, uAside - 1.0)) > 0.0) discard;
  }
  // vFeel: x roughness, y glow, z material kind, w how metallic
  float kind = floor(vFeel.z + 0.5);
  float rough = vFeel.x;
  float metal = vFeel.w;
  vec3 v = normalize(uEye - vP);
  vec3 n = normalize(vN);
  if (vX.z > 0.5 && dot(n, v) < 0.0) n = -n;
  vec3 base = vBase.rgb;
  float ao = vX.x;
  // the material's grain, from its place on the model (it moves with it)
  vec3 g = vR / uSize;
  if (kind > 6.5 && kind < 7.5) {
    // stone: pores and veins
    float a = noise3(g * 26.0);
    float b = noise3(g * 7.0 + 3.1);
    base *= 0.62 + 0.38 * a + 0.35 * (b - 0.5);
    n = normalize(n + (vec3(noise3(g * 34.0), noise3(g * 34.0 + 9.0), noise3(g * 34.0 + 21.0)) - 0.5) * 0.5);
  } else if (kind > 5.5 && kind < 6.5) {
    // cloth: a weave
    base *= 0.82 + 0.18 * sin(g.x * 260.0) * sin(g.y * 260.0 + g.z * 180.0) + 0.16 * (noise3(g * 40.0) - 0.5);
  } else if (kind > 4.5 && kind < 5.5) {
    // paper and petals: fibres
    base *= 0.9 + 0.13 * noise3(vec3(g.x * 150.0, g.y * 44.0, g.z * 150.0)) + 0.07 * noise3(g * 11.0);
  } else if (metal > 0.5) {
    // brushed: the light smears along one way
    rough = clamp(rough + 0.12 * (noise3(vec3(g.x * 8.0, g.y * 220.0, g.z * 8.0)) - 0.5), 0.04, 1.0);
  }
  float thru = kind > 4.5 && kind < 5.5 ? 0.75 : kind > 5.5 && kind < 6.5 ? 0.25 : 0.0;
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  vec3 at = vP + n * 0.012 * uSize;
  float sh = uMirror > 0.5 ? 0.8 : shadowOf(uKeyMap, uKeyLight * vec4(at, 1.0), 0.012, 0.0022, turn);
  float sky = uMirror > 0.5 ? 0.8 : shadowOf(uTopMap, uTopLight * vec4(at, 1.0), 0.06, 0.004, turn);
  float open = ao * mix(0.45, 1.0, sky);
  if (uPrint > 0.5) {
    // 音樂祭看板 (round 43): what a printer's screen needs — the light on it, how light its paint is, how far
    // back it stands (0.5 the middle of the model: where that jumps, one part ends and another begins), its cover
    float half1 = pow(clamp(dot(n, uKeyDir) * 0.5 + 0.5, 0.0, 1.0), 1.3);
    float tone = half1 * mix(0.45, 1.0, sh) * mix(0.55, 1.0, ao);
    tone += 0.25 * pow(1.0 - max(dot(n, v), 0.0), 3.0) * max(dot(n, uRimDir), 0.0);
    if (vFeel.y > 0.05) tone = max(tone, 0.9);
    float paint = sqrt(clamp(dot(base, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0));
    float back = clamp(0.5 + (length(uEye - vP) - uPrint + 1.0) / (uSize * 3.0), 0.0, 1.0);
    FRAG = vec4(clamp(tone, 0.0, 1.0), paint, back, 1.0);
    return;
  }
  float nl = dot(n, uKeyDir);
  float wrap = kind < 1.5 || thru > 0.0 ? 0.22 : 0.08;
  vec3 key = uKeyCol * (max((nl + wrap) / (1.0 + wrap), 0.0) * mix(sh, 1.0, 0.06) + thru * max(-nl, 0.0) * 0.55 * mix(sh, 1.0, 0.35));
  vec3 rim = uRimCol * (max(dot(n, uRimDir), 0.0) * 0.7 + thru * max(-dot(n, uRimDir), 0.0) * 0.5) * mix(0.5, 1.0, ao);
  vec3 own = (lampOn(uLampA, uLampColA, n, vP, v, thru) + lampOn(uLampB, uLampColB, n, vP, v, thru)) * uGlowK * mix(0.5, 1.0, ao);
  vec3 dif = key + rim + own + uFillCol * mix(0.35, 1.0, n.y * 0.5 + 0.5) * open;
  vec3 f0 = mix(vec3(0.045), base, metal);
  float nv = max(dot(n, v), 0.0);
  vec3 fr = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - nv, 5.0);
  vec3 face = base * (1.0 - metal) * (1.0 - fr);
  vec3 col = face * dif;
  // what the last hits add is kept apart, and held to what a wall may do, at the end
  vec3 hit = face * (key * uStruck.x + rim * uStruck.y + own * uStruck.z);
  float gleam = kind < 0.5 || (kind > 4.5 && kind < 7.5) ? 0.25 : 1.0;
  col += (uKeyCol * ggx(n, v, uKeyDir, rough) * sh + uRimCol * ggx(n, v, uRimDir, max(rough, 0.2)) * 0.8 * (1.0 + uStruck.y)) * fr * gleam;
  vec3 more;
  vec3 mirrored = studio(reflect(-v, n), rough, more);
  vec3 shine = fr * mix(0.35, 1.0, open) * mix(gleam, 1.0, metal) * mix(1.0, 1.9, metal);
  col += mirrored * shine;
  hit += more * shine;
  // an edge the rim lamp grazes (a thin one: it flares with the hits as far as they send it)
  col += uRimCol * (1.0 + uStruck.y) * base * pow(1.0 - nv, 3.5) * smoothstep(-0.2, 0.7, dot(n, uRimDir)) * 0.7;
  // light of its own: full facing the viewer, and it does not flatten the shape
  vec3 self = base * vFeel.y * uGlowK * (0.55 + 0.75 * nv) * mix(0.7, 1.0, ao);
  col += self;
  hit += self * uStruck.z;
  float a = 1.0;
  if (kind > 3.5 && kind < 4.5) {
    // glass: its edges and what it mirrors; the middle lets the picture through
    float edge = pow(1.0 - nv, 2.2);
    a = clamp(0.1 + 0.75 * edge + 0.5 * max(fr.r, max(fr.g, fr.b)), 0.0, 0.92);
    col = base * (uFillCol * 0.5 + uRimCol * edge * 0.55 * (1.0 + uStruck.y) + uKeyCol * edge * 0.2) + mirrored * (fr + 0.05) * 1.3 + (uKeyCol * ggx(n, v, uKeyDir, 0.12) * sh + uRimCol * ggx(n, v, uRimDir, 0.12)) * 0.12;
    hit = more * (fr + 0.05) * 1.3;
  }
  col += held(hit, col);
  if (uMirror > 0.5) {
    if (vP.y < 0.0) discard;
    float keep = uFade * exp(-vP.y / uSize * 1.7);
    a *= keep;
  }
  a *= uAmt;
  FRAG = vec4(show(col) * a, a);
}`,
});

export const SCULPTURE_UNIFORMS = [
  "uView", "uNode", "uMirror", "uRipple", "uFade", "uBase[0]", "uTip[0]", "uFeel[0]",
  "uKeyMap", "uTopMap", "uKeyLight", "uTopLight", "uKeyDir", "uRimDir", "uKeyCol", "uRimCol", "uFillCol", "uBgLin",
  "uEye", "uLampA", "uLampB", "uLampColA", "uLampColB", "uGlowK", "uSize", "uAmt", "uPrint", "uAside", "uHalf", "uEdge", "uStruck",
] as const;

/** The floor under the model: its shadow, the lamps' pool of light, and (over a mirrored model) the sheen that hides it with distance. */
export const floorShader = (gl2: boolean) => ({
  vs: `${io(gl2).vs}
ATTR vec3 aP;
uniform mat4 uView;
uniform vec4 uDisc;
VARY vec3 vP;
void main() {
  vP = vec3(uDisc.x + aP.x * uDisc.w, 0.0, uDisc.z + aP.z * uDisc.w);
  gl_Position = uView * vec4(vP, 1.0);
}`,
  fs: `${io(gl2).fs}${LIGHT_GLSL}
uniform vec4 uDisc;
uniform float uFloor;
uniform float uTime;
VARY vec3 vP;
void main() {
  vec2 q = (vP.xz - uDisc.xz) / uSize;
  float r = length(q);
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float key = shadowOf(uKeyMap, uKeyLight * vec4(vP, 1.0), 0.02, 0.002, turn);
  float top = shadowOf(uTopMap, uTopLight * vec4(vP, 1.0), 0.075, 0.003, turn);
  vec3 v = normalize(uEye - vP);
  float edge = smoothstep(2.7, 0.5, r);
  // the pool the lamps leave on it
  float pool = exp(-r * r * 0.95);
  vec3 tint = mix(uKeyCol, uFillCol * (uKeyCol.g / max(uFillCol.g, 0.001)), 0.6);
  float grain = 0.85 + 0.3 * noise3(vec3(q * 9.0, uTime * 0.05));
  vec3 thrown = tint * key * (0.004 + 0.105 * pool) * max(uKeyDir.y, 0.0) * grain;
  vec3 lit = thrown + uFillCol * 0.2 * top * pool;
  // (what the last hits add to it is kept apart, as on the model)
  vec3 hit = thrown * uStruck.x;
  vec3 up = vec3(0.0, 1.0, 0.0);
  if (uFloor > 1.5 && uFloor < 2.5) {
    // water: the lamps glitter on it
    float e = noise3(vec3(q * vec2(7.0, 16.0), uTime * 0.35)) - 0.5;
    float f = noise3(vec3(q * vec2(9.0, 22.0) + 7.0, uTime * 0.3)) - 0.5;
    up = normalize(vec3(e * 0.35, 1.0, f * 0.35));
    vec3 h1 = normalize(v + uRimDir);
    vec3 h2 = normalize(v + uKeyDir);
    vec3 g1 = uRimCol * pow(max(dot(up, h1), 0.0), 90.0) * 0.8 * edge;
    vec3 g2 = uKeyCol * pow(max(dot(up, h2), 0.0), 120.0) * 0.5 * edge;
    lit += g1 + g2;
    hit += g1 * uStruck.y + g2 * uStruck.x;
  }
  vec3 la = uLampA.xyz - vP;
  vec3 lb = uLampB.xyz - vP;
  float s2 = uSize * uSize;
  vec3 own = (uLampColA * uLampA.w * 0.05 / (0.06 + dot(la, la) / s2) + uLampColB * uLampB.w * 0.05 / (0.06 + dot(lb, lb) / s2)) * uGlowK * mix(0.5, 1.0, top);
  lit += own;
  hit += own * uStruck.z;
  lit += held(hit, lit);
  // how much of what is behind (the backdrop, the mirrored model) the floor hides: its shadow, its tone
  float shade = (1.0 - top) * 0.72 + (1.0 - key) * 0.22;
  float body = uFloor > 2.5 ? 0.55 : 0.12;
  float a = clamp(shade * (uFloor > 2.5 ? 1.0 : 0.62) + body * pool, 0.0, 0.94) * edge * uAmt;
  vec3 c = show(lit * edge) * uAmt;
  FRAG = vec4(c * mix(1.0, 0.75, a), a);
}`,
});

export const FLOOR_UNIFORMS = [
  "uView", "uDisc", "uFloor", "uTime", "uKeyMap", "uTopMap", "uKeyLight", "uTopLight", "uKeyDir", "uRimDir", "uKeyCol", "uRimCol", "uFillCol", "uBgLin",
  "uEye", "uLampA", "uLampB", "uLampColA", "uLampColB", "uGlowK", "uSize", "uAmt", "uStruck",
] as const;

/** How many motes hang in the air round a model. */
export const MOTES = 220;

/**
 * Dust in the lamps' light. Each mote has its place in the room round the model (the slow camera moves
 * past them, which is what makes the air read as space), rises and wanders a little, and is seen
 * through a lens focused on the model: a point there, a soft disc nearer or farther. None over the words.
 */
export const moteShader = (gl2: boolean) => ({
  vs: `${io(gl2).vs}
ATTR vec3 aP;
ATTR vec3 aN;
uniform mat4 uView;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec4 uBall;
uniform vec4 uZone;
uniform float uAspect;
uniform float uTime;
uniform float uAmt;
uniform vec3 uKeyCol;
uniform vec3 uRimCol;
VARY vec2 vC;
VARY vec3 vL;
VARY float vSoft;
void main() {
  float w = aN.z;
  float rise = fract(aN.x + uTime * mix(0.003, 0.011, w));
  vec3 q = vec3(aP.z + 0.02 * sin(uTime * 0.13 + aN.x * 6.3), rise, aN.y + 0.02 * cos(uTime * 0.11 + aP.z * 6.3)) - 0.5;
  vec3 p = uBall.xyz + uBall.w * q * vec3(3.9, 2.7, 4.4);
  vec3 back = normalize(uEye - uBall.xyz);
  float focus = dot(uEye - uBall.xyz, back);
  float d = max(dot(uEye - p, back), 0.05 * uBall.w);
  float point = uBall.w * (0.0042 + 0.0055 * w * w * w);
  float size = point + uBall.w * 0.03 * max(abs(d / focus - 1.0) - 0.06, 0.0);
  vC = aP.xy;
  gl_Position = uView * vec4(p + (uRight * aP.x + uUp * aP.y) * size, 1.0);
  vec4 c = uView * vec4(p, 1.0);
  vec2 uv = c.xy / max(c.w, 0.001) * 0.5 + 0.5;
  vec2 o = max(max(uZone.xy - uv, uv - uZone.zw), 0.0) * vec2(uAspect, 1.0);
  float keep = smoothstep(0.02, 0.2, length(o)) * smoothstep(0.0, 0.14, rise) * smoothstep(1.0, 0.8, rise) * smoothstep(0.0, 0.12, p.y / uBall.w) * smoothstep(0.25, 0.6, d / focus);
  float near = exp(-dot(q.xz, q.xz) * 4.2);
  vSoft = smoothstep(1.6, 4.0, size / point);
  vL = mix(uKeyCol, uRimCol, step(0.6, fract(w * 7.0))) * keep * near * pow(point / size, 1.1) * (0.25 + 0.95 * pow(fract(w * 13.0), 2.0)) * uAmt;
}`,
  fs: `${io(gl2).fs}
VARY vec2 vC;
VARY vec3 vL;
VARY float vSoft;
void main() {
  float r = length(vC);
  float a = mix(exp(-r * r * 4.5) * smoothstep(1.0, 0.7, r), smoothstep(1.0, 0.84, r) * (0.72 + 0.4 * r * r), vSoft);
  FRAG = vec4(vL * a, 0.0);
}`,
});

export const MOTE_UNIFORMS = ["uView", "uEye", "uRight", "uUp", "uBall", "uZone", "uAspect", "uTime", "uAmt", "uKeyCol", "uRimCol"] as const;

/** The finished model over the picture: out of the words' way, dithered, the picture's alpha untouched (blendFuncSeparate). */
export const LAY_FRAGMENT = `
uniform vec2 uRes;
uniform sampler2D uTex;
uniform vec4 uTypeBox;
uniform float uTypeAmt;
uniform vec4 uTypeWas;
uniform vec2 uTypeMove;
// how much of the model is there (one whose file came late comes up)
uniform float uShow;
${WORDS_MASK}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 c = TEX(uTex, uv) * (uShow * (1.0 - 0.9 * wordsMask(uv, 0.02)));
  float d = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  FRAG = vec4(max(c.rgb + d * (1.5 / 255.0) * step(0.002, c.a), 0.0), c.a);
}
`;
export const LAY_UNIFORMS = ["uRes", "uTex", "uTypeBox", "uTypeAmt", "uTypeWas", "uTypeMove", "uShow"] as const;
