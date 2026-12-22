// 雕塑畫面: the studio around the piece, in linear light. Metal has no look of its own: it is the lamps
// it reflects beside the dark it reflects, so the lamps are the design. One large feathered lamp grazes
// it, two strips stand beside that, a coloured one at the side, one behind for the edges, one far below.
// The song's palette colours them, held back: silver under a tinted light still reads as silver.

import type { RGB } from "../color";
import { hexToOklch, oklchToHex, rgbToOklch } from "../oklch";
import { parseHex } from "../color";
import { LAMPS } from "./shader";

export type V3 = [number, number, number];

export const MATERIAL_IDS = ["silver", "obsidian", "champagne", "copper", "pearl", "ice"] as const;
export type MaterialId = (typeof MATERIAL_IDS)[number];
export const MATERIAL_LABEL: Record<MaterialId, string> = {
  silver: "液態銀",
  obsidian: "黑曜石",
  champagne: "香檳金",
  copper: "玫瑰銅",
  pearl: "珍珠",
  ice: "霧面玻璃",
};

/** ice = the cold blue and teal of the first piece; song = the song's own palette, held back. */
export const TONE_IDS = ["song", "ice"] as const;
export type ToneId = (typeof TONE_IDS)[number];

const lin = (c: RGB): V3 => c.map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as V3;
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export interface Tones {
  key: V3;
  strip: V3;
  side: V3;
  rim: V3;
  under: V3;
  haze: V3;
  deep: V3;
  ceil: V3;
  /** the darks' own cast, as a factor on the finished picture */
  shade: V3;
  glow: V3;
  edge: V3;
  /** what the smoked glass takes out, per unit of thickness */
  smoke: V3;
}

const ICE: Tones = {
  key: [0.92, 0.97, 1.0],
  strip: [0.66, 0.86, 0.98],
  side: [0.36, 0.66, 0.77],
  rim: [0.5, 0.82, 0.98],
  under: [0.05, 0.2, 0.24],
  haze: [0.0048, 0.0106, 0.0138],
  deep: [0.00045, 0.0008, 0.0011],
  ceil: [0.026, 0.034, 0.039],
  shade: [0.9, 1.0, 1.045],
  glow: [0.21, 0.3, 0.33],
  edge: [0.5, 0.71, 0.78],
  smoke: [5.4, 4.3, 3.9],
};

export interface SongColors {
  bg: RGB;
  primary: RGB;
  accent: RGB;
}

/** The same roles in the song's hues. A palette without colour gets the cold one. */
export function tonesOf(tone: ToneId, c: SongColors): Tones {
  if (tone === "ice") return ICE;
  const p = rgbToOklch(c.primary);
  const a = rgbToOklch(c.accent);
  const main = p.C >= a.C * 0.55 ? p : a;
  if (main.C < 0.025) return ICE;
  const other = main === p ? a : p;
  const second = other.C < 0.03 ? main : other;
  const of = (L: number, C: number, H: number): V3 => lin(parseHex(oklchToHex({ L, C, H })));
  // how much colour the song asks for: a vivid palette tints the light more, never fully
  const k = Math.min(1, 0.55 + main.C * 2.4);
  const bg = rgbToOklch(c.bg);
  const hazeHue = bg.C > 0.03 ? bg.H : main.H;
  const one = (v: V3): V3 => mul(v, 1 / Math.max(v[0], v[1], v[2], 1e-4));
  const smokeOf = one(of(0.8, 0.07 * k, main.H));
  const shade = one(of(0.94, 0.022 * k, hazeHue));
  return {
    key: one(of(0.97, 0.02 * k, main.H)),
    strip: one(of(0.9, 0.07 * k, main.H)),
    side: mul(one(of(0.78, 0.085 * k, second.H)), 0.77),
    rim: one(of(0.86, 0.1 * k, main.H)),
    under: mul(one(of(0.66, 0.1 * k, second.H)), 0.22),
    haze: mul(one(of(0.72, 0.062 * k, hazeHue)), 0.0112),
    deep: mul(one(of(0.7, 0.05 * k, hazeHue)), 0.0009),
    ceil: mul(one(of(0.9, 0.045 * k, main.H)), 0.039),
    shade: mix([1, 1, 1], mul(shade, 1.045), 0.9),
    glow: mul(one(of(0.84, 0.075 * k, second.H)), 0.33),
    edge: mul(one(of(0.88, 0.075 * k, second.H)), 0.78),
    smoke: [3.9 + (1 - smokeOf[0]) * 4.2, 3.9 + (1 - smokeOf[1]) * 4.2, 3.9 + (1 - smokeOf[2]) * 4.2],
  };
}

export interface Material {
  F0: V3;
  body: V3;
  sheen: V3;
  rough: number;
  coat: number;
  liquid: number;
  /** the lamps' power for this material */
  power: number;
  /** its glass: how dark, how bright inside */
  smoke: number;
  glow: number;
}

