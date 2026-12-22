// 雕塑畫面 (round 42): the shapes. Each form is one folded sheet, given as `mid(s, a)`: s runs along the
// piece (-1..1), a across it (-1..1). The geometry pass (shader.ts) thickens the sheet, rounds its rim
// and writes positions and normals into textures, so a form is only this function.
//
// What the function may read: uPh (a slow phase in turns; everything in it repeats after one turn, which
// is what lets a loop close), uE (0 gathered and quiet … 1 open: the chorus is this one gesture), uV (the
// song's own variation, -1..1 each) and uKick (0..1, a small swell with the music).
//
// Composition: the piece belongs to the right half and the upper two thirds, it leaves the frame on at
// least one side, and the lower middle stays empty for the band. The words stand on the left, above the
// middle (compose.ts WORDS): nothing bright may come further left than the frame's middle up there. The camera (gl.ts) is 12.6 units away
// and sees ±3.4 units up and ±6.0 across at the middle of the piece. A song may have it mirrored.

export const FORM_IDS = ["ribbon", "veil", "ring", "lily", "wing", "loop", "helix"] as const;
export type FormId = (typeof FORM_IDS)[number];

export interface Form {
  id: FormId;
  name: string;
  /** one line for the operator: what it is, what it does in the chorus */
  note: string;
  /** segments along the piece and around its section */
  grid: readonly [number, number];
  /** the two ends are one place (a closed band) */
  closed: boolean;
  /** how far in from its two ends a sheet rounds off, in units (absent = 0.3) */
  lip?: number;
  /** made of this many separate sheets (gPart = 0, 1, …; each has its own s from -1 to 1) */
  parts?: number;
  /** half the sheet's thickness */
  thick: number;
  /** false: the sheets lie so close that their reflections in each other are only noise */
  seesItself?: boolean;
  /** how much of the sheet is glass: its share of the width at a = +1 and at a = -1 */
  glass: readonly [number, number];
  /** where the large lamp hangs for this shape, and its half size (light.ts); absent = as for the ribbon */
  key?: { at: readonly [number, number, number]; size?: readonly [number, number] };
  /** GLSL: vec3 mid(float s, float a) */
  glsl: string;
}

/** Shared by every form: a section made of two arcs, swept along a path. `gThin` scales the thickness where a form tapers. */
export const FORM_KIT = /* glsl */ `
const float PI = 3.14159265;
const float TAU = 6.2831853;
float gPart = 0.0;
float gThin = 1.0;
vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }
vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
// a strip bent into a circle of curvature k: a is the length along it
vec2 arc(float a, float k) { float x = k * a; return abs(k) < 0.02 ? vec2(a, 0.5 * k * a * a) : vec2(sin(x), 1.0 - cos(x)) / k; }
vec3 sweep(vec3 c, vec3 t, vec3 ref, float roll, vec2 q) {
  vec3 u = normalize(cross(ref, t));
  vec3 v = cross(t, u);
  float cs = cos(roll), sn = sin(roll);
  return c + u * (cs * q.x - sn * q.y) + v * (sn * q.x + cs * q.y);
}
// slow swells that travel along the skin of the metal
float swell(float s, float a) {
  float p = uPh * TAU;
  return (0.050 * sin(6.0 * s - p + 2.2 * a) + 0.030 * sin(10.0 * s + p * 2.0 - 3.1 * a)) * (0.55 + 0.75 * uE + 0.5 * uKick);
}
`;

