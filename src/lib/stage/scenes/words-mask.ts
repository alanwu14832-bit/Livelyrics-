// The scene program and the image compositor use the same feathered lyric box.
export const WORDS_MASK = /* glsl */ `float wordsMask(vec2 uv, float soft) {
  if (uTypeAmt < 0.002 || uTypeBox.z <= uTypeBox.x || uTypeBox.w <= uTypeBox.y) return 0.0;
  vec2 lo = uTypeBox.xy - 0.02;
  vec2 hi = uTypeBox.zw + 0.02;
  vec2 a = smoothstep(lo - soft, lo + soft, uv);
  vec2 b = 1.0 - smoothstep(hi - soft, hi + soft, uv);
  return a.x * a.y * b.x * b.y * uTypeAmt;
}`;
