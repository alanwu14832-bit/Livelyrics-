// 立體形式 (round 40): four forms of the offline composer that are places, not drawings. Each has a
// camera, things with a lit side and a dark side, a floor that mirrors them and air that carries the
// light (space.ts); the colours stay the song's (uPri / uAcc), worked in linear light and exposed once
// (spShow), so a highlight rolls off instead of clipping.
//
//   hall     a corridor of light tubes running to a vanishing point, wet floor, walls lit in pools
//   gate     a frame of light standing in the dark; the chorus walks through a row of them
//   spheres  polished balls in a studio: one key light, one strip light, satellites that pass behind
//   blocks   a field of slabs seen from above at an angle, a low key light, long shadows
//
// They follow the stage grammar of the other forms (OPEN / BUILD / ESC / SC / SONG, focalUv for the
// side away from the words, wordsMask to give way under a line), so the self-check, the verse layouts
// and the instrumental variant apply to them unchanged.

export const SPATIAL_FORM_IDS = ["hall", "gate", "spheres", "blocks"] as const;
export type SpatialFormId = (typeof SPATIAL_FORM_IDS)[number];

export function isSpatialForm(id: string): id is SpatialFormId {
  return (SPATIAL_FORM_IDS as readonly string[]).includes(id);
}

const f = (x: number): string => {
  const s = String(Math.round(x * 10000) / 10000);
  return /[.e]/.test(s) ? s : `${s}.0`;
};

/**
 * The song's two lamps in linear light, the ground tone, and how far the stage is open (worked out
 * once per pixel by `lightUp`, read by the loops).
 */
const LAMPS = `
vec3 gA;
vec3 gB;
float gOpen;
void lightUp(float build, float song) {
  gA = spLin(inkOf(mix(uPri, uAcc, 0.12)));
  gB = spLin(inkOf(mix(uAcc, uPri, 0.12)));
  gOpen = max(max(OPEN(), build * BUILD()), song * SONG());
}
vec3 airOf(vec2 uv) { return spLin(mix(uBg * 0.55, uBg, uv.y)); }
`;

