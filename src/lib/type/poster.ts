// 音樂祭看板: how a lyric line is set when the words are the picture. The classic recipes place type in a
// scene; these fill a field with it: rows stretched until every one is as wide as the wall, one spaced
// row, tilted labels, upright columns, one character taller than the frame. Everything here is geometry
// (output pixels, y down): what a line gets is decided by its sheet (src/lib/poster/state.ts), the
// colours are the sheet's inks, and the movement of the rows is a warp the type pass applies
// (posterEdges below), so a line is painted once and still moves every frame. Pure and deterministic.

import { PICTURE_CHARS } from "../poster/glyph";
import type { Pair } from "../poster/inks";
import type { PosterLook } from "../poster/state";
import type { FontId } from "../types";
import { makeFrame, type Frame } from "./frame";
import { EMPTY_BOX, glyphBox, unionBox, type Box, type CanvasSpec, type Composition, type FontRole, type GlyphBox, type LineContext, type Measure, type Piece, type PlateId, type ResolvedHint, type ResolvedTypeSystem } from "./model";
import { hash32, mixUnit } from "./rng";
import { cutsMeasureFromHead, endsOnFunctionWord, keySpan, latinBreakCost, splitsNumeral, splitsWord, startsOnLeaner, type LineText } from "./text";

// ---------------------------------------------------------------- the letters' real size

/** How much of the em a character of the CJK faces covers, top to bottom. */
const HAN = 0.94;
/** The em box's centre above the baseline (the painter hangs every face from it). */
const EM_CENTRE = 0.38;
/** Cap height, and how far an accent rises over it, of the Latin faces (measured in the browser). */
const CAPS: Partial<Record<FontId, { cap: number; accent: number }>> = {
  anton: { cap: 0.859, accent: 0.25 },
  "bebas-neue": { cap: 0.703, accent: 0.172 },
  "space-grotesk": { cap: 0.703, accent: 0.187 },
  "playfair-display": { cap: 0.718, accent: 0.235 },
};
const capsOf = (id: FontId) => CAPS[id] ?? { cap: 0.72, accent: 0.2 };

/** One character (or one Latin word) of a row. `w` is its width when the row is one unit high. */
interface Item {
  ch: string;
  font: FontRole;
  /** unit index in the line */
  unit: number;
  t0: number;
  emph: boolean;
  w: number;
  /** its visible height in ems */
  vis: number;
  /** its visible centre above the em box's centre, in ems */
  up: number;
  /** a Latin word with an accent on a capital, which rises over the cap line */
  accent?: boolean;
}

const SPACE = 0.24;
/** A set line is a little tighter than its cells: neighbours nearly touch. */
const TIGHT = 1.05;

/** The words of a line as items: no commas and full stops, the shouts (！？) kept, Latin in capitals. */
export function itemsOf(lt: LineText, fonts: ResolvedTypeSystem["fonts"], weight: number, measure: Measure, caps = true): Item[] {
  const out: Item[] = [];
  const latin = capsOf(fonts.latin);
  lt.units.forEach((u, i) => {
    if (u.kind === "space") return;
    if (u.kind === "punct" && !/[！？!?]/.test(u.text)) return;
    const base = { unit: i, t0: u.t0, emph: !!lt.emph[i] };
    if (u.kind === "latin" || (u.kind === "punct" && /[!?]/.test(u.text))) {
      const ch = caps ? u.text.toLocaleUpperCase() : u.text;
      const accent = caps && ch.normalize("NFD") !== ch;
      out.push({ ...base, ch, font: "latin", w: measure(ch, "latin", weight) / latin.cap, vis: latin.cap, up: latin.cap / 2 - EM_CENTRE, ...(accent ? { accent } : {}) });
      return;
    }
    out.push({ ...base, ch: u.text, font: "cjk", w: 1 / HAN / TIGHT, vis: HAN, up: -0.02 });
  });
  // a full-width shout stands half a cell wide
  for (const it of out) if (it.font === "cjk" && /[！？]/.test(it.ch)) it.w *= 0.62;
  return out;
}

/** A row with an accent on a capital keeps room for it over every word: the words stay one size. */
function levelled(row: Item[], fonts: ResolvedTypeSystem["fonts"]): Item[] {
  if (!row.some((it) => it.accent)) return row;
  const { cap, accent } = capsOf(fonts.latin);
  const vis = cap + accent * 0.8;
  return row.map((it) => (it.font === "latin" ? { ...it, w: (it.w * it.vis) / vis, vis, up: cap / 2 + (accent * 0.8) / 2 - EM_CENTRE } : it));
}

const gapAfter = (a: Item, b: Item | undefined): number => (!b ? 0 : a.font === "latin" && b.font === "latin" ? SPACE / a.vis : a.font !== b.font ? 0.12 : 0);
const rowW = (row: readonly Item[]): number => row.reduce((s, it, i) => s + it.w + gapAfter(it, row[i + 1]), 0);

const DIGIT = /[一二三四五六七八九十百千萬兩半幾零第0-9０-９]/u;
const COUNTED = /[點分秒歲年月日天號樓次個顆場座條張句首杯把雙隻盞扇頁件份種段遍趟夜世倍度位名群片朵瓶本陣道聲步口滴封輛台間家]/u;
/** Words that do begin with a character that otherwise belongs to the word before it. */
const OPENERS = new Set("地方 地球 地圖 地鐵 地上 地下 地獄 地平 地址 地板 地心 得到 得意 得分 得救 了解 了不 著迷 著火 著急 的確".split(" "));