const ribbon: Form = {
  id: "ribbon",
  name: "緞帶",
  note: "一條巨大的緞帶斜斜掃過畫面。主歌捲著，副歌整片翻開。",
  grid: [512, 96],
  closed: false,
  thick: 0.085,
  glass: [0.36, 0.13],
  glsl: /* glsl */ `
vec3 spine(float s) {
  float p = uPh * TAU;
  // from far below on the left to close above on the right: the sweep is also a sweep in depth
  float y = (2.9 + 0.30 * uV.x) * s - 0.88 + (0.95 + 0.40 * uE) * sin(2.05 * s + 0.40 + 0.22 * uV.y + 0.18 * sin(p));
  float z = -3.4 + 4.6 * smoothstep(-1.1, 0.9, s) + (0.9 + 0.5 * uE) * sin(1.9 * s - 0.4 + 0.3 * uV.z + 0.25 * cos(p));
  return vec3(8.6 * s + 0.30, y, z);
}
vec3 mid(float s, float a) {
  s *= 1.15;
  float p = uPh * TAU;
  vec3 c = spine(s);
  vec3 t = normalize(spine(s + 0.002) - spine(s - 0.002));
  float head = smoothstep(-1.05, 0.55, s);
  // quiet: rolled in on itself; chorus: the same sheet, unrolled and turned to the light in one gesture
  float roll = 0.60 + 1.75 * smoothstep(-0.95, 0.75, s) + 0.42 * sin(3.0 * s + 0.6 + 0.6 * uV.w) + 0.14 * sin(p + 2.4 * s) - 0.62 * uE * (0.35 + 0.65 * head);
  float kr = mix(2.25, 1.05, uE) * (0.75 + 0.35 * sin(2.2 * s + 0.9)) + 0.22 * sin(p - 2.6 * s);
  float kl = -mix(1.75, 0.70, uE) * (0.65 + 0.45 * cos(1.8 * s - 0.4)) + 0.20 * cos(p + 2.0 * s);
  float w = mix(0.46, 1.45 + 1.50 * uE, head) * (1.0 + 0.10 * sin(2.4 * s + 1.1));
  vec2 q = arc(a, a > 0.0 ? kr : kl) * w;
  q.y += swell(s, a);
  return sweep(c, t, vec3(0.0, 0.0, 1.0), roll, q);
}`,
};

const loop: Form = {
  id: "loop",
  name: "迴環",
  note: "緞帶在半空打一個大圈再飛出去。副歌時圈撐開。",
  grid: [576, 96],
  closed: false,
  thick: 0.075,
  glass: [0.30, 0.10],
  key: { at: [0.86, 0.16, 0.46], size: [1.7, 0.46] },
  glsl: /* glsl */ `
vec3 spine(float s) {
  float p = uPh * TAU;
  float f = 6.4 * s + 0.25;
  float m = abs(f) - PI;
  float inner = min(abs(f), PI) * sign(f);
  float A = 0.95;
  float B = mix(2.5, 3.35, uE) * (1.0 + 0.08 * uV.x);
  float C = mix(1.45, 2.05, uE);
  // once round, then both ends run out along a flattening curve (no kink where they leave the circle)
  float x = A * inner - B * sin(inner) + (m > 0.0 ? sign(f) * (A + B) * m : 0.0);
  float y = C * (1.0 + cos(inner)) + (m > 0.0 ? C * 1.1 * (1.1 * m - 1.21 * log(1.0 + m / 1.1)) : 0.0);
  float z = 1.35 * sin(0.5 * clamp(f, -4.4, 4.4)) + 0.25 * sin(p + f);
  vec3 q = turnZ(vec3(x, y - C, z), 0.30 + 0.10 * uV.y + 0.03 * sin(p));
  return q + vec3(2.75, 0.30, 0.0);
}
vec3 mid(float s, float a) {
  float p = uPh * TAU;
  float f = 6.4 * s;
  vec3 c = spine(s);
  vec3 t = normalize(spine(s + 0.0015) - spine(s - 0.0015));
  float roll = 0.95 + 0.55 * sin(0.8 * f + 0.6 + 0.5 * uV.z) + 0.10 * sin(p + f) - 0.30 * uE;
  float k = mix(1.7, 0.8, uE);
  float kr = k * (0.8 + 0.3 * sin(0.9 * f + 0.4)) + 0.18 * sin(p - f);
  float kl = -k * (0.6 + 0.4 * cos(0.7 * f)) + 0.18 * cos(p + f);
  float w = mix(0.80, 1.45, uE) * (1.0 + 0.24 * sin(0.7 * f + 0.4));
  vec2 q = arc(a, a > 0.0 ? kr : kl) * w;
  q.y += 0.6 * swell(s * 1.4, a);
  return sweep(c, t, vec3(0.0, 0.0, 1.0), roll, q);
}`,
};

