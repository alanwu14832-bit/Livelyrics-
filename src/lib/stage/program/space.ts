// 立體空間 (round 40): the space kit. Until now every picture was drawn in the plane: shapes with a
// gradient on them, no camera, nothing with a lit side and a dark side. These helpers give a scene
// program a camera, solid things to look at and light that behaves like light:
//
//   a ray through each pixel (perspective), exact ray hits for a floor, a sphere and a box, the
//   closest approach of a ray to a tube or a ring of light, light scattered by the air along a ray,
//   a specular lobe, Fresnel, soft contact shadows, distance fog, and a linear-light exposure whose
//   shoulder keeps the hue (nothing goes to white).
//
// Closed forms, no ray marching: a few dozen operations each, so a room with sixteen lights costs a
// pixel less than one of the old fbm clouds, and the CPU probe can still render it.
//
// A helper is only added to a program that calls it and does not define the name itself
// (`withSpaceKit`), so a stored program that has its own `spFog` keeps compiling and one that uses
// none is compiled exactly as before. World: x right, y up, z into the picture; the camera sits at
// `ro`. Everything here is inside the program subset (validate.ts) and the evaluator (glsl-eval.ts).

/** name → its GLSL and the other kit helpers it calls. */
const KIT: ReadonlyArray<{ name: string; needs?: readonly string[]; code: string }> = [
  { name: "spLin", code: "vec3 spLin(vec3 c) { return c * c; }" },
  {
    // linear light → display: straight up to 0.45, then a shoulder that never passes 0.84; the hue is
    // kept (all channels scale together) and only a very strong light (a lamp's core) pales
    name: "spShow",
    code: "vec3 spShow(vec3 c) { c = max(c, 0.0); float m = max(c.r, max(c.g, c.b)); float s = m < 0.45 ? m : 0.45 + 0.39 * (1.0 - exp(-(m - 0.45) / 0.39)); c *= s / max(m, 0.00001); return sqrt(mix(c, vec3(s), 0.3 * smoothstep(1.2, 9.0, m))); }",
  },
  {
    // the ray through a point p of `centered` space; yaw turns right, pitch looks up, focal 1 = wide, 2 = long
    name: "spRay",
    code: "vec3 spRay(vec2 p, float yaw, float pitch, float focal) { vec3 d = normalize(vec3(p, focal)); float a = cos(pitch); float b = sin(pitch); d = vec3(d.x, d.y * a + d.z * b, d.z * a - d.y * b); a = cos(yaw); b = sin(yaw); return vec3(d.x * a + d.z * b, d.y, d.z * a - d.x * b); }",
  },
  { name: "spFloor", code: "float spFloor(vec3 ro, vec3 rd, float h) { float t = (h - ro.y) / (abs(rd.y) < 0.00001 ? 0.00001 : rd.y); return t > 0.0 ? t : -1.0; }" },
  { name: "spSphere", code: "float spSphere(vec3 ro, vec3 rd, vec3 c, float r) { vec3 o = ro - c; float b = dot(o, rd); float h = b * b - dot(o, o) + r * r; if (h < 0.0) return -1.0; float t = -b - sqrt(h); return t > 0.0 ? t : -1.0; }" },
  {
    // a box centred at c with half size b: the hit distance (−1 = missed) and the face's normal
    name: "spBox",
    code: "float spBox(vec3 ro, vec3 rd, vec3 c, vec3 b, out vec3 n) { vec3 o = ro - c; vec3 m = 1.0 / (rd + vec3(0.00001) * (1.0 - step(vec3(0.00001), abs(rd)))); vec3 k = abs(m) * b; vec3 q = -m * o; vec3 t1 = q - k; vec3 t2 = q + k; float tn = max(t1.x, max(t1.y, t1.z)); float tf = min(t2.x, min(t2.y, t2.z)); n = vec3(0.0); if (tn > tf || tn < 0.0) return -1.0; n = -sign(rd) * step(t1.yzx, t1.xyz) * step(t1.zxy, t1.xyz); return tn; }",
  },
  {
    // how close the ray comes to the segment a–b: (distance, ray length there). A tube of light.
    name: "spTube",
    code: "vec2 spTube(vec3 ro, vec3 rd, vec3 a, vec3 b) { vec3 u = b - a; vec3 w = a - ro; float uu = dot(u, u); float ud = dot(u, rd); float uw = dot(u, w); float dw = dot(rd, w); float s = clamp((ud * dw - uw) / max(uu - ud * ud, 0.00001), 0.0, 1.0); float t = max(dw + s * ud, 0.0); return vec2(length(w + u * s - rd * t), t); }",
  },
  {
    // the light a point lamp at l leaves in the air along the ray, up to the distance tmax
    name: "spAir",
    code: "float spAir(vec3 ro, vec3 rd, vec3 l, float tmax) { vec3 q = ro - l; float b = dot(rd, q); float h = sqrt(max(dot(q, q) - b * b, 0.0004)); return (atan((tmax + b) / h) - atan(b / h)) / h; }",
  },
  { name: "spFog", code: "float spFog(float t, float k) { return 1.0 - exp(-max(t, 0.0) * k); }" },
  { name: "spFres", code: "float spFres(vec3 n, vec3 v, float f0) { return f0 + (1.0 - f0) * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0); }" },
  {
    // a highlight (n normal, v toward the eye, l toward the lamp, rough 0.05 polished … 0.8 matt)
    name: "spSpec",
    code: "float spSpec(vec3 n, vec3 v, vec3 l, float rough) { vec3 h = normalize(v + l); float a = rough * rough; float a2 = a * a; float nh = max(dot(n, h), 0.0); float d = nh * nh * (a2 - 1.0) + 1.0; return min(a2 / max(d * d, 0.00001) * 0.25, 12.0) * max(dot(n, l), 0.0); }",
  },
  {
    // the soft shadow a sphere throws at p towards a lamp in the direction l (0 = dark, 1 = lit)
    name: "spShade",
    code: "float spShade(vec3 p, vec3 l, vec3 c, float r, float soft) { vec3 o = c - p; float b = dot(o, l); if (b <= 0.0) return 1.0; float d = sqrt(max(dot(o, o) - b * b, 0.0)); return smoothstep(-soft, soft, (d - r) / max(b, 0.001) * 2.0); }",
  },
  { name: "spTouch", code: "float spTouch(vec3 p, vec3 n, vec3 c, float r) { vec3 o = c - p; float l = length(o); return 1.0 - clamp(dot(n, o / max(l, 0.0001)), 0.0, 1.0) * clamp(r * r / max(l * l, 0.0001), 0.0, 1.0); }" },
];

