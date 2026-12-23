// 音樂祭看板: the layouts. One rule holds for all of them: letters keep the shape they were drawn with. A row
// may be set a little narrower or wider than drawn, never pulled to fill a box, so a line gets its size
// from how few letters stand on a row and what is left of the wall stays empty, or is a flat field of the
// sheet's second colour. Geometry only (output pixels, y down); which layout a line gets is its sheet's
// (src/lib/poster/state.ts). Pure and deterministic.

import { mayTower, PICTURE_CHARS } from "../poster/glyph";
import { apart, contrast } from "../poster/inks";
import type { PosterLook } from "../poster/state";
import type { Frame } from "./frame";
import { EMPTY_BOX, glyphBox, unionBox, type Box, type CanvasSpec, type Composition, type GlyphBox, type LineContext, type Measure, type Piece, type PlateId, type ResolvedHint, type ResolvedTypeSystem } from "./model";
import { breakCost, gapAfter, levelled, rowW, splitRows, type Item } from "./poster-items";
import { hash32, mixUnit } from "./rng";
import { endsOnFunctionWord, keySpan, type LineText } from "./text";

export interface PosterInput {
  lt: LineText;
  lineId: string;
  hint: ResolvedHint;
  system: ResolvedTypeSystem;
  canvas: CanvasSpec;
  ctx: LineContext;
  measure: Measure;
  look: PosterLook;
  /** the song's beats while the line is on the wall (s from its start): a long line turns its page on one */
  beats?: readonly number[];
}

/** Rows whose edges the type pass may move: where they are painted, and how far a row may grow or shrink with its letters still in shape. */
export interface PosterRows {
  /** px, top to bottom */
  edges: number[];
  x0: number;
  x1: number;
  /** a row's height may be multiplied by at most `up` and at least `down` */
  up: number;
  down: number;
}

export interface Laid {
  pieces: Piece[];
  rows: PosterRows | null;
  recipe: Composition["recipe"];
  /** the words' own part of the wall when it is less than their field (a towering character has the rest) */
  room?: { x: number; w: number };
  /** …and set flush right in it */
  right?: boolean;
  /** where the second language may begin when it is not right under the words (px) */
  floor?: number;
  /** 點陣燈牌: too long for its lamps, the words are printed on the board */
  printed?: boolean;
  /**
   * The sheet's parts, in the order they are sung, and when the first word of each is (s since the line began): a
   * part comes up with the voice (poster.ts `sheetTimes`). A part is a row of `rows`, or the pieces of one `group`.
   */
  sung?: number[];
}

const NOTHING: Laid = { pieces: [], rows: null, recipe: "poster" };

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** How narrow and how wide a letter may be set (1 = as drawn). Past this a line reads as stretched type. */
export const SHAPE = { cjk: [0.82, 1.2], latin: [0.87, 1.14] } as const;
/** Rows that trade sizes are set this much wider than the narrowest their letters may be: so much a row can grow in its turn. */
const TRADE_ROOM = 1.15;
const shapeOf = (items: readonly Item[]) => (items.some((it) => it.font === "latin") ? SHAPE.latin : SHAPE.cjk);

// ---------------------------------------------------------------- colour

interface Paper {
  plate: PlateId;
  color: string;
  /** the letters on it are cut out: they show the ground's colour; else they are printed in the ink */
  cut: boolean;
}
/** The sheet's colours that can be laid on its ground as papers, each with letters that read on it (4.5 : 1). */
function papersOf(look: PosterLook): Paper[] {
  const p = look.pair;
  const all: [PlateId, string][] = [["ink", p.ink], ["accent", p.accent], ["spot", p.light]];
  const out: Paper[] = [];
  for (const [plate, color] of all) {
    const cut = plate === "ink" || contrast(color, p.ground) >= contrast(color, p.ink);
    if (contrast(color, cut ? p.ground : p.ink) < 4.5) continue;
    // a paper in the ground's own colour family does not leave it
    if (contrast(color, p.ground) < 1.6 && apart(color, p.ground) < 0.3) continue;
    if (!out.some((q) => q.color.toLowerCase() === color.toLowerCase())) out.push({ plate, color, cut });
  }
  return out;
}

// ---------------------------------------------------------------- pieces

export function glyph(it: Item, plate: PlateId, x: number, rowTop: number, rowH: number, w: number, weight: number, order: number): GlyphBox {
  // the visible height fills the row; the width is what the row gives it
  const size = rowH / it.vis;
  const natural = it.w * it.vis * size;
  return { ch: it.ch, font: it.font, weight, size, x: x + w / 2, y: rowTop + rowH / 2 + it.up * size, w, h: rowH, rotate: 0, plate, order, unit: it.unit, t0: it.t0, tracking: 0, sx: (natural > 0 ? w / natural : 1) * (it.slim ?? 1), ...(it.mid ? { mid: true } : {}) };
}
const main = (glyphs: GlyphBox[], plate: PlateId, extra: Partial<Piece> = {}): Piece => ({ role: "main", glyphs, plate, alpha: 1, delay: 0, vertical: false, readable: true, ...extra });
/** A rectangle; `knockout` paints it in the sheet's ground. */
const rect = (r: Box, plate: PlateId, extra: Partial<Piece> = {}): Piece => ({ role: "chip", glyphs: [], rect: r, plate, alpha: 1, delay: 0, vertical: false, readable: false, ...extra });

/** When the first word of a row is sung (s since the line began). */
const firstSung = (row: readonly Item[]): number => row[0]?.t0 ?? 0;

export function turned(g: GlyphBox, c: { x: number; y: number }, a: number): GlyphBox {
  const co = Math.cos(a);
  const si = Math.sin(a);
  const dx = g.x - c.x;
  const dy = g.y - c.y;
  return { ...g, x: c.x + dx * co - dy * si, y: c.y + dx * si + dy * co, rotate: g.rotate + a };
}

/** One row of letters from x, `h` high, set at `s` of its drawn width. */
function setRow(row: readonly Item[], x: number, y: number, h: number, s: number, weight: number, order: number): GlyphBox[] {
  return row.map((it, k) => {
    const w = it.w * h * s;
    const g = glyph(it, "ink", x, y, h, w, weight, order + k);
    x += w + gapAfter(it, row[k + 1]) * h * s;
    return g;
  });
}

/** The one run of the line that may take the accent: the longest emphasized one, and never a lone little word. */
function oneRun(items: readonly Item[]): Set<number> | null {
  let best: Item[] = [];
  let run: Item[] = [];
  for (const it of [...items, null]) {
    if (it?.emph) run.push(it);
    else {
      if (run.length > best.length) best = run;
      run = [];
    }
  }
  if (!best.length || best.length > items.length * 0.6) return null;
  if (best.length === 1 && (best[0].font === "latin" ? best[0].ch.length < 4 : false)) return null;
  return new Set(best.map((it) => it.unit));
}

