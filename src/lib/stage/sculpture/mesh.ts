// 立體主角: a model's data → its mesh. Every shape is made with smooth normals and real edges (a small
// bevel catches the light — the difference between a rendered object and a diagram), copies are placed
// by their repeats, and each vertex gets how open it is to the light around it (ambient occlusion,
// measured once in a voxel grid), so petals darken toward the stem and a lid sits on its pot.
//
// The result is one vertex buffer in the model's rest pose and a list of nodes: ranges of it that move
// together. pose.ts turns a node's moves into the matrix that carries it away from the rest pose.
// Pure and deterministic: the stage, the export and the server's check build the same mesh.

import { cross3, dot3, draw, euler, handed, identity, invert, mul, norm, placed, point, scaling, sub3, translate, axisTurn, type M4 } from "./math";
import type { BakedData } from "./baked/file";
import { LIMITS, type Sculpture, type SculptureMove, type SculpturePart, type SculptureRepeat, type V3 } from "./spec";

/** position 3, normal 3, ambient light 1, gradient 1, material 1, two-sided 1 */
export const VERTEX_FLOATS = 10;

export interface SculptureNode {
  /** first index and count in the index buffer */
  first: number;
  count: number;
  /** −1 = no group */
  group: number;
  moves: SculptureMove[];
  /** the part's own frame in the rest pose (without its scale), and its inverse */
  rest: M4;
  inverse: M4;
  /** 0–1: which copy this is among its part's copies */
  copy: number;
  /** glass is drawn after everything solid */
  glass: boolean;
  aside: boolean;
  /** a few rest-pose points on its hull, for framing */
  hull: V3[];
  /** false = left out of 看板 (made in Blender, round 47) */
  printed?: boolean;
  /** it changes shape as the chorus opens: the same hull points then, and its stretch of the opening */
  morph?: { hull: V3[]; begin: number; end: number; stagger: number };
}

export interface SculptureMesh {
  vertices: Float32Array;
  indices: Uint32Array;
  nodes: SculptureNode[];
  /** group rest frames (world) and their inverses, in the model's group order */
  groups: { rest: M4; inverse: M4 }[];
  /** material ids in the order the vertex attribute numbers them */
  materials: string[];
  /** rest-pose bounds */
  min: V3;
  max: V3;
  triangles: number;
  /** made in Blender (round 47): its vertices, and what of the light reaches them (`vertices` is empty) */
  baked?: BakedData;
}

/** Work that can be put down at every `yield`: a wall that is running builds a mesh between its frames, a little at a time. */
type Steps<T> = Generator<void, T>;

interface Geo {
  p: number[];
  n: number[];
  g: number[];
  i: number[];
  sided: boolean;
}
const geo = (sided = false): Geo => ({ p: [], n: [], g: [], i: [], sided });
const vert = (o: Geo, p: readonly number[], n: readonly number[], g: number): number => {
  o.p.push(p[0], p[1], p[2]);
  o.n.push(n[0], n[1], n[2]);
  o.g.push(g);
  return o.g.length - 1;
};
const quad = (o: Geo, a: number, b: number, c: number, d: number) => o.i.push(a, b, c, a, c, d);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Neighbouring faces further apart than this keep a hard edge. */
const CREASE = Math.cos((42 * Math.PI) / 180);

function roundedBox(size: V3, bevel: number): Geo {
  const o = geo();
  const half = size.map((s) => s / 2) as V3;
  const b = Math.min(bevel, ...half);
  const k = b > 0.0005 ? 3 : 0;
  const stops = (h: number): number[] => {
    if (!k) return [-h, 0, h];
    const out: number[] = [];
    for (let i = 0; i <= k; i++) out.push(-h + (b * i) / k);
    if (h - b > 0.001) out.push(0);
    for (let i = 0; i <= k; i++) out.push(h - b + (b * i) / k);
    return out;
  };
  for (let axis = 0; axis < 3; axis++)
    for (const s of [-1, 1]) {
      const u = (axis + 1) % 3;
      const v = (axis + 2) % 3;
      const us = stops(half[u]);
      const vs = stops(half[v]);
      const base = o.g.length;
      for (const y of vs)
        for (const x of us) {
          const raw: V3 = [0, 0, 0];
          raw[axis] = s * half[axis];
          raw[u] = x;
          raw[v] = y;
          const inner = raw.map((c, i) => clamp(c, -(half[i] - b), half[i] - b)) as V3;
          const d = k ? norm(sub3(raw, inner)) : ([0, 1, 2].map((i) => (i === axis ? s : 0)) as V3);
          const p = k ? (inner.map((c, i) => c + d[i] * b) as V3) : raw;
          vert(o, p, d, clamp(p[1] / size[1] + 0.5, 0, 1));
        }
      const w = us.length;
      for (let j = 0; j + 1 < vs.length; j++)
        for (let i = 0; i + 1 < w; i++) {
          const a = base + j * w + i;
          if (s > 0) quad(o, a, a + 1, a + w + 1, a + w);
          else quad(o, a, a + w, a + w + 1, a + 1);
        }
    }
  return o;
}

