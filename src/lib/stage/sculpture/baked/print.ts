// 立體主角 (round 47): the exposure of a model for print. 音樂祭看板 has three tones — paper, dots, ink — at
// fixed limits, but how much light reaches the side of a model that one sees is the model's own affair:
// a shut bud shades itself, a balloon does not. So, as a printer would, its light is measured once (on the
// surface that faces the wall, closed and open) and exposed so that about a third of it falls to paper and a
// fifth to ink, whatever the model. What it is painted with is not evened out: a black guitar stays black.
//
// Pure: the light is read from the vertices (file.ts), the way shader.ts reads it.

import type { SculptureMesh } from "../mesh";
import { poseSculpture, type SculpturePose } from "../pose";
import type { Sculpture, V3 } from "../spec";
import { OPEN_MOST, RATIO_MOST } from "./file";
import { lightsOn } from "./shader";

/** The light is multiplied by the first, and drawn apart about its paper limit by the second (a power: 1 = as it is). */
export type PrintLevels = readonly [gain: number, contrast: number];
export const PLAIN_LEVELS: PrintLevels = [1, 1];

/** A direction leant toward another by a share of it. */
const leaned = (a: V3, toward: V3, k: number): V3 => {
  const l = Math.hypot(...toward) || 1;
  const q = a.map((x, i) => x + (toward[i] / l) * k) as V3;
  const m = Math.hypot(...q) || 1;
  return q.map((x) => x / m) as V3;
};
/** Where the key lamp stands for print: nearer the eye than in the lit picture, so that more of the model is paper than ink. */
export const printKey = (pose: Pick<SculpturePose, "key" | "eye" | "centre" | "open">): V3 => leaned(pose.key, pose.eye.map((x, i) => x - pose.centre[i]) as V3, 1.7 - 0.6 * pose.open);

const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** What share of the light on its face (by area) is to be ink, and what share is to be paper; the light that makes them so (poster/shader.ts `toneOf`, with a middling paint). */
export const INK = { share: 0.2, at: 0.34 } as const;
export const PAPER = { share: 0.36, at: 0.5 } as const;
/** (not lower: what is flat and faces the lamp stays paper, instead of turning to dots all over) */
export const PRINT_GAIN = { least: 0.7, most: 2.6 } as const;
const CONTRAST = { least: 0.7, most: 1.5 } as const;

/** How many places of a model are looked at (in a shut bud one in fifteen of them is one the wall sees). */
const LOOKS = 6000;
interface Look {
  /** of the vertex it is read at */
  vertex: number;
  node: number;
}
interface Looks {
  at: Look[];
  /** the area each of them stands for */
  area: number;
}
const chosen = new WeakMap<SculptureMesh, Map<string, Looks>>();
/**
 * Where a model is looked at: evenly over its surface, not triangle by triangle, or the one large side of a record
 * player would be missed among the thousands that make its knobs. (Once for each of its two shapes.)
 */
function looksAt(mesh: SculptureMesh, u16: Uint16Array, step: number, place: number, samples: number): Looks {
  let all = chosen.get(mesh);
  if (!all) chosen.set(mesh, (all = new Map()));
  const key = `${place}|${samples}`;
  let out = all.get(key);
  if (out) return out;
  const alone = mesh.nodes.every((n) => n.aside);
  const areas = new Float32Array(mesh.indices.length / 3);
  let whole = 0;
  const every = (each: (corner: number, node: number) => void) =>
    mesh.nodes.forEach((n, i) => {
      if ((n.aside && !alone) || n.glass || n.printed === false) return;
      for (let t = n.first; t < n.first + n.count; t += 3) each(t, i);
    });
  every((t) => {
    const [a, b, c] = [mesh.indices[t] * step + place, mesh.indices[t + 1] * step + place, mesh.indices[t + 2] * step + place];
    const [bx, by, bz] = [u16[b] - u16[a], u16[b + 1] - u16[a + 1], u16[b + 2] - u16[a + 2]];
    const [cx, cy, cz] = [u16[c] - u16[a], u16[c + 1] - u16[a + 1], u16[c + 2] - u16[a + 2]];
    whole += areas[t / 3] = Math.sqrt((by * cz - bz * cy) ** 2 + (bz * cx - bx * cz) ** 2 + (bx * cy - by * cx) ** 2);
  });
  const area = whole / samples;
  const at: Look[] = [];
  let sum = 0;
  every((t, node) => {
    sum += areas[t / 3];
    // (a large one is looked at several times, at each of its corners in turn)
    while (area > 0 && at.length < samples && (at.length + 0.5) * area < sum) at.push({ vertex: mesh.indices[t + (at.length % 3)], node });
  });
  all.set(key, (out = { at, area }));
  return out;
}

