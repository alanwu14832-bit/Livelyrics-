// 律動 under the words (round 46): flat bands of one more colour that the hits throw in behind the letters.
//
// The letters never move with the music: a line is there to be read, and type that bounces is a music player. What
// answers the drums is the ground it is printed on. A low hit throws a band in from the left of a row, a high one from
// the right; it is there at once, as long as the hit was strong, and is drawn out again evenly, row after row in turn.
// Upright columns have theirs from above and from below, a character as tall as the wall has four across it, and from
// under a label comes another paper. A quiet sheet keeps its words on the bare ground: there the flat field below them
// is what moves, in four blocks, one for each beat of the bar; and in the bar before a louder section they go up like
// stairs, and stay.
//
// The bands are what the LED flash rules leave free (stage/safety.ts). They are thrown in all one way — their colour
// stands on the letters' side of the ground (inks.ts `under`), as the rows of letters do that arrive — and what is
// drawn out again goes so slowly that no part of the wall loses a quarter of its fields within a tenth of a second.
// So however often it happens, it is one change to the wall and never a flicker. How slowly that is follows from the
// very grid the rules are kept with, for a wall of any shape. Pure.

import { STRONG, type Accent } from "../stage/groove";
import { FLASH, gridSize } from "../stage/safety";
import type { Box, Composition, Piece, PlateId } from "../type/model";
import { sheetTimes, type PosterMark, type PosterWarp, type SheetClock } from "../type/poster";
import { apart, contrast } from "./inks";

/** Where a hit may throw something in: a part of the wall, in heights from its middle, y up. */
export interface Lane {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** in from the left or the right; from above or below; out from under the paper that lies here; up from the lower edge (one of the four beats) */
  by: "side" | "end" | "paper" | "foot";
  /** from which: the left (above), the right (below); null = either in turn, where there is only this one */
  from: 0 | 1 | null;
  /** the longest that may come */
  most: number;
  /** how fast it is drawn out again (heights a second) */
  speed: number;
  /**
   * It ends where a field does: from one end to the next, and the first of them beyond nothing (0 = it leans). Drawn
   * back, it leaves field after field at an even pace; from the middle of one it would leave two at almost once.
   */
  step: number;
  first: number;
  /** the paper's own turn (radians, against the clock), and how much of the ground parts it from the one that comes out */
  turn: number;
  parting: number;
  /** the rows' edges it ends in, which may wave (`PosterWarp`; -1 = straight) */
  top: number;
  bottom: number;
  /** since when there is something printed on it, where it is now (s since the sheet came up): rows that change places leave their bands behind */
  at: number;
}

/** A band: its middle and half its size (heights from the wall's middle, y up), turned about its middle. */
export interface Strip {
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
  top: number;
  bottom: number;
}

/** The bands of a sheet as the poster pass draws them. */
export interface StripsDraw {
  strips: Strip[];
  color: [number, number, number];
  /** the rows' waving edges: height (of the wall's), waves across the block, phase; and the block's sides (uv x) */
  wave: [number, number, number];
  box: [number, number];
}

/** The shader draws this many at most (stage/poster/shader.ts). */
export const MOST_STRIPS = 8;

/** The longest a band is thrown in, of the wall's height and of its width. */
const ACROSS = { height: 1.05, width: 0.6 } as const;
/** …from above and below, and from under a paper, of the height. */
const DOWN = 0.62;
const OUT = 0.34;
/** The water of a quiet sheet of waves stands this much higher and lower than its line where nothing lifts it (of the height; stage/poster/shader.ts). */
export const WAVE_CREST = 0.022;
/** The meter: how high a block stands up from its field, on a board of lamps from the wall's edge; and how much of that the last of the stairs before a louder section has. */
export const UP = { field: 0.24, lamps: 0.3, stair: 0.85 } as const;

/**
 * What the flash rules look at (stage/safety.ts): the wall as a grid, and every part of it a third as wide and as high.
 * Such a part has changed when a quarter of its fields go the same way within a tenth of a second.
 */
