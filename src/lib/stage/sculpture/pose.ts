// 立體主角: where everything is at one moment. The same section state the scene program is drawn with
// (how far the chorus is open, the bridge's turn, the words' zone) becomes a camera, a framing, two
// lamps and every node's matrix. Pure: the live stage, the export and the server's check share it.

import { axisTurn, euler, identity, mul, point, scaling, translate, type M4 } from "./math";
import { sculptureMesh, type SculptureNode } from "./mesh";
import type { Sculpture, SculptureMove, V3 } from "./spec";

export interface PoseInput {
  /** the look's own running time, seconds (what the scene program's T() reads) */
  time: number;
  /** 0–1: how open the section is (uParams.x) */
  open: number;
  /** …how open the section is that it is framed for, where its light is still on the way there (a chorus is cut to; default: `open`) */
  frame?: number;
  /** …and how far its parts have come open by now (0–1, `openOf`), where they are behind its light (a louder section's first bar; default: as open) */
  parts?: number;
  /** 0–1: how much light (uParams.z) */
  light: number;
  /** 0–1: the bridge's state (its light comes from behind) */
  turn: number;
  /** 0–1 through the song */
  songProgress: number;
  /** 0–1 soft beat envelope */
  pulse: number;
  /** the words' zone in uv (x0, y0, x1, y1; y up) */
  zone: readonly number[];
  aspect: number;
  /** 音樂祭看板, nobody singing: the whole frame is the model's, its outline in the middle and as large as either of these lets it be (of the frame's width and height; over 1 = the frame crops it) */
  fill?: readonly [number, number] | null;
  /** 律動 (round 46): turned this far from where its camera has it — to the side, up, and leaning (degrees) */
  strike?: readonly [number, number, number] | null;
  /** 律動: which way the beat has sent what can swing on it (-1…1), and how far the last low hit and the last high one still burn (0–1) */
  dance?: { sway: number; low: number; high: number } | null;
}