/** A curve through the points (Catmull-Rom), `sub` steps between each pair. */
export function through<T extends number[]>(pts: readonly T[], sub: number, closed: boolean): T[] {
  if (pts.length < 3 || sub < 2) return pts.map((p) => [...p] as T);
  const n = pts.length;
  const at = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[clamp(i, 0, n - 1)]);
  const out: T[] = [];
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++)
    for (let s = 0; s < sub; s++) {
      const t = s / sub;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      out.push(b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)) as T);
    }
  if (!closed) out.push([...pts[n - 1]] as T);
  return out;
}

/** A solid of revolution about y from its outline [radius, height], bottom to top. */
function lathe(profile0: readonly [number, number][], arc: number, smooth: boolean, seg0?: number): Geo {
  let prof = profile0.map((p) => [...p] as [number, number]);
  let area = 0;
  for (let i = 0; i < prof.length; i++) {
    const a = prof[i];
    const b = prof[(i + 1) % prof.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) prof.reverse();
  if (smooth && prof.length > 2) {
    // curve through the gentle bends, keep the corners
    const out: [number, number][] = [prof[0]];
    let run: [number, number][] = [prof[0]];
    const flush = () => {
      if (run.length > 1) out.push(...through(run, 4, false).slice(1));
    };
    for (let i = 1; i < prof.length; i++) {
      run.push(prof[i]);
      if (i + 1 < prof.length) {
        const u = [prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]];
        const v = [prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1]];
        const c = (u[0] * v[0] + u[1] * v[1]) / Math.max(1e-9, Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]));
        if (c < CREASE) {
          flush();
          run = [prof[i]];
        }
      }
    }
    flush();
    prof = out.map(([r, y]) => [Math.max(0, r), y]);
  }
  const first = prof[0];
  const last = prof[prof.length - 1];
  const shut = Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4;
  const o = geo(arc < 359.9 || (!shut && (first[0] > 0.002 || last[0] > 0.002)));
  const rMax = Math.max(...prof.map((p) => p[0]));
  const seg = seg0 ?? clamp(Math.round((arc / 360) * (18 + rMax * 34)), 8, 64);
  const normals = prof.slice(1).map((p, i) => {
    const dr = p[0] - prof[i][0];
    const dy = p[1] - prof[i][1];
    const l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l] as [number, number];
  });
  let run = 0;
  const lengths = prof.map((p, i) => (run += i ? Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]) : 0));
  const soft = (a: [number, number] | undefined, b: [number, number]): [number, number] => {
    if (!a || a[0] * b[0] + a[1] * b[1] < CREASE) return b;
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
  };
  for (let j = 0; j + 1 < prof.length; j++) {
    if (lengths[j + 1] - lengths[j] < 1e-6) continue;
    const ends = [
      { p: prof[j], n: soft(normals[j - 1] ?? (shut ? normals[normals.length - 1] : undefined), normals[j]), g: lengths[j] / run },
      { p: prof[j + 1], n: soft(normals[j + 1] ?? (shut ? normals[0] : undefined), normals[j]), g: lengths[j + 1] / run },
    ];
    const base = o.g.length;
    for (const e of ends)
      for (let i = 0; i <= seg; i++) {
        const a = ((i / seg) * arc * Math.PI) / 180;
        vert(o, [Math.sin(a) * e.p[0], e.p[1], Math.cos(a) * e.p[0]], [Math.sin(a) * e.n[0], e.n[1], Math.cos(a) * e.n[0]], e.g);
      }
    for (let i = 0; i < seg; i++) quad(o, base + i, base + i + 1, base + seg + 2 + i, base + seg + 1 + i);
  }
  return o;
}