interface Eye {
  /** a field's width and height, of the wall's height */
  field: number;
  high: number;
  /** such a part, in fields… */
  w: number;
  h: number;
  /** …and how many of them may go the same way in that time */
  most: number;
}
function eyeOf(aspect: number): Eye {
  const { cols, rows } = gridSize(aspect);
  const [w, h] = [Math.max(1, Math.round(cols * FLASH.FIELD)), Math.max(1, Math.round(rows * FLASH.FIELD))];
  return { field: aspect / cols, high: 1 / rows, w, h, most: Math.ceil(FLASH.AREA * w * h) - 1 };
}
/** That tenth of a second as pictures show it: with the time of one, where they come slowly. */
const WITHIN = FLASH.AGGREGATE_S + 0.05;
/**
 * How fast an edge may be drawn back (heights a second) that takes this many fields with it whenever it comes to the
 * next ones: as many times in that time as leaves the part unchanged, twice at most. Where already once is too much,
 * once in a second, which is a change and no flicker. (An edge that does not stop where a field does may leave its
 * first one at once: one time less.)
 */
function paceOf(eye: Eye, takes: number, field: number, even = true): number {
  const times = Math.floor(eye.most / Math.max(1, takes));
  return Math.max(1, (0.98 * (even ? Math.min(2, times) : Math.min(3, times) - 1)) / WITHIN) * field;
}
/**
 * How many fields the ends of neighbouring bands take at once in a part of the wall this long (in fields, across them),
 * where the narrowest of the `n` is `least` wide: each field once, and once more where two of them share it, since
 * their ends pass it at different places.
 */
const besideOf = (part: number, n: number, least: number): number => part + Math.min(n - 1, Math.ceil(part / Math.max(1, least)));
/** Where bands come from either side, their ends stay a whole such part from each other, and a bit (fields). */
const CLEAR = 0.6;

/** A band stands for this long before it is drawn out (s): there to be seen. */
const STAND = 0.07;
/** …and is all there after this long (s), most of it in the first frame. */
const THROWN = 0.045;
const FIRST = 0.62;
/**
 * A band that follows another in the same place goes at least this much further, if so much of that one is gone (this
 * part of it: what a hit does must not hang on all the ones before it, of which only the last few are known here).
 */
const FURTHER = { band: 0.12, foot: 0.05, part: 0.6 } as const;
/** Columns nearer to each other than this (of the height) are too narrow for bands of their own. */
const NARROW = 0.13;
/** The softest hit the meter shows. */
const SOFT = 0.16;
/** A hit this short before the sheet came up belongs to its cut (s). */
const WITH_CUT = 0.1;

/** Letters are read on what is thrown in under them. */
const READ = 4.5;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The colour a sheet's bands are printed in: on a board of lamps the meter stands clear of the letters, and is fully lit. */
export const stripColor = (mark: PosterMark, lanes: readonly Lane[]): string => (mark.look.style === "matrix" && lanes[0]?.by === "foot" ? mark.colors.lit : mark.colors.under);

/** The colours of the letters that are read on the band; the others keep the bare ground. */
function readable(colors: PosterMark["colors"]): (plate: PlateId) => boolean {
  const ok = { ink: contrast(colors.ink, colors.under) >= READ, accent: contrast(colors.accent, colors.under) >= READ, spot: contrast(colors.spot, colors.under) >= READ };
  return (plate) => ok[plate];
}

/** The lowest edge of the letters over this part of the wall (px) that would not be read on the band. */
function unread(comp: Composition, reads: (plate: PlateId) => boolean, x0: number, x1: number): number {
  let low = -Infinity;
  for (const p of comp.pieces) {
    if (p.role !== "main" && p.role !== "translation") continue;
    for (const g of p.glyphs) if (!reads(g.plate) && g.x + g.w / 2 > x0 && g.x - g.w / 2 < x1) low = Math.max(low, g.y + g.h / 2);
  }
  return low;
}

