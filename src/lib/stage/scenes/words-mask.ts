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
 * From one line to the next it is over both places for a moment (words-place.ts): `uTypeMove` says how far the light
 * has made way for this one, and how much is clear still where the one before it was (`uTypeWas`).
 * @param aspect the shader's own way to say width / height
 */
export function wordsMaskGlsl(aspect: string): string {
  return /* glsl */ `float wordsMask(vec2 uv, float soft) {
  if (uTypeAmt < 0.002 || uTypeBox.z <= uTypeBox.x || uTypeBox.w <= uTypeBox.y) return 0.0;
  vec2 k = vec2(${aspect}, 1.0) / min(${WORDS_FALL.least} + ${WORDS_FALL.per} * soft, ${WORDS_FALL.most});
  vec2 d = max(max(uTypeBox.xy - uv, uv - uTypeBox.zw), 0.0) * k;
  vec2 e = max(max(uTypeWas.xy - uv, uv - uTypeWas.zw), 0.0) * k;
  float here = uTypeMove.x * exp(-dot(d, d));
  float was = uTypeMove.y * exp(-dot(e, e));
  return (here + was - here * was) * uTypeAmt;
}`;
}

export const WORDS_MASK = wordsMaskGlsl("uRes.x / max(uRes.y, 1.0)");

/** The pictures composed before round 46 carry a mask of their own, a feathered box that jumped with every line… */
const OWN_MASK = /float koMask\(vec2 uv\) \{[^{}]*return a\.x \* a\.y \* b\.x \* b\.y \* uTypeAmt;\s*\}/;
/** …and so did the gaps the bars leave for the words. */
const OWN_GAPS = "under * step(hash11(id * 2.9 + floor(sy) * 1.3), uTypeAmt)";
/** (as wide as the one it stands in for: a picture made with that keeps its light, and a chorus stays as bright) */
export const KO_MASK = "float koMask(vec2 uv) { return wordsMask(uv, 0.015); }";
export const KO_GAPS = "step(0.002 + 0.998 * hash11(id * 2.9 + floor(sy) * 1.3), wordsMask(cuv, 0.0))";

/** A stored program as it is compiled: with this one mask in place of its own, every line of it where it was. */
export function withWordsMask(code: string): string {
  return code.replace(OWN_MASK, (own) => KO_MASK + "\n".repeat(own.split("\n").length - 1)).replace(OWN_GAPS, KO_GAPS);
}

/** Where the line before this one was, and how the light goes from there to here (words-place.ts). */
export interface HandOver {
  was: readonly [number, number, number, number];
  /** [how far the light has made way for this line, how much is clear still where the one before it was] */
  move: readonly [number, number];
}

/** The words have been in their place all along. */
export const SETTLED: HandOver = { was: [0, 0, 0, 0], move: [1, 0] };

/** How much of the light is off at uv, with the falloff `s` heights of the frame wide around the one place and the other. */
function offAt(uv: readonly number[], box: readonly number[], s: number, aspect: number, over: HandOver): number {
  const fall = (b: readonly number[]) => {
    const dx = Math.max(b[0] - uv[0], uv[0] - b[2], 0) * aspect;
    const dy = Math.max(b[1] - uv[1], uv[1] - b[3], 0);
    return Math.exp(-(dx * dx + dy * dy) / (s * s));
  };
  const here = over.move[0] * fall(box);
  const was = over.move[1] * fall(over.was);
  return here + was - here * was;
}

/** The same on the CPU (the scene programs' evaluator): `box` is x0, y0, x1, y1 in uv, y up. */
export function wordsMaskAt(uv: readonly number[], soft: number, box: readonly number[], amount: number, aspect: number, over: HandOver = SETTLED): number {
  if (amount < 0.002 || box[2] <= box[0] || box[3] <= box[1]) return 0;
  return offAt(uv, box, Math.min(WORDS_FALL.least + WORDS_FALL.per * soft, WORDS_FALL.most), aspect, over) * amount;
}

/**
 * `float clearOf(vec2 uv)`: how much of the light a pass adds is left at uv, 1 − uBoxAmt on the words' box (uBox) and
 * all of it well away from them. The same fall as broad light in the picture itself, and the same way from one line
 * to the next (uWas, uMove): when the two differed, a glow ended in a straight line where the picture under it had
 * already gone dark.
 */
export const CLEAR_OF_WORDS = /* glsl */ `float clearOf(vec2 uv) {
  vec2 k = vec2(uRes.x / max(uRes.y, 1.0), 1.0) / ${WORDS_FALL.most.toFixed(2)};
  vec2 d = max(max(uBox.xy - uv, uv - uBox.zw), 0.0) * k;
  vec2 e = max(max(uWas.xy - uv, uv - uWas.zw), 0.0) * k;
  float here = uMove.x * exp(-dot(d, d));
  float was = uMove.y * exp(-dot(e, e));
  return 1.0 - uBoxAmt * (here + was - here * was);
}`;

export function clearOfWords(uv: readonly number[], box: readonly number[], amount: number, aspect: number, over: HandOver = SETTLED): number {
  return 1 - amount * offAt(uv, box, WORDS_FALL.most, aspect, over);
}