export function spatialFormGlsl(form: SpatialFormId, r: () => number): { code: string; recipe: string } {
  switch (form) {
    case "hall": {
      const step = 1.5 + r() * 0.8;
      const wide = 1.15 + r() * 0.5;
      const tall = 1.9 + r() * 0.9;
      const lintel = r() < 0.45 ? 1 : 0;
      return {
        recipe: `${lintel ? "門框狀的" : "兩排直立的"}燈管一路退進深處的長廊`,
        code: `${LAMPS}
const float K_STEP = ${f(step)};
const float K_WIDE = ${f(wide)};
const float K_TALL = ${f(tall)};
const float K_LINTEL = ${f(lintel)};
float gZoom;
// a tube that crosses the words' zone on its way past the camera dims there (it never strikes through a line)
float hallClear(float x, float z) {
  float u = focalUv().x + gZoom * 1.15 * x / max(z, 0.3) * min(uRes.x, uRes.y) / uRes.x;
  return 1.0 - 0.94 * smoothstep(uZone.x - 0.1, uZone.x - 0.01, u) * smoothstep(uZone.z + 0.1, uZone.z + 0.01, u);
}
float hallRun() { return T() * 0.28 * (1.0 - step(2.5, uMode) * 0.85); }
// which pair of tubes burns: every third in a verse, all of them once the chorus opens
float hallOn(float id, float side) {
  float openT = gOpen;
  float some = step(0.5, abs(mod(id, 3.0) - 1.0)) < 0.5 ? 1.0 : 0.0;
  float wave = 0.82 + 0.18 * sin(id * 1.7 - T() * 0.5 + side);
  // the bridge: the camera stops and one pair after another lights up, from the far end toward us
  if (uMode > 2.5) return 0.12 + 0.88 * pow(0.5 + 0.5 * cos(id * 1.05 + T() * 0.35), 6.0);
  return mix(some * 0.8, 1.0, openT) * wave;
}
// the tubes and the light they leave in the air, along one ray. A ray going right never comes near the
// left row (its light has died out by then), so only the row on the ray's side is looked at
vec3 hallTubes(vec3 ro, vec3 rd, float tmax) {
  vec3 acc = vec3(0.0);
  float run = hallRun();
  float first = floor(run / K_STEP);
  float openT = gOpen;
  float s = rd.x < 0.0 ? -1.0 : 1.0;
  float dd = max(dot(rd.xz, rd.xz), 0.00001);
  for (int i = 1; i < 10; i++) {
    float id = first + float(i);
    float z = id * K_STEP - run;
    float near = smoothstep(mix(1.8, 0.5, openT), mix(3.0, 1.3, openT), z) * (1.0 - smoothstep(7.0 * K_STEP, 9.0 * K_STEP, z));
    float on = hallOn(id, s) * near * hallClear(s * K_WIDE, z);
    if (on < 0.02) continue;
    vec2 q = vec2(s * K_WIDE, z) - ro.xz;
    float t = max(dot(q, rd.xz) / dd, 0.0);
    float y = ro.y + rd.y * t;
    float d = length(vec3(q - rd.xz * t, max(max(-y, y - K_TALL), 0.0)));
    if (K_LINTEL > 0.5 && rd.z > 0.001) {
      float tz = (z - ro.z) / rd.z;
      vec2 k = ro.xy + rd.xy * tz;
      float dl = length(vec2(max(abs(k.x) - K_WIDE, 0.0), k.y - K_TALL));
      if (tz > 0.0 && dl < d) { d = dl; t = tz; }
    }
    if (d > 0.63 || t > tmax) continue;
    acc += mix(gA, gB, 0.5 + 0.5 * sin(id * 2.1)) * on * (2.6 * smoothstep(0.035 + 0.0016 * t, 0.024, d) + 9.0 * smoothstep(0.02 + 0.0008 * t, 0.004, d) + max(0.0036 / (d * d + 0.0035) - 0.009, 0.0) * exp(-t * 0.08));
  }
  return acc;
}
// a pool of light on a surface at depth z: the nearest pair of tubes, blurred with distance
float hallPool(float z, float spread) {
  float ph = abs(fract((z + hallRun()) / K_STEP + 0.5) - 0.5) * K_STEP;
  return spread / (spread + ph * ph);
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  lightUp(0.7, 0.8);
  float light = uParams.z;
  float openT = gOpen;
  float eye = 0.62;
  vec3 ro = vec3(mo().x * 6.0, eye, 0.0);
  float zoom = (0.7 + 0.22 * SC()) * br();
  gZoom = zoom;
  vec3 rd = spRay((p - toP(focalUv())) / zoom, 0.0, 0.0, 1.15);
  // (the composer's knockout caps the light behind a line; this only takes the edge off it, widely, so no plate shows)
  float away = 1.0 - 0.3 * wordsMask(uv, 0.14);
  // the room: a floor, two walls standing back from the tubes
  float tf = spFloor(ro, rd, 0.0);
  float wallX = K_WIDE + 0.75;
  float tw = abs(rd.x) > 0.0001 ? (sign(rd.x) * wallX - ro.x) / rd.x : 1000.0;
  float t = 1000.0;
  if (tw > 0.0) t = tw;
  if (tf > 0.0) t = min(t, tf);
  vec3 hit = ro + rd * t;
  vec3 col = airOf(uv) * 0.7;
  vec3 lamp = mix(gA, gB, 0.35);
  // each later chorus lights the walls further up the corridor
  float amb = (0.03 + 0.15 * openT * (1.0 + 1.1 * ESC())) * (0.6 + 0.4 * light);
  if (t < 900.0) {
    float fog = spFog(t, 0.12);
    vec3 lit = vec3(0.0);
    if (tf > 0.0 && tf <= tw) {
      // the floor: light pools, and the tubes mirrored in it (rougher with distance)
      vec3 rr = vec3(rd.x, -rd.y, rd.z);
      rr.x += (vnoise(hit.xz * vec2(5.0, 1.6)) - 0.5) * 0.03 / (1.0 + 0.25 * tf);
      vec3 mirror = hallTubes(hit, normalize(rr), 60.0);
      float fr = spFres(vec3(0.0, 1.0, 0.0), -rd, 0.12);
      lit = lamp * amb * 0.34 * hallPool(hit.z, 0.22) * (0.45 + 0.55 * smoothstep(0.0, K_WIDE, abs(hit.x)));
      lit += mirror * fr * (0.5 + 0.5 * light) * 0.7;
    } else {
      float up = hit.y / K_TALL;
      lit = lamp * amb * hallPool(hit.z, 0.07) * smoothstep(-0.25, 0.3, up) * (1.0 - smoothstep(0.55, 1.35, up));
      lit *= 0.86 + 0.28 * vnoise(vec2(hit.z * 3.0, hit.y * 3.0));
    }
    col = mix(lit, col, fog);
  }
  col += hallTubes(ro, rd, t + 0.05) * (0.34 + 0.4 * light + 0.16 * openT * (1.0 + ESC()));
  // the far end: where the corridor goes
  float end = length((p - toP(focalUv())) / zoom - vec2(0.0, 0.02));
  col += mix(gA, gB, 0.6) * (0.012 + 0.034 * openT) / (end * end * 7.0 + 0.05) * (0.5 + 0.5 * light);
  return spShow(mix(spLin(uBg) * 0.5, col, away));
}`,
      };
    }
    case "gate": {
      const shape = Math.floor(r() * 3);
      const gap = 1.7 + r() * 0.8;
      return {
        recipe: `一座${["圓形", "方形", "拱形"][shape]}的光之門，立在會反光的地面上`,
        code: `${LAMPS}
const float K_SHAPE = ${f(shape)};
const float K_GAP = ${f(gap)};
// the outline of the gate at height 0 = its foot; h is its half size
float gateLine(vec2 q, float h) {
  vec2 c = q - vec2(0.0, h);
  if (K_SHAPE < 0.5) return abs(length(c) - h);
  // a door frame, open at its foot
  if (K_SHAPE < 1.5) return abs(sdBox(q - vec2(0.0, 0.5 * h), vec2(h * 0.78, 1.5 * h)));
  float d = c.y > 0.0 ? length(c) - h * 0.8 : abs(c.x) - h * 0.8;
  return max(abs(d), -q.y);
}
float gateIn(vec2 q, float h) {
  vec2 c = q - vec2(0.0, h);
  float d = K_SHAPE < 0.5 ? length(c) - h : K_SHAPE < 1.5 ? sdBox(c, vec2(h * 0.78, h)) : (c.y > 0.0 ? length(c) - h * 0.8 : abs(c.x) - h * 0.8);
  return smoothstep(0.03, -0.03, d) * step(0.0, q.y);
}
float gateRun() { return T() * 0.16; }
// the row of gates along one ray: the first always stands, the ones behind it light up with the chorus, come up to it
// and are gone when they reach it (round 46, steady.ts: fi is how many gaps behind the first one a gate is)
vec3 gateSee(vec3 ro, vec3 rd, float h, float z0, float tmax) {
  float openT = gOpen;
  float turned = step(2.5, uMode);
  vec3 acc = vec3(0.0);
  float slide = fract(gateRun() / K_GAP);
  for (int i = 0; i < 8; i++) {
    float fi = i == 0 ? 0.0 : float(i) - slide;
    float z = z0 + fi * K_GAP;
    float t = (z - ro.z) / max(rd.z, 0.001);
    if (rd.z < 0.001 || t < 0.0 || t > tmax) continue;
    vec2 q = ro.xy + rd.xy * t;
    float a = turned * (0.12 * fi + 0.2 * uSectionProgress);
    q = vec2(0.0, h) + rot(a) * (q - vec2(0.0, h));
    float on = i == 0 ? 1.0 : openT * (0.9 - 0.085 * fi) * (0.6 + 0.4 * uParams.z) * smoothstep(0.0, 0.5, fi) * (1.0 - smoothstep(6.0, 7.0, fi));
    float d = gateLine(q, h);
    float w = 0.02 + 0.0012 * t;
    vec3 lc = mix(gB, gA, sat(fi * 0.22));
    acc += lc * on * (2.6 * smoothstep(w * 1.5, w * 0.6, d) + 8.0 * smoothstep(w * 0.8, w * 0.1, d) + max(0.003 / (d * d + 0.0026) - 0.02, 0.0) * exp(-t * 0.05));
    // the sheet of lit air inside the frame
    acc += lc * on * gateIn(q, h) * (0.01 + 0.004 * openT) * (0.4 + 0.6 * sat(1.0 - q.y / (2.0 * h))) * exp(-fi * 0.3);
  }
  return acc;
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  lightUp(0.6, 0.85);
  float light = uParams.z;
  float openT = gOpen;
  float h = 0.62;
  float z0 = mix(3.6, 2.9, openT);
  float zoom = (0.72 + 0.28 * SC()) * br();
  vec3 ro = vec3(mo().x * 5.0, 0.5 + 0.12 * openT, 0.0);
  vec2 f0 = focalUv();
  vec3 rd = spRay((p - toP(vec2(f0.x, mix(f0.y, 0.46, 0.55)))) / zoom, 0.0, 0.0, 1.35);
  // (the composer's knockout caps the light behind a line; this only takes the edge off it, widely, so no plate shows)
  float away = 1.0 - 0.3 * wordsMask(uv, 0.14);
  float tf = spFloor(ro, rd, 0.0);
  vec3 col = airOf(uv) * 0.75;
  // the wall of haze behind the gates takes their light
  vec3 toG = vec3(0.0, h, z0 + 2.0 * openT) - ro;
  float cone = max(dot(rd, normalize(toG)), 0.0);
  col += mix(gA, gB, 0.35) * pow(cone, mix(60.0, 26.0, openT)) * (0.02 + 0.05 * openT) * (0.6 + 0.4 * light);
  if (tf > 0.0) {
    vec3 hit = ro + rd * tf;
    vec2 g = vec2(hit.x, hit.z - z0);
    // the light the gate throws on the floor, in front of it and behind it
    float near = 1.0 / (0.35 + g.x * g.x * 0.9 + g.y * g.y * (g.y < 0.0 ? 0.5 : 0.25 - 0.2 * openT));
    vec3 lit = mix(gA, gB, 0.6) * near * (0.03 + 0.025 * openT) * (0.6 + 0.4 * light);
    lit *= 0.8 + 0.4 * vnoise(hit.xz * vec2(7.0, 3.0));
    vec3 rr = vec3(rd.x + (vnoise(hit.xz * vec2(6.0, 1.8) + T() * 0.05) - 0.5) * 0.028 / (1.0 + 0.2 * tf), -rd.y, rd.z);
    lit += gateSee(hit, normalize(rr), h, z0, 60.0) * spFres(vec3(0.0, 1.0, 0.0), -rd, 0.16) * 0.9;
    col = mix(lit, col * 0.5, spFog(tf, 0.06));
  }
  col += gateSee(ro, rd, h, z0, tf > 0.0 ? tf + 0.02 : 60.0) * (0.5 + 0.35 * light + 0.05 * openT);
  return spShow(mix(spLin(uBg) * 0.5, col, away));
}`,
      };
    }
    case "spheres": {
      const n = 3 + Math.floor(r() * 4);
      const gloss = r() < 0.55 ? 1 : 0;
      const lean = (r() - 0.5) * 0.9;
      return {
        recipe: `一顆${gloss ? "拋光的" : "霧面的"}大球與 ${n} 顆繞著它走的小球，一盞主燈從側面打過來`,
        code: `${LAMPS}
const float K_N = ${f(n)};
const float K_GLOSS = ${f(gloss)};
const float K_LEAN = ${f(lean)};
// satellite i: xyz its centre around the big ball, w its radius
vec4 ballAt(float i, float R) {
  float a = T() * (0.1 + 0.05 * hash11(i * 3.7)) * (step(2.5, uMode) > 0.5 ? -1.6 : 1.0) + hash11(i + 2.0) * TAU;
  float d = R * (1.55 + 0.42 * i / K_N + 0.35 * hash11(i * 5.1)) * (1.0 + 0.5 * step(2.5, uMode) * uSectionProgress);
  vec3 c = vec3(cos(a) * d, 0.0, sin(a) * d);
  c.y = c.x * sin(K_LEAN) * 0.6 + (hash11(i * 9.3) - 0.5) * R * 0.7;
  return vec4(c, R * (0.1 + 0.17 * hash11(i * 7.7)));
}
// what a polished surface mirrors: the dark room, a tall strip light and the lit backdrop
vec3 studio(vec3 d, float lit) {
  // a tall window of light on the key's side, by the angle around the ball (no poles, no kinks)
  float az = atan(d.x, -d.z);
  float el = d.y / max(length(d.xz), 0.05);
  float strip = smoothstep(0.34, 0.2, abs(az + 1.05)) * smoothstep(1.5, 0.9, abs(el - 0.35));
  float thin = smoothstep(0.12, 0.05, abs(az - 1.5)) * smoothstep(1.3, 0.7, abs(el));
  float sky = smoothstep(-0.2, 1.0, d.y);
  float back = smoothstep(0.35, 1.0, d.z);
  return spLin(uBg) * 0.4 + gB * (strip * (0.55 + 0.7 * lit) + thin * (0.25 + 0.5 * lit)) + gA * (0.06 * sky + 0.25 * back * lit);
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  lightUp(0.55, 0.85);
  float light = uParams.z;
  float openT = gOpen;
  float R = 0.52 * (0.55 + 0.45 * SC()) * br() * 1.25;
  float z0 = 4.2;
  vec3 ro = vec3(0.0, 0.0, 0.0);
  vec2 fu = focalUv();
  // the ball's own size decides how far it stands from the words: a grown one leaves by the frame's edge, never into the line
  if (aspect() > 0.8) {
    float half1 = R * 1.9 / z0 * min(uRes.x, uRes.y) / uRes.x;
    fu.x = zoneCenter().x < 0.5 ? clamp(max(fu.x, uZone.z + half1), 0.2, 0.86) : clamp(min(fu.x, uZone.x - half1), 0.14, 0.8);
  }
  vec3 rd = spRay(p - toP(vec2(fu.x, mix(fu.y, 0.52, 0.5))) - mo(), 0.0, 0.0, 1.9);
  vec3 c0 = vec3(0.0, 0.0, z0);
  float la = 2.75 + 0.3 * sin(T() * 0.09);
  // the key light: a rim from behind in a verse, round to the side in a chorus
  vec3 kl = normalize(vec3(cos(la), 0.62, mix(0.5, -0.42, openT)));
  // (the composer's knockout caps the light behind a line; this only takes the edge off it, widely, so no plate shows)
  float away = 1.0 - 0.3 * wordsMask(uv, 0.14);
  // the backdrop: a lamp behind the ball, the reason the ball reads as a solid
  float back = length((p - toP(vec2(fu.x, mix(fu.y, 0.52, 0.5)))) * vec2(0.85, 1.0));
  float glow = exp(-back * (5.6 - 1.2 * openT) / (0.45 + 0.55 * SC()));
  vec3 col = airOf(uv) + mix(gA, gB, 0.25) * glow * (0.05 + 0.4 * openT) * (0.55 + 0.45 * light);
  // the floor, far below: it takes the backdrop's light and the balls' shadow
  float t = 1000.0;
  vec3 hit = vec3(0.0);
  vec3 n = vec3(0.0);
  float own = -1.0;
  float h = spSphere(ro, rd, c0, R);
  if (h > 0.0) { t = h; n = normalize(ro + rd * h - c0); own = 0.0; }
  for (int i = 1; i < 8; i++) {
    float fi = float(i);
    if (fi > K_N + 2.0 * openT * ESC()) break;
    vec4 b = ballAt(fi, R);
    float k = spSphere(ro, rd, c0 + b.xyz, b.w);
    if (k > 0.0 && k < t) { t = k; n = normalize(ro + rd * k - c0 - b.xyz); own = fi; }
  }
  if (own > -0.5) {
    hit = ro + rd * t;
    vec3 v = -rd;
    float sh = own > 0.5 ? spShade(hit, kl, c0, R, 0.12) : 1.0;
    float ao = own > 0.5 ? spTouch(hit, n, c0, R) : 1.0;
    for (int i = 1; i < 8; i++) {
      float fi = float(i);
      if (fi > K_N) break;
      if (abs(fi - own) < 0.5) continue;
      vec4 b = ballAt(fi, R);
      sh *= spShade(hit, kl, c0 + b.xyz, b.w, 0.1);
      ao *= spTouch(hit, n, c0 + b.xyz, b.w);
    }
    float dif = max(dot(n, kl), 0.0) * sh;
    // a soft terminator: light wraps a little past the edge, as from a large lamp
    float wrap = max(dot(n, kl) * 0.75 + 0.25, 0.0) * mix(0.6, 1.0, sh);
    vec3 base = own > 0.5 ? mix(gB, gA, 0.25) : mix(gA, gB, 0.2);
    float key = 0.3 + 0.5 * light + 0.45 * openT;
    vec3 lit = base * mix(dif, wrap * wrap, 0.3) * key * mix(0.75, 0.5, K_GLOSS);
    lit += gA * 0.03 * (0.5 + 0.5 * n.y) * (0.3 + openT);
    float rough = mix(0.5, 0.2, K_GLOSS);
    lit += gB * spSpec(n, v, kl, rough) * sh * key * mix(0.12, 0.3, K_GLOSS);
    float fr = spFres(n, v, mix(0.04, 0.16, K_GLOSS));
    lit += studio(reflect(rd, n), openT) * fr * mix(0.5, 1.5, K_GLOSS) * (0.5 + 0.5 * light + 0.3 * openT);
    // the light behind bends round the edge
    lit += gB * pow(1.0 - max(dot(n, v), 0.0), 3.0) * (0.35 + 0.25 * openT) * smoothstep(-0.35, 0.8, dot(n, normalize(vec3(0.75, 0.35, 0.4)))) * (0.6 + 0.4 * light);
    // antialias the edge against the backdrop
    float edge = smoothstep(0.0, 0.16, dot(n, v));
    col = mix(col, lit * mix(0.45, 1.0, ao), edge);
  }
  // the air in front of the lamp
  col += gA * spAir(ro, rd, c0 + kl * 3.2, 9.0) * (0.004 + 0.012 * openT);
  return spShow(mix(spLin(uBg) * 0.5, col, away));
}`,
      };
    }
    default: {
      const jitter = 0.35 + r() * 0.5;
      const turn = (r() < 0.5 ? -1 : 1) * (0.45 + r() * 0.3);
      return {
        recipe: `一片高高低低的方塊，斜斜地從上往下看，低低的燈拉出長影子`,
        code: `${LAMPS}
const float K_JIT = ${f(jitter)};
const float K_TURN = ${f(turn)};
// the slab in cell (i, j): its half height — a low field in a verse, a skyline of its own in a chorus
float slabH(vec2 id) {
  float openT = gOpen;
  float hh = hash12(id + 11.0 + floor(uSeed));
  float mid = exp(-dot(id, id) * 0.16);
  float wave = 0.5 + 0.5 * sin(T() * (0.28 + 0.2 * hh) + hh * TAU);
  float h = 0.05 + mid * (0.22 + K_JIT * hh) * mix(0.45, 1.3 + 0.4 * ESC(), openT) + 0.05 * wave * (0.3 + openT);
  return step(2.5, uMode) > 0.5 ? 0.05 + 0.75 * step(0.72, hh) * (0.4 + 0.6 * uSectionProgress) : h;
}
// the nearest slab along a ray: x distance (−1 none), yz its cell; n its face. The ray walks the grid
// cell by cell, so it only ever meets the few slabs in its way
vec3 slabHit(vec3 ro, vec3 rd, out vec3 n) {
  n = vec3(0.0, 1.0, 0.0);
  vec2 dir = vec2(rd.x < 0.0 ? -1.0 : 1.0, rd.z < 0.0 ? -1.0 : 1.0);
  vec2 inv = dir / max(abs(rd.xz), vec2(0.0001));
  // enter the field's square first
  vec2 e0 = (-1.55 * dir - ro.xz) * inv;
  vec2 e1 = (1.55 * dir - ro.xz) * inv;
  float t = max(max(e0.x, e0.y), 0.0);
  float te = min(e1.x, e1.y);
  if (te <= t) return vec3(-1.0, 0.0, 0.0);
  vec2 id = clamp(floor((ro.xz + rd.xz * (t + 0.0005)) / 0.62 + 0.5), -2.0, 2.0);
  vec2 next = ((id + 0.5 * dir) * 0.62 - ro.xz) * inv;
  for (int i = 0; i < 9; i++) {
    // above everything and climbing: nothing left to hit
    float y0 = ro.y + rd.y * t;
    float h = slabH(id);
    if (min(y0, ro.y + rd.y * min(next.x, next.y)) < 2.0 * h) {
      vec3 m;
      float k = spBox(ro, rd, vec3(id.x * 0.62, h, id.y * 0.62), vec3(0.25, h, 0.25), m);
      if (k > 0.0) { n = m; return vec3(k, id); }
    }
    t = min(next.x, next.y);
    if (t >= te) break;
    if (next.x < next.y) { id.x += dir.x; next.x += 0.62 * abs(inv.x); } else { id.y += dir.y; next.y += 0.62 * abs(inv.y); }
  }
  return vec3(-1.0, 0.0, 0.0);
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  lightUp(0.65, 0.85);
  float light = uParams.z;
  float openT = gOpen;
  float zoom = (0.72 + 0.24 * SC()) * br();
  vec2 fu = focalUv();
  float yaw = K_TURN + 0.14 * sin(T() * 0.05) + 0.25 * step(2.5, uMode) * uSectionProgress;
  float pitch = -0.46 + 0.08 * openT;
  vec3 rd = spRay((p - toP(vec2(fu.x, mix(fu.y, 0.42, 0.5))) - mo()) / zoom, yaw, pitch, 1.7);
  // the camera looks at the middle of the field from 5 units away
  vec3 ro = vec3(0.0, 0.32, 0.0) - spRay(vec2(0.0), yaw, pitch, 1.7) * 5.2;
  // (the composer's knockout caps the light behind a line; this only takes the edge off it, widely, so no plate shows)
  float away = 1.0 - 0.3 * wordsMask(uv, 0.14);
  // the key is a lamp near the field, not a sun: every face carries its falloff
  vec3 lp = vec3(cos(yaw + 2.6) * 2.7, 1.5 + 0.7 * OPEN(), -sin(yaw + 2.6) * 2.7);
  vec3 rl = normalize(vec3(cos(yaw - 0.4), 0.3, -sin(yaw - 0.4)));
  vec3 n;
  vec3 k = slabHit(ro, rd, n);
  float tf = spFloor(ro, rd, 0.0);
  vec3 col = airOf(uv) * 0.7;
  float t = k.x;
  vec3 base = mix(gA, gB, 0.15);
  float onFloor = 0.0;
  if (t < 0.0 && tf > 0.0) { t = tf; n = vec3(0.0, 1.0, 0.0); onFloor = 1.0; base = gA * 0.55; }
  if (t > 0.0) {
    vec3 hit = ro + rd * t;
    vec3 m;
    vec3 toL = lp - hit;
    float dl = length(toL);
    // the lamp has a size: each pixel aims at another point of it, so a shadow's edge softens with distance
    vec3 jit = vec3(hash12(fc), hash12(fc + 19.7), hash12(fc + 41.3)) - 0.5;
    vec3 kl = toL / dl;
    float s1 = slabHit(hit + n * 0.004, normalize(toL + jit * 0.24), m).x;
    float s2 = slabHit(hit + n * 0.004, normalize(toL - jit * 0.24), m).x;
    float sh = (s1 > 0.0 && s1 < dl ? 0.0 : 0.5) + (s2 > 0.0 && s2 < dl ? 0.0 : 0.5);
    float key = (0.3 + 0.9 * light + 2.2 * openT * (1.0 + 0.8 * ESC())) / (0.7 + dl * dl * 0.42);
    vec3 lit = base * max(dot(n, kl), 0.0) * sh * key * 0.85;
    // the other lamp: the accent, raking the opposite faces
    lit += gB * max(dot(n, rl), 0.0) * (0.04 + 0.16 * openT) * (0.5 + 0.5 * light) * (1.0 - onFloor) * smoothstep(-0.1, 0.9, hit.y);
    // sky light falls from above, less between the slabs
    float deep = onFloor > 0.5 ? 0.5 : sat(hit.y * 1.6);
    lit *= mix(1.0, 0.35 + 0.65 * deep, 1.0 - onFloor);
    lit += base * (0.018 + 0.05 * openT) * (0.35 + 0.65 * n.y) * (0.3 + 0.7 * deep);
    lit += gB * spSpec(n, -rd, kl, 0.45) * sh * key * 0.08;
    // the top edges catch the light: a thin line where two faces meet
    if (onFloor < 0.5) {
      vec2 e = abs(fract(hit.xz / 0.62 + 0.5) - 0.5) * 0.62;
      float top = abs(hit.y - 2.0 * slabH(k.yz));
      float side = min(abs(e.x - 0.25), abs(e.y - 0.25));
      lit += gB * smoothstep(0.016, 0.0, max(top, side)) * (0.08 + 0.25 * openT + 0.15 * light) * sh;
    }
    float far = length(hit.xz);
    float keep = onFloor > 0.5 ? exp(-far * far * (0.3 - (0.17 + 0.07 * ESC()) * openT)) : 1.0;
    col = mix(col, lit, keep * (1.0 - spFog(t - 4.2, 0.22)));
  }
  col += gB * min(spAir(ro, rd, lp, t > 0.0 ? t : 12.0), 3.0) * (0.004 + 0.012 * openT);
  return spShow(mix(spLin(uBg) * 0.5, col, away));
}`,
      };
    }
  }
}