function sphere(r: number, from: number, to: number, detail: number): Geo {
  const n = clamp(Math.round((14 + r * 14) * detail), 5, 32);
  const prof: [number, number][] = [];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to, lo + 0.02);
  for (let i = 0; i <= n; i++) {
    const a = Math.PI * (lo + ((hi - lo) * i) / n);
    prof.push([Math.max(0, Math.sin(a) * r), -Math.cos(a) * r]);
  }
  if (lo <= 0.001) prof[0][0] = 0;
  if (hi >= 0.999) prof[n][0] = 0;
  return lathe(prof, 360, false, detail < 1 ? Math.max(7, Math.round(n * 1.6)) : undefined);
}

function cylinder(r: number, top: number, h: number, bevel: number): Geo {
  const b0 = Math.min(bevel, r * 0.9);
  const b1 = Math.min(bevel, top * 0.9);
  const prof: [number, number][] = [[0, 0]];
  if (r > 0.001) {
    if (b0 > 0.001) prof.push([r - b0, 0], [r - b0 * 0.3, b0 * 0.3], [r, b0]);
    else prof.push([r, 0]);
  }
  if (top > 0.001) {
    if (b1 > 0.001) prof.push([top, h - b1], [top - b1 * 0.3, h - b1 * 0.3], [top - b1, h]);
    else prof.push([top, h]);
  }
  prof.push([0, h]);
  return lathe(prof, 360, false);
}

function torus(r: number, tube: number, arc: number): Geo {
  const n = clamp(Math.round(8 + tube * 30), 8, 20);
  const prof: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    prof.push([r + Math.cos(a) * tube, Math.sin(a) * tube]);
  }
  prof[n] = [...prof[0]];
  return lathe(prof, arc, false, clamp(Math.round((arc / 360) * (28 + r * 28)), 12, 72));
}

