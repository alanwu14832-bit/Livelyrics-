// 立體主角: column-major 4 × 4 matrices (the layout WebGL takes) as plain number arrays, enough of them
// for a small scene graph. The hall's venue/mat4.ts has the camera functions this shares.

import type { V3 } from "./spec";

export type M4 = Float64Array;
const RAD = Math.PI / 180;

export function identity(): M4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** a · b (b acts first). */
export function mul(a: ArrayLike<number>, b: ArrayLike<number>): M4 {
  const m = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return m;
}

export function translate(v: readonly number[]): M4 {
  const m = identity();
  m[12] = v[0];
  m[13] = v[1];
  m[14] = v[2];
  return m;
}

export function scaling(v: readonly number[]): M4 {
  const m = identity();
  m[0] = v[0];
  m[5] = v[1];
  m[10] = v[2];
  return m;
}

/** A rotation of `deg` degrees about `axis` (any length; a zero axis is y). */
export function axisTurn(axis: readonly number[], deg: number): M4 {
  let [x, y, z] = axis;
  const l = Math.hypot(x, y, z);
  if (l < 1e-9) [x, y, z] = [0, 1, 0];
  else {
    x /= l;
    y /= l;
    z /= l;
  }
  const s = Math.sin(deg * RAD);
  const c = Math.cos(deg * RAD);
  const k = 1 - c;
  const m = identity();
  m[0] = x * x * k + c;
  m[1] = y * x * k + z * s;
  m[2] = z * x * k - y * s;
  m[4] = x * y * k - z * s;
  m[5] = y * y * k + c;
  m[6] = z * y * k + x * s;
  m[8] = x * z * k + y * s;
  m[9] = y * z * k - x * s;
  m[10] = z * z * k + c;
  return m;
}

/** Turns about z, then x, then y (degrees): rot [x, y, z] reads as pitch, heading, roll. */
export function euler(r: readonly number[]): M4 {
  let m = identity();
  if (r[1]) m = mul(m, axisTurn([0, 1, 0], r[1]));
  if (r[0]) m = mul(m, axisTurn([1, 0, 0], r[0]));
  if (r[2]) m = mul(m, axisTurn([0, 0, 1], r[2]));
  return m;
}

export function placed(at: readonly number[], rot: readonly number[], scale: readonly number[] = [1, 1, 1]): M4 {
  return mul(mul(translate(at), euler(rot)), scaling(scale));
}

/** The inverse of an affine matrix (its upper 3 × 3 may scale and shear). */
export function invert(m: ArrayLike<number>): M4 {
  const [a, b, c, , d, e, f, , g, h, i] = Array.from(m);
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  const o = identity();
  o[0] = A / det;
  o[1] = (c * h - b * i) / det;
  o[2] = (b * f - c * e) / det;
  o[4] = B / det;
  o[5] = (a * i - c * g) / det;
  o[6] = (c * d - a * f) / det;
  o[8] = C / det;
  o[9] = (b * g - a * h) / det;
  o[10] = (a * e - b * d) / det;
  for (let r = 0; r < 3; r++) o[12 + r] = -(o[r] * m[12] + o[4 + r] * m[13] + o[8 + r] * m[14]);
  return o;
}

export function point(m: ArrayLike<number>, x: number, y: number, z: number): V3 {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

/** The determinant's sign of the upper 3 × 3 (−1 = the matrix mirrors). */
export function handed(m: ArrayLike<number>): 1 | -1 {
  const d = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  return d < 0 ? -1 : 1;
}

export const norm = (v: readonly number[]): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
};
export const cross3 = (a: readonly number[], b: readonly number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot3 = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub3 = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** The same seeded draw everywhere (server, stage, export): 0–1. */
export function draw(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
