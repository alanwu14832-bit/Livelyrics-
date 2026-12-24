// 雕塑畫面 (round 42): the passes of one frame, WebGL2 only (gl.ts runs them; without float targets the
// song's own scene program is drawn instead).
//
//   shape    the sheet's surface as a texture of positions (a form's `mid`, thickened, its rim rounded)
//   normal   its normals; occlusion: how much of the room each patch of it can see
//   half     half the size: what the metal looks like from here, then what the metal sees of itself
//            (a reflected ray walked over that picture), then the far side of the glass
//   full     multisampled: the room's haze, the metal, then the glass that bends what is behind it
//   spread   the light that spills in the lens (two small blurs)
//   finish   tone, vignette, dither, into the stage's picture
//
// Silver has no colour of its own: it is the lamps it reflects, beside black. Everything about the look
// is therefore in the lamps (light.ts) and in what is left dark.

import { wordsMaskGlsl } from "../scenes/words-mask";
import { FAR_FORM, FORM_KIT, FORMS, type FormId } from "./forms";

export const LAMPS = 6;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** The full-screen triangle (attribute 0 is the renderer's quad). */
export const FULL_VERTEX = `${HEAD}
layout(location = 0) in vec2 aPos;
out vec2 uv;
void main() { uv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

/** The sheet's surface, one texel per vertex: x along the piece, y around its section. */
export function shapeFragment(form: FormId | "far"): string {
  const f = form === "far" ? FAR_FORM : FORMS[form];
  return `${HEAD}
layout(location = 0) out vec4 o;
uniform float uPh; uniform float uE; uniform vec4 uV; uniform float uKick; uniform vec2 uGrid; uniform float uPart;
${FORM_KIT}
${f.glsl}
vec3 across(float s, float a) {
  const float e = 0.004;
  return normalize(cross(mid(s + e, a) - mid(s - e, a), mid(s, a + e) - mid(s, a - e)));
}
void main() {
  vec2 ij = floor(gl_FragCoord.xy);
  gPart = floor(ij.x / uPart);
  float s = (ij.x - gPart * uPart) / (uPart - 1.0) * 2.0 - 1.0;
  float v = ij.y / uGrid.y;
  // over the top, round the edge, back underneath
  float two = fract(v) * 2.0;
  float side = two < 1.0 ? 1.0 : -1.0;
  float u2 = (fract(two) * 2.0 - 1.0) * side;
  const float F0 = 0.84;
  const float RH = 0.05;
  float au = abs(u2);
  float an = max(au - F0, 0.0) / (1.0 - F0) * 1.5707963;
  float a = sign(u2) * (au < F0 ? au / F0 * (1.0 - RH) : 1.0 - RH + RH * sin(an));
  float am = a * 0.985;
  // surface tension: a bead along the rim, wide enough to be a line of light and not a thread
  float th = ${f.thick.toFixed(3)} * (1.0 + 0.90 * smoothstep(0.74, 0.98, abs(a)));
  vec3 out3 = across(s, am) * side * cos(an) * th;
  vec3 m = mid(s, am);
  float thin = gThin;
${
  f.closed
    ? ""
    : `  // both ends swell and round off: left open, one would look in between the two skins
  float d = (1.0 - abs(s)) * distance(mid(s - 0.004, am), mid(s + 0.004, am)) / ${(0.008 * (f.lip ?? 0.3)).toFixed(6)};
  float k = clamp(1.0 - d, 0.0, 1.0);
  thin *= (1.75 - 0.75 * smoothstep(0.8, 3.0, d)) * sqrt(1.0 - k * k);
`
}  o = vec4(m + out3 * thin, a);
}`;
}

export const NORMAL_FRAGMENT = `${HEAD}
layout(location = 0) out vec4 o;
uniform sampler2D tPos; uniform vec2 uGrid; uniform float uClosed; uniform float uPart;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 g = ivec2(uGrid);
  int x0 = p.x - 1, x1 = p.x + 1;
  if (uClosed > 0.5) { x0 = x0 < 0 ? g.x - 1 : x0; x1 = x1 > g.x ? 1 : x1; } else { int m = int(uPart); int first = p.x / m * m; x0 = max(x0, first); x1 = min(x1, first + m - 1); }
  int y0 = p.y - 1 < 0 ? g.y - 1 : p.y - 1, y1 = p.y + 1 > g.y ? 1 : p.y + 1;
  vec3 ds = texelFetch(tPos, ivec2(x1, p.y), 0).xyz - texelFetch(tPos, ivec2(x0, p.y), 0).xyz;
  vec3 dv = texelFetch(tPos, ivec2(p.x, y1), 0).xyz - texelFetch(tPos, ivec2(p.x, y0), 0).xyz;
  vec3 n = cross(ds, dv);
  // an end, where the two skins meet: there the skin looks along the sheet, the same from either side
  if (x0 == p.x || x1 == p.x) {
    int x = x0 == p.x ? x1 : x0;
    n = 2.0 * texelFetch(tPos, p, 0).xyz - texelFetch(tPos, ivec2(x, p.y), 0).xyz - texelFetch(tPos, ivec2(x, (g.y - p.y) % g.y), 0).xyz;
  }
  o = vec4(n / max(length(n), 1e-9), gl_FragCoord.x / uGrid.x);
}`;

/** How open each patch is: the light its own folds keep from it. Low resolution; the mesh reads it smoothed. */
export const OPEN_FRAGMENT = `${HEAD}
layout(location = 0) out vec4 o;
uniform sampler2D tPos; uniform sampler2D tNrm; uniform vec2 uGrid; uniform vec2 uSize; uniform float uClosed; uniform float uReach;
void main() {
  vec2 at = gl_FragCoord.xy / uSize;
  ivec2 c = ivec2(at * uGrid);
  vec3 p = texelFetch(tPos, c, 0).xyz;
  vec3 n = texelFetch(tNrm, c, 0).xyz;
  float dark = 0.0;
  for (int i = 0; i < 9; i++) for (int j = 0; j < 7; j++) {
    vec2 d = vec2((float(i) - 4.0) * 0.045, (float(j) + 0.5) / 7.0);
    vec2 q = vec2(at.x + d.x + 0.012 * fract(float(j) * 0.618), fract(at.y + d.y));
    if (uClosed > 0.5) q.x = fract(q.x); else if (q.x < 0.0 || q.x > 1.0) continue;
    vec3 k = texelFetch(tPos, ivec2(q * uGrid), 0).xyz - p;
    float r2 = dot(k, k);
    float r = sqrt(r2) + 1e-4;
    dark += max(dot(n, k / r) - 0.06, 0.0) * smoothstep(0.10, 0.35, r) / (0.35 + r2);
  }
  o = vec4(exp(-dark * uReach), 0.0, 0.0, 1.0);
}`;

/** The mesh: vertices are looked up, nothing is uploaded per frame. */
export const MESH_VERTEX = `${HEAD}
uniform sampler2D tPos; uniform sampler2D tNrm; uniform sampler2D tOpen;
uniform mat4 uVP; uniform ivec2 uGridI; uniform int uPartI;
centroid out vec3 vP; centroid out vec3 vN; centroid out vec2 vSA; centroid out float vOpen; centroid out vec2 vG;
void main() {
  ivec2 ij = ivec2(gl_VertexID / (uGridI.y + 1), gl_VertexID % (uGridI.y + 1));
  vG = vec2(ij);
  vec4 p = texelFetch(tPos, ij, 0);
  vP = p.xyz;
  vN = texelFetch(tNrm, ij, 0).xyz;
  vSA = vec2(float(ij.x % uPartI) / float(uPartI - 1) * 2.0 - 1.0 + 0.22 * float(ij.x / uPartI), p.w);
  vOpen = textureLod(tOpen, (vec2(ij) + 0.5) / vec2(uGridI), 0.0).r;
  gl_Position = uVP * vec4(p.xyz, 1.0);
}`;

/**
 * The skin's normal at a point between the vertices: a cubic through the table of normals (four reads). A mirror
 * shows every crease of a mesh; blended over triangles, a highlight along the rim breaks into beads.
 */
const SKIN = `
centroid in vec2 vG;
uniform sampler2D tNrm; uniform vec2 uGrid; uniform float uClosed; uniform float uPart;
vec3 table(vec2 p, vec2 ends) {
  if (uClosed > 0.5) p.x = mod(p.x, uGrid.x);
  else {
    float in1 = clamp(p.x, ends.x, ends.y);
    if (in1 != p.x) p = vec2(2.0 * in1 - p.x, uGrid.y - p.y); // over the end: on down the other skin
  }
  p.y = mod(p.y, uGrid.y);
  return textureLod(tNrm, (p + 0.5) / (uGrid + 1.0), 0.0).xyz;
}
vec3 skin() {
  float first = floor((vG.x + 0.01) / uPart) * uPart;
  vec2 ends = vec2(first, first + uPart - 1.0);
  vec2 f = fract(vG), i = vG - f, g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0, w3 = f * f * f / 6.0;
  vec2 w1 = 2.0 / 3.0 - f * f * (1.0 - 0.5 * f);
  vec2 a = w0 + w1, b = 1.0 - a;
  vec2 lo = i - 1.0 + w1 / a, hi = i + 1.0 + w3 / b;
  return normalize(a.y * (a.x * table(lo, ends) + b.x * table(vec2(hi.x, lo.y), ends)) + b.y * (a.x * table(vec2(lo.x, hi.y), ends) + b.x * table(hi, ends)));
}`;

/** The room: the lamps, the haze, the light that runs through the metal. */
const ROOM = `
const float TAU = 6.2831853;
uniform vec4 uLd[${LAMPS}];   // where it hangs, feather
uniform vec4 uLu[${LAMPS}];   // its long axis, half its length
uniform vec4 uLc[${LAMPS}];   // colour x power, half its height
uniform vec4 uLv[${LAMPS}];   // its short axis
uniform vec3 uCeil;
uniform vec3 uEye;
uniform float uPh; uniform float uE; uniform float uWave; uniform float uLit; uniform float uKick; uniform float uHit;
// one lamp seen in direction d by a surface of roughness r: one hard edge, one that falls away
float lamp(int i, vec3 d, float r) {
  float z = dot(d, uLd[i].xyz);
  if (z <= 0.0) return 0.0;
  vec2 p = vec2(dot(d, uLu[i].xyz), dot(d, uLv[i].xyz)) / max(z, 0.02);
  vec2 h = vec2(uLu[i].w, uLc[i].w);
  float w = 0.02 + r * 1.15;
  float x = 1.0 - smoothstep(h.x * 0.35, h.x + w * 2.0, abs(p.x));
  float y = smoothstep(-h.y - w, -h.y + w, p.y) * mix(1.0 - smoothstep(h.y - w, h.y + w, p.y), exp(-max(p.y + h.y, 0.0) / (h.y * 0.9)), uLd[i].w);
  return x * y * smoothstep(0.02, 0.3, z);
}
vec3 env(vec3 d, float r) {
  vec3 c = uCeil * (0.03 + pow(smoothstep(0.02, 1.0, d.y), 2.2));
  for (int i = 0; i < ${LAMPS}; i++) c += uLc[i].rgb * lamp(i, d, r);
  return c;
}
// what a dull surface, or the inside of the glass, soaks up from the same lamps
vec3 soak(vec3 n) {
  vec3 c = uCeil * (0.25 + 0.25 * n.y);
  for (int i = 0; i < ${LAMPS}; i++) { float k = max(dot(n, uLd[i].xyz) * 0.6 + 0.4, 0.0); c += uLc[i].rgb * (uLu[i].w * uLc[i].w) * k * k * 1.6; }
  return c;
}
// the skin of a liquid is never quite still; broad and slow, far too large to shimmer on a wall
uniform float uLiquid;
vec3 liquid(vec3 n, vec3 q) {
  float p = uPh * TAU;
  vec3 w = q * 1.15 + 0.55 * sin(q.yzx * 0.9 + vec3(p, 1.0 - p, 2.0));
  vec3 g = vec3(cos(w.x * 1.3 + w.y * 0.8 + p), cos(w.y * 1.7 - w.z * 0.6 - p), cos(w.z * 1.5 + w.x * 0.7 + p)) * 0.045
         + vec3(sin(w.y * 3.1 + 1.0 - p), sin(w.z * 2.7 + w.x), sin(w.x * 2.9 - 2.0 + p)) * 0.016;
  return normalize(n + uLiquid * (0.75 + 0.6 * uE + 0.4 * uKick) * (g - n * dot(g, n)));
}
// the room has walls: a broad face sees the lamps slide across it
vec3 room(vec3 p, vec3 d) { vec3 o = p * 0.055; float b = dot(o, d); float c = dot(o, o) - 1.0; return normalize(o + d * (-b + sqrt(max(b * b - c, 0.0)))); }
float wave(float s) { float x = fract(s * 0.5 - uWave) - 0.5; return exp(-x * x * 46.0); }
`;

const HAZE = `
uniform float uSurge; uniform vec3 uHaze; uniform vec3 uDeep; uniform float uAsp; uniform float uMirror;
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float drift(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
// thin smoke, seen only where a lamp crosses it: most of it in the seconds after a chorus opens, then the black is black again
vec3 haze(vec2 uv) {
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  vec2 q = (uv - vec2(0.24, 1.12)) * vec2(uAsp, 1.0);
  float a = atan(q.x, -q.y);
  float beam = exp(-pow((a - 0.66) / 0.34, 2.0)) * exp(-length(q) * 0.95);
  vec2 m = (uv - vec2(0.68, 0.62)) * vec2(1.5, 1.7);
  float back = exp(-dot(m, m) * 3.2);
  float air = 0.72 + 0.56 * drift(uv * vec2(uAsp, 1.0) * 2.1 + vec2(uPh * 1.7, -uPh * 0.6));
  return uDeep + uHaze * air * (beam * (0.30 + 0.34 * uE + 1.15 * uSurge) + back * (0.08 + 0.16 * uE * uE + 0.55 * uSurge)) * uLit;
}`;

/** The sheet's coating: 1 the metal, 0 clear glass. It thins out over a hand's width, there is no seam. */
const COAT = `
uniform vec2 uGlassAt; uniform float uCoat;
float coat(vec2 sa) {
  float r = uGlassAt.x < 0.02 ? 0.0 : smoothstep(0.86 - uGlassAt.x, 1.14 - uGlassAt.x, sa.y * (0.95 + 0.05 * sin(TAU * sa.x + 1.0)));
  float l = uGlassAt.y < 0.02 ? 0.0 : smoothstep(0.94 - uGlassAt.y, 1.06 - uGlassAt.y, -sa.y);
  return (1.0 - clamp(r + l, 0.0, 1.0)) * uCoat;
}`;

const METAL = `
uniform vec3 uF0; uniform vec3 uBody; uniform vec3 uSheen; uniform float uRough;
// the lit skin: v to the eye, open 0..1 how much of the room it sees, seen.a what it sees of itself
vec3 metal(vec3 P, vec3 n, vec3 v, float nv, float s, float open, float r, vec4 seen) {
  vec3 R = reflect(-v, n);
  vec3 F = uF0 + (1.0 - uF0) * pow(1.0 - nv, 5.0);
  float so = clamp(pow(nv + open, exp2(-16.0 * r - 1.0)) - 1.0 + open, 0.0, 1.0);
  vec3 L = mix(env(room(P, R), r) * so, seen.rgb * 0.92, seen.a);
  vec3 c = L * F;
  if (uBody.g + uSheen.g > 0.0) {
    vec3 lit = uCeil * 0.10;
    for (int i = 0; i < ${LAMPS}; i++) { float k = max(dot(n, uLd[i].xyz) * 0.88 + 0.12, 0.0); lit += uLc[i].rgb * min(uLu[i].w * uLc[i].w, 0.5) * k * k * 1.5; }
    c += (uBody + uSheen * pow(1.0 - nv, 3.0)) * lit * open * open;
  }
  // light that runs through the metal: what it reflects burns brighter there. (Nothing is laid over the whole skin with
  // it: on folds as large as these that brightens and darkens a quarter of the wall with every beat.)
  return c * (1.0 + (0.25 + 0.60 * uE) * wave(s));
}
float rough(float s) { return uRough * (1.0 + 0.35 * sin(TAU * s + 1.0)); }`;

/** Half size, first: normals and positions of the metal nearest to the eye. */
export const NEAR_FRAGMENT = `${HEAD}
centroid in vec3 vP; centroid in vec3 vN; centroid in vec2 vSA; centroid in float vOpen;
layout(location = 0) out vec4 oN; layout(location = 1) out vec4 oP;
const float TAU = 6.2831853;
${COAT}${SKIN}
// (positions keep, in w, how open the skin is and how much of it is metal)
void main() { float k = coat(vSA); if (k < 0.12) discard; oN = vec4(skin(), vSA.x); oP = vec4(vP, 1.0 + clamp(vOpen, 0.0, 0.999) + 2.0 * floor(k * 200.0)); }`;

export const LIT_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
uniform sampler2D tN; uniform sampler2D tP;
uniform sampler2D tRoom;
${ROOM}${METAL}
void main() {
  vec4 P = texture(tP, uv);
  if (P.w < 0.5) { o = vec4(texture(tRoom, uv).rgb, 60.0); return; }
  vec4 N = texture(tN, uv);
  vec3 v = normalize(uEye - P.xyz);
  vec3 n = normalize(N.xyz); if (dot(n, v) < 0.0) n = -n;
  n = liquid(n, P.xyz);
  o = vec4(metal(P.xyz, n, v, max(dot(n, v), 0.0), N.w, mod(P.w - 1.0, 2.0), rough(N.w) + 0.05, vec4(0.0)), distance(P.xyz, uEye));
}`;

/** The far piece, small: a shape in the smoke with a little light on it. a = where it is. */
export const FAR_FRAGMENT = `${HEAD}
centroid in vec3 vP; centroid in vec3 vN; centroid in vec2 vSA; centroid in float vOpen; layout(location = 0) out vec4 o;
${ROOM}
void main() {
  vec3 v = normalize(uEye - vP); vec3 n = normalize(vN); if (dot(n, v) < 0.0) n = -n;
  vec3 c = env(reflect(-v, n), 0.55) * 0.5 + soak(n) * 0.14;
  // out of focus and small: its rim melts away, a hard one breaks into steps
  o = vec4(c * (0.55 + 0.9 * uE * wave(vSA.x)) * (1.0 - smoothstep(0.72, 1.0, abs(vSA.y))), 1.0);
}`;

/** What the metal sees of itself: the reflected ray, walked over the picture. rgb the light, a how sure. */
export const SEEN_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
uniform sampler2D tN; uniform sampler2D tP; uniform sampler2D tC; uniform mat4 uVP; uniform int uSteps;
${ROOM}
vec2 at(vec3 q, out float w) { vec4 c = uVP * vec4(q, 1.0); w = c.w; return c.xy / max(c.w, 0.05) * 0.5 + 0.5; }
void main() {
  o = vec4(0.0);
  vec4 P = texture(tP, uv);
  if (P.w < 0.5) return;
  vec4 N = texture(tN, uv);
  vec3 v = normalize(uEye - P.xyz);
  vec3 n = normalize(N.xyz); if (dot(n, v) < 0.0) n = -n;
  n = liquid(n, P.xyz);
  vec3 R = reflect(-v, n);
  vec3 from = P.xyz + n * 0.03;
  float grow = 1.0 + 2.4 / float(uSteps);
  float st = 2.2 / float(uSteps) + 0.03;
  float t = 0.09;
  float was = 1e3; // how far in front of the picture the ray was a step ago (1e3: there was nothing there)
  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    float cw; vec3 q = from + R * t; vec2 w = at(q, cw);
    if (cw < 0.1 || w.x < 0.0 || w.y < 0.0 || w.x > 1.0 || w.y > 1.0) break;
    vec4 H = texture(tP, w);
    float gap = H.w > 0.5 ? distance(H.xyz, uEye) - distance(q, uEye) : 1e3;
    // it went through somewhere in this step, or ran out over the border just before it would have
    if (was > 0.0 && (gap < 0.0 || (gap > 999.0 && was < 1.5 * st))) {
      float lo = t - st / grow, hi = t, near = abs(gap), hit = t;
      for (int j = 0; j < 7; j++) {
        float m = 0.5 * (lo + hi); vec3 mq = from + R * m; vec2 mw = at(mq, cw); vec4 M = texture(tP, mw);
        float g = M.w > 0.5 ? distance(M.xyz, uEye) - distance(mq, uEye) : -1e3;
        if (abs(g) < near) { near = abs(g); hit = m; w = mw; H = M; }
        if (g < 0.0) hi = m; else lo = m;
      }
      if (near < 0.08 + 0.05 * hit) {
        vec3 hn = normalize(texture(tN, w).xyz);
        vec2 ed = smoothstep(vec2(0.0), vec2(0.08), w) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - w);
        // where the metal it met thins out into glass, so does its reflection: there is no line where it ends
        float solid = floor((H.w - 1.0) * 0.5) / 200.0;
        float sure = ed.x * ed.y * (1.0 - smoothstep(2.0, 5.0, hit)) * smoothstep(0.08, 0.55, hit) * smoothstep(0.02, 0.30, abs(dot(R, hn))) * smoothstep(0.2, 0.95, solid);
        o = vec4(textureLod(tC, w, 0.0).rgb, sure);
        return;
      }
    }
    was = gap;
    t += st; st *= grow;
  }
}`;

/** The walk is one ray a pixel: neighbours on the same skin settle it, and what only a few of them saw fades out (no pinholes, no beads along an edge). */
export const SETTLE_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
uniform sampler2D tSrc; uniform sampler2D tN; uniform sampler2D tP; uniform vec2 uPx;
void main() {
  vec4 P = texture(tP, uv);
  if (P.w < 0.5) { o = vec4(0.0); return; }
  vec3 n = texture(tN, uv).xyz;
  vec4 c = texture(tSrc, uv);
  vec4 sum = vec4(c.rgb * c.a, c.a); float w = 1.0;
  for (int i = 0; i < 12; i++) {
    float an = float(i) * 2.399963 + 0.4;
    float r = i < 5 ? 1.5 : 3.3;
    vec2 q = uv + vec2(cos(an), sin(an)) * r * uPx;
    vec4 Q = texture(tP, q);
    if (Q.w < 0.5) continue;
    float k = (i < 5 ? 0.8 : 0.42) * smoothstep(0.86, 0.99, dot(n, texture(tN, q).xyz)) * step(distance(Q.xyz, P.xyz), 0.4);
    vec4 t = texture(tSrc, q);
    sum += vec4(t.rgb * t.a, t.a) * k; w += k;
  }
  float a = sum.a / w;
  o = vec4(sum.rgb / max(sum.a, 1e-4), a * smoothstep(0.12, 0.70, a));
}`;