/** The light on every part of the model one sees, as [light, area] — what shader.ts calls `tone` before its paint. */
export function lightSeen(mesh: SculptureMesh, pose: SculpturePose, looks: number, samples = LOOKS): [number, number][] {
  const d = mesh.baked;
  if (!d) return [];
  const u16 = new Uint16Array(d.bytes);
  const i16 = new Int16Array(d.bytes);
  const i8 = new Int8Array(d.bytes);
  const step = d.stride / 2;
  const two = d.poses === 2 && looks > 0.5;
  const [place, normal, answer] = two ? [14, 18, 44] : [0, 4, 20];
  const eye = pose.eye.map((x, i) => x - pose.centre[i]) as V3;
  const far = Math.hypot(...eye) || 1;
  const toEye = eye.map((x) => x / far) as V3;
  const key = printKey(pose);
  const { at, area } = looksAt(mesh, u16, step, place, samples);
  // the lamp and the eye, both as each part's own answer to light knows them
  const parts = pose.nodes.map((m) => {
    const size = Math.hypot(m[0], m[1], m[2]) || 1;
    const own = (w: V3) => [0, 1, 2].map((c) => (m[c * 4] * w[0] + m[c * 4 + 1] * w[1] + m[c * 4 + 2] * w[2]) / size);
    return { size, asked: lightsOn(m, key, toEye, new Float32Array(27)), key: own(key), eye: own(toEye) };
  });
  const out: [number, number][] = [];
  // (how a slope answers a lamp with nothing in its way: what is missing of it is in shadow, or hidden from the eye)
  const free = (cos: number) => Math.max(0.05, 0.25 * (1 + 1.7 * cos + 0.375 * (3 * cos * cos - 1)));
  for (const { vertex, node } of at) {
    const { size, asked, key: k, eye: e } = parts[node];
    const v = vertex * step;
    let [x, y] = [i16[v + normal] / 2047, i16[v + normal + 1] / 2047];
    const z = 1 - Math.abs(x) - Math.abs(y);
    const f = Math.max(-z, 0);
    x += x >= 0 ? -f : f;
    y += y >= 0 ? -f : f;
    const l = Math.hypot(x, y, z) || 1;
    const facing = (x * e[0] + y * e[1] + z * e[2]) / l;
    if (facing <= 0.02) continue;
    const q = u16[v + place + 3] / 4095;
    const open = q * q * OPEN_MOST;
    let lit = asked[0];
    let seen = asked[1];
    for (let j = 0; j < 8; j++) {
      const r = (i8[vertex * d.stride + answer + j] / 127) * RATIO_MOST;
      lit += r * asked[(j + 1) * 3];
      seen += r * asked[(j + 1) * 3 + 1];
    }
    lit = Math.max(0, lit * open);
    seen = Math.max(0, seen * open);
    const nk = (x * k[0] + y * k[1] + z * k[2]) / l;
    const sh = ramp(0.35, 0.8, lit / free(nk));
    const weight = area * size * size * facing * ramp(0.25, 0.7, seen / free(facing));
    if (weight > 0) out.push([(lit / Math.max(open, 0.06)) * (0.45 + 0.55 * sh) * 0.8 + Math.max(0, nk) * sh * 0.15, weight]);
  }
  return out;
}

/** The light below which this share of the area lies. */
export function lightAt(sorted: readonly (readonly [number, number])[], share: number): number {
  const all = sorted.reduce((s, x) => s + x[1], 0);
  let sum = 0;
  for (const [t, w] of sorted) {
    sum += w;
    if (sum >= all * share) return t;
  }
  return sorted.at(-1)?.[0] ?? 0;
}

/** The levels of one pose. */
export function levelsOf(seen: [number, number][]): PrintLevels {
  if (!seen.length) return PLAIN_LEVELS;
  seen.sort((a, b) => a[0] - b[0]);
  const held = (x: number, r: { least: number; most: number }) => Math.min(r.most, Math.max(r.least, x));
  const [lo, hi] = [lightAt(seen, INK.share), lightAt(seen, 1 - PAPER.share)].map((x) => Math.max(x, 0.01));
  return [held(PAPER.at / hi, PRINT_GAIN), held(Math.log(INK.at / PAPER.at) / Math.min(-1e-3, Math.log(lo / hi)), CONTRAST)];
}

const measured = new WeakMap<SculptureMesh, Map<string, PrintLevels>>();
/** The two poses a view is measured in, shut and open. `left` = the model stands left of the words: its camera and its lamp are the other way round (pose.ts). */
export const measuredIn = (s: Sculpture, mesh: SculptureMesh, open: 0.3 | 0.85, left: boolean): SculpturePose =>
  poseSculpture(s, { time: 0, open, light: 0.6, turn: 0, songProgress: 0.5, pulse: 0, zone: left ? [0.54, 0.3, 0.96, 0.7] : [0.04, 0.3, 0.46, 0.7], aspect: 16 / 9 }, mesh);
/** The levels of a view in one of the two (once). */
export function levelsIn(s: Sculpture, mesh: SculptureMesh, wide: boolean, left = false): PrintLevels {
  let views = measured.get(mesh);
  if (!views) measured.set(mesh, (views = new Map()));
  const { yaw, pitch } = s.camera;
  const view = `${yaw}|${pitch}|${left}|${wide}`;
  let out = views.get(view);
  if (!out) {
    if (views.size > 512) views.clear();
    views.set(view, (out = levelsOf(lightSeen(mesh, measuredIn(s, mesh, wide ? 0.85 : 0.3, left), wide ? 1 : 0))));
  }
  return out;
}
/**
 * How a model made in Blender is exposed for print. Every sheet turns it another way, so each view is measured
 * for itself: what a sheet looks like must not depend on which sheet a window happened to print first.
 */
export function exposure(s: Sculpture, mesh: SculptureMesh, open: number, left = false): PrintLevels {
  const [shut, wide] = [levelsIn(s, mesh, false, left), levelsIn(s, mesh, true, left)];
  return [shut[0] + (wide[0] - shut[0]) * open, shut[1] + (wide[1] - shut[1]) * open];
}
