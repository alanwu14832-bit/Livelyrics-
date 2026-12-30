// 立體主角 (round 47): the light on a model made in Blender. What each vertex knows of light from every
// direction (file.ts) is asked, once per part and frame, for the three broad lamps — the key, the rim,
// the air — so soft shadows, light thrown from one petal to the next and light through paper are right
// wherever the lamps stand. Over that, per pixel: the key lamp's crisp shadow, the surface's own relief
// (a height map), a room of soft boxes mirrored in whatever is polished, lacquer, velvet, glass.
// WebGL2 only; the models built from parts (shader.ts) are drawn elsewhere. The same exposure, the same
// limits on what a hit may add, the same cut of a poster's company: one look, two makers.

import { EDGE_GLSL, NOISE_GLSL } from "../../poster/edge";
import { LIGHT_GLSL, MAX_MATERIALS, PACK_GLSL } from "../shader";

/** A vertex's fields, by location: the name, how many, their type (WebGL2 constants), normalised, the first pose's offset and the second's. */
export const BAKED_ATTRIBUTES = [
  ["aP", 4, 0x1403, false, 0],
  ["aN", 2, 0x1402, false, 8],
  ["aU", 2, 0x1403, false, 12],
  ["aM", 4, 0x1401, false, 16],
  ["aA", 4, 0x1400, true, 20],
  ["aB", 4, 0x1400, true, 24],
  ["aP2", 4, 0x1403, false, 28],
  ["aN2", 2, 0x1402, false, 36],
  ["aL2", 2, 0x1401, false, 40],
  ["aA2", 4, 0x1400, true, 44],
  ["aB2", 4, 0x1400, true, 48],
] as const;
/** Where the second pose's fields are read from in a file that has one pose: the first's again. */
export const ONE_POSE_OFFSET: Record<string, number> = { aP2: 0, aN2: 8, aL2: 18, aA2: 20, aB2: 24 };

const VS = "#version 300 es\n";
const FS = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2DArray;\nout vec4 fragOut;\n#define FRAG fragOut\n#define TEX texture\n#define VARY in\n";

const PLACE = `
in vec4 aP;
in vec4 aP2;
uniform mat4 uNode;
uniform vec4 uFrom;   // where the stored whole numbers start, and their step
uniform float uMorph; // 0 its closed shape, 1 its open one
vec3 placeOf() { return uFrom.xyz + uFrom.w * mix(aP.xyz, aP2.xyz, uMorph); }
`;

export const bakedDepthShader = {
  vs: `${VS}${PLACE}
uniform mat4 uLight;
out float vZ;
void main() {
  gl_Position = uLight * uNode * vec4(placeOf(), 1.0);
  vZ = gl_Position.z * 0.5 + 0.5;
}`,
  fs: `${FS}${PACK_GLSL}
in float vZ;
void main() { FRAG = packDepth(clamp(vZ, 0.0, 0.99999)); }`,
};
export const BAKED_DEPTH_UNIFORMS = ["uLight", "uNode", "uFrom", "uMorph"] as const;