const ring: Form = {
  id: "ring",
  name: "圓環",
  note: "一圈扭轉的寬帶。主歌側著像一道刀光，副歌轉過來面向觀眾。",
  grid: [576, 96],
  closed: true,
  thick: 0.08,
  glass: [0.30, 0.10],
  key: { at: [0.80, 0.08, 0.56], size: [1.8, 0.52] },
  glsl: /* glsl */ `
vec3 seat(vec3 q) {
  float p = uPh * TAU;
  q = turnX(q, mix(1.24, 0.46, uE) + 0.05 * sin(p));
  return turnZ(q, mix(0.66, 0.38, uE) + 0.18 * uV.x);
}
vec3 spine(float s) {
  float p = uPh * TAU;
  float f = s * PI;
  float r = mix(3.05, 3.55, uE);
  return seat(vec3(cos(f) * r, sin(f) * r, (0.42 - 0.2 * uE) * sin(2.0 * f + p + uV.y))) + vec3(mix(3.0, 4.15, uE), mix(0.75, 0.55, uE), 0.0);
}
vec3 mid(float s, float a) {
  float p = uPh * TAU;
  float f = s * PI;
  vec3 c = spine(s);
  vec3 t = normalize(spine(s + 0.0015) - spine(s - 0.0015));
  // one whole twist on the way round
  float roll = f + 0.9 + 0.8 * uV.z + 0.35 * sin(f + p) - 0.5 * uE;
  float k = mix(1.7, 0.85, uE);
  float kr = k * (0.85 + 0.35 * sin(f + 1.2)) + 0.15 * sin(p + f);
  float kl = -k * (0.65 + 0.35 * cos(f)) + 0.15 * cos(p - f);
  float w = mix(0.55, 1.08, uE) * (1.0 + 0.26 * sin(f - 0.6));
  vec2 q = arc(a, a > 0.0 ? kr : kl) * w;
  q.y += 0.7 * (0.050 * sin(4.0 * f - p + 2.2 * a) + 0.030 * sin(6.0 * f + p * 2.0 - 3.1 * a)) * (0.55 + 0.75 * uE + 0.5 * uKick);
  return sweep(c, t, seat(vec3(0.0, 0.0, 1.0)), roll, q);
}`,
};

const lily: Form = {
  id: "lily",
  name: "海芋",
  note: "一片捲起來的花。主歌只微微張口，副歌一口氣綻開。",
  grid: [384, 192],
  closed: false,
  thick: 0.05,
  glass: [0.10, 0.06],
  key: { at: [-0.55, 0.72, 0.52], size: [1.1, 0.26] },
  glsl: /* glsl */ `
vec3 stalk(float h) {
  float p = uPh * TAU;
  float lean = mix(0.45, 1.0, uE);
  return vec3(3.75 - 1.35 * lean * h * h + 0.30 * sin(2.4 * h + 0.4 * uV.x) + 0.08 * sin(p + 2.0 * h) * h, -5.4 + 5.4 * h, -1.4 + 1.5 * lean * h * h);
}
vec3 mid(float s, float a) {
  float p = uPh * TAU;
  float h = 0.5 * (s + 1.0);
  // wrapped a little more than once: one edge always lies over the other
  float th = a * mix(3.9, 3.45, uE) + 0.35 * uV.y - 0.35;
  float over = 1.0 + 0.13 * a;
  float back = 0.5 + 0.5 * cos(th);        // 1 at the long petal behind, 0 where the edges meet in front
  float bloom = pow(h, mix(4.4, 3.1, uE));
  // at rest a slender trumpet with its lip just turned; it opens by the lip alone, the throat stays
  float r = 0.16 + mix(0.36, 0.30, uE) * h + 0.30 * h * h + bloom * (mix(0.52, 1.45, uE) + mix(0.34, 0.75, uE) * back);
  r *= over * (1.0 + 0.045 * bloom * sin(3.0 * th + p));
  vec3 c = stalk(h);
  vec3 t = normalize(stalk(h + 0.002) - stalk(h - 0.002));
  vec3 u = normalize(cross(t, vec3(0.0, 0.0, 1.0)));
  vec3 v = cross(u, t);
  // the petal behind runs up to a point (on a vertex of the grid, or the point is cut flat), the front rolls down
  float point = exp(-abs(a - 0.139249) * mix(8.19, 7.25, uE));
  float up = bloom * (mix(0.62, 1.10, uE) * back + mix(1.05, 1.55, uE) * point - mix(0.42, 0.95, uE) * (1.0 - back)) - mix(0.10, 0.45, uE) * pow(h, 10.0) * (0.4 + back);
  vec3 dir = u * sin(th) - v * cos(th);
  r += mix(0.22, 0.55, uE) * point * pow(h, 7.0);
  return c + dir * (r + swell(s * 0.7, a) * bloom) + t * up;
}`,
};