function tube(path0: readonly V3[], r: number, end: number, closed: boolean, detail: number): Geo {
  const path = through(path0 as V3[], path0.length > 24 || detail < 0.6 ? 2 : 5, closed);
  if (closed) path.push([...path[0]] as V3);
  const o = geo();
  const n = path.length;
  const sides = clamp(Math.round((8 + Math.max(r, end) * 40) * detail), 5, 18);
  const dir = path.map((_, i) => norm(sub3(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
  if (closed) dir[0] = dir[n - 1] = norm(sub3(path[1], path[n - 2]));
  let side: V3 = Math.abs(dir[0][1]) < 0.9 ? norm(cross3([0, 1, 0], dir[0])) : norm(cross3([1, 0, 0], dir[0]));
  const ring = (c: V3, d: V3, radius: number, lift: number, g: number) => {
    const up = cross3(d, side);
    const base = o.g.length;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const q = side.map((s, k) => s * Math.cos(a) + up[k] * Math.sin(a)) as V3;
      vert(o, c.map((x, k) => x + q[k] * radius) as V3, norm(q.map((x, k) => x * (1 - Math.abs(lift)) + d[k] * lift) as V3), g);
    }
    return base;
  };
  const rings: number[] = [];
  const off = (c: V3, d: V3, k: number): V3 => [c[0] + d[0] * k, c[1] + d[1] * k, c[2] + d[2] * k];
  const radius = (i: number) => r + (end - r) * (i / Math.max(1, n - 1));
  if (!closed) {
    rings.push(ring(off(path[0], dir[0], -r * 0.95), dir[0], r * 0.02, -0.98, 0), ring(off(path[0], dir[0], -r * 0.7), dir[0], r * 0.7, -0.6, 0));
  }
  for (let i = 0; i < n; i++) {
    // carry the frame along the curve without twisting it
    const d = dir[i];
    side = norm(sub3(side, d.map((x) => x * dot3(side, d))));
    rings.push(ring(path[i], d, radius(i), 0, i / Math.max(1, n - 1)));
  }
  if (!closed) rings.push(ring(off(path[n - 1], dir[n - 1], end * 0.7), dir[n - 1], end * 0.7, 0.6, 1), ring(off(path[n - 1], dir[n - 1], end * 0.95), dir[n - 1], end * 0.02, 0.98, 1));
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) quad(o, rings[k] + i, rings[k] + i + 1, rings[k + 1] + i + 1, rings[k + 1] + i);
  return o;
}

/** Ear clipping: a simple counter-clockwise outline → triangles (indices). */
export function triangulate(pts: readonly [number, number][]): number[] {
  const idx = pts.map((_, i) => i);
  const out: number[] = [];
  const turn = (a: number, b: number, c: number) => (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
  let guard = pts.length * pts.length;
  while (idx.length > 3 && guard-- > 0) {
    let cut = -1;
    for (let i = 0; i < idx.length; i++) {
      const [a, b, c] = [idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]];
      if (turn(a, b, c) <= 1e-12) continue;
      if (idx.every((p) => p === a || p === b || p === c || !(turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0))) {
        cut = i;
        break;
      }
    }
    // a self-crossing outline has no ear left: take any corner rather than loop for ever
    if (cut < 0) cut = 0;
    const m = idx.length;
    out.push(idx[(cut + m - 1) % m], idx[cut], idx[(cut + 1) % m]);
    idx.splice(cut, 1);
  }
  if (idx.length === 3) out.push(...idx);
  return out;
}

function extrude(outline0: readonly [number, number][], depth: number, bevel: number, smooth: boolean): Geo {
  const o = geo();
  let pts = outline0.filter((p, i) => Math.hypot(p[0] - outline0[(i + 1) % outline0.length][0], p[1] - outline0[(i + 1) % outline0.length][1]) > 1e-4).map((p) => [...p] as [number, number]);
  if (smooth) pts = through(pts, 4, true);
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) area += pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1];
  if (area < 0) pts.reverse();
  const edge = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l] as [number, number];
  });
  /** the outline moved inward by d (mitred corners) */
  const inward = (d: number) =>
    pts.map((p, i) => {
      const a = edge[(i + n - 1) % n];
      const b = edge[i];
      const m = [a[0] + b[0], a[1] + b[1]];
      const k = Math.min(2, 2 / Math.max(0.2, m[0] * m[0] + m[1] * m[1]));
      return [p[0] - m[0] * k * d, p[1] - m[1] * k * d] as [number, number];
    });
  const ROUND = bevel > 0.0005 ? 4 : 0;
  // the edge as a quarter round: how far in, how far out toward the face, and which way it looks
  const steps = Array.from({ length: ROUND + 1 }, (_, k) => {
    const a = ROUND ? ((k / ROUND) * Math.PI) / 2 : 0;
    return { pts: inward(bevel * (1 - Math.cos(a))), out: bevel * Math.sin(a), side: Math.cos(a), face: Math.sin(a) };
  });
  const inset = steps[ROUND].pts;
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys);
  const span = Math.max(1e-6, Math.max(...ys) - lo);
  const g = (p: [number, number]) => (p[1] - lo) / span;
  const z = depth / 2;
  const tri = triangulate(inset);
  for (const s of [1, -1]) {
    const base = o.g.length;
    for (const p of inset) vert(o, [p[0], p[1], s * z], [0, 0, s], g(p));
    for (let i = 0; i < tri.length; i += 3) {
      if (s > 0) o.i.push(base + tri[i], base + tri[i + 1], base + tri[i + 2]);
      else o.i.push(base + tri[i], base + tri[i + 2], base + tri[i + 1]);
    }
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const e = edge[i];
    const soft = (other: [number, number]): [number, number] => {
      if (e[0] * other[0] + e[1] * other[1] < CREASE) return e;
      const l = Math.hypot(e[0] + other[0], e[1] + other[1]) || 1;
      return [(e[0] + other[0]) / l, (e[1] + other[1]) / l];
    };
    const na = soft(edge[(i + n - 1) % n]);
    const nb = soft(edge[j]);
    const strip = (A: (typeof steps)[number], za: number, B: (typeof steps)[number], zb: number, s: number) => {
      const nn = (q: [number, number], t: (typeof steps)[number]): V3 => norm([q[0] * t.side, q[1] * t.side, s * t.face]);
      quad(o, vert(o, [...A.pts[i], za], nn(na, A), g(A.pts[i])), vert(o, [...A.pts[j], za], nn(nb, A), g(A.pts[j])), vert(o, [...B.pts[j], zb], nn(nb, B), g(B.pts[j])), vert(o, [...B.pts[i], zb], nn(na, B), g(B.pts[i])));
    };
    strip(steps[0], -(z - bevel), steps[0], z - bevel, 1);
    for (let k = 0; k < ROUND; k++) {
      strip(steps[k], z - bevel + steps[k].out, steps[k + 1], z - bevel + steps[k + 1].out, 1);
      strip(steps[k + 1], -(z - bevel + steps[k + 1].out), steps[k], -(z - bevel + steps[k].out), -1);
    }
  }
  return o;
}