export const bakedShader = {
  vs: `${VS}${PLACE}
in vec2 aN;
in vec2 aU;
in vec4 aM;
in vec4 aA;
in vec4 aB;
in vec2 aN2;
in vec2 aL2;
in vec4 aA2;
in vec4 aB2;
uniform mat4 uView;
uniform float uUv;
uniform float uWay;    // 0 the light worked out for the closed model, 1 for the open one
uniform vec3 uL[9];    // the key lamp, the rim lamp and the air (x, y, z) in the part's own frame, as harmonics
uniform vec2 uLampMost;
uniform float uMirror;
uniform float uRipple;
out vec3 vP;
out vec3 vN;
out vec3 vU;           // the pattern's place; z: the gradient toward its tip
out vec4 vLit;         // how much of the key, the rim, the air reaches it; w: how open it stands
out vec3 vBent;        // which way it is open
out vec2 vOwn;
flat out int vMat;
vec3 unfold(vec2 e) {
  e /= 2047.0;
  vec3 v = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  float t = max(-v.z, 0.0);
  v.xy += vec2(v.x >= 0.0 ? -t : t, v.y >= 0.0 ? -t : t);
  return normalize(v);
}
void main() {
  vec4 w = uNode * vec4(placeOf(), 1.0);
  mat3 turn = mat3(uNode);
  vP = w.xyz;
  vN = turn * mix(unfold(aN), unfold(aN2), uMorph);
  vU = vec3(aU * uUv, aM.y / 255.0);
  vMat = int(aM.x + 0.5);
  vec2 q = vec2(aP.w, aP2.w) / 4095.0;
  q = q * q * 1.25;
  vec4 a1 = aA * 2.3, b1 = aB * 2.3, a2 = aA2 * 2.3, b2 = aB2 * 2.3;
  vec3 l1 = uL[0] + a1.x * uL[1] + a1.y * uL[2] + a1.z * uL[3] + a1.w * uL[4] + b1.x * uL[5] + b1.y * uL[6] + b1.z * uL[7] + b1.w * uL[8];
  vec3 l2 = uL[0] + a2.x * uL[1] + a2.y * uL[2] + a2.z * uL[3] + a2.w * uL[4] + b2.x * uL[5] + b2.y * uL[6] + b2.z * uL[7] + b2.w * uL[8];
  vLit = vec4(max(mix(l1 * q.x, l2 * q.y, uWay), 0.0), mix(q.x, q.y, uWay));
  vBent = turn * mix(a1.xyz * q.x, a2.xyz * q.y, uWay);
  vec2 o1 = aM.zw / 255.0, o2 = aL2 / 255.0;
  vOwn = mix(o1 * o1, o2 * o2, uWay) * uLampMost;
  if (uMirror > 0.5) {
    // the reflection: the model upside down under its floor; water shakes it sideways
    w.x += sin(w.y * 17.0 + uRipple * 1.3) * 0.018 * uRipple / max(abs(uRipple), 0.001) * min(w.y * 2.0, 1.0) * step(0.001, abs(uRipple));
    w.y = -w.y;
  }
  gl_Position = uView * w;
}`,
  fs: `${FS}${LIGHT_GLSL}
uniform sampler2DArray uSkins;
uniform vec4 uBase[${MAX_MATERIALS}];  // colour
uniform vec4 uTip[${MAX_MATERIALS}];
uniform vec4 uFeel[${MAX_MATERIALS}];  // roughness, glow, kind, how metallic
uniform vec4 uSkinA[${MAX_MATERIALS}]; // its height map (below 0: none), repeats a unit across and along, how deep it is
uniform vec4 uSkinB[${MAX_MATERIALS}]; // how it darkens its hollows, dulls them; lacquer; velvet
uniform vec4 uSkinC[${MAX_MATERIALS}]; // light through it; how its colour deepens in creases (light itself: how hot its core is); highlights drawn out; how it gleams
uniform float uMirror;
uniform float uFade;
uniform float uPrint; // 0, or 1 + how far the eye is from the middle of the model
uniform vec3 uBoxDir; // print: where the key's soft box hangs in what lacquer, glaze and polish mirror
uniform vec2 uLevels; // the model's exposure for print (print.ts): how much more light it gets, how far that is drawn apart
// 音樂祭看板: what only accompanies the model ends where the paper under the picture does (poster/edge.ts)
uniform float uAside; // this part does: 1 + which print of the sheet it is
uniform vec4 uHalf;   // the wall (px), the words' side of it, where its halves meet
uniform vec4 uEdge;   // the paper's edge: its normal, its distance, how it is torn (below 0: cut straight)
${NOISE_GLSL}${EDGE_GLSL}
in vec3 vP;
in vec3 vN;
in vec3 vU;
in vec4 vLit;
in vec3 vBent;
in vec2 vOwn;
flat in int vMat;

// a lamp with a face (its middle c, its long side x, half its width and height at one unit's distance),
// as a surface this rough mirrors it: its edges blur, and what they lose is spread, not lost
float faceOf(vec3 d, vec3 c, vec3 x, vec2 most, float r) {
  float z = dot(d, c);
  if (z < 0.03) return 0.0;
  vec2 q = abs(vec2(dot(d, x), dot(d, cross(c, x))) / z);
  float w = 0.02 + r * 1.1;
  vec2 e = 1.0 - smoothstep(max(most - w, vec2(0.0)), most + w, q);
  vec2 k = most / (most + 0.5 * max(w - most * 0.5, vec2(0.0)));
  return e.x * e.y * k.x * k.y;
}
// the room a polished surface mirrors, as one shoots chrome: a very large soft box on the key's side and the
// glow around it, two standing strips behind, a long bar overhead, a wall that is lightest at the horizon, the
// lit floor. (A bulge mirrors twice the angle it turns by: a box one would call large is a thin line on it.)
// lit: how much of the key box reaches here; glare: how much brighter the lamps are than what they light (only
// glass, which gives back a twenty-fifth of what it mirrors, is told)
vec3 boxDir; // where the soft box of the key lamp hangs (main)
vec3 roomOf(vec3 d, float r, float lit, float glare, out vec3 struck) {
  const vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 kc = normalize(boxDir + vec3(0.0, 0.1, 0.0));
  vec3 kx = normalize(cross(up, kc));
  float ky = dot(d, kc);
  // (a bulb of glass shows a window, not a wall of light)
  float kf = faceOf(d, kc, kx, glare > 1.5 ? vec2(0.46, 0.66) : vec2(1.0, 0.8), r);
  // (a soft box is brighter in its middle)
  kf *= 0.6 + 0.55 * smoothstep(0.62, 1.0, ky);
  float glow = pow(0.5 + 0.5 * ky, mix(7.0, 3.0, r));
  vec3 rc = normalize(vec3(uRimDir.x, 0.12, uRimDir.z));
  float rf = faceOf(d, rc, normalize(cross(up, rc)), vec2(0.26, 1.2), r);
  vec3 sc = normalize(normalize(vec3(boxDir.x, 0.0, boxDir.z)) + 0.42 * normalize(vec3(uRimDir.x, 0.0, uRimDir.z)) + vec3(0.0, 0.1, 0.0));
  float sf = faceOf(d, sc, normalize(cross(up, sc)), vec2(0.1, 1.0), r);
  float bf = faceOf(d, up, normalize(vec3(boxDir.z, 0.0, -boxDir.x)), vec2(0.24, 1.5), r);
  float air = smoothstep(-0.35 - 0.4 * r, 1.0, d.y);
  float far = exp(-abs(d.y + 0.04) * mix(7.5, 2.2, r));
  float low = smoothstep(-0.12, -0.85, d.y);
  vec3 key = uKeyCol * (((kf * 1.5 + bf * 0.5) * glare + glow * 0.14) * lit + low * 0.14);
  vec3 rim = uRimCol * (rf * 1.5 + sf * 0.4) * glare;
  struck = key * uStruck.x + rim * uStruck.y;
  return key + rim + uFillCol * (0.8 * air + 0.75 * far) + uBgLin * 0.35;
}
void main() {
  if (uAside > 0.5) {
    vec2 q = halvesOf((gl_FragCoord.xy - 0.5 * uHalf.xy) / uHalf.y, uHalf.xy, uHalf.z, uHalf.w);
    if ((uEdge.w < 0.0 ? dot(q, uEdge.xy) - uEdge.z : tear(q, uEdge.xy, uEdge.z, uEdge.w, uAside - 1.0)) > 0.0) discard;
  }
  vec4 feel = uFeel[vMat];
  vec4 sa = uSkinA[vMat];
  vec4 sb = uSkinB[vMat];
  vec4 sc = uSkinC[vMat];
  float rough = feel.x;
  // (the lamp for print stands by the eye: a flat lacquered board would mirror nothing else, and be white all over)
  boxDir = uPrint > 0.5 && feel.w < 0.5 ? uBoxDir : uKeyDir;
  float kind = feel.z;
  float metal = feel.w;
  float thru = sc.x;
  float ao = clamp(vLit.w, 0.0, 1.0);
  vec3 v = normalize(uEye - vP);
  vec3 ng = normalize(vN);
  // (glass has a far wall, seen from inside: there it curves the other way)
  bool glass = kind > 3.5 && kind < 4.5;
  bool far = glass && dot(ng, v) < 0.0;
  if (far) ng = -ng;
  // the relief of its surface: the height map's slope on screen (Mikkelsen's bump, no tangents needed)
  vec2 u = vU.xy * sa.yz;
  vec2 ux = dFdx(u), uy = dFdy(u);
  vec3 px = dFdx(vP), py = dFdy(vP);
  vec3 n = ng;
  float h = 0.6;
  if (sa.x > -0.5) {
    h = textureGrad(uSkins, vec3(u, sa.x), ux, uy).r;
    if (uMirror < 0.5 && sa.w > 0.0) {
      float hx = textureGrad(uSkins, vec3(u + ux, sa.x), ux, uy).r - h;
      float hy = textureGrad(uSkins, vec3(u + uy, sa.x), ux, uy).r - h;
      vec3 r1 = cross(py, ng), r2 = cross(ng, px);
      float det = dot(px, r1);
      // (three steps of ink cannot tell a vein from a fold: print keeps little of it)
      n = normalize(abs(det) * ng - sa.w * (uPrint > 0.5 ? 0.3 : 1.0) * (det < 0.0 ? -1.0 : 1.0) * (hx * r1 + hy * r2) + ng * 1e-12);
    }
  }
  // (a smooth outline leans a little past the eye: brought back to its edge)
  float back = dot(n, v);
  if (back < 0.03) n = normalize(n + v * (0.03 - back));
  float nv = clamp(dot(n, v), 0.0, 1.0);

  if (glass) {
    // blown glass: clear where one looks straight through it, thick and lit from behind where it turns away.
    // What it mirrors is light laid over the picture, never a veil in front of it
    vec3 d = reflect(-v, n);
    float edge = pow(1.0 - nv, 2.6);
    if (uPrint > 0.5) {
      // a printmaker's glass is the sheet itself: a line where it ends, and along it, on the lamp's side, a streak
      // cut out as paper
      vec3 side = normalize(n - v * dot(n, v) + vec3(0.0, 1e-5, 0.0));
      vec3 lamp = normalize(uKeyDir - v * dot(uKeyDir, v) + vec3(0.0, 1e-5, 0.0));
      float line = smoothstep(0.44, 0.34, nv);
      float streak = far ? 0.0 : smoothstep(0.54, 0.6, nv) * smoothstep(0.8, 0.74, nv) * smoothstep(0.55, 0.68, dot(side, lamp));
      float c = max(line, streak);
      if (c < 0.01) discard;
      float deep = clamp(0.5 + (length(uEye - vP) - uPrint + 1.0) / (uSize * 1.7), 0.0, 1.0);
      FRAG = vec4(vec3(streak / c, 0.2 + 0.8 * streak / c, deep) * c, c);
      return;
    }
    vec3 hot;
    vec3 seenIn = roomOf(d, 0.05, 1.0, 6.0, hot);
    float f = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * (far ? 0.5 : 1.0);
    vec3 light = seenIn * f;
    light += held(hot * f, light);
    vec3 body = uBase[vMat].rgb * (uFillCol * 0.5 + uRimCol * edge * 0.7 * (1.0 + uStruck.y) + uKeyCol * edge * 0.3);
    float cover = clamp(0.025 + 0.5 * edge + 0.5 * f, 0.0, 0.9);
    const vec3 under = vec3(0.05);
    FRAG = vec4(show(body) * cover + show(under + light) - show(under), cover) * uAmt;
    return;
  }

  vec3 base = mix(uBase[vMat].rgb, uTip[vMat].rgb, vU.z);
  base *= 1.0 - sb.x * (uPrint > 0.5 ? 0.3 : 1.0) * (1.0 - h);
  rough = clamp(rough + sb.y * (0.6 - h), 0.05, 1.0);
  // light that only comes from its neighbours has taken their colour: creases are deeper, not greyer
  float most = max(base.r, max(base.g, base.b));
  bool burns = kind > 7.5;
  if (!burns) base *= pow(max(base / max(most, 1e-4), vec3(0.02)), vec3(sc.y * (1.0 - ao) * 1.6));

  // ---- the broad light
  // (grain hides the steps of a soft shadow; print would make crumbs of it)
  float turn = uPrint > 0.5 ? 0.0 : fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float nk = dot(n, uKeyDir);
  float gk = dot(ng, uKeyDir);
  // (what lights the back of a sheet is looked up on its lit side)
  vec3 at = vP + (ng * 0.012 + (thru > 0.0 && gk < 0.0 ? uKeyDir * 0.03 : vec3(0.0))) * uSize;
  float sh = uMirror > 0.5 ? 0.8 : shadowOf(uKeyMap, uKeyLight * vec4(at, 1.0), 0.016, 0.0022, turn);
  float crisp = (nk > 0.0 ? (1.0 - thru) * nk : -thru * nk) * sh;
  float slope = 0.35 + 0.65 * ao;
  float keyed = max(mix(vLit.x + (nk - gk) * slope * mix(0.4, 1.0, sh) * (1.0 - thru), crisp, thru > 0.0 ? 0.36 : 0.52), 0.0);
  float rimmed = max(vLit.y + (dot(n, uRimDir) - dot(ng, uRimDir)) * slope * 0.8, 0.0);
  float aired = max(vLit.z + (n.y - ng.y) * 0.3 * slope, 0.0);

  // ---- what it mirrors
  vec3 bent = vBent / max(length(vBent), 1e-4);
  vec3 nr = n;
  if (abs(sc.z) > 0.0) {
    // a pattern of fine lines draws a highlight out across them
    vec3 along = normalize(px * uy.y - py * ux.y + ng * 1e-9);
    vec3 line = sc.z > 0.0 ? along : cross(ng, along);
    nr = normalize(mix(n, cross(cross(line, v), line), abs(sc.z) * 0.8));
    if (dot(nr, v) < 0.0) nr = -nr;
  }
  vec3 r = reflect(-v, nr);
  float seen = smoothstep(-0.3, 0.4, dot(r, bent) + ao - 0.5) * clamp(pow(nv + ao, exp2(-16.0 * rough - 1.0)) - 1.0 + ao, 0.0, 1.0);
  float boxLit = mix(sh, 1.0, 0.12);
  vec3 more;
  vec3 mirrored = roomOf(r, rough, boxLit, 1.0, more);
  vec3 f0 = mix(vec3(0.045), base, metal);
  vec4 fit = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(fit.x * fit.x, exp2(-9.28 * nv)) * fit.x + fit.y;
  vec3 fr = f0 * (-1.04 * a004 + fit.z) + 1.04 * a004 + fit.w;
  vec3 shine = fr * seen * sc.w;
  // its own lamps: through paper they show where one looks toward them, a bright heart in a darker shade
  vec2 toLamp = max(vec2(dot(-v, normalize(uLampA.xyz - vP)), dot(-v, normalize(uLampB.xyz - vP))), 0.0);
  float shade = min(thru * 2.0, 1.0);
  vec2 lamp = vOwn * vec2(uLampA.w, uLampB.w) * mix(vec2(1.0), 0.3 + 1.5 * pow(toLamp, vec2(4.0)), shade);

  if (uPrint > 0.5) {
    // 音樂祭看板 (round 43): what a printer's screen needs — the light on it, how light its paint is, how far
    // back it stands (0.5 the middle of the model: where that jumps, one part ends and another begins), its cover
    const vec3 grey = vec3(0.2126, 0.7152, 0.0722);
    float key = dot(uKeyCol, grey);
    float gleam = dot(mirrored * shine, grey) / max(key, 0.001);
    // (what stands among its like — a petal, a page — is drawn by its own turn to the light, not by how little
    // sky it sees: only the depth of a crease is ink)
    float open_ = max(ao, 0.06);
    float tone = (vLit.x / open_ * mix(0.45, 1.0, sh) * 0.8 + crisp * 0.15) * uLevels.x;
    tone = (0.5 * pow(max(tone, 0.0) * 2.0, uLevels.y) + rimmed * 0.1) * smoothstep(0.02, 0.18, ao);
    // (metal is paper or ink: what lies between, the screen's dots, would be as wide as its ribs)
    tone = mix(tone + gleam * 0.8, 0.36 + (tone * 0.66 + gleam * 0.5 - 0.36) * 2.6, metal);
    if (sb.z > 0.0) {
      vec3 m2;
      tone += dot(roomOf(reflect(-v, n), 0.08, boxLit, 1.0, m2), grey) / max(key, 0.001) * sb.z * (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * seen;
    }
    float paint = sqrt(clamp(dot(base, grey), 0.0, 1.0));
    // (what is painted dark is ink wherever it stands, or a lantern's ribs and a badge's letters are not there)
    tone *= mix(1.0, 0.5 + 0.5 * smoothstep(0.1, 0.42, paint), 1.0 - metal);
    // (a shade lit from inside: paper where the flame is, its rounds told by the lamp and not by the hall's light)
    // (on anything else a lamp is light like the rest: a dark board stays ink under a neon tube)
    // (the hall's light gives way to it only as far as it reaches: a page a small flame hardly touches stays as it was)
    float within = lamp.x + lamp.y;
    float inside = min(within * 0.62, 1.0) * mix(0.5 * smoothstep(0.15, 0.6, paint), 1.0, shade);
    tone = mix(tone, tone * 0.35, shade * smoothstep(0.02, 0.1, within)) + inside;
    // (what shines is paper; only a dark bar of a test card, though it shines too, is dots or ink beside the light ones)
    if (feel.y > 0.05) tone = max(tone, mix(0.3, 0.9, smoothstep(0.3, 0.65, paint)));
    // (told in finer steps than the models built from parts: a petal over a petal gets its line)
    float deep = clamp(0.5 + (length(uEye - vP) - uPrint + 1.0) / (uSize * 1.7), 0.0, 1.0);
    FRAG = vec4(clamp(tone, 0.0, 1.0), mix(paint, 0.4 + 0.6 * paint, metal), deep, 1.0);
    return;
  }

  // (a broad lamp gives a surface that faces it 0.86: with these it is as bright as on a model built from parts)
  vec3 key = uKeyCol * keyed * 1.25;
  vec3 rim = uRimCol * rimmed * 1.1;
  vec3 own = (uLampColA * lamp.x + uLampColB * lamp.y) * uGlowK;
  vec3 dif = key + rim + own + uFillCol * aired * 1.5;
  vec3 face = base * (1.0 - metal) * (1.0 - fr * sc.w);
  vec3 col = face * dif;
  // what the last hits add is kept apart, and held to what a wall may do, at the end
  vec3 hit = face * (key * uStruck.x + rim * uStruck.y + own * uStruck.z);
  // the flame itself behind its paper: paler than the paper it burns through
  vec2 flame = vOwn * vec2(uLampA.w, uLampB.w) * pow(toLamp, vec2(26.0)) * shade * (1.0 - metal);
  vec3 burn = mix(base, vec3(most), 0.55) * (uLampColA * flame.x + uLampColB * flame.y) * uGlowK * 0.9;
  col += burn;
  hit += burn * uStruck.z;
  float gain = mix(1.0, 1.5, metal);
  // (a rib between two ribs mirrors them where it does not see the room: they are as light as the light down here)
  col += mirrored * shine * gain + fr * dif * metal * (1.0 - seen) * 0.2;
  hit += more * shine * gain;
  if (sb.z > 0.0) {
    // lacquer, a waxy leaf, a glaze: a second, sharper skin
    float fc = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * sb.z * seen;
    vec3 m2;
    vec3 c2 = roomOf(reflect(-v, normalize(mix(ng, n, 0.35))), 0.07, boxLit, 1.0, m2);
    col = col * (1.0 - fc) + c2 * fc;
    hit = hit * (1.0 - fc) + m2 * fc;
  }
  if (sb.w > 0.0) {
    // velvet, the down on a petal: its edges catch light the middle does not
    float edge = pow(1.0 - nv, 3.0) * sb.w * (0.3 + 0.7 * ao);
    vec3 down = mix(base, vec3(most), 0.35) * edge;
    col += down * (key + rim + uFillCol * aired);
    hit += down * (key * uStruck.x + rim * uStruck.y);
  }
  // an edge the rim lamp grazes (a thin one: it flares with the hits as far as they send it)
  col += uRimCol * (1.0 + uStruck.y) * mix(base, vec3(most), 0.2) * pow(1.0 - nv, 4.0) * smoothstep(-0.1, 0.7, dot(n, uRimDir)) * 0.7 * ao * (1.0 - 0.6 * metal);
  // light of its own: full facing the viewer, and it does not flatten the shape
  // (a neon tube, a flame: nearly white where one looks into the middle of it, its own colour at its edge)
  float core = burns ? sc.y * smoothstep(0.3, 1.0, nv) : 0.0;
  vec3 self = mix(base, vec3(most), 0.7 * core) * feel.y * uGlowK * (0.55 + 0.75 * nv + (burns ? sc.y : 0.0) * (1.1 * nv * nv - 0.3)) * mix(0.8, 1.0, ao);
  col += self;
  hit += self * uStruck.z;
  float a = 1.0;
  col += held(hit, col);
  if (uMirror > 0.5) {
    if (vP.y < 0.0) discard;
    float keep = uFade * exp(-vP.y / uSize * 1.7);
    a *= keep;
  }
  a *= uAmt;
  FRAG = vec4(show(col) * a, a);
}`,
};