/** How squarely the skin faces the eye, but never more edge-on than this pixel can show: a rim thinner than a pixel must not flare. */
const FACING = `
float facing(vec3 n, vec3 v) { float k = max(dot(n, v), 0.0); return clamp(max(k, 1.5 * fwidth(k)), 0.0, 1.0); }
// 0..1: here the round edge (the last twentieth of the sheet, a quarter turn) is only a pixel or two wide. It
// then shows a blur of the whole room, held back: a hair of light that glitters is worse than none
float thread(float a) { float f = fwidth(a); return clamp(f * 16.0, 0.0, 1.0) * smoothstep(0.95 - 2.5 * f, 0.965, abs(a)); }
// the same where the skin turns away from the eye: a lamp behind it lights the last pixel in dots
float horizon(vec3 n, vec3 v) { float k = max(dot(n, v), 0.0); return mix(0.22, 1.0, smoothstep(0.5, 3.0, k / max(fwidth(k), 1e-4))); }`;

const GLASS = `
uniform vec3 uSmoke; uniform vec3 uGlow; uniform vec3 uEdge;
float schlick(float nv) { return min(0.045 + 0.955 * pow(1.0 - nv, 5.0), 0.5); }
// light caught inside: strongest where the lamp enters the edge and where one looks along the sheet
vec3 inside(vec3 n, vec3 v, float nv, vec2 sa, float open) {
  float rim = pow(1.0 - nv, 2.6);
  // the rim gathers light and lets it go inward, quickly
  float from = 1.0 - abs(sa.y);
  float edge = exp(-from * 34.0) + 0.16 * exp(-from * 7.0);
  vec3 lens = env(normalize(-n - 0.45 * v), 0.30);
  vec3 through = soak(-n) * 0.38;
  // it is not an outline: the light comes and goes along the edge
  float some = 0.22 + 0.78 * smoothstep(-0.35, 0.95, sin(TAU * (sa.x + uPh) + 2.0) * 0.7 + sin(TAU * (2.0 * sa.x - uPh)) * 0.4);
  vec3 c = uGlow * (through * (0.02 + 0.05 * rim + 0.26 * edge * some) + lens * (0.03 + 0.52 * edge * some)) * (0.4 + 0.6 * open);
  c += uEdge * wave(sa.x) * (0.010 + 0.22 * uE + 0.12 * uHit) * (0.03 + 0.70 * edge + 0.08 * rim);
  return c;
}`;