/** How an emphasized run is marked on this ground: in the accent ink where it reads, on an accent block where the ink reads on it. */
function accentUse(look: PosterLook): "ink" | "block" | "none" {
  const p = look.pair;
  // one accent in some lines, never where the letters already do something
  if (look.state === "loud" || look.state === "flip" || look.seed % 2 === 1 || !["print", "collage", "billboard"].includes(look.style)) return "none";
  if (contrast(p.accent, p.ground) >= 4.5) return "ink";
  return contrast(p.accent, p.ink) >= 4.5 ? "block" : "none";
}

/** A row's glyphs as pieces, its emphasized run marked. */
function rowPieces(glyphs: GlyphBox[], box: Box, featured: Set<number> | null, look: PosterLook, pad: number): Piece[] {
  const use = featured ? accentUse(look) : "none";
  const marked = use === "none" ? [] : glyphs.filter((g) => featured!.has(g.unit));
  if (!marked.length || marked.length === glyphs.length) return [main(glyphs, "ink")];
  if (use === "ink") return [main(marked.map((g) => ({ ...g, plate: "accent" as PlateId })), "accent"), main(glyphs.filter((g) => !featured!.has(g.unit)), "ink")];
  let b: Box = { ...EMPTY_BOX };
  for (const g of marked) b = unionBox(b, glyphBox(g));
  // (as high as the row: a capital stands higher than its em box)
  return [rect({ x: b.x - pad, y: box.y - pad, w: b.w + pad * 2, h: box.h + pad * 2 }, "accent"), main(glyphs, "ink")];
}

// ---------------------------------------------------------------- the field

/** The quiet sheets' words end here (of the height): the band's heads begin below, and the sheet's second colour. */
export const QUIET_FLOOR = 0.66;
/** …and on a tall wall, which has more of itself left */
export const QUIET_FLOOR_TALL = 0.52;

/** The part of the wall the words may take: a half of it or all, `tall` of the height that can be read. */
export function fieldOf(f: Frame, look: PosterLook): Box {
  const x0 = f.safe.x;
  const w = f.safe.w;
  const portrait = f.aspect < 0.8;
  const half = look.side !== 0 && !portrait;
  const bw = half ? w * 0.485 : w;
  const x = half && look.side === 1 ? x0 + w - bw : x0;
  // on a tall wall the two halves lie over each other
  if (portrait && look.side !== 0) return { x: x0, y: look.side < 0 ? f.read.y : f.read.y + f.read.h * 0.5, w, h: f.read.h * 0.48 };
  // the loudest sheets use the whole safe height: letters this large are read over any head
  if (look.tall >= 0.95) return portrait ? { x, y: f.read.y, w: bw, h: f.read.h } : { x, y: f.safe.y, w: bw, h: f.safe.h };
  // the others hang from the top edge, as far from it as from the side
  const y = Math.max(f.read.y, Math.min(x0, f.H * 0.085));
  const floor = Math.min(f.read.y + f.read.h, f.H * (portrait ? (look.tall >= 0.9 ? 0.66 : QUIET_FLOOR_TALL) : look.tall >= 0.9 ? 0.78 : QUIET_FLOOR));
  return { x, y, w: bw, h: (floor - y) * clamp(look.tall / 0.8, 0.3, 1) };
}

// ---------------------------------------------------------------- rows

/** Rows as wide as the field, each as tall as its few or many letters make it. */
export function layFill(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const loud = look.tall >= 0.95;
  const band = look.block;
  const gap = f.ref * (band ? 0.06 : look.style === "wave" ? 0.022 : 0.03);
  const [least, most] = shapeOf(items);
  // rows that will trade sizes, or run along a wave, are set nearer to their own shape: the movement takes the rest
  // (a row that may not grow by a good tenth in its turn has nothing to show for it: poster.ts `turnsOf`)
  const [lo, hi] = look.beat > 0.02 || look.style === "wave" ? [least * TRADE_ROOM, most - (most - 1) * 0.35] : [least, most];
  const again = sungAgain(items);
  let best: { rows: Item[][]; s: number; k: number; cost: number } | null = null;
  for (let n = 1; n <= 5; n++) {
    const sp = splitRows(inp.lt, items, n, again ? 14 : 1.7);
    if (!sp) break;
    const rows = sp.rows.map((r) => levelled(r, system.fonts));
    const room = field.h - gap * (n - 1) - (band ? gap : 0);
    if (room <= 0) break;
    // the height the rows have when each spans the field as drawn, and the width of letter that makes it the field's
    const sum = rows.reduce((a, r) => a + field.w / rowW(r), 0);
    const s = clamp(sum / room, lo, hi);
    // too few letters even at their widest: the block narrows
    const k = Math.min(1, (room * s) / sum);
    const used = ((sum / s) * k) / room;
    // what is left of the height counts by how much smaller the letters are for it (one thin row across half a
    // wall was cheaper than a fair break); a wave needs a second row to run between
    const cost = sp.cost + 1.6 * Math.abs(Math.log(s)) + 2.6 * (1 - k) + (loud ? 1.7 : 0.8) * Math.log(1 / used) + (look.style === "wave" && n === 1 ? 1.3 : 0);
    if (!best || cost < best.cost) best = { rows, s, k, cost };
  }
  if (!best) return NOTHING;
  const { rows, s, k } = best;
  const W = field.w * k;
  const heights = rows.map((r) => W / rowW(r) / s);
  const n = rows.length;
  const featured = n >= 2 ? oneRun(items) : null;
  const pieces: Piece[] = [];
  let order = 0;
  if (band && n >= 2) {
    // bands across the wall, a row in the middle of each, one of them turned over: the letters of that row are cut out of it
    const cut = hash32(`block|${look.seed}`) % n;
    const all = heights.reduce((a, b) => a + b, 0);
    // (a second language has a strip of the plain ground under them)
    const second = fieldOf(f, look).h - field.h;
    const H = second > 1 ? field.y + field.h : f.H;
    const even = (H - all) / (2 * n);
    const [first, last] = [Math.max(even, f.safe.y), second > 1 ? even : Math.max(even, f.H - f.safe.y - f.safe.h)];
    const inner = (H - all - first - last) / (2 * n - 2);
    const edges: number[] = [0];
    let y = first;
    rows.forEach((row, r) => {
      const h = heights[r];
      const bottom = r === n - 1 ? H : y + h + inner;
      const glyphs = setRow(row, field.x + (field.w - W) / 2, y, h, s, system.weight, order);
      order += row.length;
      if (r === cut) pieces.push(rect({ x: 0, y: edges[r], w: f.W, h: bottom - edges[r] }, "ink"));
      pieces.push(main(glyphs, "ink", r === cut ? { knockout: true } : {}));
      y = bottom + inner;
      edges.push(bottom);
    });
    return { pieces, rows: { edges, x0: 0, x1: f.W, up: s / least, down: s / most }, recipe: "poster", sung: rows.map(firstSung), ...(second > 1 ? { floor: H } : {}) };
  }
  const total = heights.reduce((a, b) => a + b, 0) + gap * (n - 1);
  let y = field.y + Math.max(0, field.h - total) * (loud ? 0.5 : 0);
  const edges: number[] = [y - gap / 2];
  rows.forEach((row, r) => {
    const h = heights[r];
    const glyphs = setRow(row, field.x, y, h, s, system.weight, order);
    order += row.length;
    pieces.push(...rowPieces(glyphs, { x: field.x, y, w: W, h }, featured, look, gap * 0.4));
    y += h + gap;
    edges.push(y - gap / 2);
  });
  return { pieces, rows: { edges, x0: Math.min(field.x, f.safe.x) - gap, x1: field.x + W + gap, up: s / least, down: s / most }, recipe: "poster", sung: rows.map(firstSung) };
}

