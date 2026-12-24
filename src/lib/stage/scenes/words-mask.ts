// How the picture makes way for the line on screen: one shape for the scene programs, the lit models,
// the monument, the AI still, and the light that is added on top (the finish and the lamps).
//
// Round 46: it used to be the box itself, feathered by `soft` on every side. On a picture that is one
// broad glow (a skyline against a lit sky) that was a dark rectangle with corners, cut out of the light.
// Now the light falls away from the words round and wide, in heights of the frame, so it is a soft
// dark with no edge anybody can point at.

/** The widest it gets (the falloff's sigma, in heights of the frame), and how `soft` leads there. */
export const WORDS_FALL = { least: 0.06, per: 2.6, most: 0.2 } as const;

/**
 * `float wordsMask(vec2 uv, float soft)`: 1 over the words' box, half gone 0.83 sigma outside it, 0 with
 * no line. `soft` says how gently: 0.02 stays close (thin strokes, windows), 0.05 and up is for broad light.
 * @param aspect the shader's own way to say width / height
 */
export function wordsMaskGlsl(aspect: string): string {
  return /* glsl */ `float wordsMask(vec2 uv, float soft) {
  if (uTypeAmt < 0.002 || uTypeBox.z <= uTypeBox.x || uTypeBox.w <= uTypeBox.y) return 0.0;
  vec2 d = max(max(uTypeBox.xy - uv, uv - uTypeBox.zw), 0.0) * vec2(${aspect}, 1.0);
  float s = min(${WORDS_FALL.least} + ${WORDS_FALL.per} * soft, ${WORDS_FALL.most});
  return exp(-dot(d, d) / (s * s)) * uTypeAmt;
}`;
}

export const WORDS_MASK = wordsMaskGlsl("uRes.x / max(uRes.y, 1.0)");

/** The same on the CPU (the scene programs' evaluator): `box` is x0, y0, x1, y1 in uv, y up. */
export function wordsMaskAt(uv: readonly number[], soft: number, box: readonly number[], amount: number, aspect: number): number {
  if (amount < 0.002 || box[2] <= box[0] || box[3] <= box[1]) return 0;
  const dx = Math.max(box[0] - uv[0], uv[0] - box[2], 0) * aspect;
  const dy = Math.max(box[1] - uv[1], uv[1] - box[3], 0);
  const s = Math.min(WORDS_FALL.least + WORDS_FALL.per * soft, WORDS_FALL.most);
  return Math.exp(-(dx * dx + dy * dy) / (s * s)) * amount;
}

/**
 * `float clearOf(vec2 uv)`: how much of the light a pass adds is left at uv, 1 − the words' amount on their box
 * (uBox, uBoxAmt) and all of it well away from them. The same fall as broad light in the picture itself: when the
 * two differed, a glow ended in a straight line where the picture under it had already gone dark.
 */
export const CLEAR_OF_WORDS = /* glsl */ `float clearOf(vec2 uv) {
  vec2 d = max(max(uBox.xy - uv, uv - uBox.zw), 0.0) * vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  return 1.0 - uBoxAmt * exp(-dot(d, d) / ${(WORDS_FALL.most * WORDS_FALL.most).toFixed(4)});
}`;

export function clearOfWords(uv: readonly number[], box: readonly number[], amount: number, aspect: number): number {
  const dx = Math.max(box[0] - uv[0], uv[0] - box[2], 0) * aspect;
  const dy = Math.max(box[1] - uv[1], uv[1] - box[3], 0);
  return 1 - amount * Math.exp(-(dx * dx + dy * dy) / (WORDS_FALL.most * WORDS_FALL.most));
}