/** The letters of a sheet by their part (a column, a row of lamps): their box, and whether all of them are read on the band. */
function groupsOf(pieces: readonly Piece[], reads: (plate: PlateId) => boolean): { group: number; box: Box; reads: boolean }[] {
  const out = new Map<number, { x0: number; y0: number; x1: number; y1: number; reads: boolean }>();
  for (const p of pieces) {
    if (p.role !== "main" || p.group == null) continue;
    const b = out.get(p.group) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, reads: true };
    out.set(p.group, b);
    for (const g of p.glyphs) {
      b.x0 = Math.min(b.x0, g.x - g.w / 2);
      b.x1 = Math.max(b.x1, g.x + g.w / 2);
      b.y0 = Math.min(b.y0, g.y - g.h / 2);
      b.y1 = Math.max(b.y1, g.y + g.h / 2);
      b.reads &&= reads(g.plate);
    }
  }
  return [...out].filter(([, b]) => b.x1 > b.x0).map(([group, b]) => ({ group, box: { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, reads: b.reads })).sort((a, b) => a.group - b.group);
}

const midOf = (b: Box) => b.x + b.w / 2;
/** From one column to the next (px). */
function pitchOf(columns: readonly { box: Box }[]): number {
  const mids = columns.map((c) => midOf(c.box));
  return columns.length > 1 ? Math.min(...mids.slice(1).map((x, i) => Math.abs(x - mids[i]))) : (columns[0]?.box.w ?? 0) * 1.32;
}

/**
 * The lanes of a sheet as it stands now. `edges`: its rows as the type pass shows them (type/poster.ts posterEdges);
 * `foot`: where the flat field of a quiet sheet begins (heights from the middle, y up). None beside a picture, which
 * is what takes the hits there, nor on street signs, whose rims do (signs.ts).
 */