/** Half size, last: the far side of the glass (its own light, and how much it hides). */
export const BEHIND_FRAGMENT = `${HEAD}
centroid in vec3 vP; centroid in vec3 vN; centroid in vec2 vSA; centroid in float vOpen; layout(location = 0) out vec4 o;
${ROOM}${COAT}${GLASS}${FACING}${SKIN}
void main() {
  // under the coating the front of the sheet hides it (NEAR_FRAGMENT's 0.12): gone before that line, or the line shows as steps
  float k = coat(vSA); if (k > 0.11) discard;
  vec3 v = normalize(uEye - vP); vec3 n = skin(); if (dot(n, v) < 0.0) n = -n;
  // where it turns over, the last triangles face either way: gone before that line too, or it shows as teeth
  float turn = smoothstep(0.04, 0.34, dot(n, v));
  n = liquid(n, vP * 1.4);
  float nv = facing(n, v);
  vec3 T = exp(-uSmoke * 0.10 / max(nv, 0.14));
  // its round edge is a thread of light the front already draws; bent through the glass it would break into beads
  float spec = schlick(nv) * vOpen * smoothstep(0.02, 0.14, 1.0 - abs(vSA.y));
  // half the size and seen through glass: a highlight here is never a thread either
  vec3 dx = dFdx(n), dy = dFdy(n);
  float r = sqrt(0.025 + min(0.25, 0.9 * (dot(dx, dx) + dot(dy, dy))));
  vec3 c = env(room(vP, reflect(-v, n)), r) * spec + inside(n, v, nv, vSA, vOpen) * 0.6;
  o = vec4(c, 1.0 - dot(T, vec3(0.3333))) * (1.0 - smoothstep(0.0, 0.11, k)) * turn;
}`;