/** What a row that ends inside a word costs, as the logarithm of a size: the line is set smaller rather than parted there. */
const PARTED = 1.6;

/** Rows of one size: as large as the box allows, but the words decide where they break. */
export function plainRows(inp: PosterInput, items: Item[], w: number, h: number, most: number, lead: number): { rows: Item[][]; size: number } {
  let best = { rows: [items], size: 0 };
  let top = -Infinity;
  for (let n = 1; n <= 6; n++) {
    const sp = splitRows(inp.lt, items, n, 0.8);
    if (!sp) break;
    const rows = sp.rows.map((r) => levelled(r, inp.system.fonts));
    const size = Math.min(w / Math.max(...rows.map(rowW)), h / (n * lead - (lead - 1)), most);
    const score = 2.8 * Math.log(size) - sp.cost * 0.6 - sp.hard * PARTED;
    if (score > top) {
      top = score;
      best = { rows, size };
    }
  }
  return best;
}

/** Rows of one size, as drawn, flush left: a quiet line, over a flat field of the second colour. */
export function layRagged(inp: PosterInput, f: Frame, items: Item[], field: Box, most = f.ref * 0.33): Laid {
  const { look, system } = inp;
  // (small letters hang below their line)
  const lead = items.some((it) => it.font === "latin" && it.ch !== it.ch.toLocaleUpperCase()) ? 1.42 : 1.12;
  const { rows, size: h } = plainRows(inp, items, field.w, field.h, most, lead);
  if (!(h > 0)) return NOTHING;
  const pieces: Piece[] = [];
  const edges: number[] = [field.y - (h * (lead - 1)) / 2];
  // (a row's band holds all of its letters, the tails under their line too: what lies in the next band waits for the next row)
  const under = lead > 1.3 ? 0.8 : 0.5;
  const featured = oneRun(items);
  let y = field.y;
  let order = 0;
  let right = field.x;
  for (const row of rows) {
    const glyphs = setRow(row, field.x, y, h, 1, system.weight, order);
    order += row.length;
    right = Math.max(right, field.x + rowW(row) * h);
    pieces.push(...rowPieces(glyphs, { x: field.x, y, w: rowW(row) * h, h }, featured, look, h * 0.05));
    y += h * lead;
    edges.push(y - h * (lead - 1) * (1 - under));
  }
  return { pieces, rows: { edges, x0: field.x - h * 0.1, x1: right + h * 0.1, up: 1, down: 1 }, recipe: "whisper", sung: rows.map(firstSung) };
}

/** 我不要 我不要, Hey Hey Hey: the whole line is one phrase sung again and again. */
function sungAgain(items: readonly Item[]): boolean {
  const m = items.length;
  for (let p = 1; p <= m / 2; p++) if (m % p === 0 && items.every((it, i) => it.ch === items[i % p].ch)) return true;
  return false;
}

/**
 * The run of the line that is worth being the largest thing on the wall: the emphasized one, an image,
 * how a line ends — a whole phrase of two to five characters, with something left to set small beside it.
 */
function heroRun(inp: PosterInput, items: readonly Item[], widest: number): [number, number] | null {
  const m = items.length;
  // (as large every time it is sung)
  if (sungAgain(items)) return null;
  let best: [number, number] | null = null;
  let top = -Infinity;
  for (let a = 0; a < m; a++)
    for (let b = a + 1; b <= m; b++) {
      if (b - a === m) continue;
      const run = items.slice(a, b);
      const w = rowW(run);
      if (w > widest) break;
      if (w < 1.7) continue;
      // (…also when the line has other words)
      if (items.slice(0, a).concat(items.slice(b)).map((it) => it.ch).join("").includes(run.map((it) => it.ch).join(""))) continue;
      const before = a > 0 ? breakCost(inp.lt, items, a - 1) : -1;
      const after = b < m ? breakCost(inp.lt, items, b - 1) : -1;
      if (before > 3.3 || after > 3.3) continue;
      if (rowW(items.slice(0, a)) > 13 || rowW(items.slice(b)) > 13) continue;
      if (run.some((it) => inp.lt.dark[it.unit])) continue;
      // (WHERE / the / STONES: a word that only leads to the next is never the large one)
      if (run[run.length - 1].font === "latin" && endsOnFunctionWord(inp.lt.units, run[run.length - 1].unit)) continue;
      const said = run.filter((it) => it.emph).length / run.length;
      const seen = run.some((it) => PICTURE_CHARS.has(it.ch)) ? 1 : 0;
      const score = 2.4 * said + 0.9 * seen + (b === m ? 0.8 : 0) - 0.28 * Math.max(0, before) - 0.28 * Math.max(0, after) - 0.5 * Math.abs(Math.log(w / 3.3));
      if (score > top) {
        top = score;
        best = [a, b];
      }
    }
  return best;
}