/**
 * Two neighbouring characters no row may part, whatever the word segmentation says of them: a number and
 * what it counts (四｜點半), a particle or a place word and what it leans on (電視機裡｜的, 高架橋｜下), a verb and
 * how it ends (倒｜進), an adverb of degree and its adjective (最｜吵). 0 = nothing holds them.
 */
function held(units: LineText["units"], a: number): number {
  const b = a + 1;
  if (units[a]?.kind !== "cjk" || units[b]?.kind !== "cjk") return 0;
  const at = (i: number) => (units[i]?.kind === "cjk" ? units[i].text : "");
  const [Z, A, B, C] = [at(a - 1), at(a), at(b), at(b + 1)];
  const lone = (i: number) => !splitsWord(units, i - 1) && !splitsWord(units, i);
  if (/[的了著嗎呢吧啊呀喔哦嘛們得地啦吶裡]/u.test(B) && !OPENERS.has(B + C)) return 8;
  if (DIGIT.test(A) && COUNTED.test(B)) return 7;
  if (B === "半" && COUNTED.test(A) && DIGIT.test(Z)) return 7;
  if (B === "個" && !/[人性別]/u.test(C)) return 6;
  if (B === "時" && !/[間候光代刻常髦空差機]/u.test(C)) return 5;
  if (/[很太最更不]/u.test(A) || (A === "沒" && B !== "有")) return 7;
  if (/[把被]/u.test(A) && lone(a)) return 5;
  if (/[上下中內外旁前後]/u.test(B) && lone(b) && !/[著了過來去雨雪班課車樓山海午次週月回一定場手學網面邊頭方部間]/u.test(C)) return 5;
  if (/[進出到回起開住掉完滿破走過上下向往成見]/u.test(B) && lone(a) && lone(b) && !/[我你妳他她它誰人都也又就還不再才只把被讓上下裡中內外旁前後]/u.test(A)) return 4.5;
  if (A === "個" && Z) return 4;
  // 一把｜吉他: what is counted stays with its number
  if (/[顆場座條張句首杯把雙隻盞扇頁件份種段名群片朵瓶本陣道聲滴封輛台間家]/u.test(A) && /[一二三四五六七八九十兩幾半這那哪每]/u.test(Z)) return 4.5;
  // 你走以後｜我學會了: a subject goes with its verb (把我｜, 給我｜ are objects and may end a row)
  if (Z && /[我你妳他她它誰]/u.test(A) && lone(a) && !/[把被讓給對跟和與陪愛想問欠謝帶叫等看見聽是訴找懂離了著過到向為替從在恨怕像同教請求]/u.test(Z)) return 4.5;
  if (/[都也就還又才再只別未將已曾正]/u.test(A) && !/成就|剛才|天才|人才|首都|成都/u.test(Z + A)) return 4.5;
  if (Z + A === "沒有") return 3.4;
  if (/[要會能想肯敢願該可]/u.test(A) && lone(a)) return 2.8;
  return 0;
}

/** What breaking the line between items k and k + 1 costs (negative = a good place). */
function breakCost(lt: LineText, items: readonly Item[], k: number): number {
  const a = items[k].unit;
  const b = items[k + 1].unit;
  const units = lt.units;
  // a pause the lyric was written with is where a singer breathes: the row ends there
  const pause = b - a > 1 && units[a].kind === "cjk";
  if (pause) return -4;
  const tight = held(units, a);
  if (tight) return tight;
  const latin = latinBreakCost(units, b);
  if (latin != null) return latin + (endsOnFunctionWord(units, a) ? 3.5 : 0);
  let cost = 1.6;
  if (splitsWord(units, a) || splitsNumeral(units, a)) cost = 7;
  // 「拆掉｜這面牆」, never 「拆掉這｜面牆」: a pointing word belongs to what it points at
  else if (startsOnLeaner(units, a) || cutsMeasureFromHead(units, a) || /[這那哪每某]/u.test(units[a]?.text ?? "")) cost = 5;
  // 「你的｜夢」: a modifier holds on to what it describes
  else if (/[的是在讓給和與跟就都還也不沒從向往對為替別未再又才只將已正像著陪]/u.test(units[a]?.text ?? "")) cost = 3.2;
  // a lyric whose words were timed says where each begins (or, timed by the character, says nothing new)
  if (lt.wordStarts.size && units[a].kind === "cjk") return lt.wordStarts.has(b) ? Math.max(0.2, cost - 1) : Math.max(6, cost);
  return cost;
}

/** Rows of a line, the words kept whole; `even` is how much rows of different length cost. */
function splitRows(lt: LineText, items: readonly Item[], n: number, even = 2.4): { rows: Item[][]; cost: number } | null {
  const m = items.length;
  if (n > m) return null;
  const target = rowW(items) / n;
  const pre: number[] = [0];
  items.forEach((it, i) => pre.push(pre[i] + it.w + gapAfter(it, items[i + 1])));
  const width = (a: number, b: number) => pre[b] - pre[a] - gapAfter(items[b - 1], items[b]);
  const uneven = (a: number, b: number) => even * Math.log(width(a, b) / target) ** 2;
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const from: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(-1));
  best[0][0] = 0;
  for (let r = 1; r <= n; r++) {
    for (let e = r; e <= m; e++) {
      for (let s = r - 1; s < e; s++) {
        if (best[r - 1][s] === Infinity) continue;
        const c = best[r - 1][s] + uneven(s, e) + (s > 0 ? breakCost(lt, items, s - 1) * 0.42 : 0);
        if (c < best[r][e]) {
          best[r][e] = c;
          from[r][e] = s;
        }
      }
    }
  }
  if (best[n][m] === Infinity) return null;
  const cuts = [m];
  for (let r = n, e = m; r > 0; r--) {
    e = from[r][e];
    cuts.unshift(e);
  }
  const rows: Item[][] = [];
  for (let r = 0; r < n; r++) rows.push(items.slice(cuts[r], cuts[r + 1]));
  return { rows, cost: best[n][m] };
}