/** A grid of points → a two-sided skin with smooth normals. */
function skin(rows: readonly V3[][]): Geo {
  const o = geo(true);
  const h = rows.length;
  const w = rows[0].length;
  const at = (j: number, i: number) => rows[clamp(j, 0, h - 1)][clamp(i, 0, w - 1)];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const across = sub3(at(j, i + 1), at(j, i - 1));
      const along = sub3(at(j + 1, i), at(j - 1, i));
      let n = cross3(across, along);
      if (Math.hypot(...n) < 1e-9) n = cross3(sub3(at(1, w - 1), at(1, 0)), along);
      vert(o, rows[j][i], norm(n), j / (h - 1));
    }
  for (let j = 0; j + 1 < h; j++) for (let i = 0; i + 1 < w; i++) quad(o, j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i);
  return o;
}

/** A petal, leaf or feather: grows from the origin along +y, its outside toward +z; `bend` curls the tip outward. */
function petal(length: number, width: number, bend: number, cup: number, pointed: number, detail: number): Geo {
  const J = Math.max(5, Math.round(18 * detail));
  const I = Math.max(3, Math.round(10 * detail));
  const e1 = 0.55;
  const e2 = 0.3 + 0.8 * pointed;
  const peak = e1 / (e1 + e2);
  const top = Math.pow(peak, e1) * Math.pow(1 - peak, e2);
  const rows: V3[][] = [];
  let y = 0;
  let z = 0;
  const total = (bend * Math.PI) / 180;
  // rows gather toward the base and the tip, where the outline turns fastest
  const step = (j: number) => 0.5 - 0.5 * Math.cos((Math.PI * j) / J);
  for (let j = 0; j <= J; j++) {
    const t = step(j);
    const a = total * t * t;
    if (j) {
      const am = total * ((t + step(j - 1)) / 2) ** 2;
      const d = t - step(j - 1);
      y += Math.cos(am) * length * d;
      z += Math.sin(am) * length * d;
    }
    const w = Math.max(0.004, (Math.pow(Math.max(t, 0.004), e1) * Math.pow(Math.max(1 - t, 0.0005), e2)) / top) * (width / 2);
    const row: V3[] = [];
    for (let i = 0; i <= I; i++) {
      const x = (i / I) * 2 - 1;
      const lift = -cup * w * (x * x - 0.35) * 0.8;
      row.push([x * w, y - Math.sin(a) * lift, z + Math.cos(a) * lift]);
    }
    rows.push(row);
  }
  return skin(rows);
}

function sheet(rows: readonly V3[][]): Geo {
  const wide = rows.map((r) => through(r, r.length > 12 ? 2 : 4, false));
  const cols = wide[0].map((_, i) => through(wide.map((r) => r[i]), rows.length > 12 ? 2 : 4, false));
  return skin(cols[0].map((_, j) => cols.map((c) => c[j])));
}

/** A part with many copies is made of fewer triangles each: nobody sees the facets of a leaf among two hundred. */
function geometry(p: SculpturePart, copies: number): Geo {
  const detail = copies > 90 ? 0.34 : copies > 36 ? 0.55 : 1;
  switch (p.shape) {
    case "box":
      return roundedBox(p.size, p.bevel);
    case "sphere":
      return sphere(p.r, p.from, p.to, detail);
    case "cylinder":
      return cylinder(p.r, p.top, p.h, p.bevel);
    case "torus":
      return torus(p.r, p.tube, p.arc);
    case "lathe":
      return lathe(p.profile, p.arc, p.smooth);
    case "tube":
      return tube(p.path, p.r, p.end, p.closed, detail);
    case "extrude":
      return extrude(p.outline, p.depth, p.bevel, p.smooth);
    case "petal":
      return petal(p.length, p.width, p.bend, p.cup, p.point, detail);
    default:
      return sheet(p.rows);
  }
}

