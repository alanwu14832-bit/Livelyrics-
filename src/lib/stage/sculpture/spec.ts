// 立體主角 (round 41): a real 3D model standing in the song's picture. A model is data — parts (solids
// of revolution, rounded boxes, tubes along a path, extruded outlines, petals), how they repeat, what
// they are made of, how they move — written by hand (library/), or by Claude for one song. The browser
// builds the mesh (mesh.ts) and the stage renderer lights it (gl.ts): shadows, reflections, a floor.
//
// This file: the format, its limits and the parser (any value → a usable model, or the reasons why not).
// Units: a model is about 2–3 units tall; x right, y up, z toward the viewer; the floor is y = 0.

export type V3 = [number, number, number];

/** The song's colours a material may use (never a literal colour: the palette and LED safety rule). */
export const COLOR_ROLES = ["pri", "acc", "ink", "bg", "pal0", "pal1", "pal2", "pal3", "pal4", "pal5"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

export const MATERIAL_KINDS = ["matte", "satin", "gloss", "metal", "glass", "paper", "cloth", "stone", "glow"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

export interface SculptureMaterial {
  color: ColorRole;
  /** the colour toward the shape's far end (a petal's tip, a tube's end, the top of a solid) */
  tip: ColorRole;
  kind: MaterialKind;
  /** 0.05 (almost black) – 1.4: how light the material is */
  tone: number;
  tipTone: number;
  /** 0.05 mirror – 1 chalk; the kind's own when not given */
  rough: number;
  /** 0–2 light the material gives off by itself */
  glow: number;
}

export const MOVE_KINDS = ["spin", "sway", "bob", "open", "song", "beat"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export interface SculptureMove {
  kind: MoveKind;
  /** spin: turns per minute about the axis; sway: degrees; beat: how much it swells (0–0.3) */
  amount: number;
  axis: V3;
  /** sway / bob: seconds per cycle. (open follows how far the section is open; song runs once, from the first second to the last) */
  period: number;
  /** bob: the travel; open / song: where the part goes */
  at: V3;
  /** open / song: how the part turns (degrees) */
  rot: V3;
  /** open / song: its size at the end of the move (1 = unchanged), and at its start */
  scale: number;
  from: number;
  /** 0–1: how much later each copy of a repeated part moves */
  stagger: number;
  /** open / song: the stretch of the opening this move takes (a flap 0–0.35, the page it frees 0.2–1) */
  begin: number;
  end: number;
}

export type SculptureRepeat =
  | { kind: "ring"; n: number; r: number; axis: "x" | "y" | "z"; start: number; arc: number }
  | { kind: "line"; n: number; step: V3; turn: V3; grow: number }
  | { kind: "scatter"; n: number; box: V3; seed: number; size: [number, number]; spin: boolean }
  | { kind: "spiral"; n: number; r: number; dome: number; tilt: number }
  | { kind: "mirror"; axis: "x" | "z" };

export type SculptureShape =
  | { shape: "box"; size: V3; bevel: number }
  | { shape: "sphere"; r: number; from: number; to: number }
  | { shape: "cylinder"; r: number; top: number; h: number; bevel: number }
  | { shape: "torus"; r: number; tube: number; arc: number }
  | { shape: "lathe"; profile: [number, number][]; arc: number; smooth: boolean }
  | { shape: "tube"; path: V3[]; r: number; end: number; closed: boolean }
  | { shape: "extrude"; outline: [number, number][]; depth: number; bevel: number; smooth: boolean }
  | { shape: "petal"; length: number; width: number; bend: number; cup: number; point: number }
  | { shape: "sheet"; rows: V3[][] };

export type SculpturePart = SculptureShape & {
  mat: string;
  group: string | null;
  at: V3;
  rot: V3;
  scale: V3;
  repeat: SculptureRepeat[];
  move: SculptureMove[];
  /** true = company for the subject (birds behind, a far fleet): the camera does not frame it */
  aside: boolean;
};

export interface SculptureGroup {
  id: string;
  parent: string | null;
  at: V3;
  rot: V3;
  move: SculptureMove[];
}

export interface SculptureLight {
  at: V3;
  color: ColorRole;
  power: number;
  group: string | null;
}

export const FLOORS = ["mirror", "water", "matte", "none"] as const;
export type FloorKind = (typeof FLOORS)[number];

export interface Sculpture {
  version: 1;
  /** a library model's id; null = made for this song */
  id: string | null;
  /** 繁中 name shown to the operator */
  name: string;
  materials: Record<string, SculptureMaterial>;
  groups: SculptureGroup[];
  parts: SculpturePart[];
  /** lamps inside the model (a lantern's flame): at most two */
  lights: SculptureLight[];
  /** yaw is mirrored when the words stand on the other side, unless `keep`; `bleed` = how far a wide model may run off the frame's outer edge in a chorus (1 = not at all) */
  camera: { yaw: number; pitch: number; focal: number; keep: boolean; bleed: number };
  /** the stage's lamps on this model, 1 = as they are (a lantern wants a weak key: its own flame lights it) */
  light: { key: number; rim: number; fill: number };
  floor: FloorKind;
  /** the operator's (and the self-check's) size of it on the wall, 1 = as framed */
  size: number;
  /** a library model that has a version made in Blender (baked/): drawn instead of the parts wherever WebGL2 is */
  baked?: string;
}

/** What a model may cost: the mesh is built on the operator's machine and drawn four times a frame. */
export const LIMITS = {
  chars: 24_000,
  parts: 48,
  groups: 12,
  materials: 10,
  lights: 2,
  copies: 500,
  /** copies that move on their own (each is its own draw) */
  movers: 120,
  triangles: 90_000,
  points: 64,
} as const;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const num = (v: unknown, lo: number, hi: number, fb: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const REACH = 12;
const v3 = (v: unknown, fb: V3, lim = REACH): V3 => (Array.isArray(v) && v.length >= 3 ? [num(v[0], -lim, lim, fb[0]), num(v[1], -lim, lim, fb[1]), num(v[2], -lim, lim, fb[2])] : [...fb]);
const pick = <T extends string>(v: unknown, all: readonly T[], fb: T): T => (typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : fb);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);

const KIND_ROUGH: Record<MaterialKind, number> = { matte: 0.85, satin: 0.42, gloss: 0.14, metal: 0.26, glass: 0.06, paper: 0.9, cloth: 0.95, stone: 0.8, glow: 0.6 };

function material(raw: unknown): SculptureMaterial {
  const m = obj(raw);
  const kind = pick(m.kind, MATERIAL_KINDS, "satin");
  const color = pick(m.color, COLOR_ROLES, "pri");
  const tone = num(m.tone, 0.03, 1.4, 0.7);
  return {
    color,
    tip: pick(m.tip, COLOR_ROLES, color),
    kind,
    tone,
    tipTone: num(m.tipTone, 0.03, 1.4, tone),
    rough: num(m.rough, 0.05, 1, KIND_ROUGH[kind]),
    glow: num(m.glow, 0, 2, kind === "glow" ? 1 : 0),
  };
}

function moves(raw: unknown): SculptureMove[] {
  return list(raw)
    .slice(0, 3)
    .map(obj)
    .filter((m) => typeof m.kind === "string" && (MOVE_KINDS as readonly string[]).includes(m.kind))
    .map((m) => {
      const kind = m.kind as MoveKind;
      const cap = { spin: 20, sway: 45, bob: 1, open: 1, song: 1, beat: 0.3 }[kind];
      const begin = num(m.begin, 0, 0.9, 0);
      return {
        kind,
        amount: num(m.amount, -cap, cap, { spin: 1, sway: 4, bob: 1, open: 1, song: 1, beat: 0.04 }[kind]),
        axis: v3(m.axis, kind === "sway" ? [0, 0, 1] : [0, 1, 0], 1),
        period: num(m.period, 2, 60, 9),
        at: v3(m.at, kind === "bob" ? [0, 0.05, 0] : [0, 0, 0], 6),
        rot: v3(m.rot, [0, 0, 0], 360),
        scale: num(m.scale, 0, 4, 1),
        from: num(m.from, 0, 4, 1),
        stagger: num(m.stagger, 0, 1, 0),
        begin,
        end: Math.max(begin + 0.1, num(m.end, 0.1, 1, 1)),
      };
    });
}

function repeats(raw: unknown): SculptureRepeat[] {
  const out: SculptureRepeat[] = [];
  for (const r0 of list(raw).slice(0, 3)) {
    const r = obj(r0);
    const n = Math.round(num(r.n, 1, 200, 6));
    if (r.kind === "ring") out.push({ kind: "ring", n, r: num(r.r, 0, REACH, 1), axis: pick(r.axis, ["x", "y", "z"] as const, "y"), start: num(r.start, -360, 360, 0), arc: num(r.arc, -360, 360, 360) });
    else if (r.kind === "line") out.push({ kind: "line", n, step: v3(r.step, [0, 0.2, 0]), turn: v3(r.turn, [0, 0, 0], 180), grow: num(r.grow, 0.5, 1.5, 1) });
    else if (r.kind === "scatter") {
      const s = Array.isArray(r.size) ? r.size : [];
      out.push({ kind: "scatter", n, box: v3(r.box, [1, 1, 1]), seed: Math.round(num(r.seed, 0, 1e6, 1)), size: [num(s[0], 0.05, 5, 0.6), num(s[1], 0.05, 5, 1.2)], spin: r.spin !== false });
    } else if (r.kind === "spiral") out.push({ kind: "spiral", n, r: num(r.r, 0, REACH, 1), dome: num(r.dome, -3, 3, 0), tilt: num(r.tilt, -180, 180, 0) });
    else if (r.kind === "mirror") out.push({ kind: "mirror", axis: pick(r.axis, ["x", "z"] as const, "x") });
  }
  return out;
}

const pts2 = (v: unknown): [number, number][] =>
  (Array.isArray(v) ? v : [])
    .filter((p): p is unknown[] => Array.isArray(p) && p.length >= 2 && p.every((x) => typeof x === "number" && Number.isFinite(x)))
    .slice(0, LIMITS.points)
    .map((p) => [num(p[0], -REACH, REACH, 0), num(p[1], -REACH, REACH, 0)]);
const pts3 = (v: unknown): V3[] =>
  (Array.isArray(v) ? v : [])
    .filter((p): p is unknown[] => Array.isArray(p) && p.length >= 3 && p.every((x) => typeof x === "number" && Number.isFinite(x)))
    .slice(0, LIMITS.points)
    .map((p) => v3(p, [0, 0, 0]));

function shapeOf(p: Raw): SculptureShape | string {
  switch (p.shape) {
    case "box": {
      const s = v3(p.size, [1, 1, 1]);
      const size: V3 = [Math.max(0.002, Math.abs(s[0])), Math.max(0.002, Math.abs(s[1])), Math.max(0.002, Math.abs(s[2]))];
      return { shape: "box", size, bevel: num(p.bevel, 0, Math.min(...size) / 2, Math.min(...size) * 0.08) };
    }
    case "sphere":
      return { shape: "sphere", r: num(p.r, 0.002, REACH, 0.5), from: num(p.from, 0, 1, 0), to: num(p.to, 0, 1, 1) };
    case "cylinder": {
      const r = num(p.r, 0, REACH, 0.3);
      const h = num(p.h, 0.002, REACH, 1);
      const top = num(p.top, 0, REACH, r);
      return { shape: "cylinder", r, top, h, bevel: num(p.bevel, 0, h / 2, Math.min(h * 0.2, Math.max(r, top) * 0.06)) };
    }
    case "torus": {
      const r = num(p.r, 0.005, REACH, 0.5);
      return { shape: "torus", r, tube: num(p.tube, 0.002, r, r * 0.1), arc: num(p.arc, 5, 360, 360) };
    }
    case "lathe": {
      const profile = pts2(p.profile).map(([r, y]): [number, number] => [Math.max(0, r), y]);
      return profile.length < 2 ? "lathe 的 profile 至少要兩個 [半徑, 高度]" : { shape: "lathe", profile, arc: num(p.arc, 5, 360, 360), smooth: p.smooth !== false };
    }
    case "tube": {
      const path = pts3(p.path);
      const r = num(p.r, 0.002, 2, 0.04);
      return path.length < 2 ? "tube 的 path 至少要兩個 [x, y, z]" : { shape: "tube", path, r, end: num(p.end, 0, 2, r), closed: p.closed === true };
    }
    case "extrude": {
      const outline = pts2(p.outline);
      const depth = num(p.depth, 0.002, REACH, 0.1);
      return outline.length < 3 ? "extrude 的 outline 至少要三個 [x, y]" : { shape: "extrude", outline, depth, bevel: num(p.bevel, 0, depth / 2, Math.min(0.02, depth * 0.2)), smooth: p.smooth === true };
    }
    case "petal":
      return { shape: "petal", length: num(p.length, 0.01, REACH, 1), width: num(p.width, 0.005, REACH, 0.5), bend: num(p.bend, -300, 300, 40), cup: num(p.cup, -1.5, 1.5, 0.4), point: num(p.point, 0, 1, 0.5) };
    case "sheet": {
      const rows = (Array.isArray(p.rows) ? p.rows : []).slice(0, 24).map(pts3);
      const n = Math.min(...rows.map((r) => r.length));
      return rows.length < 2 || !Number.isFinite(n) || n < 2 ? "sheet 的 rows 至少要兩列、每列兩個 [x, y, z]" : { shape: "sheet", rows: rows.map((r) => r.slice(0, n)) };
    }
    default:
      return `不認得的形狀「${String(p.shape).slice(0, 24)}」`;
  }
}

/** Any value (an object, or its JSON text) → a usable model, or the reasons it is refused (繁中). */
export function parseSculpture(raw: unknown): { ok: true; sculpture: Sculpture } | { ok: false; errors: string[] } {
  let value = raw;
  if (typeof raw === "string") {
    if (raw.length > LIMITS.chars) return { ok: false, errors: [`模型太長（${raw.length} 字元，上限 ${LIMITS.chars}）`] };
    try {
      value = JSON.parse(raw);
    } catch (e) {
      return { ok: false, errors: [`模型不是有效的 JSON：${e instanceof Error ? e.message.slice(0, 120) : ""}`] };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, errors: ["模型不是一個物件"] };
  const r = value as Raw;
  const errors: string[] = [];
  const mats = Object.entries(obj(r.materials));
  if (mats.length > LIMITS.materials) errors.push(`材質 ${mats.length} 種，上限 ${LIMITS.materials}`);
  const materials: Record<string, SculptureMaterial> = {};
  for (const [k, m] of mats.slice(0, LIMITS.materials)) materials[k.slice(0, 24)] = material(m);
  if (!Object.keys(materials).length) materials.main = material({});
  const groups: SculptureGroup[] = [];
  const rawGroups = Array.isArray(r.groups) ? r.groups : [];
  if (rawGroups.length > LIMITS.groups) errors.push(`群組 ${rawGroups.length} 個，上限 ${LIMITS.groups}`);
  for (const g0 of rawGroups.slice(0, LIMITS.groups)) {
    const g = obj(g0);
    if (typeof g.id !== "string" || !g.id || groups.some((x) => x.id === g.id)) continue;
    // a parent must come first: no cycles
    const parent = typeof g.parent === "string" && groups.some((x) => x.id === g.parent) ? g.parent : null;
    if (typeof g.parent === "string" && !parent) errors.push(`群組「${g.id}」的 parent「${g.parent}」要寫在它前面`);
    groups.push({ id: g.id.slice(0, 24), parent, at: v3(g.at, [0, 0, 0]), rot: v3(g.rot, [0, 0, 0], 360), move: moves(g.move) });
  }
  const groupOf = (v: unknown) => (typeof v === "string" && groups.some((g) => g.id === v) ? v : null);
  const rawParts = Array.isArray(r.parts) ? r.parts : [];
  if (!rawParts.length) errors.push("模型沒有任何零件（parts）");
  if (rawParts.length > LIMITS.parts) errors.push(`零件 ${rawParts.length} 個，上限 ${LIMITS.parts}（同樣的零件用 repeat）`);
  const parts: SculpturePart[] = [];
  let copies = 0;
  let movers = 0;
  rawParts.slice(0, LIMITS.parts).forEach((p0, i) => {
    const p = obj(p0);
    const shape = shapeOf(p);
    if (typeof shape === "string") {
      errors.push(`第 ${i + 1} 個零件：${shape}`);
      return;
    }
    const mat = typeof p.mat === "string" && materials[p.mat] ? p.mat : Object.keys(materials)[0];
    if (typeof p.mat === "string" && !materials[p.mat]) errors.push(`第 ${i + 1} 個零件用了沒有定義的材質「${p.mat.slice(0, 24)}」`);
    if (typeof p.group === "string" && !groupOf(p.group)) errors.push(`第 ${i + 1} 個零件用了沒有定義的群組「${p.group.slice(0, 24)}」`);
    const s = typeof p.scale === "number" ? ([p.scale, p.scale, p.scale] as V3) : v3(p.scale, [1, 1, 1], 10);
    const repeat = repeats(p.repeat);
    const move = moves(p.move);
    const n = repeat.reduce((k, x) => k * (x.kind === "mirror" ? 2 : x.n), 1);
    copies += n;
    if (move.length) movers += n;
    parts.push({ ...shape, mat, group: groupOf(p.group), at: v3(p.at, [0, 0, 0]), rot: v3(p.rot, [0, 0, 0], 360), scale: s.map((x) => (Math.abs(x) < 0.001 ? 0.001 : x)) as V3, repeat, move, aside: p.aside === true });
  });
  if (copies > LIMITS.copies) errors.push(`零件連同 repeat 共 ${copies} 個，上限 ${LIMITS.copies}`);
  if (movers > LIMITS.movers) errors.push(`會自己動的零件共 ${movers} 個，上限 ${LIMITS.movers}（整組一起動請用 groups 的 move）`);
  const lights = (Array.isArray(r.lights) ? r.lights : []).slice(0, LIMITS.lights).map((l0): SculptureLight => {
    const l = obj(l0);
    return { at: v3(l.at, [0, 1, 0]), color: pick(l.color, COLOR_ROLES, "acc"), power: num(l.power, 0, 4, 1), group: groupOf(l.group) };
  });
  const c = obj(r.camera);
  const li = obj(r.light);
  if (errors.length) return { ok: false, errors: errors.slice(0, 8) };
  return {
    ok: true,
    sculpture: {
      version: 1,
      id: typeof r.id === "string" && r.id ? r.id.slice(0, 40) : null,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 24) : "立體主角",
      materials,
      groups,
      parts,
      lights,
      camera: { yaw: num(c.yaw, -180, 180, 20), pitch: num(c.pitch, -20, 70, 8), focal: num(c.focal, 1.2, 5, 2.4), keep: c.keep === true, bleed: num(c.bleed, 1, 1.5, 1) },
      light: { key: num(li.key, 0.1, 1.6, 1), rim: num(li.rim, 0, 1.8, 1), fill: num(li.fill, 0.2, 2, 1) },
      floor: pick(r.floor, FLOORS, "mirror"),
      size: 1,
    },
  };
}