/** The multisampled buffer holds light squeezed into 0..1, so an edge between white and black resolves evenly. */
const PACK = `
vec3 pack(vec3 c) { c = max(c, 0.0); return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 unpack(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.012); }`;

/** The room with the far piece in it, a quarter of the size: smooth enough to be read back enlarged. */
export const ROOM_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
const float TAU = 6.2831853;
uniform float uPh; uniform float uE; uniform float uLit; uniform float uFar; uniform sampler2D tFar;
${HAZE}
void main() {
  vec3 c = haze(uv);
  if (uFar > 0.005) { vec4 f = texture(tFar, uv); c += (f.rgb * uHaze * 5.0 + uHaze * f.a * 0.22 * uLit) * uFar; }
  o = vec4(c, 1.0);
}`;
export const LAY_ROOM_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o; uniform sampler2D tRoom;
${PACK}
void main() { o = vec4(pack(texture(tRoom, uv).rgb), 1.0); }`;

const VARIANCE = `
  vec3 dx = dFdx(n), dy = dFdy(n);
  // where the skin turns fast inside one pixel it is rougher: a highlight never gets thinner than the wall can show
  float r = clamp(sqrt(r0 * r0 + min(0.18, 0.6 * (dot(dx, dx) + dot(dy, dy)))), 0.04, 0.7);
  r = mix(r, 0.75, thread(vSA.y));`;