/** The frames a repeat makes (each copy's slot; a ring's slots face outward along +z, or +y for a ring seen face on). */
export function slots(r: SculptureRepeat): M4[] {
  const out: M4[] = [];
  if (r.kind === "mirror") return [identity(), scaling(r.axis === "x" ? [-1, 1, 1] : [1, 1, -1])];
  if (r.kind === "ring") {
    const full = Math.abs(Math.abs(r.arc) - 360) < 0.01;
    for (let i = 0; i < r.n; i++) {
      const a = r.start + (r.arc * i) / Math.max(1, full ? r.n : r.n - 1);
      if (r.axis === "y") out.push(mul(axisTurn([0, 1, 0], a), translate([0, 0, r.r])));
      else if (r.axis === "z") out.push(mul(axisTurn([0, 0, 1], -a), translate([0, r.r, 0])));
      else out.push(mul(axisTurn([1, 0, 0], a), translate([0, r.r, 0])));
    }
  } else if (r.kind === "line") {
    const one = mul(mul(translate(r.step), euler(r.turn)), scaling([r.grow, r.grow, r.grow]));
    let m = identity();
    for (let i = 0; i < r.n; i++) {
      out.push(m);
      m = mul(m, one);
    }
  } else if (r.kind === "scatter") {
    const d = draw(r.seed + 1);
    for (let i = 0; i < r.n; i++) {
      // inside the ellipsoid that fills the box (a crown of leaves, a swarm: never a crate of them)
      const [u, a, q] = [d() * 2 - 1, d() * Math.PI * 2, Math.cbrt(d()) / 2];
      const w = Math.sqrt(1 - u * u);
      const at = [Math.cos(a) * w * q * r.box[0], u * q * r.box[1], Math.sin(a) * w * q * r.box[2]];
      const turn = [d() * 360, d() * 360, d() * 360];
      const s = r.size[0] + d() * (r.size[1] - r.size[0]);
      out.push(placed(at, r.spin ? turn : [0, turn[1], 0], [s, s, s]));
    }
  } else {
    for (let i = 0; i < r.n; i++) {
      const q = Math.sqrt((i + 0.5) / r.n);
      out.push(mul(mul(axisTurn([0, 1, 0], i * 137.508), translate([0, r.dome * (1 - q * q), q * r.r])), axisTurn([1, 0, 0], r.tilt * q)));
    }
  }
  return out;
}

const VOX = 36;

/**
 * How open each vertex is to the light around it (1 = nothing near), from a voxel grid of the mesh and
 * the floor under it. Glass keeps no light away, and the subject's company (petals in the air, birds)
 * leaves no stain on the subject: its place at rest is not where it will be.
 */
