// 街頭招牌 with the music (round 46): what runs on street signs.
//
// The other sheets have a ground on which the hits throw bands in (strips.ts). Signs have none: their boards touch, and
// each has a paper of its own. What moves there is what moves on a street at night, the line round a sign. It is broken
// into dashes, and every hit sends them a step on, a strong one further, on each board the other way than on the one
// before it; between two hits they stand. A board without words points along the street with a row of chevrons, and the
// bar runs along it: each hit makes the chevrons of its own beat heavy, and they grow thin again evenly.
//
// All of that is free under the LED flash rules (stage/safety.ts): a dash is as far from the next one as a field of the
// grid they look at is wide, so wherever the dashes stand every field holds as much of them as before; and one beat's
// chevrons are fewer fields than count as a change. Pure.

import type { Accent } from "../stage/groove";
import type { Box, PlateId } from "../type/model";

/** The line inside a board: how far in it runs and how thick it is painted (of the height); and running, how much of it is dash, and how many dashes a full hit sends it on. */
export const RIM = { at: 0.015, thin: 0.006, dash: 0.6, step: 0.5 } as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The running line on a wall of this shape (heights): how thick it is, and how far from one dash to the next. */
export function runOf(aspect: number): { thick: number; period: number } {
  const field = Math.max(1, aspect) / 32;
  return { thick: clamp(0.22 * field, 0.0085, 0.0125), period: field };
}

/**
 * The chevrons on a board, of the height of what is seen of it: half as tall as one is, how broad its stroke is along
 * the board, and about how far they are apart. The heaviest is this much broader, and never fills its place.
 */
export const CHEVRON = { half: 0.27, broad: 0.19, apart: 0.68, heavy: 2.3, room: 0.76 } as const;

/** A row of chevrons in this much room (any unit): in fours, one for each beat of the bar. Null = there is none for it. */
export function rowOf(room: number, height: number): { half: number; broad: number; wide: number; step: number; n: number } | null {
  const half = CHEVRON.half * height;
  const broad = CHEVRON.broad * height;
  // (its arms lean by 45 degrees)
  const wide = half + broad;
  const n = 4 * Math.max(1, Math.round((room - wide) / (4 * CHEVRON.apart * height)));
  const step = (room - wide) / (n - 1);
  return step > broad * 1.35 ? { half, broad, wide, step, n } : null;
}

/** How broad the stroke of a chevron is whose beat is this heavy (0–1). */
export const broadOf = (broad: number, step: number, level: number): number => broad + Math.max(0, Math.min(CHEVRON.heavy * broad, CHEVRON.room * step) - broad) * clamp(level, 0, 1);

/** A sheet of street signs: where its lines run, and its row of chevrons (px of the output, y down). */
export interface Signs {
  boards: { box: Box; paper: PlateId | null; cut: boolean }[];
  /** how thick the lines are painted */
  line: number;
  /** the first in the way they point */
  row: { first: Box; step: number; n: number; way: 1 | -1; broad: number; cut: boolean } | null;
}

/** The most boards a sheet of signs has. */
export const MOST_BOARDS = 6;

/** The four beats of a bar, 0–1 each. */
export type Beats = readonly [number, number, number, number];

/** The softest hit that shows, a full one's least, and how long it takes to be gone again (s). */
const SOFT = 0.16;
const LEAST = 0.35;
const GONE = 0.62;
/** It stands for this long first (s), is there within this long, and most of it at once. */
const STAND = 0.07;
const THROWN = 0.045;
const FIRST = 0.62;
/** The bar before a louder section: each beat stays this heavy. */
const STAIR = 0.8;
/** A hit this short before the sheet came up belongs to its cut (s). */
const WITH_CUT = 0.1;

/** How heavy each beat of the bar is now. `now`, `start`: the clock the hits are heard with, and when the sheet came up on it (s). */
export function beatsOf({ recent, now, start, amount, lift = 0 }: { recent: readonly Accent[]; now: number; start: number; amount: number; lift?: number }): Beats {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  if (!(amount > 0)) return out;
  for (const a of recent) {
    const k = clamp(a.weight * amount, 0, 1);
    const x = now - a.t;
    if (x < 0 || a.t < start - WITH_CUT || k < SOFT) continue;
    const b = a.beat % 4;
    out[b] = Math.max(out[b], (LEAST + (1 - LEAST) * k) * (FIRST + (1 - FIRST) * clamp(x / THROWN, 0, 1)) - Math.max(0, x - STAND) / GONE);
  }
  for (let i = 0; i < 4; i++) if (lift >= (i + 1) / 4 - 0.01) out[i] = Math.max(out[i], STAIR * amount);
  return out;
}

/** What the type pass draws of it (scenes/type.ts): heights from the middle of the wall, y up. */
export interface SignsDraw {
  /** the outer edge of each line: its middle and half its size; its board's paper (0 the ground, 1 ink, 2 accent, 3 spot, and 4 more where the letters are cut out of it) */
  boards: { at: [number, number, number, number]; paper: number }[];
  /** the line's thickness, from dash to dash, how much of that is dash, how far they have come (of that) */
  march: [number, number, number, number];
  /** the first chevron's middle, half its height, from one to the next; how many, which way they point, whether they are cut out; and how broad the four beats' are */
  row: { at: [number, number, number, number]; n: number; way: 1 | -1; cut: boolean; broad: [number, number, number, number] } | null;
}

const PAPER: Record<PlateId, number> = { ink: 1, accent: 2, spot: 3 };

/** The signs of a sheet as they stand now. `drive`: everything struck so far (groove.ts). */
export function signsOf(signs: Signs, canvas: { width: number; height: number }, drive: number, beats: Beats): SignsDraw {
  const { width: W, height: H } = canvas;
  const at = (b: Box): [number, number, number, number] => [(b.x + b.w / 2 - W / 2) / H, 0.5 - (b.y + b.h / 2) / H, b.w / 2 / H, b.h / 2 / H];
  const { thick, period } = runOf(W / H);
  const r = signs.row;
  return {
    boards: signs.boards.slice(0, MOST_BOARDS).map((b) => ({ at: at(b.box), paper: (b.paper ? PAPER[b.paper] : 0) + (b.cut ? 4 : 0) })),
    march: [Math.max(thick, signs.line / H), period, RIM.dash, marched(drive)],
    row: r
      ? {
          at: [at(r.first)[0], at(r.first)[1], r.first.h / 2 / H, r.step / H],
          n: r.n,
          way: r.way,
          cut: r.cut,
          broad: beats.map((k) => broadOf(r.broad, r.step, k) / H) as [number, number, number, number],
        }
      : null,
  };
}

/** How far the dashes have come, of the way from one to the next. */
export const marched = (drive: number): number => {
  const x = drive * RIM.step;
  return Number.isFinite(x) ? x - Math.floor(x) : 0;
};
