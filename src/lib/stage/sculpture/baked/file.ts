// 立體主角 (round 47): a model made in Blender, as the stage reads it. scripts/blender/kit.py writes the
// file; this turns it back into a mesh. What a vertex carries is not light but its *answer* to light
// (precomputed radiance transfer): nine numbers that say how much of the light from each direction
// reaches it — past its neighbours, off them, and through a thin petal — so the lamps may go on moving
// round the model while the song plays, and its soft light stays right. Two sets where the model opens
// (closed and open), and one number more per lamp of its own.
//
// Pure: no window, no GL (the unit tests read every file of the library through it).

import { invert, mul, placed, type M4 } from "../math";
import type { SculptureMesh, SculptureNode } from "../mesh";
import { COLOR_ROLES, type ColorRole, type Sculpture, type SculptureMove, type V3 } from "../spec";

/** How a material's surface looks close up: said in the model's script (`skin`), laid on by baked/shader.ts. */
export interface Skin {
  /** a height map of public/models/skins, or "none" */
  detail: string;
  /** units of the model one repeat of it covers, across and along */
  scale: [number, number];
  /** how steep its relief is on average (0.1 a petal, 0.3 bark), how far it darkens its hollows, how much duller they are */
  bump: number;
  tint: number;
  wear: number;
  /** a clear, sharp second skin (lacquer, a waxy leaf) */
  coat: number;
  /** soft light along its edges (velvet, petals) */
  sheen: number;
  /** the share of light that comes through a sheet */
  through: number;
  /** how much deeper its colour gets where light only arrives from its neighbours */
  deep: number;
  /** light itself: how much paler and hotter it burns in its middle (a neon tube, a flame) than at its edge */
  core: number;
  /** −1–1: highlights drawn out along the pattern (a record's grooves, brushed steel), or across it */
  aniso: number;
  /** instead of the material's own */
  rough?: number;
  color?: ColorRole;
  tone?: number;
  tip?: ColorRole;
  tipTone?: number;
}

export interface BakedData {
  id: string;
  /** interleaved, `stride` bytes a vertex: see `LAYOUT` */
  bytes: ArrayBuffer;
  stride: number;
  /** 2 = closed and open */
  poses: 1 | 2;
  /** place = origin + step · the stored whole numbers; the same for the pattern's place */
  origin: V3;
  step: number;
  uvStep: number;
  /** the brightest each of its own lamps gets on it */
  lamps: number[];
  /** by material number */
  skins: Skin[];
}

/** Byte offsets of a vertex's fields; the second pose's follow the first's. */
export const LAYOUT = {
  /** u16 × 3 place, u16 how open it stands (√(c0 / 1.25) · 4095) */
  place: 0,
  /** i16 × 2: the normal folded onto a square, ± 2047 */
  normal: 8,
  /** u16 × 2 */
  uv: 12,
  /** u8 × 4: material, gradient toward the tip, its two lamps */
  mat: 16,
  /** i8 × 8: the other eight harmonics as shares of the first, ÷ 2.3 */
  light: 20,
  one: 28,
  place2: 28,
  normal2: 36,
  /** u8 × 2 (+ 2 spare) */
  lamps2: 40,
  light2: 44,
  two: 52,
} as const;
export const OPEN_MOST = 1.25;
export const RATIO_MOST = 2.3;

interface HeadNode {
  g: string | null;
  r: number[];
  f: number;
  n: number;
  h: number[];
  h2?: number[];
  m?: SculptureMove[];
  c?: number;
  o?: { begin?: number; end?: number; stagger?: number };
  gl?: 1;
  as?: 1;
  np?: 1;
}
interface Head {
  v: number;
  id: string;
  nv: number;
  ni: number;
  poses: 1 | 2;
  p0: V3;
  ps: number;
  us: number;
  l: number[];
  min: V3;
  max: V3;
  mats: string[];
  groups: string[];
  skins: Record<string, Partial<Omit<Skin, "scale">> & { scale?: number | [number, number] }>;
  nodes: HeadNode[];
}

const skinOf = (k: Head["skins"][string] | undefined): Skin => ({
  detail: "none",
  bump: 0,
  tint: 0,
  wear: 0,
  coat: 0,
  sheen: 0,
  through: 0,
  deep: 0.35,
  core: 0,
  aniso: 0,
  ...k,
  scale: Array.isArray(k?.scale) ? k.scale : [k?.scale ?? 1, k?.scale ?? 1],
});
const points = (h: number[]): V3[] => Array.from({ length: h.length / 3 }, (_, i) => [h[i * 3], h[i * 3 + 1], h[i * 3 + 2]] as V3);

/** The library entry's groups at rest: the file only names them. */
export function groupFrames(s: Pick<Sculpture, "groups">): { rest: M4; inverse: M4 }[] {
  const out: { rest: M4; inverse: M4 }[] = [];
  for (const g of s.groups) {
    const own = placed(g.at, g.rot);
    const up = g.parent ? out[s.groups.findIndex((x) => x.id === g.parent)] : null;
    const rest = up ? mul(up.rest, own) : own;
    out.push({ rest, inverse: invert(rest) });
  }
  return out;
}

