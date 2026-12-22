// 立體主角: the backdrops. The picture behind a model is still a scene program (it goes through the same
// validator, probe and renderer), but its job is only to give the model a place: a dark air, one soft
// light behind it, and something of the song's weather. The model casts its own floor.

export const SETS = ["studio", "night", "mist", "sea", "rays", "rain", "bloom", "spots"] as const;
export type SetId = (typeof SETS)[number];

export const SET_LABEL: Record<SetId, string> = {
  studio: "攝影棚的一盞背光",
  night: "有星塵的夜色",
  mist: "慢慢流動的霧",
  sea: "海平線與水光",
  rays: "從高處灑下的光束",
  rain: "細雨",
  bloom: "一圈圈化開的光暈",
  spots: "鏡球灑在牆上的光點",
};

const COMMON = `
float gate(float x) { float t = clamp((x - 0.3) / 0.5, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec3 full(vec3 c) { return c / max(max(c.r, max(c.g, c.b)), 0.04); }
// the middle of the room the model stands in: beside the words, or over / under them
vec2 roomAt() {
  if (aspect() < 0.8 || uZone.z - uZone.x >= 0.6) return vec2(0.5, 1.0 - uZone.w >= uZone.y ? 0.5 * (uZone.w + 0.98) : 0.5 * (uZone.y + 0.02));
  return zoneCenter().x < 0.5 ? vec2(0.5 * (uZone.z + 0.99), 0.5) : vec2(0.5 * (uZone.x + 0.01), 0.5);
}
float away(vec2 uv, vec2 at) { vec2 d = (uv - at) * vec2(aspect(), 1.0); return length(d / (aspect() < 0.8 ? 0.62 : 1.0)); }
`;

const BODY: Record<SetId, string> = {
  studio: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  float lamp = exp(-r * r * mix(9.0, 3.4, open));
  // a second, lower lamp from the far side: the wall is never one flat pool
  vec2 d = (uv - at - vec2(at.x > 0.5 ? 0.16 : -0.16, -0.3)) * vec2(aspect(), 1.0);
  float low = exp(-dot(d, d) * 7.0) * 0.4;
  return mix(uPri, uAcc, 0.3 * lamp + 0.4 * low) * (lamp * (0.16 + 0.5 * open) + low * (0.1 + 0.4 * open)) * (0.55 + 0.6 * light);
}`,
  night: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  vec3 c = uPri * exp(-r * r * mix(10.0, 3.8, open)) * (0.12 + 0.42 * open) * (0.55 + 0.6 * light);
  vec2 q = uv * vec2(aspect(), 1.0);
  // the sky ends where the model's floor begins
  float sky = aspect() < 0.8 ? smoothstep(at.y - 0.1, at.y + 0.06, uv.y) : smoothstep(0.24, 0.46, uv.y);
  for (int i = 0; i < 3; i++) {
    float k = 9.0 + 8.0 * float(i);
    vec2 s = q * k + vec2(uTime * 0.012 * (1.0 + float(i)), -uTime * 0.02);
    vec2 id = floor(s);
    vec2 o = vec2(hash12(id + 3.1), hash12(id + 17.7)) * 0.7 + 0.15;
    float d = length(fract(s) - o);
    float on = step(0.72 - 0.22 * open, hash12(id + 41.0)) * (0.55 + 0.45 * sin(uTime * (0.3 + hash12(id)) + hash12(id + 5.0) * 6.28));
    c += mix(uAcc, uPri, hash12(id + 9.0)) * smoothstep(0.05, 0.0, d) * on * (0.35 + 0.4 * open) * sky;
  }
  return c;
}`,
  mist: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  vec2 q = uv * vec2(aspect(), 1.0);
  float n = fbm3(q * vec2(1.5, 3.2) + vec2(uTime * 0.03, uTime * 0.012));
  float m = fbm3(q * vec2(2.6, 5.4) + vec2(-uTime * 0.022, n * 1.4));
  float bank = smoothstep(0.1, 0.95, n * 0.6 + m * 0.6);
  float lamp = exp(-r * r * mix(8.0, 3.0, open));
  // the light fills the air between the banks: thin places are darker, never holes
  return mix(uPri, uAcc, 0.35 * m) * (bank * (0.03 + 0.06 * open) * exp(-r * 1.1) + lamp * (0.42 + 0.58 * bank) * (0.15 + 0.46 * open)) * (0.55 + 0.6 * light);
}`,
  sea: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  // the last light over the horizon; the water itself is the model's floor
  float h = aspect() < 0.8 ? at.y : 0.5;
  float d = uv.y - h;
  float across = exp(-pow((uv.x - at.x) * aspect() * mix(1.7, 1.05, open), 2.0));
  float band = exp(-abs(d) * (d > 0.0 ? mix(9.0, 4.6, open) : 7.0));
  float cloud = 0.7 + 0.6 * vnoise(vec2(uv.x * aspect() * 2.2 + uTime * 0.02, uv.y * 13.0));
  vec3 c = mix(uPri, uAcc, 0.6 * band) * band * across * cloud;
  return (c * (0.2 + 0.62 * open) + uPri * exp(-r * r * 4.0) * (0.03 + 0.16 * open)) * (0.55 + 0.6 * light);
}`,
  rays: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  vec2 src = vec2(at.x + (at.x > 0.5 ? -0.2 : 0.2) / max(aspect(), 1.0), 1.25);
  vec2 d = (uv - src) * vec2(aspect(), 1.0);
  float a = atan(d.x, -d.y);
  float b = 0.0;
  for (int i = 0; i < 5; i++) {
    float f = float(i);
    float c = (f - 2.0) * 0.17 + 0.05 * sin(uTime * (0.09 + 0.02 * f) + f * 2.1);
    b += exp(-pow((a - c) / (0.028 + 0.012 * f), 2.0)) * (0.55 + 0.45 * sin(f * 1.7 + uTime * 0.13));
  }
  float dust = 0.75 + 0.5 * vnoise(uv * vec2(aspect(), 1.0) * 5.0 + uTime * 0.05);
  float fall = smoothstep(1.7, 0.3, length(d));
  return mix(uPri, uAcc, 0.25) * (b * fall * dust * (0.07 + 0.26 * open) + exp(-r * r * mix(9.0, 4.0, open)) * (0.08 + 0.3 * open)) * (0.55 + 0.6 * light);
}`,
  rain: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  vec3 c = uPri * exp(-r * r * mix(9.0, 3.6, open)) * (0.14 + 0.44 * open) * (0.55 + 0.6 * light);
  // three depths of fine streaks: thin, slanted, fading at both ends, each falling at its own pace
  for (int i = 0; i < 3; i++) {
    float f = float(i);
    vec2 s = vec2((uv.x * aspect() + uv.y * 0.09) * (70.0 + 46.0 * f), uv.y * (1.5 + 0.5 * f));
    float col = floor(s.x);
    s.y += uTime * (1.5 + 0.6 * f + 0.7 * hash11(col + f * 31.0)) + hash11(col * 1.7 + f) * 9.0;
    float y = fract(s.y);
    float on = step(0.8 - 0.22 * open, hash12(vec2(col, floor(s.y)) + f * 7.0));
    float line = smoothstep(0.26, 0.0, abs(fract(s.x) - 0.5)) * smoothstep(0.05, 0.32, y) * smoothstep(0.5, 0.36, y);
    c += mix(uAcc, uPri, 0.55) * line * on * (0.1 + 0.16 * open) * (1.0 - 0.26 * f) * (0.35 + 0.65 * exp(-r * 1.4));
  }
  return c;
}`,
  bloom: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  float a = atan((uv.y - at.y), (uv.x - at.x) * aspect() + 0.0001);
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    float k = fract(uTime * 0.035 + f * 0.25);
    float edge = 0.12 + k * mix(0.45, 0.95, open) + 0.02 * sin(a * (3.0 + f) + uTime * 0.2);
    c += mix(uPri, uAcc, k) * smoothstep(edge, edge - 0.3, r) * (1.0 - k) * k * 1.9;
  }
  return (c * (0.1 + 0.38 * open) + uPri * exp(-r * r * mix(11.0, 5.0, open)) * (0.1 + 0.26 * open)) * (0.55 + 0.6 * light);
}`,
  spots: `