export function lanesOf(comp: Composition, edges: PosterWarp | null, clock: SheetClock, canvas: { width: number; height: number }, foot: number): Lane[] {
  const mark = comp.poster;
  if (!mark) return [];
  const { look, colors } = mark;
  // (the thin strip a dark line is set on: nothing jumps there, on the board of lamps neither)
  if (look.layout === "strip") return [];
  const [W, H] = [canvas.width, canvas.height];
  const aspect = W / H;
  const half = aspect / 2;
  const eye = eyeOf(aspect);
  const X = (x: number) => (x - W / 2) / H;
  const Y = (y: number) => 0.5 - y / H;
  const reads = readable(colors);
  // `takes`: how many fields its edge takes with it at once, with the ones of its neighbours that may move then too
  const lane = (by: Lane["by"], x0: number, y0: number, x1: number, y1: number, most: number, takes: number, more: Partial<Lane> = {}): Lane => ({
    x0,
    y0,
    x1,
    y1,
    by,
    most,
    speed: paceOf(eye, takes, by === "side" || by === "paper" ? eye.field : eye.high, by !== "paper"),
    step: by === "side" ? eye.field : by === "paper" ? 0 : eye.high,
    // (a block of the meter begins somewhere in one)
    first: by === "foot" ? eye.high * (Math.floor((y1 + 0.5) / eye.high + 0.02) + 1) - y1 - 0.5 : 0,
    from: 0,
    turn: 0,
    parting: 0,
    top: -1,
    bottom: -1,
    at: 0,
    ...more,
  });

  // (columns so narrow that a band as wide as one would be a line: a quiet sheet, whose letters are small)
  const columns = look.layout === "columns" ? groupsOf(comp.pieces, reads) : [];
  const pitch = pitchOf(columns);
  const lamps = look.style === "matrix" && look.tall < 0.95;
  if (look.side === 0 && (look.field || lamps || (columns.length > 0 && pitch < NARROW * H))) {
    const from = look.field ? foot : -0.5;
    // (on a very wide wall, whose parts are low, an edge as wide as one of them would be too much whenever it moves, and
    // so would two neighbours: there the blocks stand apart, whole fields of the wall wide)
    const wide = eye.most < eye.w ? (eye.most >= 7 ? 5 : 2) * eye.field : 0;
    // (torn paper and water have one edge from wall to wall, which every hit lifts)
    const n = !wide && look.field && (look.style === "collage" || look.style === "wave") ? 1 : 4;
    const over = look.style === "wave" ? WAVE_CREST : 0.012;
    return Array.from({ length: n }, (_, k) => {
      const x0 = wide ? (k * (aspect - wide)) / (n - 1) - half : half * ((2 * k) / n - 1);
      const x1 = x0 + (wide || aspect / n);
      const under = unread(comp, lamps ? () => false : reads, (x0 + half) * H, (x1 + half) * H);
      const room = under > 0 ? Y(under) - over - from : Infinity;
      return lane("foot", x0, -0.5, x1, from, Math.max(0, Math.min(look.field ? UP.field : UP.lamps, room)), wide ? eye.most : eye.w);
    });
  }
  if (look.side !== 0 && look.layout !== "giant") return [];

  const times = sheetTimes(mark, clock);
  // (a part that is up for good stands from the sheet's start on when its time, reckoned anew since the operator moved
  // the sheet's end, says it is still to come; every other one from its own time, or a hit that came before it would
  // have thrown a band in behind nothing)
  const since = (i: number) => {
    const at = times?.[i] ?? 0;
    return i < (clock.up ?? 0) && at > clock.since ? 0 : at;
  };
  const across = Math.min(ACROSS.height, ACROSS.width * aspect);
  // (where there is only one, its bands come from either side in turn, and leave each other their room)
  const both = (most: number, room: number, view: number) => Math.min(most, (room - (view + CLEAR) * eye.field) / 2 / MORE);
  // (rows one over the other, from their edges: heights from the wall's middle, the topmost first)
  const rowsOf = (rows: readonly { y0: number; y1: number; more?: Partial<Lane> }[]): Lane[] => {
    const takes = besideOf(eye.h, rows.length, Math.min(...rows.map((r) => r.y1 - r.y0)) / eye.high);
    return sided(rows.map((r) => lane("side", -half, r.y0, half, r.y1, across, takes, r.more)));
  };
  const sided = (lanes: Lane[], room = aspect, view = eye.w): Lane[] => (lanes.length === 1 ? [{ ...lanes[0], from: null, most: both(lanes[0].most, room, view) }] : lanes.map((l, i) => ({ ...l, from: i % 2 ? 1 : 0 })));
  if (edges) {
    const n = edges.shown.length - 1;
    const ok = new Array<boolean>(n).fill(true);
    for (const p of comp.pieces) {
      // (a plate from wall to wall between two edges is the row's own ground already: a band behind it would never be seen)
      if (p.rect && p.rect.w >= 0.98 * W) {
        const mid = p.rect.y + p.rect.h / 2;
        for (let i = 0; i < n; i++) if (mid > edges.base[i] && mid < edges.base[i + 1]) ok[i] = false;
      }
      if (p.role !== "main") continue;
      for (const g of p.glyphs) {
        let i = 0;
        while (i < n - 1 && g.y > edges.base[i + 1]) i++;
        ok[i] &&= reads(g.plate);
      }
    }
    const waves = edges.wave[0] > 0;
    return rowsOf(
      ok.flatMap((fits, i) => (fits ? [{ y0: Y(edges.shown[i + 1]), y1: Y(edges.shown[i]), more: { top: waves && i > 0 ? i : -1, bottom: waves && i < n - 1 ? i + 1 : -1, at: Math.max(since(i), edges.moved) } }] : []))
    );
  }
  if (look.layout === "labels") {
    const papers = comp.pieces.flatMap((p) => {
      if (!p.rect || p.tilt == null || p.group == null) return [];
      const paper = p.plate === "ink" ? colors.ink : p.plate === "accent" ? colors.accent : colors.spot;
      const [x0, x1] = [X(p.rect.x), X(p.rect.x + p.rect.w)];
      // (at the end where the wall goes on)
      const [left, right] = [x0 + half, half - x1];
      const from = left > right ? 0 : 1;
      const high = Math.min(eye.h, Math.ceil(p.rect.h / H / eye.high) + 1);
      return [lane("paper", x0, Y(p.rect.y + p.rect.h), x1, Y(p.rect.y), Math.min(OUT, Math.max(left, right)), high, { from, turn: -p.tilt, parting: apart(paper, colors.under) < 0.15 ? 0.009 : 0, at: since(p.group) })];
    });
    // (one that lies across the whole wall has no such end)
    const some = papers.filter((l) => l.most >= 0.4 * OUT);
    return some.length ? some : papers;
  }
  // (a letter as tall as the wall has four bands across it; and so have columns that are each too broad for one on a very wide wall)
  const one = pitch / H / eye.field;
  if (look.layout === "giant" || (columns.length > 0 && Math.ceil(one) + 1 > eye.most)) return columns.every((g) => g.reads) ? rowsOf([0, 1, 2, 3].map((k) => ({ y0: 0.25 - k * 0.25, y1: 0.5 - k * 0.25 }))) : [];
  if (look.layout !== "columns" && look.layout !== "lamps") return [];
  // (as wide as from one column to the next)
  if (look.layout === "columns") {
    const wide = besideOf(Math.min(eye.w, Math.ceil(columns.length * one) + 1), columns.length, one);
    // (on a very wide wall three neighbours would be too much at once: there only those have a band that lie so far
    // from each other that hardly more than one of them is in any part of it)
    const alone = wide > eye.most ? Math.ceil(one) + 1 : 0;
    let last = -Infinity;
    const mine = columns.filter((g) => {
      if (!g.reads || (alone > 0 && midOf(g.box) - last < (eye.w - (eye.most - alone)) * eye.field * H)) return false;
      last = midOf(g.box);
      return true;
    });
    return sided(mine.map((g) => lane("end", X(midOf(g.box) - pitch / 2), -0.5, X(midOf(g.box) + pitch / 2), 0.5, DOWN, alone || wide, { at: since(g.group) })), 1, eye.h);
  }
  // a board of lamps: a row of letters with one lamp above and below it
  const groups = groupsOf(comp.pieces, reads);
  return rowsOf(groups.flatMap((g) => (g.reads ? [{ y0: Y(g.box.y + g.box.h + mark.dots), y1: Y(g.box.y - mark.dots), more: { at: since(g.group) } }] : [])));
}