// ---------------------------------------------------------------- the layouts

export interface PosterInput {
  lt: LineText;
  lineId: string;
  hint: ResolvedHint;
  system: ResolvedTypeSystem;
  canvas: CanvasSpec;
  ctx: LineContext;
  measure: Measure;
  look: PosterLook;
}

/** What the painter and the type pass need to know about a poster line. */
export interface PosterMark {
  look: PosterLook;
  colors: { ground: string; ink: string; accent: string; spot: string };
  /** the rows' edges (px, top to bottom) and the block's sides; null = nothing to warp */
  rows: { edges: number[]; x0: number; x1: number } | null;
  /** how the rows' edges move */
  move: "beat" | "wave" | "still";
  /** the board's pitch (px): the words are shown by its lamps; 0 = printed */
  dots: number;
  /** the small second row, which is too small for the lamps: printed over the board (null = none) */
  small: Box | null;
}

/** The faces of each style. */
export const POSTER_FONTS: Record<PosterLook["style"], { cjk: FontId; latin: FontId; weight: number }> = {
  print: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  billboard: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  labels: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  collage: { cjk: "lxgw-marker-gothic", latin: "bebas-neue", weight: 700 },
  matrix: { cjk: "noto-sans-tc", latin: "anton", weight: 800 },
  showtime: { cjk: "chiron-goround-tc", latin: "anton", weight: 900 },
  wave: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
  concrete: { cjk: "chiron-hei-hk", latin: "space-grotesk", weight: 900 },
  monolith: { cjk: "noto-sans-tc", latin: "anton", weight: 900 },
};

/** How far letters may be pulled taller or squeezed flatter than they are drawn. */
const STRETCH = [0.62, 1.85] as const;

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** How far the show's bulbs reach in from the top and the bottom, with air (of the height; shader.ts showtime). */
const BULBS = 0.055;
/** The thickness under a show letter (of the reference height). */
const EXTRUDE = 0.028;

/** The field the words may take: a half of the wall or all of it, `tall` of the readable height. */
function fieldOf(f: Frame, look: PosterLook, needH = 0): Box {
  const x0 = f.safe.x;
  const w = f.safe.w;
  const portrait = f.aspect < 0.8;
  const half = look.side !== 0 && !portrait;
  const bw = half ? w * 0.485 : w;
  const x = half && look.side === 1 ? x0 + w - bw : x0;
  // on a tall wall the two halves lie over each other
  const area: Box = portrait && look.side !== 0 ? { x: x0, y: look.side < 0 ? f.read.y : f.read.y + f.read.h * 0.5, w, h: f.read.h * 0.48 } : { x, y: f.read.y, w: bw, h: f.read.h };
  // the loudest sheets use the whole safe height: letters this large are read over any head
  if (look.side === 0 && look.tall >= 1 && !portrait) area.h = f.safe.h;
  // the show's chase of bulbs runs along both edges: the letters, and the thickness under them, stay clear of it
  if (look.style === "showtime") {
    const top = Math.max(area.y, BULBS * f.H);
    area.h = Math.max(f.H * 0.2, Math.min(area.y + area.h, f.H * (1 - BULBS) - f.ref * EXTRUDE) - top);
    area.y = top;
  }
  const h = Math.max(needH, area.h * clamp(look.tall, 0.2, 1));
  // quiet sheets hang from the top or stand in the middle, never on the heads of the crowd
  const free = Math.max(0, area.h - h);
  // (a signboard has a frame of bulbs: its words stand in the middle of it)
  const at = look.style === "showtime" ? 0.5 : [0, 0, 0.5, 0.35][Math.abs(look.seed) % 4];
  return { x: area.x, y: area.y + free * at, w: area.w, h };
}

function glyph(it: Item, plate: PlateId, x: number, rowTop: number, rowH: number, w: number, weight: number, order: number): GlyphBox {
  // the visible height fills the row; the width is what the row gives it
  const size = rowH / it.vis;
  const natural = it.w * it.vis * size;
  return { ch: it.ch, font: it.font, weight, size, x: x + w / 2, y: rowTop + rowH / 2 + it.up * size, w, h: rowH, rotate: 0, plate, order, unit: it.unit, t0: it.t0, tracking: 0, sx: w / natural };
}

const main = (glyphs: GlyphBox[], plate: PlateId, extra: Partial<Piece> = {}): Piece => ({ role: "main", glyphs, plate, alpha: 1, delay: 0, vertical: false, readable: true, ...extra });
const rect = (r: Box, plate: PlateId, extra: Partial<Piece> = {}): Piece => ({ role: "chip", glyphs: [], rect: r, plate, alpha: 1, delay: 0, vertical: false, readable: false, ...extra });

interface Laid {
  pieces: Piece[];
  rows: PosterMark["rows"];
  recipe: Composition["recipe"];
}