/**
 * The file's content (already inflated) as a mesh for the model it was made for. Throws when it is not
 * one, or was made for another rig: a group or a material the library entry no longer has.
 */
export function decodeBaked(raw: Uint8Array, s: Pick<Sculpture, "groups" | "materials">): SculptureMesh {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const text = view.getUint32(0, true);
  if (text > raw.length - 4) throw new Error("not a model file");
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + text))) as Head;
  if (head.v !== 1) throw new Error(`model file version ${head.v}`);
  const lost = [...head.groups.filter((g) => !s.groups.some((x) => x.id === g)), ...head.mats.filter((m) => !s.materials[m])];
  if (lost.length) throw new Error(`${head.id}: made for another rig (${lost.join(", ")})`);
  const odd = Object.values(head.skins).flatMap((k) => [k.color, k.tip]).find((c) => c !== undefined && !COLOR_ROLES.includes(c));
  if (odd !== undefined) throw new Error(`${head.id}: no such colour (${odd})`);
  const n = head.nv;
  const lamps = head.l.length;
  let at = 4 + text;

  const two = head.poses === 2;
  const stride = two ? LAYOUT.two : LAYOUT.one;
  const bytes = new ArrayBuffer(n * stride);
  const u8 = new Uint8Array(bytes);
  const i16 = new Int16Array(bytes);
  // each stream holds the step from one vertex to the next, the sign folded into the lowest bit
  const wide = (offset: number, plus = -1) => {
    let v = 0;
    const step = stride / 2;
    for (let i = 0, o = offset / 2, p = plus / 2; i < n; i++, o += step, p += step) {
      const z = raw[at + i] | (raw[at + n + i] << 8);
      v = (v + ((z >>> 1) ^ -(z & 1))) & 0xffff;
      i16[o] = plus < 0 ? v : v + i16[p];
    }
    at += n * 2;
  };
  const narrow = (offset: number) => {
    let v = 0;
    for (let i = 0, o = offset; i < n; i++, o += stride) {
      const z = raw[at + i];
      v = (v + ((z >>> 1) ^ -(z & 1))) & 0xff;
      u8[o] = v;
    }
    at += n;
  };
  const answer = (ao: number, light: number, own: number) => {
    wide(ao);
    for (let k = 0; k < 8; k++) narrow(light + k);
    // (a third lamp has no room in the vertex: the library has none)
    for (let k = 0; k < lamps; k++) {
      if (k < 2) narrow(own + k);
      else at += n;
    }
  };
  const L = LAYOUT;
  for (let k = 0; k < 3; k++) wide(L.place + k * 2);
  for (let k = 0; k < 2; k++) wide(L.normal + k * 2);
  for (let k = 0; k < 2; k++) wide(L.uv + k * 2);
  narrow(L.mat);
  narrow(L.mat + 1);
  answer(L.place + 6, L.light, L.mat + 2);
  if (two) {
    for (let k = 0; k < 3; k++) wide(L.place2 + k * 2, L.place + k * 2);
    for (let k = 0; k < 2; k++) wide(L.normal2 + k * 2, L.normal + k * 2);
    answer(L.place2 + 6, L.light2, L.lamps2);
  }
  const m = head.ni;
  const indices = new Uint32Array(m);
  for (let i = 0, v = 0; i < m; i++) {
    const z = raw[at + i] | (raw[at + m + i] << 8) | (raw[at + 2 * m + i] << 16);
    v += (z >>> 1) ^ -(z & 1);
    indices[i] = v;
  }
  at += m * 3;
  if (at !== raw.length) throw new Error(`${head.id}: ${raw.length - at} bytes left over`);

  const nodes = head.nodes.map((q): SculptureNode => {
    const rest = Float64Array.from(q.r);
    const first = q.m?.find((x) => x.kind === "open");
    return {
      first: q.f,
      count: q.n,
      group: q.g === null ? -1 : s.groups.findIndex((x) => x.id === q.g),
      moves: q.m ?? [],
      rest,
      inverse: invert(rest),
      copy: q.c ?? 0,
      glass: !!q.gl,
      aside: !!q.as,
      hull: points(q.h),
      ...(q.np ? { printed: false } : {}),
      // (a part that swings open as it changes shape does both in the same stretch of the opening)
      ...(q.o ? { morph: { hull: points(q.h2 ?? q.h), begin: q.o.begin ?? first?.begin ?? 0, end: q.o.end ?? first?.end ?? 1, stagger: q.o.stagger ?? first?.stagger ?? 0 } } : {}),
    };
  });
  return {
    vertices: new Float32Array(0),
    indices,
    nodes,
    groups: groupFrames(s),
    materials: head.mats,
    min: head.min,
    max: head.max,
    triangles: m / 3,
    baked: { id: head.id, bytes, stride, poses: head.poses, origin: head.p0, step: head.ps, uvStep: head.us, lamps: head.l, skins: head.mats.map((k) => skinOf(head.skins[k])) },
  };
}
