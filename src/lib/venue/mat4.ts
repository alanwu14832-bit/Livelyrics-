// 場地模擬: the little linear algebra the 3D hall needs. Matrices are column-major Float32Array(16),
// as WebGL and CSS matrix3d() both take them. Right-handed, y up, the camera looks down -z.

export type Mat4 = Float32Array;
export type Vec3 = readonly [number, number, number];

export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/** The view matrix of a camera at `eye` looking along `forward` (unit), with y up. */
export function lookAlong(eye: Vec3, forward: Vec3): Mat4 {
  const f = normalize(forward);
  let s = cross(f, [0, 1, 0]);
  // looking straight up or down: any horizontal right vector will do
  s = length(s) < 1e-6 ? [1, 0, 0] : normalize(s);
  const u = cross(s, f);
  const m = new Float32Array(16);
  m[0] = s[0];
  m[4] = s[1];
  m[8] = s[2];
  m[1] = u[0];
  m[5] = u[1];
  m[9] = u[2];
  m[2] = -f[0];
  m[6] = -f[1];
  m[10] = -f[2];
  m[12] = -dot(s, eye);
  m[13] = -dot(u, eye);
  m[14] = dot(f, eye);
  m[15] = 1;
  return m;
}

/** a · b (apply b first). */
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return m;
}

/** A unit direction from yaw (0 = toward -z, positive turns right, toward +x) and pitch (positive looks up), in radians. */
export function direction(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}

/** The yaw and pitch that look from `eye` at `target`. */
export function aim(eye: Vec3, target: Vec3): { yaw: number; pitch: number } {
  const d = normalize(sub(target, eye));
  return { yaw: Math.atan2(d[0], -d[2]), pitch: Math.asin(Math.max(-1, Math.min(1, d[1]))) };
}

/** Clip-space position (x, y, z, w) of a world point. */
export function project(viewProj: Mat4, p: Vec3): [number, number, number, number] {
  const [x, y, z] = p;
  return [
    viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12],
    viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13],
    viewProj[2] * x + viewProj[6] * y + viewProj[10] * z + viewProj[14],
    viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15],
  ];
}

/**
 * The CSS matrix3d() that lays a flat element of `w` × `h` CSS pixels (transform-origin 0 0) onto a
 * rectangle in the world, as the camera `viewProj` sees it in a viewport of `vw` × `vh` CSS pixels.
 * `origin` is the rectangle's top-left corner, `right` and `down` its full edges (world units).
 * Null when any corner is at or behind the camera plane: the element cannot be drawn there.
 */
export function elementMatrix(viewProj: Mat4, vw: number, vh: number, origin: Vec3, right: Vec3, down: Vec3, w: number, h: number): string | null {
  const corners: Vec3[] = [origin, add(origin, right), add(origin, down), add(add(origin, right), down)];
  for (const c of corners) if (project(viewProj, c)[3] < 0.05) return null;
  // model: element pixels -> world (z column unused: the element is flat)
  const model = new Float32Array(16);
  model[0] = right[0] / w;
  model[1] = right[1] / w;
  model[2] = right[2] / w;
  model[4] = down[0] / h;
  model[5] = down[1] / h;
  model[6] = down[2] / h;
  model[10] = 1;
  model[12] = origin[0];
  model[13] = origin[1];
  model[14] = origin[2];
  model[15] = 1;
  // viewport: clip -> CSS pixels (y down); the clip z is dropped so the element stays in its own plane
  const viewport = new Float32Array(16);
  viewport[0] = vw / 2;
  viewport[12] = vw / 2;
  viewport[5] = -vh / 2;
  viewport[13] = vh / 2;
  viewport[15] = 1;
  const m = multiply(viewport, multiply(viewProj, model));
  // z' = z (the element's own), so nothing is clipped or re-sorted by depth
  m[2] = 0;
  m[6] = 0;
  m[10] = 1;
  m[14] = 0;
  m[8] = 0;
  m[9] = 0;
  m[11] = 0;
  return `matrix3d(${Array.from(m, (v) => (Math.abs(v) < 1e-10 ? 0 : Number(v.toPrecision(8)))).join(",")})`;
}