/** Rows as wide as the field, each as tall as its words make it, the block as tall as the field. */
export function layFill(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const gap = f.ref * (look.style === "showtime" ? 0.05 : 0.02);
  let best: { rows: Item[][]; s: number; cost: number } | null = null;
  for (let n = 1; n <= 5; n++) {
    const sp = splitRows(inp.lt, items, n);
    if (!sp) break;
    const rows = sp.rows.map((r) => levelled(r, system.fonts));
    const natural = rows.map((r) => field.w / rowW(r));
    const sum = natural.reduce((a, b) => a + b, 0);
    const s = (field.h - gap * (n - 1)) / sum;
    // a little taller than drawn is the look; far from it is a distortion, and a block that cannot fill
    // the field without it stays shorter
    const drawn = Math.min(s, STRETCH[1]);
    const cost = sp.cost + 3.4 * Math.log(drawn / 1.08) ** 2 + (s < STRETCH[0] ? 8 * (STRETCH[0] / s - 1) : 0) + (s > STRETCH[1] ? 2.2 * Math.log(s / STRETCH[1]) : 0);
    if (!best || cost < best.cost) best = { rows, s, cost };
  }
  if (!best) return { pieces: [], rows: null, recipe: "poster" };
  const s = Math.min(best.s, STRETCH[1]);
  // too few letters for the width: the block narrows instead of flattening them
  const narrow = s < STRETCH[0] ? s / STRETCH[0] : 1;
  const W = field.w * narrow;
  const heights = best.rows.map((r) => (field.w / rowW(r)) * s);
  const total = heights.reduce((a, b) => a + b, 0) + gap * (best.rows.length - 1);
  const x0 = field.x;
  let y = field.y + Math.max(0, field.h - total) * (look.tall >= 0.95 ? 0.5 : 0);
  const pieces: Piece[] = [];
  const edges: number[] = [y - gap / 2];
  const n = best.rows.length;
  const cut = look.block && n >= 2 ? hash32(`block|${look.seed}`) % n : -1;
  const accent = accentUse(look);
  const featured = accent === "none" ? null : oneRun(items);
  let order = 0;
  best.rows.forEach((row, r) => {
    const h = heights[r];
    const unit = W / rowW(row);
    let x = x0;
    const solid = r === cut;
    const glyphs: GlyphBox[] = [];
    const marked: GlyphBox[] = [];
    const emphRow = !solid && !!featured && n >= 2 && row.some((it) => featured.has(it.unit)) && !row.every((it) => featured.has(it.unit));
    row.forEach((it, k) => {
      const w = it.w * unit;
      const g = glyph(it, "ink", x, y, h, w, system.weight, order++);
      if (emphRow && featured!.has(it.unit)) marked.push(g);
      else glyphs.push(g);
      x += w + gapAfter(it, row[k + 1]) * unit;
    });
    const top = r === 0 ? 0 : y - gap / 2;
    const bottom = r === n - 1 ? y + h + gap / 2 : y + h + gap / 2;
    if (solid) pieces.push(rect({ x: 0, y: top, w: f.W, h: bottom - top }, "ink"), main(glyphs, "ink", { knockout: true }));
    else {
      if (marked.length && accent === "block") {
        let b: Box = { ...EMPTY_BOX };
        for (const g of marked) b = unionBox(b, glyphBox(g));
        const pad = gap * 0.5;
        // (as high as the row: a capital stands higher than its em box)
        pieces.push(rect({ x: b.x - pad, y: y - pad, w: b.w + pad * 2, h: h + pad * 2 }, "accent"));
        glyphs.push(...marked);
      } else if (marked.length) pieces.push(main(marked.map((g) => ({ ...g, plate: "accent" as PlateId })), "accent"));
      pieces.push(main(glyphs.sort((a, b) => a.order - b.order), "ink"));
    }
    edges.push(y + h + gap / 2);
    y += h + gap;
  });
  return { pieces, rows: { edges, x0: Math.min(x0, f.safe.x) - gap, x1: x0 + W + gap }, recipe: "poster" };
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

/** One row across the wall, the letters set apart. Two when the line is too long for a readable size. */
function layStrip(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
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
  const h = Math.min(want, (field.w / Math.max(...rows.map(rowW))) * 0.96, fieldOf(f, { ...inp.look, tall: 1 }).h / lines);
  const lead = h * 0.42;
  const total = lines * h;
  if (total > field.h) field = fieldOf(f, inp.look, total);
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
      x += w + (gapAfter(it, row[k + 1])) * h + each * pauses[k];
      return g;
    });
    pieces.push(main(glyphs, "ink"));
    y += h + lead;
  }
  return { pieces, rows: null, recipe: "whisper" };
}
const hasSmall = (inp: PosterInput) => !!inp.lt.dark?.some(Boolean);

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
const LABEL_TEXT = 0.74;