/** One phrase as large as the wall lets it be, the rest of the line small above and below, all flush left. */
export function layHero(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid | null {
  const { look, system } = inp;
  const wide = field.w > f.W * 0.6;
  const span = heroRun(inp, items, wide ? 5.8 : 4.4);
  if (!span) return null;
  const loud = look.tall >= 0.95;
  const gap = f.ref * 0.045;
  const parts = [items.slice(0, span[0]), items.slice(...span), items.slice(span[1])];
  const small = f.ref * (wide ? 0.15 : 0.115);
  const lead = 1.16;
  const rest = [0, 2].map((i) => (parts[i].length ? plainRows(inp, parts[i], field.w, small * (2 * lead - (lead - 1)), small, lead) : null));
  const restH = (r: (typeof rest)[number]) => (r ? r.rows.length * r.size * lead - r.size * (lead - 1) + gap : 0);
  const key = levelled(parts[1], system.fonts);
  const [lo, hi] = shapeOf(key);
  const room = field.h - restH(rest[0]) - restH(rest[1]);
  // as wide as the field where its height allows it, a little wider or narrower than drawn at most
  const most = Math.min(room, f.ref * (loud ? 0.6 : 0.42));
  if (most < small * 1.7) return null;
  const s = clamp(field.w / rowW(key) / most, lo, hi);
  const h = Math.min(most, field.w / rowW(key) / s);
  const total = restH(rest[0]) + h + restH(rest[1]);
  let y = field.y + Math.max(0, field.h - total) * (loud ? 0.5 : 0);
  const pieces: Piece[] = [];
  const edges: number[] = [y - gap / 2];
  let order = 0;
  let right = field.x + field.w;
  const sung: number[] = [];
  const minor = (r: NonNullable<(typeof rest)[number]>) => {
    r.rows.forEach((row, i) => {
      sung.push(firstSung(row));
      pieces.push(main(setRow(row, field.x, y, r.size, 1, system.weight, order), "ink"));
      order += row.length;
      right = Math.max(right, field.x + rowW(row) * r.size);
      y += r.size * lead;
      if (i < r.rows.length - 1) edges.push(y - (r.size * (lead - 1)) / 2);
    });
    y += gap - r.size * (lead - 1);
    edges.push(y - gap / 2);
  };
  if (rest[0]) minor(rest[0]);
  const at = order;
  order += key.length;
  sung.push(firstSung(key));
  const big = setRow(key, field.x, y, h, s, system.weight, at);
  const use = accentHero(look);
  pieces.push(main(use ? big.map((g) => ({ ...g, plate: use })) : big, use ?? "ink"));
  y += h + gap;
  edges.push(y - gap / 2);
  if (rest[1]) minor(rest[1]);
  return { pieces, rows: { edges, x0: Math.min(field.x, f.safe.x) - gap, x1: right + gap, up: 1, down: 1 }, recipe: "split", sung };
}
/** The large phrase in the sheet's second ink, on some sheets, where it reads. */
function accentHero(look: PosterLook): PlateId | null {
  const p = look.pair;
  if (hash32(`hero|${look.seed}`) % 5 > 1) return null;
  if (contrast(p.accent, p.ground) >= 4.5) return "accent";
  return contrast(p.light, p.ground) >= 4.5 ? "spot" : null;
}

const hasSmall = (inp: PosterInput) => !!inp.lt.dark?.some(Boolean);

/** One row across the wall, the letters set apart. Two when the line is too long for a readable size. */
export function layStrip(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  // (a line of words keeps its word spaces: letters are set larger instead of being pulled apart)
  const words = items.every((it) => it.font !== "cjk");
  const want = f.ref * (hasSmall(inp) ? 0.115 : words ? 0.19 : 0.15);
  let rows: Item[][] = [items];
  for (let n = 1; n <= 3; n++) {
    rows = splitRows(inp.lt, items, n)?.rows ?? rows;
    if (Math.max(...rows.map(rowW)) * want * 1.06 <= field.w) break;
  }
  // several rows may need more height than a quiet sheet asked for, never more than the wall's readable part
  const lines = rows.length + (rows.length - 1) * 0.42;
  const h = Math.min(want, (field.w / Math.max(...rows.map(rowW))) * 0.96, f.read.h / lines);
  const lead = h * 0.42;
  const total = lines * h;
  // (what the second language was given stays its own)
  const floor = f.read.y + f.read.h - (inp.lt.translation?.trim() ? fieldOf(f, inp.look).h - field.h : 0);
  if (total > field.h) field = { ...field, y: Math.max(f.safe.y, Math.min(field.y, floor - total)), h: total };
  let y = field.y + (field.h - total) / 2;
  const pieces: Piece[] = [];
  let order = 0;
  // the space left over goes between the letters, up to a letter's width; a pause gets a double share.
  // Several rows keep one spacing (the fullest row's) and start together: only a single row spans the wall
  const set = rows.map((given) => {
    const row = levelled(given, inp.system.fonts);
    const pauses: number[] = row.map((it, k) => (row[k + 1] ? (row[k + 1].unit - it.unit > 1 && it.font === "cjk" ? 2 : 1) : 0));
    const shares = pauses.reduce((a, b) => a + b, 0) || 1;
    return { row, pauses, shares, each: clamp((field.w - rowW(row) * h) / shares, 0, h * (words ? 0.1 : 1.15)) };
  });
  const each = Math.min(...set.map((r) => r.each));
  for (const { row, pauses, shares } of set) {
    const used = rowW(row) * h + each * shares;
    let x = field.x + (inp.look.side === 1 ? field.w - used : 0);
    const glyphs = row.map((it, k) => {
      const w = it.w * h;
      const g = glyph(it, "ink", x, y, h, w, inp.system.weight, order++);
      x += w + gapAfter(it, row[k + 1]) * h + each * pauses[k];
      return g;
    });
    pieces.push(main(glyphs, "ink"));
    y += h + lead;
  }
  return { pieces, rows: null, recipe: "whisper" };
}

// ---------------------------------------------------------------- papers

/** How deep two turned boxes lie in each other (px; negative = apart), by the axes of both. */
function overlap(a: Box & { turn: number }, b: Box & { turn: number }): number {
  let least = Infinity;
  for (const axis of [a.turn, a.turn + Math.PI / 2, b.turn, b.turn + Math.PI / 2]) {
    const half = (q: typeof a) => Math.abs((q.w / 2) * Math.cos(q.turn - axis)) + Math.abs((q.h / 2) * Math.sin(q.turn - axis));
    const dx = a.x + a.w / 2 - b.x - b.w / 2;
    const dy = a.y + a.h / 2 - b.y - b.h / 2;
    least = Math.min(least, half(a) + half(b) - Math.abs(dx * Math.cos(axis) + dy * Math.sin(axis)));
  }
  return least;
}

/** Letters fill this much of a label's height. */
const LABEL_TEXT = 0.72;

/** The line on labels, like stickers on a flight case: one large and leaning, the others small and nearly level. */
export function layLabels(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const wide = field.w > f.W * 0.6;
  const portrait = f.aspect < 1;
  const span = items.length > 1 ? heroRun(inp, items, wide ? 5.6 : 4.6) : null;
  const bigMost = f.ref * (wide ? 0.27 : 0.21);
  const smallMost = f.ref * (wide ? 0.125 : 0.1);
  type Label = { row: Item[]; big: boolean };
  const small = (part: Item[]): Label[] => {
    if (!part.length) return [];
    // (each paper has its own margins)
    const { rows } = plainRows(inp, part, field.w * 0.88, smallMost * (portrait ? 5 : 3), smallMost, 1.3);
    return rows.map((row) => ({ row, big: false }));
  };
  const labels: Label[] = span
    ? [...small(items.slice(0, span[0])), { row: levelled(items.slice(...span), system.fonts), big: true }, ...small(items.slice(span[1]))]
    : (() => {
        const { rows } = plainRows(inp, items, field.w * 0.88, field.h * 0.8, bigMost * 0.8, 1.35);
        const most = Math.min(...rows.map(rowW));
        return rows.map((row) => ({ row, big: rowW(row) === most }));
      })();
  const papers = papersOf(look);
  if (!papers.length) return layRagged(inp, f, items, field);
  const start = hash32(`label|${look.seed}`);
  const sign = start % 2 === 0 ? -1 : 1;
  let shrink = 1;
  let set: { row: Item[]; big: boolean; x: number; y: number; w: number; h: number; textW: number; textH: number; pad: number; turn: number }[] = [];
  let total = 0;
  // the leaning ends take room: when the group is too tall, everything is set smaller, not flatter
  for (let guard = 0; guard < 6; guard++) {
    let y = 0;
    const before: (Box & { turn: number })[] = [];
    let smalls = 0;
    set = labels.map(({ row, big }) => {
      const pads = big ? 0.2 : 0.3;
      const u = rowW(row);
      const textH = Math.min((big ? bigMost : smallMost) * shrink, (field.w * (big ? 0.94 : 0.9)) / (u + pads * 2));
      const pad = textH * pads;
      const w = u * textH + pad * 2;
      const h = textH / LABEL_TEXT;
      const room = field.w - w;
      const k = smalls;
      if (!big) smalls++;
      const x = field.x + room * (big ? (look.side === 1 ? 0.6 : 0.35) : [0.04, 0.86, 0.3, 0.6][(k + (start >>> 3)) % 4]);
      // the large one leans; its ends must not leave the field
      const turn = big ? sign * clamp((f.ref * 0.115) / (w / 2), 0.03, 0.105) : (mixUnit(`lean|${look.seed}|${k}`) - 0.5) * 0.045;
      for (let i = 0; i < 24; i++) {
        // paper may lie on paper, never on the letters of one before
        const deep = Math.max(-Infinity, ...before.map((q) => overlap(q, { x, y, w, h, turn })));
        if (deep <= -f.ref * 0.008) break;
        y += deep + f.ref * 0.012;
      }
      const out = { row, big, x, y, w, h, textW: w - pad * 2, textH, pad, turn };
      before.push({ x: x + pad, y: y + (h - textH) / 2, w: w - pad * 2, h: textH, turn });
      y += h * 0.5;
      return out;
    });
    const low = Math.min(...set.map((q) => q.y + q.h / 2 - (q.h / 2) * Math.cos(q.turn) - Math.abs((q.w / 2) * Math.sin(q.turn))));
    const high = Math.max(...set.map((q) => q.y + q.h / 2 + (q.h / 2) * Math.cos(q.turn) + Math.abs((q.w / 2) * Math.sin(q.turn))));
    total = high - low;
    for (const q of set) q.y -= low;
    if (total <= field.h) break;
    shrink *= clamp((field.h / total) * 0.98, 0.5, 0.97);
  }
  const down = Math.max(0, field.h - total) * (look.tall >= 0.95 ? 0.5 : 0.25);
  // the large one is the ink's paper or the most different colour; neighbours never share one
  const rank = [...papers].sort((a, b) => apart(b.color, look.pair.ground) - apart(a.color, look.pair.ground));
  const bigPaper = rank[(start >>> 5) % Math.min(2, rank.length)];
  const others = papers.filter((q) => q !== bigPaper);
  let order = 0;
  let n = 0;
  const pieces: Piece[] = [];
  set.forEach((q, group) => {
    const box: Box = { x: q.x, y: field.y + down + q.y, w: q.w, h: q.h };
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const paper = q.big || !others.length ? bigPaper : others[n++ % others.length];
    const glyphs = setRow(q.row, box.x + q.pad, box.y + (q.h - q.textH) / 2, q.textH, 1, system.weight, order).map((g) => turned(g, c, q.turn));
    order += q.row.length;
    // (a label lands as a whole, with its phrase; how near to each other two may land is the sheet's to say: poster.ts `sheetTimes`)
    pieces.push(rect(box, paper.plate, { tilt: q.turn, group }), main(glyphs, "ink", { ...(paper.cut ? { knockout: true } : {}), group }));
  });
  return { pieces, rows: null, recipe: "poster", sung: set.map((q) => firstSung(q.row)) };
}

/** A single thin line inside a board, in the colour of its letters. */
function inset(b: Box, by: number, thick: number, paper: Paper | null): Piece[] {
  const [x, y, w, h] = [b.x + by, b.y + by, b.w - by * 2, b.h - by * 2];
  const plate = "ink" as PlateId;
  const extra: Partial<Piece> = paper?.cut ? { knockout: true } : {};
  return [rect({ x, y, w, h: thick }, plate, extra), rect({ x, y: y + h - thick, w, h: thick }, plate, extra), rect({ x, y, w: thick, h }, plate, extra), rect({ x: x + w - thick, y, w: thick, h }, plate, extra)];
}

/** An arrow along a board, as long as the board is wide: what a sign without words says. */
function arrow(b: Box, seen: { x0: number; x1: number; low: number }, dir: 1 | -1, paper: Paper | null): Piece[] {
  const [x0, x1] = [Math.max(b.x, seen.x0), Math.min(b.x + b.w, seen.x1)];
  const h = Math.min(b.y + b.h, seen.low) - b.y;
  const head = h * 0.27;
  const t = h * 0.13;
  const y = b.y + h / 2;
  if (!(x1 - x0 > head * 3) || !(t > 1)) return [];
  const extra: Partial<Piece> = paper?.cut ? { knockout: true } : {};
  const tip = dir > 0 ? x1 : x0;
  // (two strokes that meet in the tip, each half a stroke longer there: a sharp corner; and the shaft between them)
  const L = head * Math.SQRT2 + t / 2;
  const on = t / 4 / Math.SQRT2;
  const stroke = (side: 1 | -1) => rect({ x: tip - dir * (head / 2 - on) - L / 2, y: y + side * (head / 2 - on) - t / 2, w: L, h: t }, "ink", { ...extra, tilt: -dir * side * (Math.PI / 4) });
  return [rect({ x: dir > 0 ? x0 : x0 + t * 0.7, y: y - t / 2, w: x1 - x0 - t * 0.7, h: t }, "ink", { ...extra, tilt: 0 }), stroke(1), stroke(-1)];
}

/** Street signs: flat boards that touch each other and fill the wall, a phrase on each, one of them upright. */
export function layBoards(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const loud = look.tall >= 0.95;
  const [W, H] = [f.W, f.H];
  const papers = papersOf(look);
  const start = hash32(`board|${look.seed}`);
  const u = rowW(items);
  const portrait = f.aspect < 1;
  const line = Math.max(2, H * 0.006);
  const pad = H * 0.05;
  const second = !!inp.lt.translation?.trim();
  // (its rows stand in the middle of a board that reaches the wall's edge, or of what is seen of one)
  const rows2 = second ? fieldOf(f, look).h - field.h : 0;
  // (…and never in the line that runs round a board, on a wall whose words may go to its edge)
  const low = Math.min(f.safe.y + f.safe.h, H * 0.975);
  // (a wall whose edge is hidden behind the set: the boards reach it, their words do not)
  const right = f.safe.x + f.safe.w;
  const inner = [Math.max(f.safe.x, H * 0.025), Math.min(right, W - H * 0.025)];
  const [lo, hi] = shapeOf(items);
  /** The boards these phrases would hang on: the last one upright beside the others when it is short and all characters. */
  const enough = Math.max(f.minRead * 1.2, H * 0.075);
  const hang = (rows: Item[][], stand = true): { rows: Item[][]; last: Item[]; upright: boolean; floor: number; flat: Item[][]; wide: number; air: number; head: number; wish: number[]; share: number; least: number } => {
    const last = rows[rows.length - 1];
    const upright = stand && !portrait && rows.length >= 2 && last.every((it) => it.font === "cjk") && last.length >= 2 && last.length <= 5;
    // (the lowest board of a quiet sheet is empty: the band stands in front of it)
    const floor = second ? Math.min(loud ? Math.max(2 * low - rows2 - H, low - rows2 * 1.7) : H * (QUIET_FLOOR + 0.05), field.y + field.h) : loud && rows.length > 1 ? H : H * (QUIET_FLOOR + 0.05);
    const colW = upright ? clamp((floor - Math.max(pad, f.safe.y) - pad) / (last.length * 1.08) + pad * 2, f.safe.w * 0.17, f.safe.w * 0.32) : 0;
    const flat = upright ? rows.slice(0, -1) : rows;
    const wide = upright ? Math.min(W, right + pad) - colW : W;
    const room = Math.min(wide - pad, right) - Math.max(pad, f.safe.x);
    // the air round each phrase comes off first; what is left is shared as the phrases would like it
    const air = Math.min(pad * 0.8, ((Math.min(floor, low) - f.safe.y) * 0.25) / flat.length);
    const head = Math.max(0, f.safe.y - air);
    const foot = Math.max(0, floor - low - air);
    const long = flat.map((r) => rowW(levelled(r, system.fonts)));
    const wish = long.map((w) => clamp(room / w, H * 0.12, H * 0.62));
    const share = (floor - head - foot - 2 * air * flat.length) / wish.reduce((a, b) => a + b, 0);
    // (what stands upright has the boards' whole height for its characters: too low a wall lays it down)
    const tall = upright ? (Math.min(floor - air, low) - Math.max(air, f.safe.y)) / (last.length * 1.08 - 0.08) : Infinity;
    if (tall < enough) return hang(rows, false);
    const least = Math.min(tall, ...wish.map((w, i) => Math.min(w * share, room / long[i] / lo)));
    return { rows, last, upright, floor, flat, wide, air, head, wish, share, least };
  };
  // the phrases: as many as the line has breath for, and as the wall has height for
  let at = hang([items]);
  let score = Infinity;
  // (one board is no row of shops: a chorus has two wherever the line allows it)
  const want = clamp(u / (portrait ? 4.2 : 4.7), loud && u >= 3.5 ? 2 : 1, loud ? 4 : 3);
  for (let n = 1; n <= 4; n++) {
    const sp = splitRows(inp.lt, items, n, 0.7);
    if (!sp) break;
    const to = hang(sp.rows);
    const c = sp.cost + sp.hard * 2 + 1.3 * Math.abs(n - want) + 40 * Math.max(0, Math.log(enough / Math.max(1, to.least)));
    if (c < score) {
      score = c;
      at = to;
    }
  }
  const { last, upright, floor, flat, wide, air, head, wish, share } = at;
  const boards: { box: Box; row: Item[] | null; tall: boolean }[] = [];
  let y = 0;
  flat.forEach((row, i) => {
    const h = i === flat.length - 1 ? floor - y : wish[i] * share + 2 * air + (i === 0 ? head : 0);
    boards.push({ box: { x: 0, y, w: wide, h }, row, tall: false });
    y += h;
  });
  if (upright) boards.push({ box: { x: wide, y: 0, w: W - wide, h: floor }, row: last, tall: true });
  if (floor < H) boards.push({ box: { x: 0, y: floor, w: W, h: H - floor }, row: null, tall: false });
  // neighbours never share a colour; the ground itself is one of them
  const colours: (Paper | null)[] = [null, ...papers];
  const pieces: Piece[] = [];
  const sung: number[] = [];
  let order = 0;
  boards.forEach((b, i) => {
    // (the second language is printed on the ground itself: its board is the last, and plain)
    const plain = second && !b.row;
    const paper = plain ? null : second && i === boards.length - 2 && !colours[(i + start) % colours.length] ? papers[0] : colours[(i + start) % colours.length];
    // all the boards hang there from the cut; each gets its words as they are sung (they are in the order they are
    // sung: the upright one is the line's end)
    if (paper) pieces.push(rect(b.box, paper.plate));
    pieces.push(...inset(b.box, H * 0.015, line, paper));
    if (!b.row) {
      // (a board that never gets any points along the street)
      if (!plain) pieces.push(...arrow(b.box, { x0: inner[0] + pad * 0.6, x1: inner[1] - pad * 0.6, low: Math.min(H, f.safe.y + f.safe.h + pad) }, start % 2 ? 1 : -1, paper));
      return;
    }
    const extra: Partial<Piece> = { ...(paper?.cut ? { knockout: true } : {}), group: sung.length };
    sung.push(firstSung(b.row));
    // the letters keep to the safe area as well as to their board
    const x0 = Math.max(b.box.x + pad, f.safe.x);
    const x1 = Math.min(b.box.x + b.box.w - pad, f.safe.x + f.safe.w);
    const y0 = Math.max(b.box.y + air, f.safe.y);
    const y1 = Math.min(b.box.y + b.box.h - air, low);
    if (b.tall) {
      const step = 1.08;
      const size = Math.min((y1 - y0) / (b.row.length * step - (step - 1)), (x1 - x0) / Math.max(...b.row.map((it) => it.w)));
      const len = size * (b.row.length * step - (step - 1));
      let gy = y0 + (y1 - y0 - len) / 2;
      const glyphs = b.row.map((it) => {
        const g = glyph(it, "ink", (x0 + x1) / 2 - (it.w * size) / 2, gy, size, it.w * size, system.weight, order++);
        gy += size * step;
        return g;
      });
      pieces.push(main(glyphs, "ink", { ...extra, vertical: true }));
      return;
    }
    const row = levelled(b.row, system.fonts);
    const w = x1 - x0;
    const most = y1 - y0;
    const s = clamp(w / rowW(row) / most, lo, hi);
    const h = Math.min(most, w / rowW(row) / s);
    const left = x0 + (w - rowW(row) * h * s) / 2;
    pieces.push(main(setRow(row, left, y0 + (most - h) / 2, h, s, system.weight, order), "ink", extra));
    order += row.length;
  });
  return { pieces, rows: null, recipe: "poster", sung, ...(second ? { floor: loud ? low - rows2 : floor + pad * 0.6, room: { x: inner[0], w: inner[1] - inner[0] } } : {}) };
}

// ---------------------------------------------------------------- the lamp board

/** The board's pitch (px) on a wall of this size: lamps large enough to be seen as lamps, a Han character of a verse 16 of them tall (a tall wall has to hold a word across its short side). */
export const boardPitch = (W: number, H: number): number => Math.max(3, Math.round(W < H ? W / 72 : H / 54));

/** Letters made of lamps: every character on the grid, whole lamps high, flush left. */
export function layLamps(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const p = boardPitch(f.W, f.H);
  const x0 = Math.ceil(field.x / p) * p;
  const y0 = Math.ceil(field.y / p) * p;
  const cols = Math.floor((field.x + field.w - x0) / p);
  const lines = Math.floor((field.y + field.h - y0) / p);
  const lead = 3;
  // a character takes whole lamps and at least a hair more than it is wide, a Latin word one lamp more
  const cell = (it: Item, n: number) => (it.font === "cjk" ? Math.ceil(it.w * n * 1.02) : it.w * n + 1);
  const long = (row: Item[], n: number) => row.reduce((a, it, k) => a + cell(it, n) + (row[k + 1] ? gapAfter(it, row[k + 1]) * n : 0), 0);
  let best: { rows: Item[][]; n: number } | null = null;
  let top = -Infinity;
  const latin = items.every((it) => it.font === "latin");
  for (let k = 1; k <= 5; k++) {
    const sp = splitRows(inp.lt, items, k, 0.8);
    if (!sp) break;
    const rows = sp.rows.map((r) => levelled(r, system.fonts));
    let n = Math.floor(Math.min((lines - lead * (k - 1)) / k, latin ? 20 : 30));
    while (n > 1 && Math.max(...rows.map((r) => long(r, n))) > cols) n--;
    // (a word cut in two, or a number without what it counts, is worse than letters printed on the board)
    const v = 2.8 * Math.log(Math.max(1, n)) - sp.cost * 0.6 - sp.hard * PARTED - sp.torn * 4 - (n < (latin ? 9 : 15) ? 3 : 0);
    if (v > top) {
      top = v;
      best = { rows, n };
    }
  }
  // too long for letters of lamps: it is printed on the board, in the lamps' colour
  if (!best || best.n < (latin ? 7 : 13)) return { ...layRagged(inp, f, items, field), printed: true };
  const { rows, n } = best;
  const h = n * p;
  const pieces: Piece[] = [];
  const used = rows.length * n + (rows.length - 1) * lead;
  let y = y0 + Math.floor((look.tall >= 0.95 ? (lines - used) / 2 : 0)) * p;
  let order = 0;
  // on some sheets of a chorus the rows are lit and the letters dark
  const lit = look.block && n >= (latin ? 9 : 17);
  rows.forEach((row, group) => {
    let x = x0;
    const glyphs = row.map((it, k) => {
      const w = it.w * h;
      const g = glyph(it, "ink", x, y, h, w, system.weight, order++);
      x += cell(it, n) * p + (row[k + 1] ? gapAfter(it, row[k + 1]) * h : 0);
      return g;
    });
    if (lit) pieces.push(rect({ x: x0 - p, y: y - p, w: x - x0 + p, h: h + p * 2 }, "ink", { group }), main(glyphs, "ink", { knockout: true, group }));
    else pieces.push(main(glyphs, "ink", { group }));
    y += h + lead * p;
  });
  return { pieces, rows: null, recipe: "poster", sung: rows.map(firstSung) };
}

// ---------------------------------------------------------------- upright, and one character

/** Upright columns, right to left; a Latin line is stacked in plain rows instead. */
export function layColumns(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system, lt } = inp;
  const cjk = items.filter((it) => it.font === "cjk").length;
  let order = 0;
  if (cjk < items.length * 0.7) return layRagged(inp, f, items, field, f.ref * (look.tall >= 0.95 ? 0.24 : 0.17));
  const lead = 1.32;
  const step = 1.06;
  // (a character takes one cell; a Latin word of more than two letters lies on its side, as long as it is)
  const lies = (it: Item) => it.font === "latin" && [...it.ch].length > 2;
  const cells = (it: Item) => (lies(it) ? (it.w * it.vis) / step + 0.2 : 1);
  const long = (col: Item[]) => col.reduce((a, it) => a + cells(it), 0);
  let cols: Item[][] = [items];
  let size = 0;
  let best = -Infinity;
  for (let n = 1; n <= 5; n++) {
    const sp = splitRows(lt, items, n, 1.2);
    if (!sp) break;
    const m = Math.max(...sp.rows.map(long));
    const fit = Math.min(field.h / (m * step), field.w / (1 + (n - 1) * lead), f.ref * (look.side === 0 ? 0.3 : 0.24));
    const score = 2.6 * Math.log(fit) - sp.cost * 0.7;
    if (score > best) {
      best = score;
      size = fit;
      cols = sp.rows;
    }
  }
  const width = size * (1 + (cols.length - 1) * lead);
  const right = field.x + field.w - Math.max(0, field.w - width) * (look.side === 0 ? 0.5 : look.side === -1 ? 0.35 : 0.1);
  const pieces = cols.map((col, c) => {
    const x = right - size / 2 - c * size * lead;
    // the second column starts lower: the eye finds the first
    const drop = Math.min(c % 2 === 1 ? size * 0.9 : 0, Math.max(0, field.h - long(col) * size * step));
    let y = field.y + drop;
    const glyphs = col.map((it): GlyphBox => {
      const run = cells(it) * size * step;
      const base = { ch: it.ch, font: it.font, weight: system.weight, size: size * 0.98, y: y + run / 2, plate: "ink" as PlateId, order: order++, unit: it.unit, t0: it.t0, tracking: 0 };
      y += run;
      // (lying, its capitals' middle is to the right of its em box's)
      return lies(it) ? { ...base, x: x - it.up * size, w: it.w * it.vis * size * 0.98, h: size, rotate: Math.PI / 2 } : { ...base, x, w: size, h: size * step, rotate: 0 };
    });
    return main(glyphs, "ink", { vertical: true, group: c });
  });
  return { pieces, rows: null, recipe: "vertical-column", sung: cols.map(firstSung) };
}