function* occlusion(v: Float32Array, idx: Uint32Array, nodes: readonly SculptureNode[], min: V3, max: V3, floor: boolean): Steps<void> {
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 0.01) * 1.02;
  const cell = size / VOX;
  const o = [(min[0] + max[0] - size) / 2, (min[1] + max[1] - size) / 2, (min[2] + max[2] - size) / 2];
  const grid = new Uint8Array(VOX * VOX * VOX);
  const put = (x: number, y: number, z: number, bit: number) => {
    const i = Math.floor((x - o[0]) / cell);
    const j = Math.floor((y - o[1]) / cell);
    const k = Math.floor((z - o[2]) / cell);
    if (i >= 0 && j >= 0 && k >= 0 && i < VOX && j < VOX && k < VOX) grid[(k * VOX + j) * VOX + i] |= bit;
  };
  const F = VERTEX_FLOATS;
  // what each vertex is shaded by: 1 = the subject, 2 = its company
  const by = new Uint8Array(v.length / F).fill(1);
  // (a few large triangles are as much work as thousands of small ones)
  let points = 0;
  for (const node of nodes) for (let t = node.first; t < node.first + node.count; t += 3) {
    if (points > 20_000) {
      points = 0;
      yield;
    }
    if (node.aside) by[idx[t]] = by[idx[t + 1]] = by[idx[t + 2]] = 3;
    if (node.glass) continue;
    const [a, b, c] = [idx[t] * F, idx[t + 1] * F, idx[t + 2] * F];
    const len = Math.max(Math.hypot(v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]), Math.hypot(v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]));
    const n = Math.min(48, Math.max(1, Math.ceil(len / (cell * 0.8))));
    points += (n * n) / 2 + 20;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const u = i / n;
        const w = j / n;
        const s = 1 - u - w;
        put(v[a] * s + v[b] * u + v[c] * w, v[a + 1] * s + v[b + 1] * u + v[c + 1] * w, v[a + 2] * s + v[b + 2] * u + v[c + 2] * w, node.aside ? 2 : 1);
      }
  }
  // sixteen directions over the whole sphere (Fibonacci); each vertex uses the ones in front of it
  const dirs: V3[] = [];
  for (let i = 0; i < 26; i++) {
    const y = 1 - (2 * (i + 0.5)) / 26;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.399963;
    dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  const STEPS = [1.9, 3, 4.4, 6.4, 9];
  for (let i = 0; i < v.length; i += F) {
    if (i % (F * 128) === 0) yield;
    let open = 0;
    let all = 0;
    for (const d of dirs) {
      const c = d[0] * v[i + 3] + d[1] * v[i + 4] + d[2] * v[i + 5];
      const w = v[i + 9] > 0.5 ? Math.abs(c) : c;
      if (w < 0.15) continue;
      all += w;
      let block = 0;
      for (let s = 0; s < STEPS.length; s++) {
        const q = STEPS[s] * cell;
        const y = v[i + 1] + d[1] * q;
        if (floor && y < 0) {
          block = 0.5;
          break;
        }
        const gi = Math.floor((v[i] + d[0] * q - o[0]) / cell);
        const gj = Math.floor((y - o[1]) / cell);
        const gk = Math.floor((v[i + 2] + d[2] * q - o[2]) / cell);
        if (gi < 0 || gj < 0 || gk < 0 || gi >= VOX || gj >= VOX || gk >= VOX) break;
        if (grid[(gk * VOX + gj) * VOX + gi] & by[i / F]) {
          block = 1 - s * 0.14;
          break;
        }
      }
      open += w * (1 - block);
    }
    v[i + 6] = all > 0 ? 0.12 + 0.88 * (open / all) : 1;
  }
}

function* build(s: Sculpture): Steps<SculptureMesh> {
  const materials = Object.keys(s.materials);
  const groups: { rest: M4; inverse: M4 }[] = [];
  for (const g of s.groups) {
    const own = placed(g.at, g.rot);
    const parent = g.parent ? groups[s.groups.findIndex((x) => x.id === g.parent)] : null;
    const rest = parent ? mul(parent.rest, own) : own;
    groups.push({ rest, inverse: invert(rest) });
  }
  const verts: number[] = [];
  /** triangles per bucket: static parts of a group share one node */
  const buckets = new Map<string, { node: Omit<SculptureNode, "first" | "count" | "hull">; idx: number[] }>();
  let triangles = 0;
  for (const [pi, p] of s.parts.entries()) {
    const g = geometry(p, p.repeat.reduce((k, x) => k * (x.kind === "mirror" ? 2 : x.n), 1));
    const group = p.group ? s.groups.findIndex((x) => x.id === p.group) : -1;
    const base = group >= 0 ? groups[group].rest : identity();
    let frames: M4[] = [identity()];
    // the first repeat is the innermost
    for (const r of p.repeat) {
      const sl = slots(r);
      frames = sl.flatMap((m) => frames.map((f) => mul(m, f)));
    }
    const own = placed(p.at, p.rot);
    const mat = Math.max(0, materials.indexOf(p.mat));
    const glass = s.materials[materials[mat]].kind === "glass";
    for (const [fi, f] of frames.entries()) {
      if (triangles + g.i.length / 3 > LIMITS.triangles) continue;
      triangles += g.i.length / 3;
      const rest = mul(mul(base, f), own);
      const m = mul(rest, scaling(p.scale));
      const inv = invert(m);
      const flip = handed(m) < 0;
      const start = verts.length / VERTEX_FLOATS;
      for (let i = 0; i < g.g.length; i++) {
        const q = point(m, g.p[i * 3], g.p[i * 3 + 1], g.p[i * 3 + 2]);
        const [nx, ny, nz] = [g.n[i * 3], g.n[i * 3 + 1], g.n[i * 3 + 2]];
        const n = norm([inv[0] * nx + inv[1] * ny + inv[2] * nz, inv[4] * nx + inv[5] * ny + inv[6] * nz, inv[8] * nx + inv[9] * ny + inv[10] * nz]);
        verts.push(q[0], q[1], q[2], n[0], n[1], n[2], 1, g.g[i], mat, g.sided ? 1 : 0);
      }
      const key = p.move.length ? `p${pi}:${fi}` : `g${group}:${glass ? 1 : 0}${p.aside ? "a" : ""}`;
      let b = buckets.get(key);
      if (!b) {
        b = { node: { group, moves: p.move, rest, inverse: invert(rest), copy: frames.length > 1 ? fi / (frames.length - 1) : 0, glass, aside: p.aside }, idx: [] };
        buckets.set(key, b);
      }
      for (let i = 0; i < g.i.length; i += 3) {
        const [a, c, d] = [start + g.i[i], start + g.i[i + 1], start + g.i[i + 2]];
        if (flip) b.idx.push(a, d, c);
        else b.idx.push(a, c, d);
      }
      yield;
    }
  }
  const vertices = new Float32Array(verts);
  yield;
  const total = [...buckets.values()].reduce((k, b) => k + b.idx.length, 0);
  const indices = new Uint32Array(total);
  const nodes: SculptureNode[] = [];
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  // the subject's bounds (its company is not framed; a model that is all company frames everything)
  const all = [...buckets.values()];
  let seen = 0;
  for (const b of all.some((x) => !x.node.aside) ? all.filter((x) => !x.node.aside) : all) {
    for (const v of b.idx) {
      if (++seen % 6_000 === 0) yield;
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], vertices[v * VERTEX_FLOATS + k]);
        max[k] = Math.max(max[k], vertices[v * VERTEX_FLOATS + k]);
      }
    }
    yield;
  }
  if (!vertices.length) {
    min.fill(0);
    max.fill(0);
  }
  let first = 0;
  for (const b of buckets.values()) {
    indices.set(b.idx, first);
    nodes.push({ ...b.node, first, count: b.idx.length, hull: hullOf(vertices, b.idx, b.node.moves.length ? 1 : 3) });
    first += b.idx.length;
    yield;
  }
  nodes.sort((a, b) => Number(a.glass) - Number(b.glass));
  yield* occlusion(vertices, indices, nodes, min, max, s.floor !== "none");
  return { vertices, indices, nodes, groups, materials, min, max, triangles };
}