vec3 air(vec2 uv, vec2 at, float r, float open, float light) {
  vec2 d = (uv - at) * vec2(aspect(), 1.0);
  vec3 c = uPri * exp(-r * r * mix(9.0, 3.4, open)) * (0.13 + 0.36 * open);
  // each tile throws one soft spot: rows of them wheel slowly round the ball, one row against the next
  float a = atan(d.y, d.x + 0.0001) / 6.2831853;
  for (int i = 0; i < 6; i++) {
    float f = float(i);
    float n = 10.0 + 5.0 * f;
    float w = a * n + uTime * (0.045 + 0.012 * f) * mix(1.0, -0.8, mod(f, 2.0)) + f * 0.37;
    float h = hash12(vec2(mod(floor(w), n), f + 3.0));
    float ring = 0.36 + 0.19 * f + (h - 0.5) * 0.11;
    vec2 e = vec2((fract(w) - 0.5) / n * 6.2831853 * ring, (length(d) - ring) * 0.66);
    float size = mix(0.011, 0.026, fract(h * 7.3)) * (1.0 + 0.3 * f);
    float spot = smoothstep(size, size * 0.3, length(e));
    c += mix(uPri, uAcc, step(0.5, fract(h * 3.7))) * spot * step(0.5 - 0.3 * open, h) * (0.12 + 0.46 * open) * exp(-0.2 * f);
  }
  return c * (0.55 + 0.6 * light);
}`,
};

/** The backdrop's scene program for a set. */
export function setSource(set: SetId, k: { verse?: number; chorus?: number } = {}): string {
  const n = (x: number | undefined) => (Math.round(Math.min(2.4, Math.max(0.15, x ?? 1)) * 1000) / 1000).toFixed(3);
  return `// 立體主角的背景：${SET_LABEL[set]}
const float K_VERSE = ${n(k.verse)};
const float K_CHORUS = ${n(k.chorus)};
${COMMON}${BODY[set]}
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  vec2 at = roomAt();
  float open = gate(uParams.x);
  float late = open * smoothstep(0.55, 0.9, uSongProgress);
  float turned = step(2.5, uMode);
  float r = away(uv, at) / (1.0 + 0.1 * late);
  vec3 c = mix(uBg * 0.32, uBg * 0.62, smoothstep(0.0, 1.0, uv.y));
  vec3 lit = air(uv, at, r, open, uParams.z) * mix(K_VERSE, K_CHORUS, open) * (1.0 + 0.12 * late + 0.5 * turned * exp(-r * 3.0));
  // held under the wall's lit ceiling: the model is the bright thing
  float l = max(lit.r, max(lit.g, lit.b));
  lit *= (1.0 - exp(-l * 1.6)) / max(l, 0.0001) * 0.78;
  c += lit * (1.0 - 0.94 * wordsMask(uv, 0.09));
  c *= 1.0 - 0.45 * smoothstep(0.55, 1.05, length((uv - 0.5) * vec2(1.05, 1.0)) * 1.25);
  return c + (hash12(fc + fract(uTime) * 61.0) - 0.5) * 0.012;
}
`;
}
