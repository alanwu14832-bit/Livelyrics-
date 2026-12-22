// 立體主角 on the CPU: the luminance probe (program/probe.ts) measures what the audience will see, so it
// has to see the model too. The same mesh and pose as on stage, drawn small with a plain z-buffer and
// the shader's main terms (key, rim, ambient, the model's own lamps, its glow, the floor's pool of
// light) — no shadows, no reflections. Good for "how much of the wall is lit, where, and is there
// anything behind the words", not for looking at.

import type { RGB } from "../color";
import { lampColors, roleColor, type SculptureColors } from "./colors";
import { dot3, norm, point, sub3 } from "./math";
import { sculptureMesh, VERTEX_FLOATS } from "./mesh";
import { ease, poseSculpture, type PoseInput } from "./pose";
import type { Sculpture, V3 } from "./spec";

export interface SculptureRaster {
  /** the model at uv (y up): premultiplied display colour and coverage */
  at(u: number, v: number): { color: RGB; a: number };
}

const COLS = 176;
const ROWS = 99;

/** The shader's exposure (shader.ts `show`). */
function show(c: V3): RGB {
  const m = Math.max(c[0], c[1], c[2], 1e-5);
  const s = m < 0.45 ? m : 0.45 + 0.41 * (1 - Math.exp(-(m - 0.45) / 0.41));
  return [Math.sqrt(Math.max(0, (c[0] * s) / m)), Math.sqrt(Math.max(0, (c[1] * s) / m)), Math.sqrt(Math.max(0, (c[2] * s) / m))];
}