export const BAKED_UNIFORMS = [
  "uView", "uNode", "uFrom", "uMorph", "uUv", "uWay", "uL[0]", "uLampMost", "uMirror", "uRipple", "uFade", "uSkins",
  "uBase[0]", "uTip[0]", "uFeel[0]", "uSkinA[0]", "uSkinB[0]", "uSkinC[0]",
  "uKeyMap", "uTopMap", "uKeyLight", "uTopLight", "uKeyDir", "uBoxDir", "uRimDir", "uKeyCol", "uRimCol", "uFillCol", "uBgLin",
  "uEye", "uLampA", "uLampB", "uLampColA", "uLampColB", "uGlowK", "uSize", "uAmt", "uPrint", "uAside", "uHalf", "uEdge", "uStruck", "uLevels",
] as const;

/** How much of each band of a directional lamp is kept: under 1 the lamp grows into a large soft one, and nothing rings. */
const BAND = [0.25, 0.25 * 0.85, 0.25 * 0.6] as const;
/** The air's light: 0.35 from below to 1 from above, as harmonics. */
const AIR = [0.675, 0.1876] as const;

/** The three broad lights as a part sees them (its node matrix turns them the other way): nine harmonics × key, rim, air. */
export function lightsOn(node: ArrayLike<number>, key: readonly number[], rim: readonly number[], out: Float32Array): Float32Array {
  // the columns of the part's turn, without its size
  const s = 1 / (Math.hypot(node[0], node[1], node[2]) || 1);
  const own = (d: readonly number[]) => [0, 1, 2].map((c) => (node[c * 4] * d[0] + node[c * 4 + 1] * d[1] + node[c * 4 + 2] * d[2]) * s);
  for (const [i, d] of [[0, key], [1, rim]] as const) {
    const [x, y, z] = own(d);
    out[i] = BAND[0];
    out[3 + i] = BAND[1] * 1.7320508 * x;
    out[6 + i] = BAND[1] * 1.7320508 * y;
    out[9 + i] = BAND[1] * 1.7320508 * z;
    out[12 + i] = BAND[2] * 3.8729833 * x * y;
    out[15 + i] = BAND[2] * 3.8729833 * y * z;
    out[18 + i] = BAND[2] * 1.118034 * (3 * y * y - 1);
    out[21 + i] = BAND[2] * 3.8729833 * x * z;
    out[24 + i] = BAND[2] * 1.9364917 * (x * x - z * z);
  }
  const [x, y, z] = own([0, 1, 0]);
  out[2] = AIR[0];
  out[5] = AIR[1] * x;
  out[8] = AIR[1] * y;
  out[11] = AIR[1] * z;
  for (let j = 4; j < 9; j++) out[j * 3 + 2] = 0;
  return out;
}