/** The line in tilted labels, like stickers on a flight case: two to four, more on a tall wall. */
function layLabels(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system } = inp;
  const wide = field.w > f.W * 0.6;
  const most = f.ref * (wide ? 0.44 : 0.4);
  const padOf = (h: number) => Math.min(h * 0.18, f.ref * 0.05);
  // how many: the words decide where they break; a label whose letters would have to be squeezed or pulled far costs
  let best: { rows: Item[][]; heights: number[]; cost: number } | null = null;
  for (let n = items.length > 3 ? 2 : 1; n <= Math.min(items.length, f.aspect < 1 ? 6 : 4); n++) {
    const sp = splitRows(inp.lt, items, n);
    if (!sp) break;
    const rows = sp.rows.map((row) => levelled(row, system.fonts));
    // a short label is taller than a long one; together they fill the field
    const share = rows.map((row) => 1 / Math.sqrt(rowW(row)));
    const all = share.reduce((a, b) => a + b, 0);
    let pull = 0;
    const heights = rows.map((row, k) => {
      const h = Math.min((field.h * share[k]) / all, most);
      const drawn = (field.w - padOf(h) * 2) / (rowW(row) * h * LABEL_TEXT);
      pull = Math.max(pull, drawn < 1 ? -Math.log(drawn) : Math.log(Math.max(1, (drawn * 0.34) / 1)));
      // never further from its shape than a filled row: such a label is made lower instead
      return h * Math.min(1, drawn * STRETCH[1] * 0.94);
    });
    const cost = sp.cost + 2.6 * pull * pull + 0.35 * (n - clamp(rowW(items) / (wide ? 5.2 : 3.7), 1, 6)) ** 2;
    if (!best || cost < best.cost) best = { rows, heights, cost };
  }
  if (!best) return { pieces: [], rows: null, recipe: "poster" };
  const { rows, heights } = best;
  const p = look.pair;
  // every label's letters are the ground's colour or the ink, whichever reads on it; a paper neither reads on is not used
  const knock = (c: string) => contrast(c, p.ground) >= contrast(c, p.ink);
  const papers: { plate: PlateId; cut: boolean; color: string }[] = [
    { plate: "ink", cut: true, color: p.ink },
    { plate: "accent", cut: knock(p.accent), color: p.accent },
    { plate: "spot", cut: knock(p.light), color: p.light },
  ];
  // (some sheets print the picture in the accent: then there are two papers, not three; and none is the ground's)
  const plates = papers.filter((q, k) => contrast(q.color, p.ground) >= 1.35 && contrast(q.color, q.cut ? p.ground : p.ink) >= 4.5 && papers.findIndex((x) => x.color === q.color) === k);
  const start = hash32(`label|${look.seed}`) % 2;
  let y = field.y;
  let before: (Box & { turn: number }) | null = null;
  const set = rows.map((row, k) => {
    const h = heights[k];
    const textH = h * LABEL_TEXT;
    const pad = padOf(h);
    const natural = rowW(row) * textH;
    const maxW = field.w - pad * 2;
    // short labels are pulled wider, long ones squeezed
    const w = clamp(natural * 1.02, Math.min(maxW, field.w * 0.34, natural * 1.5), maxW);
    const chipW = w + pad * 2;
    const x = field.x + (field.w - chipW) * [0, 0.55, 0.18, 0.8][(k + start) % 4] * (look.side === 1 ? 1 : 0.9);
    const lean = (k % 2 === 0 ? -1 : 1) * (0.035 + 0.045 * mixUnit(`lean|${look.seed}|${k}`));
    // a long label leans less: its ends must not leave the field
    const turn = lean * clamp((f.ref * 0.9) / chipW, 0.3, 1);
    // laid over the one before like paper over paper, but never over its letters
    for (let guard = 0; before && guard < 8; guard++) {
      const deep = overlap(before, { x, y, w: chipW, h, turn });
      if (deep <= textH * 0.03) break;
      y += deep - textH * 0.02;
    }
    const out = { row, x, y, w: chipW, h, pad, textW: w, textH, turn };
    before = { x: x + pad, y: y + (h - textH) / 2, w, h: textH, turn };
    y += h * 0.97;
    return out;
  });
  // the leaning ends took room: the whole group is set a little smaller, and stands in the middle of its field
  const total = set[set.length - 1].y + set[set.length - 1].h - field.y;
  const k = Math.min(1, field.h / total);
  const down = Math.max(0, (field.h - total * k) / 2);
  const side = look.side === 1 ? 1 : look.side === -1 ? 0 : 0.5;
  let order = 0;
  const pieces: Piece[] = [];
  set.forEach((q, r) => {
    const box: Box = { x: field.x + (q.x - field.x) * k + field.w * (1 - k) * side, y: field.y + down + (q.y - field.y) * k, w: q.w * k, h: q.h * k };
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const paper = plates[(r + start) % plates.length];
    const unit = (q.textW * k) / rowW(q.row);
    let gx = box.x + q.pad * k;
    const glyphs = q.row.map((it, n) => {
      const gw = it.w * unit;
      const g = glyph(it, "ink", gx, box.y + ((q.h - q.textH) * k) / 2, q.textH * k, gw, system.weight, order++);
      gx += gw + gapAfter(it, q.row[n + 1]) * unit;
      return turned(g, c, q.turn);
    });
    // (all at once: labels that land one after another are as many changes of the wall within a moment)
    pieces.push(rect(box, paper.plate, { tilt: q.turn }), main(glyphs, "ink", paper.cut ? { knockout: true } : {}));
  });
  return { pieces, rows: null, recipe: "poster" };
}

function turned(g: GlyphBox, c: { x: number; y: number }, a: number): GlyphBox {
  const co = Math.cos(a);
  const si = Math.sin(a);
  const dx = g.x - c.x;
  const dy = g.y - c.y;
  return { ...g, x: c.x + dx * co - dy * si, y: c.y + dx * si + dy * co, rotate: g.rotate + a };
}

/** Rows of one size: as large as the box allows, but the words decide where they break. */
function plainRows(inp: PosterInput, items: Item[], w: number, h: number, most: number, lead: number): { rows: Item[][]; size: number } {
  let best = { rows: [items], size: 0 };
  let top = -Infinity;
  for (let n = 1; n <= 6; n++) {
    const sp = splitRows(inp.lt, items, n, 1.2);
    if (!sp) break;
    const rows = sp.rows.map((r) => levelled(r, inp.system.fonts));
    const size = Math.min(w / Math.max(...rows.map(rowW)), h / (n * lead), most);
    const score = 2.8 * Math.log(size) - sp.cost * 0.6;
    if (score > top) {
      top = score;
      best = { rows, size };
    }
  }
  return best;
}

