// 雕塑畫面: where one looks from. A long lens far back, almost still: it breathes a little with the slow
// phase and comes closer as the piece opens. What swings with the beat is the piece, seen from here: the lens goes round
// it by those degrees, the room behind and the words stay. On a tall canvas the piece takes the half the words leave.

import type { V3 } from "./light";
import type { MonumentState } from "./state";

export interface MonumentCamera {
  eye: V3;
  view: Float32Array;
  vp: Float32Array;
}

/** Half the vertical field of view, and the distance it is composed for. */
const HALF_FOV = (15 * Math.PI) / 180;
export const DISTANCE = 12.6;
/** Where the weight of a piece sits (forms.ts), in its own units. */
const WEIGHT: readonly [number, number] = [2.7, 0.5];

const mul = (a: Float32Array, b: Float32Array): Float32Array => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};

/**
 * `aspect` = width / height. `mirror` puts the piece on the left. On a tall canvas a mirrored piece
 * stands in the upper half (the words' zone is then the lower one, program/model.ts canvasZone).
 */
export function camera(s: Pick<MonumentState, "phase" | "open"> & { turn?: number }, aspect: number, mirror: boolean): MonumentCamera {
  const p = s.phase * Math.PI * 2;
  const tall = aspect < 0.8;
  const half = Math.tan(HALF_FOV);
  // a very wide wall comes closer instead of showing where the piece ends
  const wide = Math.min(1, 8.6 / (half * DISTANCE * aspect));
  const far = tall ? 1.42 : wide;
  const at: V3 = [0.1, 0.1, 0];
  const rest: V3 = [0.55 * Math.sin(p) - 0.4, 0.25 * Math.cos(p) - 0.35, (DISTANCE - 1.2 * s.open) * far];
  const w = ((s.turn ?? 0) * Math.PI) / 180;
  const eye: V3 = [at[0] + (rest[0] - at[0]) * Math.cos(w) + rest[2] * Math.sin(w), rest[1], rest[2] * Math.cos(w) - (rest[0] - at[0]) * Math.sin(w)];
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cr = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nm = (v: V3): V3 => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const dt = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = nm(sub(eye, at));
  const x = nm(cr([0, 1, 0], z));
  const y = cr(z, x);
  const view = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dt(x, eye), -dt(y, eye), -dt(z, eye), 1]);
  const f = 1 / half;
  const near = 0.5;
  const end = 70;
  // the lens is shifted, not turned, to seat the piece: its perspective stays the one it is drawn for
  const reach = half * DISTANCE * far;
  let sx = 0;
  let sy = 0;
  if (tall) {
    sx = -WEIGHT[0] / (reach * aspect) + 0.06;
    sy = -WEIGHT[1] / reach + (mirror ? 0.42 : -0.40);
  } else if (aspect > 1.9) sx = 0.45 - WEIGHT[0] / (reach * aspect);
  const flip = mirror ? -1 : 1;
  const proj = new Float32Array([(flip * f) / aspect, 0, 0, 0, 0, f, 0, 0, -flip * sx, -sy, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0]);
  return { eye, view, vp: mul(proj, view) };
}
