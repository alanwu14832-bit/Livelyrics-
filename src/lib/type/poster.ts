// 音樂祭看板: how a lyric line is set when the words are the picture. The classic recipes place type in a
// scene; these fill a wall with it. What a line gets is decided by its sheet (src/lib/poster/state.ts), how
// it is set by the layouts (poster-layouts.ts), the colours are the sheet's inks. A long line of a chorus is
// two sheets, cut where the singer reaches the second phrase (`partAt`), and the movement of the rows is a
// warp the type pass applies (`posterEdges`): a line is painted once and still moves every frame. Pure and
// deterministic.

import { contrast, luminance, type Pair } from "../poster/inks";
import type { Signs } from "../poster/signs";
import type { Poster } from "../poster/spec";
import type { PosterLook } from "../poster/state";
import { tokenizeLyric } from "../stage/lyrics/tokenize";
import type { FontId } from "../types";
import { makeFrame, type Frame } from "./frame";
import { EMPTY_BOX, glyphBox, unionBox, type Box, type Composition, type FontRole, type GlyphBox, type Piece, type PlateId } from "./model";
import { breakCost, itemsOf, rowW, type Item } from "./poster-items";
import { boardPitch, fieldOf, layBoards, layColumns, layFill, layGiant, layHero, layLabels, layLamps, layRagged, layStrip, turned, type Laid, type PosterInput, type PosterRows } from "./poster-layouts";
import { hash32, mixUnit } from "./rng";
import { TITLE_CARD_LINE_ID } from "./title-card";

export { boardPitch, QUIET_FLOOR, QUIET_FLOOR_TALL } from "./poster-layouts";
export { contrast };
export type { PosterInput } from "./poster-layouts";

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** What the painter and the type pass need to know about a poster line. */
export interface PosterMark {
  look: PosterLook;
  colors: { ground: string; ink: string; accent: string; spot: string; under: string; lit: string };
  /** rows the type pass uncovers and moves; null = the words stand as they are painted */
  rows: PosterRows | null;
  /**
   * The sheet's parts (its rows, or its labels, boards, columns: the pieces of one `group`) that come up one after
   * the other, with the voice: when the first word of each is sung (s since the sheet came up). `timed`: the words
   * have times of their own, else they are reckoned from the line's length. `mixed`: some parts are lighter than what
   * they come up on and some darker (`sheetTimes`). `lead`: how many of them come with the sheet itself (`leadOf`).
   * null = all of the sheet at once.
   */
  arrive: { sung: number[]; timed: boolean; mixed: boolean; lead: number } | null;
  /** how the rows' edges move */
  move: "beat" | "wave" | "still";
  /** the board's pitch (px): the words are shown by its lamps; 0 = printed */
  dots: number;
  /** the small second row, which is too small for the lamps: printed over the board (null = none) */
  small: Box | null;
  /** 街頭招牌: what runs on them with the music, the lines inside the boards and the chevrons on the one without words (null = nothing) */
  signs: Signs | null;
  /** the line in two sheets: the second one, and when it takes the wall (s from the line's start) */
  then: { at: number; comp: Composition } | null;
}

export interface Faces {
  cjk: FontId;
  latin: FontId;
  weight: number;
}