export const METAL_FRAGMENT = `${HEAD}
centroid in vec3 vP; centroid in vec3 vN; centroid in vec2 vSA; centroid in float vOpen; layout(location = 0) out vec4 o;
uniform sampler2D tSeen; uniform sampler2D tRoom; uniform vec2 uInv;
${ROOM}${COAT}${METAL}${PACK}${FACING}${SKIN}
void main() {
  if (coat(vSA) < 0.995) discard;
  vec2 uv = gl_FragCoord.xy * uInv;
  vec3 v = normalize(uEye - vP); vec3 n = skin(); if (dot(n, v) < 0.0) n = -n;
  n = liquid(n, vP);
  float r0 = rough(vSA.x);${VARIANCE}
  vec3 c = metal(vP, n, v, facing(n, v), vSA.x, vOpen * horizon(n, v), r, texture(tSeen, uv));
  // distance is haze
  float deep = clamp((length(uEye - vP) - 10.5) / 24.0, 0.0, 1.0);
  c = mix(c, texture(tRoom, uv).rgb * 1.4, smoothstep(0.0, 0.8, deep) * 0.9);
  o = vec4(pack(c), 1.0);
}`;

export const GLASS_FRAGMENT = `${HEAD}
centroid in vec3 vP; centroid in vec3 vN; centroid in vec2 vSA; centroid in float vOpen; layout(location = 0) out vec4 o;
uniform sampler2D tSeen; uniform sampler2D tBack; uniform sampler2D tFar; uniform sampler2D tC; uniform sampler2D tRoom; uniform vec2 uInv; uniform mat4 uView; uniform float uAsp; uniform float uMirror;
${ROOM}${COAT}${METAL}${GLASS}${PACK}${FACING}${SKIN}
void main() {
  float k = coat(vSA); if (k >= 0.995) discard;
  vec2 uv = gl_FragCoord.xy * uInv;
  vec3 v = normalize(uEye - vP); vec3 n = skin(); if (dot(n, v) < 0.0) n = -n;
  vec3 g = liquid(n, vP * 1.4);
  n = liquid(n, vP);
  float nv = facing(g, v);
  // it bends what is behind it, but never shows what stands in front of it
  vec3 nV = mat3(uView) * g; if (uMirror > 0.5) nV.x = -nV.x;
  vec2 w = uv - nV.xy * vec2(1.0 / uAsp, 1.0) * 0.062 * (1.0 - 0.6 * k);
  w = clamp(w, 0.002, 0.998);
  w = mix(w, uv, smoothstep(0.05, 0.9, distance(vP, uEye) - textureLod(tC, w, 0.0).a));
  vec3 behind = unpack(texture(tBack, w).rgb);
  vec4 far = texture(tFar, w);
  behind = behind * (1.0 - far.a) + far.rgb;
  vec3 T = exp(-uSmoke * 0.16 / max(nv, 0.13));
  float hair = thread(vSA.y);
  float open = vOpen * horizon(g, v);
  vec3 c = behind * T + env(room(vP, reflect(-v, g)), mix(0.075, 0.75, hair)) * schlick(nv) * open * (1.0 - 0.7 * hair) + inside(g, v, nv, vSA, vOpen);
  if (k > 0.004) {
    float r0 = rough(vSA.x);${VARIANCE}
    vec4 seen = texture(tSeen, uv); seen.a *= smoothstep(0.12, 0.5, k);
    c = mix(c, metal(vP, n, v, facing(n, v), vSA.x, open, r, seen), k);
  }
  float deep = clamp((length(uEye - vP) - 10.5) / 24.0, 0.0, 1.0);
  c = mix(c, texture(tRoom, uv).rgb * 1.4, smoothstep(0.0, 0.8, deep) * 0.9);
  o = vec4(pack(c), 1.0);
}`;