export interface SculpturePose {
  /** projection · view, framed beside the words */
  viewProj: M4;
  /** the camera in the model's world */
  eye: V3;
  /** the key lamp's and the rim lamp's directions (toward the lamp) */
  key: V3;
  rim: V3;
  keyPower: number;
  rimPower: number;
  /** ambient light and how strongly the model's own lamps burn */
  fill: number;
  glow: number;
  /** 律動: how much more light the last hits get out of the key lamp, the rim lamp and the model's own (a share of each; the shader holds what of it falls on a broad surface to `LIT_ROOM`) */
  struck: V3;
  /** each node's matrix from the rest pose */
  nodes: M4[];
  /** the model's own lamps in the world */
  lamps: { at: V3; power: number }[];
  /** the centre of the model and its radius (the shadow map's box) */
  centre: V3;
  radius: number;
  /** where the model stands on screen: its box in uv (x0, y0, x1, y1; y up) */
  box: [number, number, number, number];
  /** how open its light is, and its parts (0–1) */
  open: number;
  parts: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const RAD = Math.PI / 180;
const REST = [0, 0, 0] as const;

/** What the key is worth, before the model's own share of it: little while the picture is shut, much in a chorus. */
const keyOf = (open: number, light: number): number => lerp(0.8, 1.32, open) * (0.55 + 0.75 * light);
const FULL_KEY = keyOf(1, 0.9);
/**
 * How much of what a quiet part takes from the lamps a model made in Blender gets back (0 none, 1 all of it): in a
 * verse's light its wood, cloth and brass were a silhouette. As a power of the key itself, so a verse has 1.8 times the
 * light it had, a chorus what it had, and on the way from one to the other it only ever goes up.
 */
const QUIET_BACK = 0.65;
/**
 * How far the beat swings a part that sways by `amount` degrees of its own: as far again, a slight one up to three times
 * as far (a guitar that leans by a degree and a half in ten seconds would not be seen to answer).
 */
export const swingOf = (amount: number): number => amount * clamp(SWING / Math.max(0.01, Math.abs(amount)), 1, 3);
const SWING = 6;
/**
 * …but no point of the model goes farther than this from one side to the other, in heights of the wall. What moves with
 * every beat relights the fields its edges cross: a letter or a balloon that swung a tenth of the wall and more changed a
 * quarter of a part of it twice a second, and with a new line of words in the same second the flash limiter dimmed the
 * chorus. A small thing may swing far; what fills half the wall leans.
 */
export const SWING_MOST = 0.06;

/** What the hits do to the stage's lamps on it and to its own: a low one opens the key, a high one runs along its edge. */
export const LIT = { key: 0.45, rimLow: 0.3, rimHigh: 1.5, own: 0.45 } as const;
/**
 * The most light (linear) they add to a pixel, but for the thin edge: `most` on a dim surface, less by `less` of it on
 * one that is as bright as `to` without them. A model may be a paper lantern a third of the wall wide: burning up by
 * half with every beat it moved a field of the wall by more than a tenth of its light four times a second, and the flash
 * limiter stepped in. With this, the finish's hit on an even field (0.017) and the camera's side light (0.032) it stays
 * under that tenth; and in a chorus, where it burns brightly anyway and swings with the beat, what it does at its edges
 * by swinging has room beside it.
 */
export const LIT_ROOM = { most: 0.04, less: 0.65, from: 0.12, to: 0.35 } as const;

/** uParams.x 0.3 (a verse) – 0.85 (a chorus) → 0–1. */
export const openOf = (x: number): number => ease((x - 0.3) / 0.5);

function moved(moves: readonly SculptureMove[], copy: number, p: PoseInput, open: number): M4 | null {
  let m: M4 | null = null;
  for (const v of moves) {
    let a: M4;
    if (v.kind === "spin") a = axisTurn(v.axis, (p.time / 60) * 360 * v.amount + copy * v.stagger * 360);
    else if (v.kind === "sway") a = axisTurn(v.axis, v.amount * Math.sin((p.time / v.period + copy * v.stagger) * Math.PI * 2) + (p.dance ? swingOf(v.amount) * p.dance.sway * Math.cos(copy * v.stagger * Math.PI * 2) : 0));
    else if (v.kind === "bob") {
      const k = v.amount * Math.sin((p.time / v.period + copy * v.stagger) * Math.PI * 2);
      a = translate(v.at.map((x) => x * k));
    } else if (v.kind === "beat") {
      const k = 1 + v.amount * Math.max(p.pulse, p.dance?.low ?? 0) * (0.3 + 0.7 * open);
      a = scaling([k, k, k]);
    } else {
      // open: each move in its own stretch of the opening, later copies after the first ones; song: once through, evenly
      const way = clamp(((v.kind === "song" ? p.songProgress : open) - v.begin) / (v.end - v.begin), 0, 1);
      const own = clamp(way * (1 + v.stagger) - copy * v.stagger, 0, 1);
      const k = (v.kind === "song" ? own : ease(own)) * v.amount;
      const s = lerp(v.from, v.scale, Math.abs(k));
      a = mul(mul(translate(v.at.map((x) => x * k)), euler(v.rot.map((x) => x * k))), scaling([Math.max(s, 0.001), Math.max(s, 0.001), Math.max(s, 0.001)]));
    }
    m = m ? mul(m, a) : a;
  }
  return m;
}

/** 0–1: how far a part that changes shape has got from its closed one to its open one (the same stretch of the opening its hinge turns in). */
export function morphOf(n: Pick<SculptureNode, "morph" | "copy">, open: number): number {
  const m = n.morph;
  if (!m) return 0;
  const way = clamp((open - m.begin) / Math.max(1e-6, m.end - m.begin), 0, 1);
  return ease(clamp(way * (1 + m.stagger) - n.copy * m.stagger, 0, 1));
}

/** The part of the frame the model may stand in (uv, y up): beside the words, or over / under a wide line. */
export function stageRoom(zone: readonly number[], aspect: number): { x0: number; y0: number; x1: number; y1: number; side: -1 | 0 | 1 } {
  const [zx0, zy0, zx1, zy1] = zone;
  const wide = zx1 - zx0 >= 0.6;
  if (aspect < 0.8 || wide) {
    // the half above or below the words
    if (1 - zy1 >= zy0) return { x0: 0.04, y0: Math.min(zy1 + 0.02, 0.8), x1: 0.96, y1: 0.96, side: 0 };
    return { x0: 0.04, y0: 0.05, x1: 0.96, y1: Math.max(zy0 - 0.02, 0.2), side: 0 };
  }
  // clear air between the words and the model, and round it: neither touches the other, nor the frame
  if ((zx0 + zx1) / 2 < 0.5) return { x0: Math.min(zx1 + 0.045, 0.7), y0: 0.07, x1: 0.965, y1: 0.93, side: 1 };
  return { x0: 0.035, y0: 0.07, x1: Math.max(zx0 - 0.045, 0.3), y1: 0.93, side: -1 };
}

/** How much of its room the model's height takes: withdrawn in a verse, tall in a chorus, tallest at the end. */
export const FILL = { verse: 0.68, chorus: 1.0, last: 0.08 } as const;

export function poseSculpture(s: Sculpture, p: PoseInput, mesh = sculptureMesh(s)): SculpturePose {
  const open = openOf(p.open);
  const seen = p.frame == null ? open : openOf(p.frame);
  const parts = p.parts ?? open;
  const late = ease((p.songProgress - 0.55) / 0.35) * seen;
  const turn = clamp(p.turn, 0, 1);

  // the scene graph: each group's motion about its own frame, then each node's about its part's
  const placed = (q: PoseInput, open: number): { groups: M4[]; nodes: M4[] } => {
    const groups: M4[] = [];
    s.groups.forEach((g, i) => {
      const a = moved(g.move, 0, q, open);
      const f = mesh.groups[i];
      const own = a ? mul(mul(f.rest, a), f.inverse) : identity();
      const parent = g.parent ? groups[s.groups.findIndex((x) => x.id === g.parent)] : null;
      groups.push(parent ? mul(parent, own) : own);
    });
    const nodes = mesh.nodes.map((n) => {
      const a = n.moves.length ? moved(n.moves, n.copy, q, open) : null;
      const own = a ? mul(mul(n.rest, a), n.inverse) : null;
      const up = n.group >= 0 ? groups[n.group] : null;
      return own && up ? mul(up, own) : (own ?? up ?? identity());
    });
    return { groups, nodes };
  };
  // (it is framed as it stands without the beat: a camera that followed every swing would take it back)
  const calm = p.dance ? { ...p, dance: null } : p;
  const rest = placed(calm, parts);
  // (…and for as open as it is going to be: a framing that followed its parts would have it grow for a whole bar)
  const framed = parts === seen ? rest.nodes : placed(calm, seen).nodes;

  const centre: V3 = [(mesh.min[0] + mesh.max[0]) / 2, (mesh.min[1] + mesh.max[1]) / 2, (mesh.min[2] + mesh.max[2]) / 2];
  const radius = Math.max(0.05, Math.hypot(mesh.max[0] - mesh.min[0], mesh.max[1] - mesh.min[1], mesh.max[2] - mesh.min[2]) / 2);

  // the camera: a slow orbit that never jumps (nothing here reads the section's own clock), over the
  // whole song a little way round the model, lower in a chorus (it looms)
  const room = stageRoom(p.zone, p.aspect);
  const strike = p.strike ?? REST;
  const yaw = (s.camera.yaw * (room.side < 0 && !s.camera.keep ? -1 : 1) + 7 * Math.sin(p.time * 0.13) + 36 * (p.songProgress - 0.5) + 26 * turn + strike[0]) * RAD;
  const pitch = clamp(s.camera.pitch - 3 * seen + 1.6 * Math.sin(p.time * 0.09 + 1) + strike[1], -20, 75) * RAD;
  const focal = s.camera.focal;
  const dist = radius * focal * 1.15 + radius;
  const back: V3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const eye: V3 = [centre[0] + back[0] * dist, centre[1] + back[1] * dist, centre[2] + back[2] * dist];
  const right: V3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: V3 = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)];
  // (a camera held at a slant: what it sees leans, and is framed as it leans)
  const lean = strike[2] * RAD;
  const across = right.map((x, k) => Math.cos(lean) * x + Math.sin(lean) * up[k]) as V3;
  const above = up.map((x, k) => Math.cos(lean) * x - Math.sin(lean) * right[k]) as V3;
  const view = identity();
  for (let k = 0; k < 3; k++) {
    view[k * 4] = across[k];
    view[k * 4 + 1] = above[k];
    view[k * 4 + 2] = back[k];
  }
  view[12] = -(across[0] * eye[0] + across[1] * eye[1] + across[2] * eye[2]);
  view[13] = -(above[0] * eye[0] + above[1] * eye[1] + above[2] * eye[2]);
  view[14] = -(back[0] * eye[0] + back[1] * eye[1] + back[2] * eye[2]);

  // where the model reaches on screen (in units of the frame's height), spinning parts at rest
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const alone = mesh.nodes.every((n) => n.aside);
  const hulls = mesh.nodes.map((n) => {
    const k = morphOf(n, seen);
    return k > 0 ? n.hull.map((h, i) => h.map((x, j) => lerp(x, n.morph!.hull[i][j], k)) as V3) : n.hull;
  });
  mesh.nodes.forEach((n, i) => {
    if (n.aside && !alone) return;
    const still = n.moves.some((m) => m.kind === "spin" || m.kind === "beat") || (n.group >= 0 && s.groups[n.group].move.some((m) => m.kind === "spin"));
    for (const h of hulls[i]) {
      const w = still ? h : point(framed[i], h[0], h[1], h[2]);
      const c = point(view, w[0], w[1], w[2]);
      const k = focal / Math.max(0.05, -c[2]);
      x0 = Math.min(x0, c[0] * k);
      x1 = Math.max(x1, c[0] * k);
      y0 = Math.min(y0, c[1] * k);
      y1 = Math.max(y1, c[1] * k);
    }
  });
  const w = Math.max(1e-3, x1 - x0);
  const h = Math.max(1e-3, y1 - y0);
  const roomH = room.y1 - room.y0;
  const roomW = (room.x1 - room.x0) * p.aspect;
  const share = (lerp(FILL.verse, FILL.chorus, seen) + FILL.last * late) * s.size;
  // over or under the words there is nowhere to grow into: the whole room is the most it gets
  const want = room.side === 0 ? Math.min(share, 1) : share;
  // as tall as its share of the room; a wide model is held by the room's width instead (withdrawn in a
  // verse like the others), or runs off the frame's far edge when it asks to (never into the words)
  const bleed = room.side === 0 ? 1.04 * Math.min(s.size, 1) : lerp(1.0, s.camera.bleed, seen) * s.size;
  const size = p.fill ? Math.min((p.fill[0] * p.aspect) / w, p.fill[1] / h) : Math.min((want * roomH) / h, (bleed * roomW * lerp(0.78, 1, seen)) / w);
  const over = Math.max(0, size * w - roomW);
  const cx = p.fill ? p.aspect / 2 : ((room.x0 + room.x1) / 2) * p.aspect + (room.side * over) / 2;
  // stands on its floor: a little below the room's middle in a verse
  const cy = p.fill ? 0.5 : (room.y0 + room.y1) / 2 - 0.02 * (1 - seen);
  // how far the beat's swing would carry it on this wall, and as much of it as `SWING_MOST` leaves
  const onWall = (m: M4, h: V3): [number, number] => {
    const q = point(m, h[0], h[1], h[2]);
    const c = point(view, q[0], q[1], q[2]);
    const k = (focal * size) / Math.max(0.05, -c[2]);
    return [c[0] * k, c[1] * k];
  };
  let reach = 0;
  if (p.dance?.sway) {
    const over = placed({ ...p, dance: { sway: 1, low: 0, high: 0 } }, seen).nodes;
    mesh.nodes.forEach((n, i) => {
      if (n.aside && !alone) return;
      for (const h of hulls[i]) {
        const a = onWall(framed[i], h);
        const b = onWall(over[i], h);
        reach = Math.max(reach, 2 * Math.hypot(b[0] - a[0], b[1] - a[1]));
      }
    });
  }
  const { groups, nodes } = p.dance ? placed({ ...p, dance: { ...p.dance, sway: p.dance.sway * Math.min(1, SWING_MOST / Math.max(1e-6, reach)) } }, parts) : rest;
  // uv(height units) → clip
  const sx = (2 * size) / p.aspect;
  const sy = 2 * size;
  const tx = (2 * (cx - size * ((x0 + x1) / 2))) / p.aspect - 1;
  const ty = 2 * (cy - size * ((y0 + y1) / 2)) - 1;
  const near = Math.max(0.05, dist - radius * 3.2);
  const far = dist + radius * 14;
  const proj = new Float64Array(16);
  proj[0] = focal * sx;
  proj[5] = focal * sy;
  proj[8] = -tx;
  proj[9] = -ty;
  proj[10] = (far + near) / (near - far);
  proj[11] = -1;
  proj[14] = (2 * far * near) / (near - far);

  // the lamps, fixed to the camera so the picture keeps its light while it turns: a large key from
  // above on the words' side, a rim from behind on the other; the bridge swaps their weight
  const from = room.side === 0 ? -1 : -room.side;
  const lampDir = (x: number, y: number, z: number): V3 => {
    const l = Math.hypot(x, y, z);
    return [0, 1, 2].map((k) => (right[k] * x + (k === 1 ? y : 0) + (k === 1 ? 0 : (back[k] / Math.max(0.2, Math.cos(pitch))) * z)) / l) as V3;
  };
  const key = lampDir(from * lerp(1.15, 0.8, open), lerp(0.95, 1.05, open), lerp(0.25, 0.85, open) - 0.9 * turn);
  const rim = lampDir(-from * 0.95, 0.55, -0.9);
  const l = p.light;
  const low = p.dance?.low ?? 0;
  const high = p.dance?.high ?? 0;
  const lamp = keyOf(open, l);
  const lift = mesh.baked ? Math.max(1, (FULL_KEY / lamp) ** QUIET_BACK) : 1;
  return {
    viewProj: mul(proj, view),
    eye,
    key,
    rim,
    keyPower: lamp * (1 - 0.55 * turn) * s.light.key * lift,
    rimPower: lerp(0.9, 1.5, open) * (0.6 + 0.6 * l) * (1 + 0.7 * turn) * s.light.rim,
    fill: lerp(0.09, 0.2, open) * (0.7 + 0.5 * l) * (1 - 0.3 * turn) * s.light.fill * lift,
    glow: lerp(0.5, 1, open) * (0.7 + 0.4 * l) * (1 + 0.06 * p.pulse),
    struck: [LIT.key * low, LIT.rimLow * low + LIT.rimHigh * high, LIT.own * Math.min(1, low + 0.6 * high)],
    nodes,
    lamps: s.lights.map((q) => {
      const g = q.group ? s.groups.findIndex((x) => x.id === q.group) : -1;
      const rest = g >= 0 ? point(mesh.groups[g].rest, q.at[0], q.at[1], q.at[2]) : q.at;
      return { at: g >= 0 ? point(groups[g], rest[0], rest[1], rest[2]) : rest, power: q.power };
    }),
    centre,
    radius,
    box: [(cx - (size * w) / 2) / p.aspect, cy - (size * h) / 2, (cx + (size * w) / 2) / p.aspect, cy + (size * h) / 2],
    open,
    parts,
  };
}