/** The faces of each style. A calm song's 網點海報 is set in a heavy Ming. */
const FACES: Record<PosterLook["style"], Faces> = {
  print: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  billboard: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  labels: { cjk: "chiron-hei-hk", latin: "anton", weight: 900 },
  collage: { cjk: "lxgw-marker-gothic", latin: "bebas-neue", weight: 700 },
  matrix: { cjk: "noto-sans-tc", latin: "space-grotesk", weight: 700 },
  showtime: { cjk: "chiron-goround-tc", latin: "anton", weight: 900 },
  wave: { cjk: "wdxl-lubrifont-tc", latin: "bebas-neue", weight: 400 },
  concrete: { cjk: "chiron-hei-hk", latin: "space-grotesk", weight: 900 },
  monolith: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
};
const MING: Faces = { cjk: "noto-serif-tc", latin: "playfair-display", weight: 900 };
/** `heat`: the ink set's (0 quiet – 1 loud). */
export function posterFaces(style: Poster["style"], heat: number): Faces {
  return style === "print" && heat < 0.5 ? MING : FACES[style];
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Row to row of the second language, in its size. */
const SECOND_LEAD = 1.32;

interface Second {
  rows: string[];
  font: FontRole;
  size: number;
  /** the height it takes under the words, the air above it included */
  h: number;
}

/** What the second language may be broken between: its characters, its Latin words, never the mark that ends either. */
function partsOf(text: string): string[] {
  const out: string[] = [];
  for (const u of tokenizeLyric(text)) {
    if (out.length && (u.kind === "space" || (u.kind === "punct" && !/^[（(「『《【〈“‘"]$/.test(u.text)))) out[out.length - 1] += u.text;
    else if (out.length && /[（(「『《【〈“‘]$/.test(out[out.length - 1])) out[out.length - 1] += u.text;
    else out.push(u.text);
  }
  return out;
}

/** The second language as rows of one size: one when it fits the width, more when it would be too small to read. */
function secondRows(inp: PosterInput, f: Frame, width: number, most = Infinity): Second | null {
  const text = inp.lt.translation?.trim();
  if (!text) return null;
  const font: FontRole = CJK.test(text) ? "cjk" : "latin";
  // (on the song's title card it is the band's name, which the wall is there to say)
  const want = Math.min(Math.max(f.minRead * 0.85, f.ref * (inp.lineId === TITLE_CARD_LINE_ID ? 0.082 : 0.046)), Math.max(f.minRead * 0.6, most));
  const em = (t: string) => Math.max(0.1, inp.measure(t, font, 700));
  // (characters one by one, a Latin word in it whole; the space after it goes with it and is dropped at a row's end)
  const parts = font === "cjk" ? partsOf(text) : text.split(/\s+/);
  const glue = font === "cjk" ? "" : " ";
  let best: { rows: string[]; size: number } | null = null;
  for (let n = 1; n <= Math.min(6, parts.length); n++) {
    // as even as the words allow: each row takes parts until it is as long as its share of what is left
    const rows: string[] = [];
    let at = 0;
    for (let r = 0; r < n; r++) {
      const share = em(parts.slice(at).join(glue)) / (n - r);
      let end = at + 1;
      while (end < parts.length - (n - r - 1) && (r === n - 1 || em(parts.slice(at, end + 1).join(glue)) <= share * 1.06 || /^[，。、；：！？）」』…,.;:!?)]/.test(parts[end]))) end++;
      rows.push(parts.slice(at, end).join(glue).trim());
      at = end;
    }
    const size = Math.min(want, width / Math.max(...rows.map(em)));
    if (!best || size > best.size * 1.02) best = { rows, size };
    if (size >= Math.max(want * 0.8, f.minRead * 0.6)) break;
  }
  if (!best || best.size < f.minRead * 0.6) return null;
  return { ...best, font, h: best.size * (0.6 + 1 + (best.rows.length - 1) * SECOND_LEAD) };
}

/** …under the words, flush with them where they leave it the room, inside x0–x1 (`right`: set flush right, as the words are). */
function secondPiece(inp: PosterInput, sec: Second, x: number, y: number, x0: number, x1: number, right = false): Piece {
  const wide = Math.max(...sec.rows.map((t) => inp.measure(t, sec.font, 700))) * sec.size;
  const left = clamp(x, x0, Math.max(x0, x1 - wide));
  const glyphs = sec.rows.map((ch, i): GlyphBox => {
    const w = inp.measure(ch, sec.font, 700) * sec.size;
    return { ch, font: sec.font, weight: 700, size: sec.size, x: right ? x1 - w / 2 : left + w / 2, y: y + sec.size * (0.5 + i * SECOND_LEAD), w, h: sec.size, rotate: 0, plate: "ink", order: 800 + i, unit: -1, t0: 0, tracking: 0 };
  });
  return { role: "translation", glyphs, plate: "ink", alpha: 1, delay: 0, vertical: false, readable: true };
}

// ---------------------------------------------------------------- the line

/** The colours the type pass prints a sheet's plates in. */
const colorsOf = (p: Pair): PosterMark["colors"] => ({ ground: p.ground, ink: p.ink, accent: p.accent, spot: p.light, under: p.under, lit: p.lit ?? p.under });

const boxOf = (pieces: readonly Piece[], pick: (p: Piece) => boolean): Box => {
  let b: Box = { ...EMPTY_BOX };
  for (const p of pieces) {
    if (!pick(p)) continue;
    if (p.rect) b = unionBox(b, p.rect);
    for (const g of p.glyphs) b = unionBox(b, glyphBox(g));
  }
  return b;
};

/** A sheet of a line is on the wall at least this long (s). */
const PART_SECONDS = 1.25;

/** Something new comes up on the beat before its first word where that beat is this near (s), else this long before the word. */
const ARRIVE_BEAT = 0.35;
const ARRIVE_EARLY = 0.2;

/** When what is sung at `s` comes up, given the last beat at or before it. */
const comesAt = (s: number, beat: number | null): number => (beat != null && s - beat <= ARRIVE_BEAT ? beat : s - ARRIVE_EARLY);

/** The last of a line's beats at or before `s` (s from the line's start). */
function lastBeat(beats: readonly number[] | undefined, s: number): number | null {
  let out: number | null = null;
  for (const b of beats ?? []) if (b <= s + 1e-6 && (out == null || b > out)) out = b;
  return out;
}

/** Whether a line on this sheet may turn its page: only the loudest ones, whose letters would otherwise be small. */
const turnsPage = (look: PosterLook): boolean => look.tall >= 0.95 && look.side === 0 && ["fill", "hero", "lamps"].includes(look.layout);

/**
 * Where a long line becomes two sheets: at the end of a phrase, near the middle, when each half has time
 * to be read. The page turns on the beat, like everything that comes with the voice.
 */
function partCut(inp: PosterInput, items: readonly Item[]): { k: number; at: number } | null {
  const { look, lt } = inp;
  const all = rowW(items);
  if (!turnsPage(look) || all < (look.layout === "lamps" ? 8.5 : 10.4)) return null;
  const end = lt.units.reduce((t, u) => Math.max(t, u.t1), 0);
  let best: { k: number; at: number } | null = null;
  let least = 3.4;
  for (let k = 1; k < items.length; k++) {
    const [a, b] = [rowW(items.slice(0, k)), rowW(items.slice(k))];
    if (Math.min(a, b) < 2.8) continue;
    const at = comesAt(items[k].t0, lastBeat(inp.beats, items[k].t0));
    if (at < PART_SECONDS || end - at < PART_SECONDS) continue;
    const cost = breakCost(lt, items, k - 1) + 3 * Math.log(a / b) ** 2;
    if (cost < least) {
      least = cost;
      best = { k, at };
    }
  }
  return best;
}

/** One line on its sheet. */
export function composePosterLine(inp: PosterInput): Composition {
  const { look, system, canvas } = inp;
  const f = makeFrame(canvas, system.params);
  // (rows that touch are set in capitals: what hangs below a small letter would run into the next row)
  const small = look.style === "concrete" && (look.layout === "ragged" || look.layout === "columns");
  const items = itemsOf(inp.lt, system.fonts, system.weight, inp.measure, !small);
  const cut = partCut(inp, items);
  if (!cut) return composeSheet(inp, f, items, "");
  // (the second sheet is another arrangement on the same ground)
  const then = composeSheet({ ...inp, look: { ...look, seed: look.seed + 3 } }, f, items.slice(cut.k), "#2", cut.at);
  const first = composeSheet(inp, f, items.slice(0, cut.k), "#1");
  return { ...first, poster: { ...first.poster!, then: { at: cut.at, comp: then } } };
}

function lay(inp: PosterInput, f: Frame, items: Item[], body: Box): Laid {
  switch (inp.look.layout) {
    case "strip":
      return layStrip(inp, f, items, body);
    case "labels":
      return layLabels(inp, f, items, body);
    case "boards":
      return layBoards(inp, f, items, body);
    case "lamps":
      return layLamps(inp, f, items, body);
    case "columns":
      return layColumns(inp, f, items, body);
    case "giant":
      return layGiant(inp, f, items, body);
    case "ragged":
      return layRagged(inp, f, items, body);
    case "hero":
      return layHero(inp, f, items, body) ?? layFill(inp, f, items, body);
    default:
      return layFill(inp, f, items, body);
  }
}

/** The pieces, larger or smaller about `c`, shifted and turned. A band from edge to edge of the wall keeps its ends; a character the wall cuts stays where it is. */
function moved(pieces: readonly Piece[], f: Frame, c: { x: number; y: number }, k: number, dx: number, dy: number, rot: number): Piece[] {
  const to = { x: c.x + dx, y: c.y + dy };
  return pieces.map((p): Piece => {
    if (p.bleed) return p;
    const glyphs = p.glyphs.map((g) => turned({ ...g, x: c.x + (g.x - c.x) * k + dx, y: c.y + (g.y - c.y) * k + dy, size: g.size * k, w: g.w * k, h: g.h * k }, to, rot));
    if (!p.rect) return { ...p, glyphs };
    const r = p.rect;
    const q = { x: c.x + (r.x - c.x) * k + dx, y: c.y + (r.y - c.y) * k + dy, w: r.w * k, h: r.h * k };
    if (rot) {
      const m = turned({ x: q.x + q.w / 2, y: q.y + q.h / 2, rotate: 0 } as GlyphBox, to, rot);
      return { ...p, glyphs, rect: { ...q, x: m.x - q.w / 2, y: m.y - q.h / 2 }, tilt: (p.tilt ?? 0) + rot };
    }
    if (r.x <= 0 && r.x + r.w >= f.W && r.h < f.H) {
      const [top, bottom] = [r.y <= 0 ? 0 : q.y, r.y + r.h >= f.H ? f.H : q.y + q.h];
      return { ...p, glyphs, rect: { x: 0, y: top, w: f.W, h: Math.max(0, bottom - top) } };
    }
    return { ...p, glyphs, rect: q };
  });
}

/**
 * Whether the parts of a sheet change its wall both ways: some of it lighter than what is there before them, some of
 * it darker. (In a sheet whose parts are groups of pieces, a sheet of paper of no group is there from the cut.)
 */
function bothWays(pieces: readonly Piece[], colors: PosterMark["colors"]): boolean {
  const of = (plate: PlateId) => luminance(plate === "ink" ? colors.ink : plate === "accent" ? colors.accent : colors.spot);
  const ground = luminance(colors.ground);
  const grouped = pieces.some((p) => p.group != null);
  const stands = grouped ? pieces.filter((p) => p.group == null && p.rect && p.role !== "translation") : [];
  /** the light of the wall at a point before any part is up */
  const before = (x: number, y: number): number => {
    for (let i = stands.length - 1; i >= 0; i--) {
      const r = stands[i].rect!;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return stands[i].knockout ? ground : of(stands[i].plate);
    }
    return ground;
  };
  let up = false;
  let down = false;
  const see = (to: number, x: number, y: number) => {
    // (a tenth of the wall's whole range is the least the flash rules count; a little under it, to be sure)
    const d = to - before(x, y);
    if (d >= 0.08) up = true;
    else if (d <= -0.08) down = true;
  };
  for (const p of pieces) {
    if (p.role === "translation" || (grouped && p.group == null)) continue;
    // (what is cut out shows the ground)
    if (p.rect) see(p.knockout ? ground : of(p.plate), p.rect.x + p.rect.w / 2, p.rect.y + p.rect.h / 2);
    for (const g of p.glyphs) see(p.knockout ? ground : of(g.plate), g.x, g.y);
  }
  return up && down;
}

/**
 * How many of a sheet's parts come with the sheet itself. The cut is the strongest moment a line has, and what is on
 * the wall then has to carry it: a small lead-in alone in a corner is a wall with nothing on it at the first beat of
 * a chorus. So all up to the first part that is at least half as large as the largest one come with the cut, and
 * where the words are the whole picture, a third of everything the sheet will print.
 */
function leadOf(ink: readonly number[], alone: boolean): number {
  const most = Math.max(...ink);
  const all = ink.reduce((a, b) => a + b, 0);
  if (!(most > 0)) return 1;
  // (a hair under: one of exactly half its size counts, however the sums were rounded)
  let lead = ink.findIndex((x) => x >= most * 0.4999) + 1;
  let has = ink.slice(0, lead).reduce((a, b) => a + b, 0);
  while (alone && lead < ink.length && has < all * 0.3199) has += ink[lead++];
  return lead;
}

/** How much of the wall each part of a sheet prints: its rows between the edges, else its groups of pieces. */
function inkOf(pieces: readonly Piece[], rows: PosterRows | null, n: number): number[] {
  const out = new Array<number>(n).fill(0);
  for (const p of pieces) {
    if (p.role === "translation") continue;
    const add = (y: number, area: number) => {
      let i = p.group ?? -1;
      if (rows) for (i = 0; i < n - 1 && y > rows.edges[i + 1]; i++);
      if (i >= 0 && i < n) out[i] += area;
    };
    // (a paper with its letters counts as the paper; a row across the wall as its letters)
    if (p.rect && !rows) add(0, p.rect.w * p.rect.h);
    else if (rows || !pieces.some((q) => q.rect && q.group === p.group)) for (const g of p.glyphs) add(g.y, g.w * g.h);
  }
  return out;
}

/** What runs on the boards of a sheet (poster/signs.ts), where it is painted; null = nothing does, or the operator has turned them. */
function signsOn(pieces: readonly Piece[]): Signs | null {
  const boards: Signs["boards"] = [];
  const row: Piece[] = [];
  let line = 0;
  for (const p of pieces) {
    if (!p.rect || (!p.rim && !p.chevron)) continue;
    if (p.tilt) return null;
    if (p.chevron) row.push(p);
    if (!p.rim) continue;
    const had = boards[p.rim.board];
    boards[p.rim.board] = { box: had ? unionBox(had.box, p.rect) : { ...p.rect }, paper: p.rim.paper, cut: !!p.knockout };
    line = Math.max(line, Math.min(p.rect.w, p.rect.h));
  }
  if (!boards.length) return null;
  const [a, b] = [row[0]?.rect, row[1]?.rect];
  return {
    boards: boards.filter(Boolean),
    line,
    row: a && b ? { first: { ...a }, step: Math.abs(b.x - a.x), n: row.length, way: row[0].chevron!.way, broad: row[0].chevron!.broad * a.w, cut: !!row[0].knockout } : null,
  };
}

function composeSheet(inp: PosterInput, f: Frame, items: Item[], part: string, from = 0): Composition {
  const { look, hint, system } = inp;
  const style = look.style;
  const field = fieldOf(f, look);
  const second = secondRows(inp, f, field.w);
  const body: Box = second ? { ...field, h: field.h - second.h } : field;
  const laid: Laid = items.length ? lay(inp, f, items, body) : { pieces: [], rows: null, recipe: "poster" };
  let { pieces } = laid;
  let rows = laid.rows;
  if (second && pieces.length) {
    const b = boxOf(pieces, (p) => p.readable && p.role === "main");
    // it keeps to the words' part of the wall: never through the character or the picture on the other side
    const room = laid.room ?? { x: field.x, w: field.w };
    // …nor larger than the words
    const least = Math.min(...pieces.flatMap((p) => (p.readable && p.role === "main" ? p.glyphs.map((g) => g.h) : [])));
    const own = room.w < field.w - 1 || second.size > least * 0.9 ? secondRows(inp, f, room.w, least * 0.9) : second;
    // (a leaning paper reaches lower than its letters)
    const papers = pieces.map((p) => (p.rect && p.tilt != null ? p.rect.y + p.rect.h / 2 + (p.rect.h / 2) * Math.cos(p.tilt) + Math.abs((p.rect.w / 2) * Math.sin(p.tilt)) : 0));
    const y = laid.floor ?? Math.max(b.y + b.h, ...papers);
    if (own) {
      const top = Math.min(y + own.size * 0.6, f.safe.y + f.safe.h - (own.h - own.size * 0.6));
      pieces.push(secondPiece(inp, own, Math.max(room.x, b.x), top, room.x, room.x + room.w, laid.right));
      // it is there from the cut: the last row's band, which the type pass hides until that row is sung, ends above it
      const n = rows ? rows.edges.length - 1 : 0;
      if (rows && n > 0 && rows.edges[n] > top) rows = { ...rows, edges: [...rows.edges.slice(0, n), Math.max(rows.edges[n - 1] + 1, top)] };
    }
  }
  // the editor's size, nudge and turn, about the words' middle; whatever they ask, the words stay on the wall
  const c0 = boxOf(pieces, (p) => p.readable);
  const k = clamp(hint.scale, 0.5, 2);
  const rot = (clamp(hint.rotate, -30, 30) * Math.PI) / 180;
  if (c0.w > 0 && (k !== 1 || hint.dx || hint.dy || rot)) {
    const at = { x: c0.x + c0.w / 2, y: c0.y + c0.h / 2 };
    pieces = moved(pieces, f, at, k, clamp(hint.dx, -0.5, 0.5) * f.W, clamp(hint.dy, -0.5, 0.5) * f.H, rot);
    const edge = f.ref * 0.012;
    const b = boxOf(pieces, (p) => p.readable);
    const fit = Math.min(1, (f.W - 2 * edge) / b.w, (f.H - 2 * edge) / b.h);
    const [w, h] = [b.w * fit, b.h * fit];
    const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const back = { x: clamp(mid.x, edge + w / 2, f.W - edge - w / 2) - mid.x, y: clamp(mid.y, edge + h / 2, f.H - edge - h / 2) - mid.y };
    if (fit < 1 || back.x || back.y) pieces = moved(pieces, f, mid, fit, back.x, back.y, 0);
    const to = (v: number, axis: "x" | "y") => {
      const nudge = (axis === "x" ? clamp(hint.dx, -0.5, 0.5) * f.W : clamp(hint.dy, -0.5, 0.5) * f.H);
      return mid[axis] + (at[axis] + (v - at[axis]) * k + nudge - mid[axis]) * fit + back[axis];
    };
    rows = rows && !rot ? { ...rows, edges: rows.edges.map((e) => to(e, "y")), x0: to(rows.x0, "x"), x1: to(rows.x1, "x") } : null;
  }
  // (the type pass moves five rows at most: more of them stand there at once)
  if (rows && rows.edges.length > 6) rows = null;
  // the parts that come with the voice: the rows the type pass uncovers, else groups of pieces
  const sung = laid.sung && laid.sung.length >= 2 && laid.sung.every(Number.isFinite) && inp.lineId !== TITLE_CARD_LINE_ID ? laid.sung : null;
  const parted = !!sung && (laid.rows ? !!rows && rows.edges.length - 1 === sung.length : pieces.some((p) => p.group != null));
  // the marker has one thin weight: on a wall it needs a broader pen
  if (style === "collage") for (const p of pieces) for (const g of p.glyphs) if (g.font === "cjk") g.bold = 0.045;
  const readBounds = boxOf(pieces, (p) => p.readable);
  const bounds = boxOf(pieces, () => true);
  let smallest = Infinity;
  for (const p of pieces) if (p.readable && p.role === "main") for (const g of p.glyphs) smallest = Math.min(smallest, g.h);
  const mark: PosterMark = {
    look,
    colors: colorsOf(look.pair),
    rows,
    arrive: parted
      ? { sung: sung!.map((t) => Math.max(0, t - from)), timed: inp.lt.wordStarts.size > 0, mixed: bothWays(pieces, colorsOf(look.pair)), lead: leadOf(inkOf(pieces, rows, sung!.length), look.side === 0) }
      : null,
    move: !rows ? "still" : style === "wave" ? "wave" : look.beat > 0.02 && turnsOf(rows).length ? "beat" : "still",
    dots: style === "matrix" && !laid.printed ? boardPitch(f.W, f.H) : 0,
    small: pieces.some((q) => q.role === "translation") ? boxOf(pieces, (q) => q.role === "translation") : null,
    signs: signsOn(pieces),
    then: null,
  };
  return {
    lineIndex: inp.ctx.lineIndex,
    lineId: inp.lineId,
    recipe: laid.recipe,
    voice: system.voice,
    orientation: laid.recipe === "vertical-column" ? "v" : "h",
    motion: "still",
    motionAmount: 0,
    energy: hint.energy,
    enter: "cut",
    exit: "cut",
    enterDur: 0.3,
    exitDur: 0.05,
    // the sheet and its words change in the same frame (two changes a moment apart count as a flicker)
    snap: false,
    pieces,
    readBounds,
    bounds,
    window: false,
    windowFill: 0,
    ...(inp.lt.dark?.some(Boolean) ? { dark: true } : {}),
    seal: false,
    minReadable: Number.isFinite(smallest) ? smallest : 0,
    key: `${hash32(posterKey(inp))}${part}`,
    poster: mark,
  };
}

/** The sheet of a line that is on the wall `since` seconds after the line began, with that sheet's own clock and how long it stays. */
export function partAt(comp: Composition, since: number): { comp: Composition; since: number; left: number } {
  const then = comp.poster?.then;
  if (!then) return { comp, since, left: Infinity };
  return since < then.at ? { comp, since, left: then.at - since } : { comp: then.comp, since: since - then.at, left: Infinity };
}

/** The layout cache's key: everything composePosterLine reads. */
export function posterKey(inp: Omit<PosterInput, "measure">): string {
  const { look, hint: h, system: s, canvas: c } = inp;
  return [
    // (a line re-timed word by word in an open show: its rows break elsewhere, its letters land at other moments)
    "poster", inp.lineId, inp.lt.text, inp.lt.translation ?? "", [...inp.lt.wordStarts].join(), inp.lt.units.map((u) => u.t0.toFixed(2)).join(), inp.lt.units[inp.lt.units.length - 1]?.t1.toFixed(2) ?? "",
    look.style, look.state, look.pair.ground, look.pair.ink, look.pair.accent, look.pair.light, look.layout, look.side, look.tall, look.block ? 1 : 0, look.field ? 1 : 0, look.beat.toFixed(3), look.seed,
    // (only where a page may turn: the other sheets take the beats as they come)
    turnsPage(look) ? (inp.beats ?? []).map((b) => b.toFixed(2)).join() : "",
    h.emphasis.join("\u0001"), h.motionWord, h.energy.toFixed(3), h.scale.toFixed(3), h.dx.toFixed(4), h.dy.toFixed(4), h.rotate.toFixed(2), s.fonts.cjk, s.fonts.latin, s.weight, c.width, c.height, `${c.safe.top},${c.safe.right},${c.safe.bottom},${c.safe.left}`,
  ].join("|");
}

// ---------------------------------------------------------------- made by hand

/** Hand-made sheets are photographed a few times a second, never twice quite the same. */
export const BOIL_FPS = 4;
const BOILS = 3;

/** Stickers and cut-out letters move by a hair between frames, like stop motion; printed ones do not. */
export const boils = (comp: Composition): boolean => !!comp.poster && (comp.poster.look.style === "collage" || comp.poster.look.layout === "labels");

const boiledOf = new WeakMap<Composition, Composition[]>();

/** The composition as it lies in frame `k` of the stop motion: each label, or each cut-out letter, a little turned and shifted. */
export function boiled(comp: Composition, k: number): Composition {
  const n = ((Math.floor(k) % BOILS) + BOILS) % BOILS;
  if (!n || !boils(comp)) return comp;
  let made = boiledOf.get(comp);
  if (!made) boiledOf.set(comp, (made = []));
  if (made[n]) return made[n];
  const jog = (key: string) => mixUnit(`boil|${comp.poster!.look.seed}|${n}|${key}`) * 2 - 1;
  const labels = comp.poster!.look.layout === "labels";
  let c = { x: 0, y: 0 };
  let turn = 0;
  let dx = 0;
  let dy = 0;
  const pieces = comp.pieces.map((p, i): Piece => {
    if (p.role === "translation") return p;
    if (labels) {
      // a label and its letters lie together
      if (p.rect && p.tilt != null) {
        c = { x: p.rect.x + p.rect.w / 2, y: p.rect.y + p.rect.h / 2 };
        turn = jog(`${i}t`) * 0.007;
        dx = jog(`${i}x`) * p.rect.h * 0.012;
        dy = jog(`${i}y`) * p.rect.h * 0.012;
        return { ...p, rect: { ...p.rect, x: p.rect.x + dx, y: p.rect.y + dy }, tilt: p.tilt + turn };
      }
      return { ...p, glyphs: p.glyphs.map((g) => ((q) => ({ ...q, x: q.x + dx, y: q.y + dy }))(turned(g, c, turn))) };
    }
    if (p.role !== "main") return p;
    return { ...p, glyphs: p.glyphs.map((g, j) => ({ ...g, x: g.x + jog(`${i}|${j}x`) * g.h * 0.006, y: g.y + jog(`${i}|${j}y`) * g.h * 0.006, rotate: g.rotate + jog(`${i}|${j}t`) * 0.012 })) };
  });
  return (made[n] = { ...comp, pieces, key: `${comp.key}~${n}` });
}

// ---------------------------------------------------------------- the rows' movement

const TAU = Math.PI * 2;

export interface PosterWarp {
  /** where the rows' edges are painted and where they are shown (px, top to bottom) */
  base: number[];
  shown: number[];
  /** how much of each row is uncovered, from the left (0–1 of the wall) */
  open: number[];
  x0: number;
  x1: number;
  /** the inner edges' wave: height (px), waves across the block, phase (turns) */
  wave: [number, number, number];
  /** since when the rows have the shares they have now (s since the sheet came up; 0 = they came up like this) */
  moved: number;
}

/** A row is uncovered in this long (s), and the next one starts this much later. */
const UNCOVER = 0.12;
const UNCOVER_STEP = 0.04;

/** Where the words' times are only reckoned from the line's length, a part comes at this share of the reckoned time, on the beat before it: early rather than late. */
const ARRIVE_RECKONED = 0.6;
/**
 * How near two changes of a sheet may be (s). The LED flash rules count how often a part of the wall goes from dark
 * to light or back, and three in a second is all they allow; a cut to a new sheet may be two of them. Parts that are
 * all lighter than the ground, or all darker, are one change between them however many come (changes one way count
 * once until one goes the other way). Where some are lighter and some darker each is a change like a cut: those keep
 * a second clear of the cut and of each other.
 */
const ARRIVE_GAP = { same: 0.3, mixed: 1.05 } as const;
/** Every part is up this long before its sheet goes (s): there to be read, and the cut is the only change of its second. */
const ARRIVE_CLEAR = 1.05;

/** The clock of a sheet on the wall. */
export interface SheetClock {
  /** seconds since the sheet came up */
  since: number;
  /** song time (s) */
  t: number;
  /** seconds until the sheet leaves the wall */
  left?: number;
  /** the song's beat grid at this moment: the beat now, when any beat falls (s), and the beat the bar began on (without it every fourth); null without one */
  grid?: { index: number; start(index: number): number; one?: number } | null;
  /** the song brings this sheet's line by itself: its parts come with the voice (a line cued by hand, and one of a song that stands still, comes at once) */
  voice?: boolean;
  /** a still picture of the sheet: all of it is up */
  whole?: boolean;
  /** this many of its parts are up for good, whatever the clock says now (a live stage: the operator moved the sheet's end) */
  up?: number;
  /** 跟著節奏動 is off: no row takes a new size with a bar (its parts still come with the voice) */
  calm?: boolean;
}

/**
 * When each part of a sheet is up, in seconds since the sheet came up: with the voice, so a line is read as it is
 * sung and the wall has something happening on it between two cuts. The first part comes with the sheet, and with it
 * what the cut needs to carry (`leadOf`). Each later one comes on the beat before its first word; one that would come too near the change before it comes with that
 * one (early, never late), and all of them in time to be read before the sheet goes. null = all at once.
 */
export function sheetTimes(m: PosterMark, c: SheetClock): number[] | null {
  const a = m.arrive;
  if (!a || !c.voice || c.whole || Number.isNaN(c.since)) return null;
  const gap = a.mixed ? ARRIVE_GAP.mixed : ARRIVE_GAP.same;
  // (the sheet's whole time on the wall, where it is known)
  const last = c.since + (c.left ?? Infinity) - ARRIVE_CLEAR;
  if (!(last >= gap)) return null;
  const t0 = c.t - c.since;
  const grid = c.grid ?? null;
  /** the last beat at or before `x` (s since the sheet came up) */
  const beatBefore = (x: number): number | null => {
    if (!grid) return null;
    const at = t0 + x + 1e-6;
    let k = grid.index;
    // (beats of a real song lie more than a tenth of a second apart: the walk ends)
    for (let guard = 0; guard < 4096 && grid.start(k + 1) <= at; guard++) k++;
    for (let guard = 0; guard < 4096 && grid.start(k) > at; guard++) k--;
    return grid.start(k) - t0;
  };
  /** the beat after the one at `x` */
  const beatAfter = (x: number): number => {
    const at = t0 + x + 1e-6;
    let k = grid!.index;
    for (let guard = 0; guard < 4096 && grid!.start(k) <= at; guard++) k++;
    for (let guard = 0; guard < 4096 && grid!.start(k - 1) > at; guard++) k--;
    return grid!.start(k) - t0;
  };
  const out: number[] = a.sung.slice(0, Math.max(1, a.lead)).map(() => 0);
  let event = 0;
  for (let i = out.length; i < a.sung.length; i++) {
    const s = a.sung[i];
    let own: number;
    if (a.timed) own = comesAt(s, beatBefore(s));
    else {
      const e = s * ARRIVE_RECKONED;
      own = beatBefore(e) ?? e;
    }
    let x = Math.max(own, event);
    if (x - event < gap) {
      // too near the change before it: it waits for the first beat that is clear of that one — if its word is not
      // sung before then (early, never late); else it comes with the change before it
      const clear = event + gap;
      const b = beatBefore(clear);
      const wait = b == null ? clear : b >= clear - 1e-9 ? b : beatAfter(b);
      x = wait <= s + 1e-9 ? wait : event;
    }
    x = Math.min(x, last);
    if (x - event >= gap - 1e-9) event = x;
    out.push(event);
  }
  return event > 0 ? out : null;
}

/** What a stage remembers of the sheet on its wall. */
export interface SheetHeld {
  key: string;
  since: number;
  /** its parts come with the voice */
  voice: boolean;
  /** …and this many of them have come for good */
  up: number;
  /** its clock when the song last ran on it (null = it has not yet) */
  ran: number | null;
}

/** Stopped, a player can say it is this far (s) from where it last ran: more is a jump. */
const JUMP = 0.3;

/**
 * The sheet that is on the wall now, `since` seconds after it came up. `runs`: the song is running in this very frame;
 * `stands`: it stands still, and has for a while (a player that seeks says for a moment that it stands still, and such
 * a moment decides nothing). Its parts come with the voice of a running song: one that is stopped in the middle of a
 * line holds the frame it was stopped on and goes on from there, and a line that is gone to while the song stands still
 * is there whole, also when the stop and the jump came in one message. A jump back inside the sheet brings it up anew.
 */
export function holdSheet(was: SheetHeld | null | undefined, key: string, since: number, runs: boolean, stands = !runs): SheetHeld {
  const on: SheetHeld = was && was.key === key && since >= was.since - 0.1 ? was : { key, since, voice: !stands, up: 0, ran: null };
  const ran = runs ? since : on.ran;
  const voice = on.voice && !(stands && (ran == null || Math.abs(since - ran) > JUMP));
  return since === on.since && ran === on.ran && voice === on.voice ? on : { ...on, since, ran, voice };
}

/** How many of a sheet's parts are up at this moment (all of them where they come at once). */
export function partsUp(m: PosterMark, c: SheetClock): number {
  const n = m.arrive?.sung.length ?? 0;
  const times = sheetTimes(m, c);
  if (!times) return n;
  let up = 0;
  while (up < n && times[up] <= c.since) up++;
  return Math.max(up, Math.min(n, c.up ?? 0));
}

const heightsOf = (r: PosterRows): number[] => r.edges.slice(1).map((e, i) => e - r.edges[i]);
/** How much larger row `i` may be for a bar: a quarter, as far as its letters keep their shape and the others can give it. */
function loudest(r: PosterRows, height: readonly number[], i: number): number {
  const rest = height.reduce((x, y) => x + y, 0) - height[i];
  return Math.min(r.up, 1.25, 1 + ((1 - r.down) * rest) / height[i]);
}
/** The rows that take their turn at being the loud one: those that can grow by a tenth. A few hundredths of a row is a twitch. */
function turnsOf(r: PosterRows): number[] {
  const height = heightsOf(r);
  return height.length < 2 ? [] : height.flatMap((_, i) => (loudest(r, height, i) >= 1.1 ? [i] : []));
}

/**
 * Where the rows' edges are at a moment. A line enters by being uncovered, row after row, behind a hard
 * edge: every spot of the wall changes once (letters that grew into place passed over it several times,
 * which the LED flash limiter rightly took for flicker). In a chorus every bar gives one row more of
 * the wall and the others less (as far as letters keep their shape; the block never moves); the wave
 * style lets its inner edges run. The clock is the line's and the song's: a frame is the same live and
 * in the export.
 */
export function posterEdges(comp: Composition, c: SheetClock): PosterWarp | null {
  const m = comp.poster;
  if (!m?.rows || m.rows.edges.length < 2) return null;
  const base = m.rows.edges;
  const n = base.length - 1;
  const top = base[0];
  const height = heightsOf(m.rows);
  let shown = height;
  const times = sheetTimes(m, c);
  const rowTimes = times && times.length === n ? times : null;
  const settled = rowTimes ? rowTimes[n - 1] : 0;
  let moved = 0;
  if (m.move === "beat" && n >= 2 && !c.calm) {
    // the first beat of a bar gives the rows new shares, at once: letters that grew over a few frames passed
    // over every spot several times, which is a flicker to the flash rules. Never within a second of the
    // sheet's own coming or going, for the same reason
    // (a song without a beat grid: a plain clock of its own, counted from the sheet's start)
    const start = c.grid ? (k: number) => c.grid!.start(k) - c.t : (k: number) => k * 0.55 - c.since;
    const index = c.grid ? c.grid.index : Math.floor(c.since / 0.55);
    const beat = Math.max(0.15, start(index + 1) - start(index));
    const every = Math.max(4, 4 * Math.ceil(1.05 / (4 * beat)));
    // (the bar's own first beat, where the song's bars are known)
    const one = (((c.grid?.one ?? 0) % every) + every) % every;
    const share = (): number[] => {
      for (let b = Math.floor((index - one) / every) * every + one; ; b -= every) {
        const ago = -start(b);
        // (…nor within one of the last row's coming)
        if (ago > c.since - settled - 1.05) return height;
        if ((c.left ?? Infinity) + ago < 1.05) continue;
        moved = c.since - ago;
        // one row after the other is the loud one; letters keep within the shape they may have (where only one can
        // grow it is loud in every other bar)
        const turns = turnsOf(m.rows!);
        const of = Math.max(2, turns.length);
        const loud = turns[(Math.round((b - one) / every) + (hash32(`row|${m.look.seed}`) % of) + 4096 * of) % of];
        if (loud == null) return height;
        const all = height.reduce((x, y) => x + y, 0);
        const rest = all - height[loud];
        const up = loudest(m.rows!, height, loud);
        const down = (all - height[loud] * up) / rest;
        return height.map((h, i) => h * (i === loud ? up : down));
      }
    };
    shown = share();
  }
  const out = [top];
  for (let i = 0; i < n; i++) out.push(out[i] + shown[i]);
  // rows that come together are uncovered one right after the other
  let rank = 0;
  const open = height.map((_, i) => {
    rank = rowTimes ? (i && rowTimes[i] === rowTimes[i - 1] ? rank + 1 : 0) : i;
    if (c.whole || i < (c.up ?? 0)) return 1;
    return clamp((c.since - (rowTimes ? rowTimes[i] : 0) - rank * UNCOVER_STEP) / UNCOVER, 0, 1);
  });
  // (at its full height from the first frame: letters that swell into place change the wall over and over)
  const waveK = m.move === "wave" ? 1 : 0;
  const least = Math.min(...height);
  return { base: [...base], shown: out, open, x0: m.rows.x0, x1: m.rows.x1, wave: [waveK * least * WAVE, 1.05 + 0.25 * mixUnit(`wl|${m.look.seed}`), (c.t * 0.11 + mixUnit(`wp|${m.look.seed}`)) % 1], moved };
}

/** Where the rows lie that have not begun, from the first of them to the last edge (the composition's px); null = all have. */
export function coveredRows(w: PosterWarp): [from: number, to: number] | null {
  const first = w.open.findIndex((x) => x <= 0);
  return first < 0 ? null : [w.base[first], w.base[w.open.length]];
}

/** How far the wave style's inner edges swing, of the lowest row's height: the tallest letter of a row is then at most 1.8 times the lowest. */
const WAVE = 0.155;

/** The inner edge `i` of `n` rows at x (0–1 across the block): shared with the type pass (GLSL mirror in scenes/type.ts). */
export function waveAt(w: PosterWarp, i: number, x: number): number {
  const n = w.base.length - 1;
  return i <= 0 || i >= n ? 0 : w.wave[0] * Math.sin(TAU * (w.wave[1] * x + w.wave[2] + i * 0.37));
}

