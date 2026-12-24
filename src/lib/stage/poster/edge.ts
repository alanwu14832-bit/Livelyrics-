// 音樂祭看板: the line in which the paper under a sheet's picture ends, towards the words. The sheet's shader lays
// the paper with it, and the model's tone picture ends there what only accompanies the model (a tram's rails, its
// wire): one formula for both, so a torn edge is the same tear in the two of them, and nothing is sawn off in
// mid-air beside it. Common GLSL ES 1.00 / 3.00 subset.

/** Inside is where normal · q < distance, q a spot of the wall in heights: x runs from where the halves meet into the picture's, y along the cut. */
export interface PaperEdge {
  /** the words are on the left (-1) or on the right (1)… */
  side: number;
  /** …and the halves meet here (uv: across a wide wall, up a tall one) */
  split: number;
  normal: [number, number];
  distance: number;
  /** the seed of how torn paper's edge wanders (-1 = it is cut straight)… */
  tear: number;
  /** …and which print of the sheet it is: the line of a tear stays, its teeth are other ones in each */
  print: number;
}

/** A half of the wall in its second colour begins this far into the picture's part (heights)… */
export const HALF_AT = 0.012;
/** …torn paper this far, leaning by up to half of `lean`. */
export const TORN = { at: 0.09, lean: 0.12 } as const;

export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

/** Needs NOISE_GLSL. `p`: heights from the middle of the wall, y up; `res` its pixels. */
export const EDGE_GLSL = /* glsl */ `
bool tallOf(vec2 res) { return res.x < res.y * 0.8; }
// the wall's two parts: x runs from the words' (below 0) to the picture's, y along the cut. On a tall
// wall the words lie over the picture, so x runs down it.
vec2 halvesOf(vec2 p, vec2 res, float side, float split) {
  float dir = side > 0.5 ? -1.0 : 1.0;
  return tallOf(res) ? vec2((split - 0.5 - p.y) * dir, p.x) : vec2((p.x - (split - 0.5) * res.x / res.y) * dir, p.y);
}
// (the line of a tear stays; its teeth are other ones in every print of the sheet)
float tear(vec2 p, vec2 n, float d, float seed, float print_) {
  float s = dot(p, vec2(-n.y, n.x));
  float rough = (vnoise(vec2(s * 3.1, seed)) - 0.5) * 0.09 + (vnoise(vec2(s * 11.0 + print_ * 3.7, seed + 5.0)) - 0.5) * 0.028 + (vnoise(vec2(s * 47.0 + print_ * 7.3, seed + 9.0)) - 0.5) * 0.009;
  return dot(p, n) - d + rough;
}`;