/**
 * The character of the line that stands as tall as the wall: one the operator emphasized, else the last one
 * that is a picture, else the end of the key word. Never a function word, never a dark one (glyph.ts).
 */
function imageChar(lt: LineText, motionWord: string): string | null {
  const may = lt.units.map((u, i) => u.kind === "cjk" && !lt.dark[i] && mayTower(u.text, lt.text));
  const pick = (want: (i: number) => boolean) => lt.units.filter((_, i) => may[i] && want(i)).pop()?.text ?? null;
  const span = keySpan(lt, motionWord);
  return pick((i) => lt.emph[i]) ?? pick((i) => PICTURE_CHARS.has(lt.units[i].text)) ?? (span && pick((i) => i >= span[0] && i < span[1])) ?? pick(() => true);
}

/** …on a tall wall: the character is wider than it, under the line or over it. */
function tallGiant(inp: PosterInput, f: Frame, items: Item[], field: Box, ch: string): Laid {
  const { look, system } = inp;
  const size = f.W * 1.3;
  const over = look.side < 0;
  const cy = over ? f.H * 0.74 : f.H * 0.26;
  const edge = cy + (over ? -0.48 : 0.48) * size;
  const top = over ? field.y : Math.max(field.y, edge + f.ref * 0.05);
  const room = (over ? Math.min(field.y + field.h, edge - f.ref * 0.05) : f.read.y + f.read.h) - top;
  const { rows, size: h } = plainRows(inp, items, field.w, Math.max(f.ref * 0.1, room), f.ref * 0.3, 1.14);
  const giant: GlyphBox = { ch, font: "cjk", weight: system.weight, size, x: f.W * (0.5 + 0.12 * (mixUnit(`gx|${look.seed}`) - 0.5)), y: cy, w: size, h: size, rotate: 0, plate: "ink", order: 900, unit: -1, t0: 0, tracking: 0 };
  const pieces: Piece[] = [{ role: "giant", glyphs: [giant], plate: "ink", alpha: 1, delay: 0, vertical: false, readable: false, bleed: true }];
  let y = top;
  let order = 0;
  rows.forEach((row, group) => {
    pieces.push(main(setRow(row, field.x, y, h, 1, system.weight, order), "ink", { group }));
    order += row.length;
    y += h * 1.14;
  });
  return { pieces, rows: null, recipe: "giant-word", sung: rows.map(firstSung) };
}

