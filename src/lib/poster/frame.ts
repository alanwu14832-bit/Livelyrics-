// 音樂祭看板: one frame of the picture under the words, as numbers for the poster pass. Printed things do
// not glide: the picture moves on twelfths of a second, takes a new angle when the sheet changes, and a
// new section comes over the old one in hard strips. Pure: the live stage and the export share it.

import { parseHex, type RGB } from "../stage/color";
import type { Sculpture } from "../stage/sculpture/spec";
import { contrast } from "../type/poster";
import { hash32, mixUnit } from "../type/rng";
import { lineIndexAt, sectionIndexAt } from "../timeline";
import { BOTTOM_BAND } from "../type/frame";
import type { DesignPlan, LyricSafeArea } from "../types";
import type { PosterStyle } from "./spec";
import { posterLookAt, type PosterLook } from "./state";
import type { PosterView } from "./view";

/** Pictures a second of the printed things. */
export const PRINT_FPS = 12;
/** How long a new section takes to cover the old one (s). */
export const WIPE_SECONDS = 0.32;

export interface PosterDraw {
  style: PosterStyle;
  ground: RGB;
  /** the ground this section covers, and how far it has (1 = done) */
  from: RGB;
  wipe: number;
  ink: RGB;
  /** the picture's paper and its dots */
  light: RGB;
  dark: RGB;
  accent: RGB;
  /** the plain shape behind the picture */
  shape: RGB;
  shapeKind: number;
  /** -1 the words on the left, 1 on the right, 0 across the wall */
  side: number;
  /** where the words' half ends (uv): across a wide wall, up a tall one (see `splitOf`) */
  split: [number, number];
  /** words on the wall */
  words: boolean;
  vary: [number, number, number, number];
  /** the screen's pitch as a fraction of the height */
  pitch: number;
  /** 0–1: the dots show the picture, not its details */
  coarse: number;
  time: number;
  beat: number;
  beatIndex: number;
  subject: Sculpture | null;
  /** print the song's AI 背景圖 instead */
  still: boolean;
  /** the model's section state */
  open: number;
  songProgress: number;
  glyph: string;
  /** which crop of the giant character */
  crop: number;
  master: number;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lum = (c: RGB) => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;

/** The strongest tint of `ground` toward `to` the words still read on (5 : 1), at most `most` of the way. */
function tint(ground: RGB, to: RGB, ink: RGB, most: number): RGB {
  const ratio = (c: RGB) => (Math.max(lum(c), lum(ink)) + 0.05) / (Math.min(lum(c), lum(ink)) + 0.05);
  let lo = 0;
  let hi = most;
  if (ratio(mix(ground, to, most)) >= 5) return mix(ground, to, most);
  for (let i = 0; i < 12; i++) {
    const m = (lo + hi) / 2;
    if (ratio(mix(ground, to, m)) >= 5) lo = m;
    else hi = m;
  }
  return mix(ground, to, lo);
}

const posed = new WeakMap<object, Map<string, Sculpture>>();

/** The model as it is printed: larger than its room (the wall crops it), no floor, turned for this sheet. */
export function printedModel(s: Sculpture, turn: number, side: number): Sculpture {
  let held = posed.get(s);
  if (!held) posed.set(s, (held = new Map()));
  const key = `${turn}|${side}`;
  let out = held.get(key);
  if (!out) {
    if (held.size > 64) held.clear();
    const yaw = (mixUnit(`yaw|${turn}`) - 0.5) * 64;
    const lift = (mixUnit(`lift|${turn}`) - 0.5) * 16;
    out = { ...s, floor: "none", size: s.size * (side === 0 ? 1.08 : 1.24), camera: { ...s.camera, yaw: s.camera.yaw + yaw, pitch: s.camera.pitch + lift, bleed: Math.max(1.3, s.camera.bleed) } };
    held.set(key, out);
  }
  return out;
}

type Room = [number, number, number, number];

/**
 * Where the two halves of a wall meet (uv, y up): the middle of what may be read, which is the box the
 * type engine halves (type/poster.ts fieldOf). A venue whose set hides one side of the screen moves it.
 */
export function splitOf(safe: LyricSafeArea): [number, number] {
  const high = 1 - safe.top - safe.bottom;
  return [(safe.left + 1 - safe.right) / 2, 1 - safe.top - (high - Math.min(BOTTOM_BAND, high * 0.2)) / 2];
}

/** Where a sheet's words stand and what they leave for its picture (uv, y up): the wall's two halves, side by side, or over each other on a tall wall. */
export function posterRoom(side: number, aspect: number, split: readonly [number, number] = [0.5, 0.5]): { words: Room; free: Room } {
  const tall = aspect < 0.8;
  if (side === 0) return { words: tall ? [0, -0.1, 1, 0] : [0, 0.4, 0.02, 0.6], free: [0, 0, 1, 1] };
  const [x, y] = split;
  if (tall) return side < 0 ? { words: [0.03, y, 0.97, 0.97], free: [0, 0, 1, y - 0.015] } : { words: [0.03, 0.03, 0.97, y], free: [0, y + 0.015, 1, 1] };
  // (never as wide as the sculpture's idea of a line across the wall: the model would go under it)
  return side < 0 ? { words: [Math.max(0.03, x - 0.58), 0.1, x, 0.9], free: [x + 0.015, 0, 1, 1] } : { words: [x, 0.1, Math.min(0.97, x + 0.58), 0.9], free: [0, 0, x - 0.015, 1] };
}

const OPEN: Record<PosterLook["state"], number> = { calm: 0.5, rise: 0.62, loud: 0.85, flip: 0.85 };

export interface PosterFrameInput {
  view: PosterView;
  plan: DesignPlan;
  sectionIndex: number | null;
  lineIndex: number | null;
  t: number;
  beat: number;
  beatIndex: number;
  master: number;
  /** the words are on the wall now (0–1) */
  words: number;
  /** …and they are the song's title card */
  title?: boolean;
  color?: (hex: string) => RGB;
}

export function posterFrame(f: PosterFrameInput): PosterDraw | null {
  const { view, t } = f;
  const at = posterLookAt(view.table, view.lines, view.duration, f.sectionIndex, f.lineIndex, t);
  const carded = !!f.title && at.line == null && !!view.title && f.words > 0.02;
  const look = carded ? view.title : at.look;
  if (!look) return null;
  const color = f.color ?? parseHex;
  const p = look.pair;
  const words = carded || (at.line != null && f.words > 0.02);
  const ground = color(p.ground);
  const ink = color(p.ink);

  // the section before this one: its strips are still being covered
  const section = f.sectionIndex != null ? f.plan.sections[f.sectionIndex] : null;
  const since = section ? t - section.start : Infinity;
  let from = ground;
  let wipe = 1;
  // (words that enter with the section get a plain cut: covered twice in a moment, the wall would flicker)
  if (!words && section && f.sectionIndex! > 0 && since >= 0 && since < WIPE_SECONDS) {
    const t0 = section.start - 0.05;
    const before = posterLookAt(view.table, view.lines, view.duration, sectionIndexAt(f.plan, t0), lineIndexAt({ lines: view.lines as never } as never, t0, view.duration), t0).look;
    if (before && before.pair.ground !== p.ground) {
      from = color(before.pair.ground);
      wipe = since / WIPE_SECONDS;
    }
  }

  // what is printed, in which inks. Under words that cross it the picture is a tint of the ground, moved
  // away from the ink; behind it a shape takes the picture's colour and the picture the paper's.
  let light = color(p.light);
  let dark = color(p.dark);
  let shape = light;
  const across = words && look.side === 0;
  // (behind one character as tall as the wall only a cut of the whole ground reads: a disc or a box shows through its strokes)
  const towering = !words && !view.subject && view.poster.subject !== "still";
  const shapeKind = across || (towering && look.shape % 2 === 1) ? 0 : look.shape;
  if (across) {
    // dark words: a lighter print; light words: the picture's own colour as far as they allow, or a deeper ground
    if (lum(ink) < lum(ground)) {
      light = tint(ground, light, ink, 0.42);
      dark = ground;
    } else {
      const own = tint(ground, light, ink, 0.75);
      const seen = Math.abs(lum(own) - lum(ground)) > 0.012;
      light = seen ? own : ground;
      dark = seen ? ground : mix(ground, [0, 0, 0], 0.42);
    }
  } else if (shapeKind > 0) {
    light = lum(ink) > lum(ground) ? ink : ground;
    shape = color(p.light);
    if (contrast(p.dark, lum(ink) > lum(ground) ? p.ink : p.ground) < 3) dark = color(p.dark);
  }
  if (look.style === "concrete" && !across) light = mix(ground, light, 0.35);

  const alone = !words && look.layout === "none";
  const step = Math.floor(t * PRINT_FPS) / PRINT_FPS;
  const seed = look.seed;
  // between the words of a sheet the picture keeps its place; alone it takes the middle
  const side = alone ? 0 : look.side;
  const subject = view.subject ? printedModel(view.subject, look.turn + (alone ? Math.floor(f.beatIndex / 8) : 0), side) : null;
  return {
    style: look.style,
    ground,
    from,
    wipe,
    ink,
    light,
    dark,
    accent: color(p.accent),
    shape,
    shapeKind,
    side,
    split: view.split,
    words,
    vary: [0, 1, 2, 3].map((i) => mixUnit(`v|${view.poster.vary}|${seed}|${i}`)) as PosterDraw["vary"],
    pitch: 1 / 78 + (1 / 26 - 1 / 78) * (alone ? look.coarse : 0),
    coarse: alone ? look.coarse : 0,
    time: step,
    beat: f.beat,
    beatIndex: f.beatIndex,
    subject,
    still: view.poster.subject === "still",
    open: OPEN[look.state],
    songProgress: view.duration > 0 ? Math.min(1, Math.max(0, t / view.duration)) : 0,
    glyph: view.glyph,
    // (every second bar: a whole wall of black and white must not change more often)
    crop: hash32(`crop|${seed}|${Math.floor(f.beatIndex / 8)}`) % 6,
    master: f.master,
  };
}