export const DOWN_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
uniform sampler2D tSrc; uniform vec2 uPx; uniform float uFrom;
${PACK}
void main() {
  vec3 c = vec3(0.0); float w = 0.0;
  for (int x = -1; x <= 2; x++) for (int y = -1; y <= 2; y++) {
    vec3 s = texture(tSrc, uv + (vec2(x, y) - 0.5) * uPx).rgb;
    if (uFrom > 0.0) s = unpack(s);
    float k = 1.0 / (1.0 + max(s.r, max(s.g, s.b)) * 0.35);
    c += s * k; w += k;
  }
  c /= w;
  float l = max(c.r, max(c.g, c.b));
  o = vec4(uFrom > 0.0 ? c * smoothstep(uFrom * 0.5, uFrom * 2.5, l) : c, 1.0);
}`;

/** A wide, even blur in nine reads: each off-centre one falls between two texels. */
export const BLUR_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o; uniform sampler2D tSrc; uniform vec2 uDir;
void main() {
  vec4 c = texture(tSrc, uv) * 0.1370;
  c += (texture(tSrc, uv + uDir * 1.4745) + texture(tSrc, uv - uDir * 1.4745)) * 0.2392;
  c += (texture(tSrc, uv + uDir * 3.4406) + texture(tSrc, uv - uDir * 3.4406)) * 0.1366;
  c += (texture(tSrc, uv + uDir * 5.4070) + texture(tSrc, uv - uDir * 5.4070)) * 0.0463;
  c += (texture(tSrc, uv + uDir * 7.3737) + texture(tSrc, uv - uDir * 7.3737)) * 0.0094;
  o = c;
}`;