/** The points of a node furthest out in a few directions: enough to know where it reaches on screen. */
function hullOf(v: Float32Array, idx: readonly number[], detail: number): V3[] {
  const dirs: V3[] = [];
  const n = 14 * detail;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    dirs.push([Math.cos(i * 2.399963) * r, y, Math.sin(i * 2.399963) * r]);
  }
  const best = dirs.map(() => -Infinity);
  const at = dirs.map((): V3 => [0, 0, 0]);
  const step = Math.max(1, Math.floor(idx.length / 6000));
  for (let q = 0; q < idx.length; q += step) {
    const i = idx[q] * VERTEX_FLOATS;
    for (let d = 0; d < n; d++) {
      const k = v[i] * dirs[d][0] + v[i + 1] * dirs[d][1] + v[i + 2] * dirs[d][2];
      if (k > best[d]) {
        best[d] = k;
        at[d] = [v[i], v[i + 1], v[i + 2]];
      }
    }
  }
  return at;
}

// by the model's parts: the same model at another size is the same mesh
const built = new WeakMap<Sculpture["parts"], SculptureMesh>();
const begun = new WeakMap<Sculpture["parts"], Steps<SculptureMesh>>();

/** The model's mesh is there. */
export const meshBuilt = (s: Sculpture): boolean => built.has(s.parts);
/** Work on the model's mesh for about so long (ms); true once it is there. */
export function buildMesh(s: Sculpture, ms: number): boolean {
  if (meshBuilt(s)) return true;
  const steps = begun.get(s.parts) ?? build(s);
  // (one that fails is not gone on with)
  begun.delete(s.parts);
  for (const from = performance.now(); ; ) {
    const step = steps.next();
    if (step.done) {
      built.set(s.parts, step.value);
      return true;
    }
    if (performance.now() - from < ms) continue;
    begun.set(s.parts, steps);
    return false;
  }
}

/** The model's mesh (built once). */
export function sculptureMesh(s: Sculpture): SculptureMesh {
  buildMesh(s, Infinity);
  return built.get(s.parts)!;
}