/** Every helper's name, in the order they are declared. */
export const SPACE_NAMES: readonly string[] = KIT.map((k) => k.name);

/** The helpers `code` calls and does not define, with what they need, in declaration order. */
export function spaceHelpersOf(code: string): string[] {
  const wanted = new Set<string>();
  const add = (name: string) => {
    if (wanted.has(name)) return;
    wanted.add(name);
    for (const n of KIT.find((k) => k.name === name)?.needs ?? []) add(n);
  };
  for (const { name } of KIT) {
    if (!new RegExp(`\\b${name}\\s*\\(`).test(code)) continue;
    // a definition of its own: `float spFog(float …) {`
    if (new RegExp(`\\b(?:void|bool|int|float|vec[234]|mat[234])\\s+${name}\\s*\\(`).test(code)) continue;
    add(name);
  }
  return KIT.filter((k) => wanted.has(k.name)).map((k) => k.name);
}

/** The kit's GLSL for a program ("" when it uses none). */
export function spaceKitFor(code: string): string {
  const names = new Set(spaceHelpersOf(code));
  return KIT.filter((k) => names.has(k.name))
    .map((k) => k.code)
    .join("\n");
}

/** The program with the helpers it uses in front, on its own first line (a message's line numbers stay the program's). */
export function withSpaceKit(code: string): string {
  const kit = spaceKitFor(code);
  return kit ? `${kit.replace(/\n/g, " ")} ${code}` : code;
}

/** The kit as Claude reads it (part of the scene prompt). */
export const SPACE_KIT_DOC = `立體空間工具（用到才會加進程式；世界座標 x 向右、y 向上、z 往畫面裡，鏡頭在 ro）：
  spRay(p, yaw, pitch, focal) → 通過 centered 座標 p 的視線方向（focal 1 廣角、2 長鏡頭；把 p 減掉焦點位置，消失點就落在焦點上）
  spFloor(ro, rd, h) → 射到高度 h 的地面的距離; spSphere(ro, rd, c, r); spBox(ro, rd, c, b, n) → 中心 c、半邊長 b 的方塊，n 是 out vec3 法線（都是沒射到回傳 -1.0）
  spTube(ro, rd, a, b) → vec2(視線離線段 a–b 多近, 那裡的距離)：燈管; spAir(ro, rd, l, tmax) → 點光源 l 在空氣裡散射到這條視線的光
  spSpec(n, v, l, rough) → 高光; spFres(n, v, f0) → 邊緣反射率; spShade(p, l, c, r, soft) → 球在 p 投下的柔影; spTouch(p, n, c, r) → 接觸暗處
  spFog(t, k) → 距離霧 0–1; spLin(c) → 配色轉成線性光; spShow(c) → 線性光轉回顯示色（高光會收住、保留色相，不會變白）`;