export interface StripsInput {
  lanes: readonly Lane[];
  /** the hits still to be seen (groove.ts), the oldest first */
  recent: readonly Accent[];
  /** now, and when this sheet came up, on the clock they are heard with (s) */
  now: number;
  start: number;
  /** how much of it the section wants (groove.ts amountOf) */
  amount: number;
  /** 0–1: the bar before a louder section, beat by beat */
  lift?: number;
}

interface Band {
  t: number;
  /** how long it is in the first picture, and once it is all there */
  from: number;
  long: number;
  order: number;
}

/** A band that goes further than the last one may be this much longer than the longest. */
const MORE = 1.1;

/** How much of a band is still there at `t`. */
function leftOf(b: Band | undefined, l: Lane, t: number): number {
  if (!b || t < b.t) return 0;
  const x = t - b.t;
  return Math.max(0, b.from + (b.long - b.from) * clamp(x / THROWN, 0, 1) - l.speed * Math.max(0, x - STAND));
}

/** This length, a little more (or a little less), so that the band ends where a field does. */
function even(l: Lane, long: number, to: "up" | "down"): number {
  if (!l.step) return long;
  const n = (long - l.first) / l.step;
  const at = l.first + (to === "up" ? Math.ceil(n - 0.02) : Math.floor(n + 0.02)) * l.step;
  // (where there is less room than the first field needs)
  return to === "up" ? Math.max(at, l.first) : at > 0 ? at : long;
}

/** The band of a hit: as long as that was strong, and further than what is there of the last one, which it goes on from. */
function bandOf(l: Lane, own: number, last: Band | undefined, t: number, order: number): Band {
  const was = leftOf(last, l, t);
  const further = Math.min(l.by === "foot" ? FURTHER.foot : FURTHER.band, FURTHER.part * l.speed * (t - (last?.t ?? t)));
  const most = even(l, l.by === "foot" ? l.most : l.most * MORE, "down");
  const long = Math.min(most, even(l, Math.max(own, was > 0 ? was + further : 0), "up"));
  return { t, from: Math.max(was, FIRST * long), long, order };
}