/** Upright columns, right to left; a Latin line is stacked in plain rows instead. */
function layColumns(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, system, lt } = inp;
  const cjk = items.filter((it) => it.font === "cjk").length;
  let order = 0;
  if (cjk < items.length * 0.7) {
    // plain rows, not stretched, flush left
    const { rows, size: h } = plainRows(inp, items, field.w, field.h, f.ref * 0.2, 1.34);
    let y = field.y;
    const pieces = rows.map((row) => {
      let x = field.x;
      const glyphs = row.map((it, k) => {
        const g = glyph(it, "ink", x, y, h, it.w * h, system.weight, order++);
        x += (it.w + gapAfter(it, row[k + 1])) * h;
        return g;
      });
      y += h * 1.34;
      return main(glyphs, "ink");
    });
    return { pieces, rows: null, recipe: "poster" };
  }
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
    return main(glyphs, "ink", { vertical: true, delay: c * 0.12 });
  });
  return { pieces, rows: null, recipe: "vertical-column" };
}

/** The line's image as one character: an emphasized one, else the last one that is a picture, else the end of its key word. */
function imageChar(lt: LineText, motionWord: string): { text: string } | undefined {
  const ok = lt.units.map((u, i) => u.kind === "cjk" && !lt.dark[i] && PICTURE_CHARS.has(u.text));
  const pick = (want: (i: number) => boolean) => lt.units.filter((_, i) => ok[i] && want(i)).pop();
  const hit = pick((i) => lt.emph[i]) ?? pick(() => true);
  if (hit) return hit;
  const span = keySpan(lt, motionWord);
  return span ? lt.units.slice(span[0], span[1]).filter((u) => u.kind === "cjk").pop() : undefined;
}

/** One character taller than the wall, cut by its edges, and the whole line beside it. */
function layGiant(inp: PosterInput, f: Frame, items: Item[], field: Box): Laid {
  const { look, lt, hint, system } = inp;
  const key = imageChar(lt, hint.motionWord);
  if (!key || f.aspect < 0.8 || look.side === 0) return layFill(inp, f, items, field);
  const size = f.H * 1.42;
  const cx = look.side < 0 ? f.W * 0.735 : f.W * 0.265;
  const giant: GlyphBox = { ch: key.text, font: "cjk", weight: system.weight, size, x: cx, y: f.H * (0.47 + 0.08 * (mixUnit(`gy|${look.seed}`) - 0.5)), w: size, h: size, rotate: 0, plate: "ink", order: 900, unit: -1, t0: 0, tracking: 0 };
  // the words keep clear of its cell
  const edge = look.side < 0 ? cx - size * 0.475 : cx + size * 0.475;
  const small: Box = look.side < 0 ? { x: field.x, y: field.y, w: Math.max(f.W * 0.2, edge - field.x - f.ref * 0.02), h: field.h } : { x: Math.max(edge + f.ref * 0.02, field.x), y: field.y, w: 0, h: field.h };
  if (look.side > 0) small.w = f.safe.x + f.safe.w - small.x;
  // margins so wide that no room is left beside it: the words take the field instead
  if (small.w < f.ref * 0.42 || (look.side < 0 && edge - field.x < f.ref * 0.42)) return layFill(inp, f, items, field);
  // set plainly: rows of the same size, flush with the frame
  const { rows, size: h } = plainRows(inp, items, small.w, small.h * 0.9, f.ref * 0.19, 1.16);
  const total = rows.length * h * 1.16;
  let y = f.read.y + (f.read.h - total) * (hash32(`ga|${look.seed}`) % 2 === 0 ? 1 : 0.08);
  let order = 0;
  const pieces: Piece[] = [{ role: "giant", glyphs: [giant], plate: "ink", alpha: 1, delay: 0, vertical: false, readable: false, bleed: true }];
  for (const row of rows) {
    let x = look.side < 0 ? small.x : small.x + small.w - rowW(row) * h;
    const glyphs = row.map((it, k) => {
      const g = glyph(it, "ink", x, y, h, it.w * h, system.weight, order++);
      x += (it.w + gapAfter(it, row[k + 1])) * h;
      return g;
    });
    pieces.push(main(glyphs, "ink", { delay: 0.1 }));
    y += h * 1.16;
  }
  return { pieces, rows: null, recipe: "giant-word" };
}

/** The second language under the words, one plain row (two when it is long). */
function translationRow(inp: PosterInput, f: Frame, x: number, y: number, w: number, size: number): Piece | null {
  const text = inp.lt.translation?.trim();
  if (!text) return null;
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
  const font: FontRole = cjk ? "cjk" : "latin";
  const weight = 700;
  const em = inp.measure(text, font, weight);
  const s = Math.min(size, w / Math.max(0.1, em));
  if (s < f.minRead * 0.6) return null;
  // it starts under the words, or as far to the left as its length asks
  x = clamp(x, f.safe.x, Math.max(f.safe.x, f.safe.x + f.safe.w - em * s));
  const g: GlyphBox = { ch: text, font, weight, size: s, x: x + (em * s) / 2, y: y + s / 2, w: em * s, h: s, rotate: 0, plate: "ink", order: 800, unit: -1, t0: 0, tracking: 0 };
  return { role: "translation", glyphs: [g], plate: "ink", alpha: 1, delay: 0.12, vertical: false, readable: true };
}