export function rasterSculpture(s: Sculpture, input: PoseInput, colors: SculptureColors): SculptureRaster {
  const mesh = sculptureMesh(s);
  const pose = poseSculpture(s, input);
  const lamps = lampColors(colors);
  const depth = new Float32Array(COLS * ROWS).fill(Infinity);
  const rgb = new Float32Array(COLS * ROWS * 3);
  const cover = new Float32Array(COLS * ROWS);
  const mats = mesh.materials.map((id) => {
    const m = s.materials[id];
    const a = roleColor(m.color, colors);
    const b = roleColor(m.tip, colors);
    return { m, base: [a[0] ** 2 * m.tone, a[1] ** 2 * m.tone, a[2] ** 2 * m.tone] as V3, tip: [b[0] ** 2 * m.tipTone, b[1] ** 2 * m.tipTone, b[2] ** 2 * m.tipTone] as V3 };
  });
  const own = s.lights.map((l) => roleColor(l.color, colors).map((x) => x * x) as V3);
  const size = pose.radius;
  const vp = pose.viewProj;
  const px = (p: V3): V3 | null => {
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    if (w < 0.02) return null;
    return [(((vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w) * 0.5 + 0.5) * COLS, (((vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w) * 0.5 + 0.5) * ROWS, (vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14]) / w];
  };
  /** one flat triangle in screen space; `add` = light on the floor (no depth, no cover) */
  const fill = (a: V3, b: V3, c: V3, col: RGB, cov: number, add: boolean) => {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - 0.5));
    const x1 = Math.min(COLS - 1, Math.ceil(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - 0.5));
    const y1 = Math.min(ROWS - 1, Math.ceil(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const qx = x + 0.5;
        const qy = y + 0.5;
        const u = ((b[0] - qx) * (c[1] - qy) - (b[1] - qy) * (c[0] - qx)) / area;
        const v = ((c[0] - qx) * (a[1] - qy) - (c[1] - qy) * (a[0] - qx)) / area;
        const w = 1 - u - v;
        if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
        const z = a[2] * u + b[2] * v + c[2] * w;
        const i = y * COLS + x;
        if (add) {
          for (let k = 0; k < 3; k++) rgb[i * 3 + k] = Math.max(rgb[i * 3 + k], col[k]);
          continue;
        }
        if (z >= depth[i]) continue;
        if (cov > 0.9) depth[i] = z;
        for (let k = 0; k < 3; k++) rgb[i * 3 + k] = rgb[i * 3 + k] * (1 - cov) + col[k] * cov;
        cover[i] = cover[i] * (1 - cov) + cov;
      }
  };

  if (s.floor !== "none") {
    // the lamps' pool on the floor, as a small grid of lit squares
    const N = 22;
    const R = size * 2.7;
    const at = (i: number, j: number): V3 => [pose.centre[0] + ((i / N) * 2 - 1) * R, 0, pose.centre[2] + ((j / N) * 2 - 1) * R];
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const c = at(i + 0.5, j + 0.5);
        const r = Math.hypot(c[0] - pose.centre[0], c[2] - pose.centre[2]) / size;
        const edge = Math.max(0, Math.min(1, (2.7 - r) / 2.2));
        const pool = Math.exp(-r * r * 0.95);
        const k = (0.004 + 0.105 * pool) * Math.max(pose.key[1], 0) * pose.keyPower * edge;
        const col = show([0, 1, 2].map((n) => (lamps.key[n] * 0.4 + lamps.fill[n] * 0.6) * k + lamps.fill[n] * pose.fill * 0.2 * pool * edge) as V3);
        const [p, q, t, u] = [px(at(i, j)), px(at(i + 1, j)), px(at(i + 1, j + 1)), px(at(i, j + 1))];
        if (p && q && t) fill(p, q, t, col, 0, true);
        if (p && t && u) fill(p, t, u, col, 0, true);
      }
  }

  const V = mesh.vertices;
  mesh.nodes.forEach((n, ni) => {
    const m = pose.nodes[ni];
    const turn = (x: number, y: number, z: number): V3 => norm([m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]);
    for (let q = n.first; q < n.first + n.count; q += 3) {
      const [i, j, k] = [mesh.indices[q] * VERTEX_FLOATS, mesh.indices[q + 1] * VERTEX_FLOATS, mesh.indices[q + 2] * VERTEX_FLOATS];
      const [a, b, c] = [point(m, V[i], V[i + 1], V[i + 2]), point(m, V[j], V[j + 1], V[j + 2]), point(m, V[k], V[k + 1], V[k + 2])];
      const [sa, sb, sc] = [px(a), px(b), px(c)];
      if (!sa || !sb || !sc) continue;
      const mid: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      const v = norm(sub3(pose.eye, mid));
      let nn = turn(V[i + 3] + V[j + 3] + V[k + 3], V[i + 4] + V[j + 4] + V[k + 4], V[i + 5] + V[j + 5] + V[k + 5]);
      const sided = V[i + 9] > 0.5;
      const face = dot3(nn, v);
      if (face < 0) {
        if (!sided) continue;
        nn = [-nn[0], -nn[1], -nn[2]];
      }
      const { m: mat, base: b0, tip } = mats[V[i + 8]] ?? mats[0];
      const g = V[i + 7];
      const ao = (V[i + 6] + V[j + 6] + V[k + 6]) / 3;
      const thru = mat.kind === "paper" ? 0.75 : mat.kind === "cloth" ? 0.25 : 0;
      const nl = dot3(nn, pose.key);
      const kd = pose.keyPower * (Math.max((nl + 0.15) / 1.15, 0) * 0.85 + thru * Math.max(-nl, 0) * 0.4);
      const rd = pose.rimPower * Math.max(dot3(nn, pose.rim), 0) * 0.7;
      const fd = pose.fill * (0.35 + 0.65 * (nn[1] * 0.5 + 0.5)) * ao;
      const metal = mat.kind === "metal";
      const col: V3 = [0, 0, 0];
      const lit = pose.lamps.map((l) => {
        const d = sub3(l.at, mid);
        const d2 = dot3(d, d) / (size * size);
        const e = norm(d);
        const cc = dot3(nn, e);
        const heart = Math.max(-dot3(v, e), 0) ** 3;
        return (l.power * (Math.max(cc, 0) + thru * Math.max(-cc, 0) * (0.25 + 1.5 * heart) + 0.06 * Math.max(ease((cc + 0.2) / 0.55), thru)) * 0.16 * pose.glow) / (0.02 + d2 * 1.6);
      });
      for (let h = 0; h < 3; h++) {
        const base = b0[h] + (tip[h] - b0[h]) * g;
        const light = lamps.key[h] * kd + lamps.rim[h] * rd + lamps.fill[h] * fd + lit.reduce((t, x, li) => t + x * own[li][h], 0);
        // metal shows the studio instead of the lamps' diffuse light: about a third of it on average
        col[h] = base * light * (metal ? 0.55 : 1) + base * mat.glow * pose.glow * (0.55 + 0.75 * Math.abs(face)) + (metal ? base * (lamps.key[h] * pose.keyPower * 0.16 + lamps.rim[h] * pose.rimPower * 0.1) : 0);
      }
      fill(sa, sb, sc, show(col), mat.kind === "glass" ? 0.12 : 1, false);
    }
  });

  return {
    at(u, v) {
      const x = Math.min(COLS - 1, Math.max(0, Math.floor(u * COLS)));
      const y = Math.min(ROWS - 1, Math.max(0, Math.floor(v * ROWS)));
      const i = y * COLS + x;
      return { color: [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]], a: cover[i] };
    },
  };
}