const wing: Form = {
  id: "wing",
  name: "羽翼",
  note: "幾片長長的羽片疊在一起。主歌收攏，副歌像翅膀一樣整個展開。",
  // five blades of 128 segments
  grid: [5 * 129 - 1, 72],
  closed: false,
  parts: 5,
  seesItself: false,
  thick: 0.05,
  glass: [0.24, 0.0],
  key: { at: [0.24, 0.54, 0.80], size: [1.7, 0.36] },
  glsl: /* glsl */ `
vec3 rib(float h) {
  float p = uPh * TAU;
  float k = gPart / 4.0;                    // 0 the lowest blade, 1 the highest
  float beat = 0.03 * sin(p + 0.9 * gPart);
  float from = mix(2.16, 2.74, uE) + 0.10 * uV.x;
  float to = mix(1.72, 1.36, uE);
  float an = mix(from, to, k) + beat;
  float len = mix(5.6, 6.3, uE) + mix(1.2, 2.4, uE) * k; // the low ones stop short of the words
  float bend = mix(0.42, 0.20, uE) + 0.12 * uV.y;
  // each blade is an arc that starts at one shoulder
  float a1 = an - bend * 1.4 * (1.0 - h) + bend * 0.9 * h;
  vec2 d = vec2(cos(a1), sin(a1));
  vec3 root = vec3(5.9, -3.7, -0.8);
  float z = 1.35 * h * (0.4 + 0.6 * uE) - 0.55 * gPart * (0.6 + 0.4 * h) + 0.4 * uE * h * h * sin(p + k * 2.0);
  return root + vec3(d * len * h, z);
}
vec3 mid(float s, float a) {
  float h = 0.5 * (s + 1.0);
  float p = uPh * TAU;
  vec3 c = rib(h);
  vec3 t = normalize(rib(h + 0.004) - rib(h - 0.004));
  float k = gPart / 4.0;
  float shape = pow(max(sin(PI * pow(clamp(h, 0.0, 1.0), 1.25)), 0.0), 0.66);
  float w = (0.035 + shape * mix(0.72, 1.18, uE)) * (0.84 + 0.30 * sin(PI * k));
  float roll = mix(0.72, 0.26, uE) + 0.25 * uV.z + 0.40 * (h - 0.5) + 0.08 * sin(p + gPart);
  vec2 q = arc(a, a > 0.0 ? 0.95 : 0.35) * w;
  q.y += 0.35 * swell(s * 0.8 + 0.3 * gPart, a) * shape;
  gThin = 0.25 + 0.75 * shape;
  return sweep(c, t, vec3(0.0, 0.0, 1.0), roll, q);
}`,
};