/** What is thrown in at this moment, the oldest first. */
export function stripsOf({ lanes, recent, now, start, amount, lift = 0 }: StripsInput): Strip[] {
  if (!lanes.length || !(amount > 0)) return [];
  const foot = lanes[0].by === "foot";
  /** what lies in each lane, by the side it came from */
  const on = lanes.map((): [Band | undefined, Band | undefined] => [undefined, undefined]);
  recent.forEach((a, order) => {
    const k = clamp(a.weight * amount, 0, 1);
    const since = a.t - start;
    if (a.t > now || since < -WITH_CUT || k < (foot ? SOFT : STRONG)) return;
    if (foot) {
      const i = a.beat % lanes.length;
      const l = lanes[i];
      on[i][0] = bandOf(l, l.most * k, on[i][0], a.t, order);
      return;
    }
    // (among what is on the wall at that moment: a band under a row that is still to come would be a riddle)
    const up = lanes.flatMap((l, j) => (l.at <= Math.max(0, since) + 0.05 ? [j] : []));
    if (!up.length) return;
    // a low hit has the rows whose bands come from the left, a high one the others; of these one after the other, and
    // with every eighth hit the count begins one further on: a kick is not always the same row's
    const mine = up.filter((j) => lanes[j].from === (a.low >= a.high ? 0 : 1));
    const of = mine.length ? mine : up;
    const i = of[(Math.floor(a.n / 2) + Math.floor(a.n / 8)) % of.length];
    const l = lanes[i];
    const side = l.from ?? (a.n % 2 ? 1 : 0);
    on[i][side] = bandOf(l, l.most * (0.32 + 0.68 * k), on[i][side], a.t, order);
  });
  const out: { order: number; strip: Strip }[] = [];
  lanes.forEach((l, i) => {
    if (l.by === "foot") {
      // the stairs before a louder section go up beat by beat and stay, and the hits on them are smaller
      const step = lanes.length === 1 ? lift : lift >= (i + 1) / lanes.length - 0.01 ? (i + 1) / lanes.length : 0;
      const h = Math.min(l.most, UP.stair * l.most * step * amount + (lift > 0 ? 0.4 : 1) * leftOf(on[i][0], l, now));
      if (h > 0.002) out.push({ order: on[i][0]?.order ?? -1, strip: strip(l, l.x0, l.y0, l.x1, l.y1 + h) });
      return;
    }
    for (const side of [0, 1] as const) {
      const b = on[i][side];
      const long = leftOf(b, l, now);
      if (b && long > 0.002) out.push({ order: b.order, strip: thrown(l, side, long) });
    }
  });
  return out.sort((a, b) => a.order - b.order).slice(-MOST_STRIPS).map((x) => x.strip);
}

const strip = (l: Lane, x0: number, y0: number, x1: number, y1: number): Strip => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: (x1 - x0) / 2, h: (y1 - y0) / 2, turn: l.turn, top: l.top, bottom: l.bottom });

/** A band of this length: in from the left (from above), or the other way; out from under a paper, at either end of it. */
function thrown(l: Lane, side: 0 | 1, long: number): Strip {
  if (l.by === "end") return side ? strip(l, l.x0, l.y0, l.x1, l.y0 + long) : strip(l, l.x0, l.y1 - long, l.x1, l.y1);
  if (l.by === "side") return side ? strip(l, l.x1 - long, l.y0, l.x1, l.y1) : strip(l, l.x0, l.y0, l.x0 + long, l.y1);
  // (what lies under the paper is not seen: it begins at its middle, or a line of the ground beyond its end)
  const half = (l.x1 - l.x0) / 2;
  const from = l.parting > 0 ? half + l.parting : 0;
  const to = half + l.parting + long;
  const mid = ((side ? 1 : -1) * (from + to)) / 2;
  return { x: (l.x0 + l.x1) / 2 + mid * Math.cos(l.turn), y: (l.y0 + l.y1) / 2 + mid * Math.sin(l.turn), w: (to - from) / 2, h: ((l.y1 - l.y0) / 2) * 0.94, turn: l.turn, top: -1, bottom: -1 };
}
