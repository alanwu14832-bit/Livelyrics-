// 街頭招牌 (round 46, poster/signs.ts): the line that runs round a sign, and the chevrons on one without words. The type
// pass draws them on the boards that hold the words (scenes/type.ts), the sheet's own shader on the ones that hang
// beside a picture (shader.ts): one formula for both. Common GLSL ES 1.00 / 3.00 subset.

/** `e`: a pixel, in the unit of everything else (heights of the wall). */
export const SIGNS_GLSL = /* glsl */ `
// q: from the middle of a board; h: half the size of the line's outer edge; m: how thick it is, from dash to dash, how
// much of that is dash, how far they have come (of that); way: clockwise 1 or -1. x 1 on the line, y 1 on a dash of it
vec2 rimAt(vec2 q, vec2 h, vec4 m, float way, float e) {
  vec2 d = abs(q) - h;
  // along the edge, clockwise from the upper left corner
  float s = d.y > d.x ? (q.y > 0.0 ? q.x + h.x : 3.0 * h.x + 2.0 * h.y - q.x) : (q.x > 0.0 ? 2.0 * h.x + h.y - q.y : 4.0 * h.x + 3.0 * h.y + q.y);
  float round_ = 4.0 * (h.x + h.y);
  float k = max(1.0, floor(round_ / m.y + 0.5)) / round_;
  float x = abs(fract(s * k - way * m.w - 0.5 * m.z + 0.5) - 0.5) - 0.5 * m.z;
  float w = 0.75 * e;
  return vec2(1.0 - smoothstep(-w, w, abs(max(d.x, d.y) + 0.5 * m.x) - 0.5 * m.x), 1.0 - smoothstep(-w, w, x / k));
}
// q: from the middle of the first chevron, x the way they point; r: half as tall as one is, from one to the next, how
// many there are; b: how broad the four beats' are, along x. 1 on one of them
float rowAt(vec2 q, vec3 r, vec4 b, float e) {
  // (their arms lean by 45 degrees: along this line all of them are upright bars)
  float x = q.x + abs(q.y) - 0.5 * r.x;
  float i = clamp(floor(x / r.y + 0.5), 0.0, r.z - 1.0);
  float n = mod(i, 4.0);
  float broad = n < 0.5 ? b.x : n < 1.5 ? b.y : n < 2.5 ? b.z : b.w;
  float w = 0.75 * e;
  return (1.0 - smoothstep(-w, w, (abs(x - i * r.y) - 0.5 * broad) * 0.70710678)) * (1.0 - smoothstep(-w, w, abs(q.y) - r.x));
}`;