export const FINISH_FRAGMENT = `${HEAD}
in vec2 uv; layout(location = 0) out vec4 o;
uniform sampler2D tSrc; uniform sampler2D tNear; uniform sampler2D tWide; uniform vec3 uShade; uniform float uMaster; uniform vec4 uTypeBox; uniform float uTypeAmt; uniform vec4 uTypeWas; uniform vec2 uTypeMove; uniform float uSpread;
uniform vec2 uPx;
${PACK}${wordsMaskGlsl("uPx.y / uPx.x")}
// a highlight a pixel wide is broken into dots along its way: read along the edge, not across it (FXAA, on the squeezed light)
vec3 along(vec2 at) {
  const vec3 L = vec3(0.299, 0.587, 0.114);
  float nw = dot(texture(tSrc, at + vec2(-0.75, 0.75) * uPx).rgb, L), ne = dot(texture(tSrc, at + vec2(0.75, 0.75) * uPx).rgb, L);
  float sw = dot(texture(tSrc, at + vec2(-0.75, -0.75) * uPx).rgb, L), se = dot(texture(tSrc, at + vec2(0.75, -0.75) * uPx).rgb, L);
  vec3 c = texture(tSrc, at).rgb;
  float m = dot(c, L);
  float lo = min(m, min(min(nw, ne), min(sw, se))), hi = max(m, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.012, hi * 0.08)) return c;
  vec2 d = vec2((sw + se) - (nw + ne), (nw + sw) - (ne + se));
  d = clamp(d / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * 0.03, 0.004)), -6.0, 6.0) * uPx;
  vec3 a = 0.5 * (texture(tSrc, at - d / 6.0).rgb + texture(tSrc, at + d / 6.0).rgb);
  vec3 b = 0.5 * a + 0.25 * (texture(tSrc, at - d * 0.5).rgb + texture(tSrc, at + d * 0.5).rgb);
  float l = dot(b, L);
  return l < lo || l > hi ? a : b;
}
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// straight in the darks, a long shoulder: silver stays silver and never clips
vec3 tone(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  float s = m < 0.32 ? m : 0.32 + 0.60 * (1.0 - exp(-(m - 0.32) / 0.95));
  return mix(c * s / max(m, 1e-5), vec3(s), smoothstep(1.2, 9.0, m) * 0.75);
}
void main() {
  vec3 c = unpack(along(uv));
  c += (texture(tNear, uv).rgb * 0.055 + texture(tWide, uv).rgb * 0.095) * uSpread;
  c *= 1.0 - 0.30 * smoothstep(0.45, 1.05, length((uv - 0.5) * vec2(1.12, 1.0)) * 1.25);
  // the words stand on quiet ground
  c *= 1.0 - 0.72 * wordsMask(uv, 0.02);
  c = pow(max(tone(c * uMaster), 0.0), vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, c * uShade, 0.65 * (1.0 - smoothstep(0.35, 0.9, l)));
  o = vec4(clamp(c + (h(gl_FragCoord.xy) + h(gl_FragCoord.xy + 17.0) - 1.0) / 255.0, 0.0, 1.0), 1.0);
}`;