// ---------------------------------------------------------------- the line

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
/** WCAG contrast of two hex colours. */
export function contrast(a: string, b: string): number {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** 秀場's letters stand on a thickness: a colour of the sheet that is neither the letters' nor the ground's. */
export function thicknessOf(p: Pair): string {
  const seen = (c: string) => Math.min(contrast(c, p.ink) / 1.7, contrast(c, p.ground) / 1.2);
  // (in a set of two inks: the picture's ink, let down with the ground)
  const down = (c: string) => `#${[1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.6 + parseInt(p.ground.slice(i, i + 2), 16) * 0.4).toString(16).padStart(2, "0")).join("")}`;
  return [p.accent, p.light, p.dark, down(p.light), down(p.accent)].find((c) => seen(c) >= 1) ?? p.accent;
}

/** The board's pitch: fine enough for a Han character of a verse, coarse enough to be seen as lamps. */
export const boardPitch = (H: number): number => Math.max(3, Math.round(H / 100));

const boxOf = (pieces: readonly Piece[], pick: (p: Piece) => boolean): Box => {
  let b: Box = { ...EMPTY_BOX };
  for (const p of pieces) {
    if (!pick(p)) continue;
    if (p.rect) b = unionBox(b, p.rect);
    for (const g of p.glyphs) b = unionBox(b, glyphBox(g));
  }
  return b;
};

/** One line on its sheet. */
export function composePosterLine(inp: PosterInput): Composition {
  const { look, hint, system, canvas } = inp;
  const f = makeFrame(canvas, system.params);
  const style = look.style;
  const items = itemsOf(inp.lt, system.fonts, system.weight, inp.measure, style !== "concrete");
  const field = fieldOf(f, look);
  const second = !!inp.lt.translation?.trim();
  const small = Math.max(f.minRead * 0.85, f.ref * 0.046);
  const body: Box = second ? { ...field, h: field.h - small * 1.7 } : field;
  let laid: Laid = { pieces: [], rows: null, recipe: "poster" };
  if (items.length) {
    // what the operator chose for the line in the 排版 editor still means something here
    const layout = hint.recipeFixed ? (EDITED[hint.recipe] ?? look.layout) : look.layout;
    if (layout === "strip") laid = layStrip(inp, f, items, body);
    else if (layout === "labels") laid = layLabels(inp, f, items, body);
    else if (layout === "columns") laid = layColumns(inp, f, items, body);
    else if (layout === "giant") laid = layGiant(inp, f, items, body);
    else laid = layFill(inp, f, items, body);
  }
  const { pieces } = laid;
  if (second && pieces.length) {
    const b = boxOf(pieces, (p) => p.readable && p.role === "main");
    const t = translationRow(inp, f, Math.max(f.safe.x, b.x), Math.min(b.y + b.h + small * 0.6, f.safe.y + f.safe.h - small), f.safe.w, small);
    if (t) pieces.push(t);
  }
  // the editor's nudge, size and turn, about the words' middle
  const c0 = boxOf(pieces, (p) => p.readable);
  const cx = c0.x + c0.w / 2;
  const cy = c0.y + c0.h / 2;
  const k = clamp(hint.scale, 0.5, 2);
  const dx = clamp(hint.dx, -0.5, 0.5) * f.W;
  const dy = clamp(hint.dy, -0.5, 0.5) * f.H;
  const rot = (clamp(hint.rotate, -30, 30) * Math.PI) / 180;
  let rows = laid.rows;
  if (k !== 1 || dx || dy || rot) {
    for (const p of pieces) {
      p.glyphs = p.glyphs.map((g) => turned({ ...g, x: cx + (g.x - cx) * k + dx, y: cy + (g.y - cy) * k + dy, size: g.size * k, w: g.w * k, h: g.h * k }, { x: cx + dx, y: cy + dy }, rot));
      if (p.rect) {
        const q = { x: cx + (p.rect.x - cx) * k + dx, y: cy + (p.rect.y - cy) * k + dy, w: p.rect.w * k, h: p.rect.h * k };
        const m = turned({ x: q.x + q.w / 2, y: q.y + q.h / 2, rotate: 0 } as GlyphBox, { x: cx + dx, y: cy + dy }, rot);
        p.rect = { ...q, x: m.x - q.w / 2, y: m.y - q.h / 2 };
        p.tilt = (p.tilt ?? 0) + rot;
      }
    }
    rows = rows && !rot ? { edges: rows.edges.map((e) => cy + (e - cy) * k + dy), x0: cx + (rows.x0 - cx) * k + dx, x1: cx + (rows.x1 - cx) * k + dx } : null;
  }
  // a thickness behind every letter (秀場)
  if (style === "showtime" && laid.recipe === "poster") {
    for (const p of pieces) if (p.role === "main") p.extrude = { x: f.ref * 0.016, y: f.ref * EXTRUDE };
  }
  // the marker has one thin weight: on a wall it needs a broader pen
  if (style === "collage") for (const p of pieces) for (const g of p.glyphs) if (g.font === "cjk") g.bold = 0.024;
  const readBounds = boxOf(pieces, (p) => p.readable);
  const bounds = boxOf(pieces, () => true);
  let smallest = Infinity;
  for (const p of pieces) if (p.readable && p.role === "main") for (const g of p.glyphs) smallest = Math.min(smallest, g.h);
  const p = look.pair;
  const mark: PosterMark = {
    look,
    colors: { ground: p.ground, ink: p.ink, accent: style === "showtime" ? thicknessOf(p) : p.accent, spot: p.light },
    rows,
    move: !rows ? "still" : style === "wave" ? "wave" : look.beat > 0.02 ? "beat" : "still",
    dots: style === "matrix" ? boardPitch(f.H) : 0,
    small: pieces.some((q) => q.role === "translation") ? boxOf(pieces, (q) => q.role === "translation") : null,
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
    key: String(hash32(posterKey(inp))),
    poster: mark,
  };
}

/** A recipe picked by hand in the 排版 editor, as a poster layout. */
const EDITED: Partial<Record<ResolvedHint["recipe"], PosterLook["layout"]>> = {
  whisper: "strip",
  "vertical-column": "columns",
  "brush-write": "columns",
  cross: "columns",
  "giant-word": "giant",
  bleed: "giant",
  window: "giant",
  scatter: "labels",
  poster: "fill",
  "grid-poem": "fill",
  "title-card": "fill",
  echo: "fill",
  split: "fill",
};

/** The layout cache's key: everything composePosterLine reads. */
export function posterKey(inp: Omit<PosterInput, "measure">): string {
  const { look, hint: h, system: s, canvas: c } = inp;
  return [
    // (a line re-timed word by word in an open show: its rows break elsewhere, its letters land at other moments)
    "poster", inp.lineId, inp.lt.text, inp.lt.translation ?? "", [...inp.lt.wordStarts].join(), inp.lt.units.map((u) => u.t0.toFixed(2)).join(), look.style, look.state, look.pair.ground, look.pair.ink, look.pair.accent, look.pair.light, look.layout, look.side, look.tall, look.block ? 1 : 0, look.beat.toFixed(3), look.seed,
    h.recipeFixed ? h.recipe : "", h.emphasis.join("\u0001"), h.motionWord, h.energy.toFixed(3), h.scale.toFixed(3), h.dx.toFixed(4), h.dy.toFixed(4), h.rotate.toFixed(2), s.fonts.cjk, s.fonts.latin, s.weight, c.width, c.height, `${c.safe.top},${c.safe.right},${c.safe.bottom},${c.safe.left}`,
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
}

/** A row is uncovered in this long (s), and the next one starts this much later. */
const UNCOVER = 0.12;
const UNCOVER_STEP = 0.04;

/**
 * Where the rows' edges are at a moment. A line enters by being uncovered, row after row, behind a hard
 * edge: every spot of the wall changes once (letters that grew into place passed over it several times,
 * which the LED flash limiter rightly took for flicker). In a chorus every bar gives one row more of
 * the wall and the others less (the letters stretch, the block never moves); the wave style lets its
 * inner edges run. The clock is the line's and the song's: a frame is the same live and in the export.
 */
export function posterEdges(comp: Composition, c: { since: number; t: number; beat: { phase: number; index: number; known: boolean }; beatSeconds?: number; /** seconds until the next line */ left?: number }): PosterWarp | null {
  const m = comp.poster;
  if (!m?.rows || m.rows.edges.length < 2) return null;
  const base = m.rows.edges;
  const n = base.length - 1;
  const top = base[0];
  const height = base.map((e, i) => (i ? e - base[i - 1] : 0)).slice(1);
  let shown = height;
  if (m.move === "beat" && n >= 2) {
    // the first beat of a bar gives the rows new shares, at once: letters that grew over a few frames passed
    // over every spot several times, which is a flicker to the flash rules. Never within a second of the
    // line's own coming or going, for the same reason
    // (a song without a beat grid: a plain clock of its own, counted from the line's start)
    const beat = c.beat.known ? (c.beatSeconds ?? 0.5) : 0.55;
    const [index, phase] = c.beat.known ? [c.beat.index, c.beat.phase] : [Math.floor(c.since / beat), (c.since / beat) % 1];
    const every = Math.max(4, 4 * Math.ceil(1.05 / (4 * beat)));
    const hit = Math.floor(index / every) * every;
    const ago = (index - hit + phase) * beat;
    const share = (): number[] => {
      for (let b = hit, a = ago; a <= c.since - 1.05; b -= every, a += every * beat) {
        if ((c.left ?? Infinity) + a < 1.05) continue;
        // one row after the other is the loud one
        const loud = (Math.round(b / every) + (hash32(`row|${m.look.seed}`) % n) + 4096 * n) % n;
        const w = height.map((h, i) => h * (i === loud ? 1 + 0.62 * m.look.beat : 1 - 0.3 * m.look.beat));
        const sum = height.reduce((x, y) => x + y, 0) / w.reduce((x, y) => x + y, 0);
        return w.map((x) => x * sum);
      }
      return height;
    };
    shown = share();
  }
  const out = [top];
  for (let i = 0; i < n; i++) out.push(out[i] + shown[i]);
  const open = height.map((_, i) => clamp((c.since - i * UNCOVER_STEP) / UNCOVER, 0, 1));
  // (at its full height from the first frame: letters that swell into place change the wall over and over)
  const waveK = m.move === "wave" ? 1 : 0;
  const least = Math.min(...height);
  return { base: [...base], shown: out, open, x0: m.rows.x0, x1: m.rows.x1, wave: [waveK * least * 0.3, 1.05 + 0.25 * mixUnit(`wl|${m.look.seed}`), (c.t * 0.11 + mixUnit(`wp|${m.look.seed}`)) % 1] };
}

/** The inner edge `i` of `n` rows at x (0–1 across the block): shared with the type pass (GLSL mirror in scenes/type.ts). */
export function waveAt(w: PosterWarp, i: number, x: number): number {
  const n = w.base.length - 1;
  return i <= 0 || i >= n ? 0 : w.wave[0] * Math.sin(TAU * (w.wave[1] * x + w.wave[2] + i * 0.37));
}