const MATERIALS: Record<MaterialId, Material> = {
  silver: { F0: [0.8, 0.845, 0.875], body: [0, 0, 0], sheen: [0, 0, 0], rough: 0.088, coat: 1, liquid: 1, power: 1, smoke: 1, glow: 1 },
  obsidian: { F0: [0.13, 0.135, 0.145], body: [0.002, 0.002, 0.003], sheen: [0.1, 0.1, 0.1], rough: 0.06, coat: 1, liquid: 0.8, power: 1.9, smoke: 1.5, glow: 1.2 },
  champagne: { F0: [0.89, 0.735, 0.515], body: [0, 0, 0], sheen: [0, 0, 0], rough: 0.115, coat: 1, liquid: 0.8, power: 1, smoke: 1.05, glow: 0.9 },
  copper: { F0: [0.88, 0.56, 0.455], body: [0, 0, 0], sheen: [0, 0, 0], rough: 0.11, coat: 1, liquid: 0.85, power: 1.05, smoke: 1.1, glow: 0.9 },
  pearl: { F0: [0.11, 0.11, 0.115], body: [0.34, 0.335, 0.34], sheen: [0.45, 0.45, 0.5], rough: 0.2, coat: 1, liquid: 0.45, power: 1.05, smoke: 0.7, glow: 1.3 },
  ice: { F0: [0.06, 0.065, 0.07], body: [0.05, 0.055, 0.06], sheen: [0.7, 0.75, 0.8], rough: 0.2, coat: 0, liquid: 0.7, power: 1.25, smoke: 0.34, glow: 2.6 },
};
export const materialOf = (id: MaterialId): Material => MATERIALS[id];

/** The uniforms of the room for one frame: three vec4 arrays (shader.ts ROOM). */
export interface Lamps {
  dir: Float32Array;
  axis: Float32Array;
  /** the short axis (squared to both) */
  side: Float32Array;
  color: Float32Array;
}

/**
 * The lamps, hung for this moment. `phase` (turns) lets them drift and come back; `open` 0..1 turns
 * them up and swings the large one across the piece, so the chorus is also a sweep of light.
 */
export function hangLamps(t: Tones, m: Material, s: { phase: number; open: number; swing: number; level: number; back?: number }, form?: { at: readonly [number, number, number]; size?: readonly [number, number] }): Lamps {
  const out: Lamps = { dir: new Float32Array(LAMPS * 4), axis: new Float32Array(LAMPS * 4), side: new Float32Array(LAMPS * 4), color: new Float32Array(LAMPS * 4) };
  const sw = 0.1 * Math.sin(s.phase * Math.PI * 2) + s.swing;
  const g = (0.6 + 1.15 * s.open) * m.power * s.level;
  // in a bridge the light goes round behind it: the front falls dark, the edges stay
  const back = s.back ?? 0;
  const front = 1 - 0.78 * back;
  let i = 0;
  const hang = (at: V3, axis: V3, half: [number, number], feather: number, color: V3, power: number) => {
    const d = norm(at);
    // the axis is squared to the direction
    const k = axis[0] * d[0] + axis[1] * d[1] + axis[2] * d[2];
    const u = norm([axis[0] - d[0] * k, axis[1] - d[1] * k, axis[2] - d[2] * k]);
    out.dir.set([...d, feather], i * 4);
    out.axis.set([...u, half[0]], i * 4);
    out.side.set([...cross(d, u), 0], i * 4);
    out.color.set([color[0] * power, color[1] * power, color[2] * power, half[1]], i * 4);
    i++;
  };
  const at = form?.at ?? [-0.6, 0.74, 0.32];
  const size = form?.size ?? [1.05, 0.15];
  const key: V3 = norm([at[0] + sw, at[1], at[2]]);
  const along = cross(key, [0.25, 0.1, 1]);
  hang(key, along, [size[0], size[1]], 1, t.key, 3.6 * g * front);
  hang([key[0], key[1] - 0.1, key[2] + 0.42], along, [0.9, 0.032], 0, t.strip, 1.7 * g * front);
  hang([key[0] + 0.1, key[1] + 0.25, key[2] - 0.5], along, [0.7, 0.042], 0, t.strip, 1.35 * g * front);
  hang([0.93, 0.02 + 0.5 * sw, 0.38], [0, 1, 0], [2.0, 0.055], 0.6, t.side, 1.9 * g);
  hang([0.25, 0.4 - sw, -0.88], cross(norm([0.25, 0.4 - sw, -0.88]), [0, 1, 0]), [1.4, 0.12], 0.4, t.rim, 3.4 * g * (1 + 0.9 * back));
  hang([-0.3, -0.8, 0.5], cross(norm([-0.3, -0.8, 0.5]), [0, 0, 1]), [2.6, 0.1], 1, t.under, 1.5 * g);
  return out;
}

export { hexToOklch };