/** One character taller than the wall, cut by its edges, and the whole line beside it. */
export function layGiant(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, lt, hint, system } = inp;
  // no character that may stand that tall: the words take the wall instead
  const plain = () => {
    const whole = { ...inp, look: { ...look, side: 0 as const, tall: look.tall >= 0.95 ? 1 : 0.8 } };
    const room = fieldOf(f, whole.look);
    const all = { ...room, h: Math.max(0, room.h - (fieldOf(f, look).h - field.h)) };
    return layHero(whole, f, items, all) ?? layFill(whole, f, items, all);
  };
  const key = imageChar(lt, hint.motionWord);
  if (!key || look.side === 0) return plain();
  if (f.aspect < 0.8) return tallGiant(inp, f, items, field, key);
  const size = f.H * 1.42;
  const cx = look.side < 0 ? f.W * 0.735 : f.W * 0.265;
  const giant: GlyphBox = { ch: key, font: "cjk", weight: system.weight, size, x: cx, y: f.H * (0.47 + 0.08 * (mixUnit(`gy|${look.seed}`) - 0.5)), w: size, h: size, rotate: 0, plate: "ink", order: 900, unit: -1, t0: 0, tracking: 0 };
  // the words keep clear of its cell
  const edge = look.side < 0 ? cx - size * 0.475 : cx + size * 0.475;
  const small: Box = look.side < 0 ? { x: field.x, y: field.y, w: Math.max(f.W * 0.2, edge - field.x - f.ref * 0.02), h: field.h } : { x: Math.max(edge + f.ref * 0.02, field.x), y: field.y, w: 0, h: field.h };
  if (look.side > 0) small.w = f.safe.x + f.safe.w - small.x;
  // margins so wide that no room is left beside it: the words take the field instead
  if (small.w < f.ref * 0.42 || (look.side < 0 && edge - field.x < f.ref * 0.42)) return plain();
  // set plainly: rows of the same size, flush with the frame
  const { rows, size: h } = plainRows(inp, items, small.w, f.read.h * 0.8, f.ref * 0.19, 1.16);
  let y = Math.max(f.read.y, Math.min(f.safe.x, f.H * 0.085));
  let order = 0;
  const pieces: Piece[] = [{ role: "giant", glyphs: [giant], plate: "ink", alpha: 1, delay: 0, vertical: false, readable: false, bleed: true }];
  rows.forEach((row, group) => {
    const x = look.side < 0 ? small.x : small.x + small.w - rowW(row) * h;
    pieces.push(main(setRow(row, x, y, h, 1, system.weight, order), "ink", { group }));
    order += row.length;
    y += h * 1.16;
  });
  return { pieces, rows: null, recipe: "giant-word", room: { x: small.x, w: small.w }, right: look.side > 0, sung: rows.map(firstSung) };
}
