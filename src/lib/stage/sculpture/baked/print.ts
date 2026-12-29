// 立體主角 (round 47): the exposure of a model for print. 音樂祭看板 has three tones — paper, dots, ink — at
// fixed limits, but how much light reaches the side of a model that one sees is the model's own affair:
// a shut bud shades itself, a balloon does not. So, as a printer would, its light is measured once (on the
// surface that faces the wall, closed and open) and exposed so that about half of it falls to paper and a
// quarter to ink, whatever the model. What it is painted with is not evened out: a black guitar stays black.
//
// Pure: the light is read from the vertices (file.ts), the way shader.ts reads it.

import type { SculptureMesh } from "../mesh";
import type { SculpturePose } from "../pose";
import type { V3 } from "../spec";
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
const INK = { share: 0.2, at: 0.34 } as const;
export const PAPER = { share: 0.36, at: 0.5 } as const;
const GAIN = { least: 0.7, most: 2.6 } as const;
const CONTRAST = { least: 0.7, most: 1.5 } as const;

/** The light on every part of the model one sees, as [light, area] — what shader.ts calls `tone` before its paint. */
export function lightSeen(mesh: SculptureMesh, pose: SculpturePose, looks: number, samples = 9000): [number, number][] {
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
  const alone = mesh.nodes.every((n) => n.aside);
  const every = Math.max(1, Math.round(mesh.triangles / samples));
  const asked = new Float32Array(27);
  const out: [number, number][] = [];
  const at = (v: number, k: number) => u16[v * step + place + k];
  mesh.nodes.forEach((n, i) => {
    if ((n.aside && !alone) || n.glass || n.printed === false) return;
    const m = pose.nodes[i];
    const size = Math.hypot(m[0], m[1], m[2]) || 1;
    // the lamp and the eye, both as the part's own answer to light knows them
    lightsOn(m, key, toEye, asked);
    const own = (w: V3) => [0, 1, 2].map((c) => (m[c * 4] * w[0] + m[c * 4 + 1] * w[1] + m[c * 4 + 2] * w[2]) / size);
    const [kx, ky, kz] = own(key);
    const [ex, ey, ez] = own(toEye);
    for (let t = n.first; t < n.first + n.count; t += 3 * every) {
      const [a, b, c] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
      const [bx, by, bz] = [at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2)];
      const [cx, cy, cz] = [at(c, 0) - at(a, 0), at(c, 1) - at(a, 1), at(c, 2) - at(a, 2)];
      const area = Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx) * size * size;
      let [x, y] = [i16[a * step + normal] / 2047, i16[a * step + normal + 1] / 2047];
      const z = 1 - Math.abs(x) - Math.abs(y);
      const f = Math.max(-z, 0);
      x += x >= 0 ? -f : f;
      y += y >= 0 ? -f : f;
      const l = Math.hypot(x, y, z) || 1;
      const facing = (x * ex + y * ey + z * ez) / l;
      if (facing <= 0.02) continue;
      const q = u16[a * step + place + 3] / 4095;
      const open = q * q * OPEN_MOST;
      let lit = asked[0];
      let seen = asked[1];
      for (let k = 0; k < 8; k++) {
        const r = (i8[a * d.stride + answer + k] / 127) * RATIO_MOST;
        lit += r * asked[(k + 1) * 3];
        seen += r * asked[(k + 1) * 3 + 1];
      }
      lit = Math.max(0, lit * open);
      seen = Math.max(0, seen * open);
      // (how the same slope answers a lamp with nothing in its way: what is missing of it is in shadow, or hidden from the eye)
      const free = (cos: number) => Math.max(0.05, 0.25 * (1 + 1.7 * cos + 0.375 * (3 * cos * cos - 1)));
      const nk = (x * kx + y * ky + z * kz) / l;
      const sh = ramp(0.35, 0.8, lit / free(nk));
      const weight = area * facing * ramp(0.25, 0.7, seen / free(facing));
      if (weight > 0) out.push([(lit / Math.max(open, 0.06)) * (0.45 + 0.55 * sh) * 0.8 + Math.max(0, nk) * sh * 0.15, weight]);
    }
  });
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
  return [held(PAPER.at / hi, GAIN), held(Math.log(INK.at / PAPER.at) / Math.min(-1e-3, Math.log(lo / hi)), CONTRAST)];
}