const veil: Form = {
  id: "veil",
  name: "帷幕",
  note: "一大塊垂下來的布。主歌收攏靜靜垂著，副歌被風整片掀起。",
  grid: [448, 160],
  closed: false,
  seesItself: false,
  thick: 0.05,
  glass: [0.0, 0.40],
  key: { at: [-0.62, 0.50, 0.60], size: [1.2, 0.20] },
  glsl: /* glsl */ `
vec3 mid(float s, float a) {
  float p = uPh * TAU;
  float d = 0.5 * (1.0 - a);              // 0 at the rail above the frame, 1 at the hem
  float open = uE;
  float wind = open * pow(d, 1.45);
  float w = mix(1.75, 1.95 + 0.6 * open, d) + 0.85 * wind;
  float n = mix(8.6, 5.2, open) + 0.8 * uV.x;
  float fold = sin(n * s + 0.9 * sin(1.3 * s + uV.y) + 0.35 * sin(p + 1.5 * d) - 1.1 * d);
  float fold2 = sin(1.9 * n * s + 1.7 + 0.4 * sin(p) - 2.0 * d);
  float depth = (0.10 + 0.62 * smoothstep(0.0, 0.55, d)) * mix(0.80, 1.25, open);
  float x = 3.7 + w * s + 0.16 * depth * cos(n * s + 0.6) - 0.95 * wind - 0.25 * sin(p + 2.0 * d) * d;
  float drop = mix(6.2, 6.0, open);
  float y = 4.2 - drop * d + 2.0 * wind * (0.80 - 0.95 * s) + 0.16 * fold * d;
  float z = -0.9 + depth * (fold + 0.28 * fold2) + 2.0 * wind + 1.2 * wind * sin(2.0 * s + 0.6 + p) + swell(s, a);
  return vec3(x, y, z);
}`,
};

const helix: Form = {
  id: "helix",
  name: "螺旋",
  note: "一條往上盤旋的寬帶。主歌收成一根細柱，副歌向外張開。",
  grid: [640, 80],
  closed: false,
  thick: 0.065,
  glass: [0.28, 0.10],
  key: { at: [-0.72, 0.42, 0.55], size: [1.3, 0.24] },
  glsl: /* glsl */ `
vec3 spine(float s) {
  float p = uPh * TAU;
  float f = s * mix(9.6, 7.6, uE) + 0.35 * sin(p) + uV.x;
  float r = mix(0.62, 1.75, uE) * (1.0 + 0.30 * s + 0.12 * sin(p + 2.6 * s));
  return vec3(3.05 + r * cos(f) + 0.75 * s * s - 0.35 * s, 5.0 * s + 0.2, r * sin(f) - 0.3);
}
vec3 mid(float s, float a) {
  s *= 1.06;
  float p = uPh * TAU;
  vec3 c = spine(s);
  vec3 t = normalize(spine(s + 0.0012) - spine(s - 0.0012));
  float roll = 1.5707963 + 0.25 * sin(2.6 * s + p) + 0.25 * uV.y - 0.20 * uE;
  float kr = 0.65 + 0.2 * sin(3.0 * s + p);
  float kl = -0.60 + 0.2 * cos(2.0 * s - p);
  float w = mix(0.56, 0.86, uE) * (1.0 + 0.24 * s);
  vec2 q = arc(a, a > 0.0 ? kr : kl) * w;
  q.y += 0.6 * swell(s, a);
  return sweep(c, t, vec3(0.0, 1.0, 0.0), roll, q);
}`,
};

export const FORMS: Record<FormId, Form> = { ribbon, veil, ring, lily, wing, loop, helix };

/** The one far away that shows the size of the room; not a form a song can pick. */
export const FAR_FORM: Pick<Form, "grid" | "closed" | "thick" | "lip" | "glsl"> = {
  grid: [256, 40],
  closed: false,
  thick: 0.16,
  glsl: /* glsl */ `
vec3 spine(float s) { float p = uPh * TAU; return vec3(27.0 * s - 5.0, -7.5 * s + 5.4 + 1.7 * sin(1.6 * s + p + uV.x), -33.0 + 4.0 * sin(1.1 * s + 1.0)); }
vec3 mid(float s, float a) {
  float p = uPh * TAU;
  vec3 c = spine(s);
  vec3 t = normalize(spine(s + 0.002) - spine(s - 0.002));
  float roll = 0.5 + 1.9 * smoothstep(-0.9, 0.8, s) + 0.4 * sin(3.0 * s + 0.6 + uV.y) + 0.14 * sin(p + 2.4 * s);
  vec2 q = arc(a, a > 0.0 ? 1.2 + 0.4 * sin(2.2 * s + 0.9) : -0.9 + 0.3 * cos(1.8 * s)) * 3.1;
  return sweep(c, t, vec3(0.0, 0.0, 1.0), roll, q);
}`,
};
