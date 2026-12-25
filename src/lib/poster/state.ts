// 音樂祭看板: what every line of a song looks like. A poster is not one picture that moves: each line is a
// sheet of its own (which ground, where the words stand, what is printed beside them) and the song cuts
// from sheet to sheet. Two rules hold for all styles: words have the wall or a half of it, and a picture
// is at full strength beside them or not there at all — never a pale copy behind them. The table is made
// once per plan and lyric from the sections, the line's place in its section and its length; no clock, no
// randomness beyond the song's own `vary`. Pure.

import { isAhead, isAmong, lineSpan, sectionIndexForLine, type SectionRange } from "../timeline";
import { hash32 } from "../type/rng";
import { hasDarkWord } from "../type/sensitive";
import type { DesignPlan, LyricLine, SectionKind, TypeRecipeId } from "../types";
import { inksFor, printsOn, SECTION_INK, type InkSet, type InkState, type Pair } from "./inks";
import { BREATH, type Poster, type PosterStyle } from "./spec";

/**
 * How a line is set (type/poster-layouts.ts): rows as wide as their field, rows of one size, one phrase
 * large and the rest small, one spaced row, papers, street signs, lamps, upright columns, a cropped giant
 * character; `none` = nothing sung, the picture alone.
 */
export type PosterLayout = "fill" | "ragged" | "hero" | "strip" | "labels" | "boards" | "lamps" | "columns" | "giant" | "none";

export interface PosterLook {
  style: PosterStyle;
  state: InkState;
  /** a section's own picture: the state its place in the song asks for, where its dark ink is only seen on another one's ground (`state`) */
  mood?: InkState;
  pair: Pair;
  layout: PosterLayout;
  /** where the words stand: -1 the left half (the picture on the right), 1 the right half, 0 the whole width */
  side: -1 | 0 | 1;
  /** 0–1: how much of the readable height the words take; from 0.95 on the whole wall */
  tall: number;
  /** a row is cut out of a band of ink (滿版大字), or the lamps are lit around dark letters (點陣燈牌) */
  block: boolean;
  /** the lower third of the wall is a flat field of the sheet's second colour */
  field: boolean;
  /** 0–1: how hard the rows answer the beat */
  beat: number;
  /** changes with every sheet: the arrangement inside the layout */
  seed: number;
  /** changes when the printed picture takes a new angle */
  turn: number;
  /** which plain shape stands behind the picture (0 = none) */
  shape: number;
}

export interface PosterTable {
  /** a section with nothing sung in it */
  sections: PosterLook[];
  /** by line index; null = an empty line */
  lines: (PosterLook | null)[];
  /** the section each line belongs to */
  sectionOf: (number | null)[];
  /** the sections' times (s) */
  spans: [start: number, end: number][];
  /** by section: its words are not shown (不顯示) */
  silent: boolean[];
  /** by line: what the line itself says of being shown (null = as its section) */
  shown: (boolean | null)[];
}

/** Styles that change their ground from line to line in a chorus (the others keep one ground for most of it). */
const RESTLESS: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["billboard", "labels", "matrix", "showtime"]);
/** Styles whose words share the wall with a printed picture. */
export const PICTURE_STYLES: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["print", "labels", "collage", "concrete"]);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** The line's length in ems, near enough to choose a layout (the type engine measures it properly). */
export function roughEms(text: string): number {
  let n = 0;
  for (const c of text) {
    if (CJK.test(c)) n += 1;
    else if (/[\p{L}\p{N}]/u.test(c)) n += 0.48;
    else if (/\s/.test(c)) n += 0.2;
  }
  return n;
}

/** The ground of a chorus line: the loud one, its other side on every second line (restless) or now and then. */
function chorusState(style: PosterStyle, ordinal: number, last: boolean): InkState {
  if (RESTLESS.has(style) || last) return ordinal % 2 === 1 ? "flip" : "loud";
  return ordinal % 4 === 3 ? "flip" : "loud";
}

interface Place {
  layout: PosterLayout;
  side: -1 | 0 | 1;
  tall: number;
  block?: boolean;
  field?: boolean;
}

interface Line {
  kind: SectionKind;
  /** its place in its section */
  ordinal: number;
  /** its length in ems */
  n: number;
  /** the side the words are on now */
  lean: -1 | 1;
  /** the side they begin the section on */
  home: -1 | 1;
  /** in the song's last chorus */
  last: boolean;
  /** something can be printed beside the words */
  pictured: boolean;
  /** written in characters */
  han: boolean;
}

/** Where a line stands in this style. */
function place(style: PosterStyle, l: Line): Place {
  const chorus = l.kind === "chorus";
  const pre = l.kind === "pre-chorus";
  // a chorus goes round three sheets: rows across the wall, one phrase large, words beside the picture
  const turn = l.ordinal % 3;
  // a half of the wall holds a short line; a long one needs the whole width
  const half = l.pictured && l.n <= 15;
  // …and a few characters leave a third of a whole one empty: the picture takes it
  const few = l.pictured && l.n < 6;
  const loud = (layout: PosterLayout, more: Partial<Place> = {}): Place => ({ layout, side: 0, tall: 1, ...more });
  // a quiet sheet hangs from the top edge, a flat colour under it
  const quiet = (layout: PosterLayout): Place => ({ layout, side: 0, tall: 0.8, field: true });
  const beside = (layout: PosterLayout, tall = 0.8): Place => ({ layout, side: l.lean, tall });
  // a chorus of short lines puts the picture on one side of the wall, then on the other: no two sheets in a row are the same
  const first = (layout: PosterLayout): Place => ({ layout, side: l.home, tall: 0.95 });
  const again = (layout: PosterLayout): Place => ({ layout, side: few ? (l.home < 0 ? 1 : -1) : l.lean, tall: 0.95 });
  switch (style) {
    case "print":
      if (chorus) return turn === 0 ? (few ? first("fill") : loud("fill")) : turn === 2 && half ? again("fill") : loud("hero");
      if (pre) return quiet("fill");
      return half ? beside(l.n <= 9 ? "fill" : "ragged") : quiet(turn === 2 ? "hero" : "ragged");
    case "billboard":
      if (chorus) return l.ordinal % 2 === 0 ? loud("fill", { block: true }) : loud("hero");
      if (pre) return quiet("fill");
      return quiet(turn === 2 ? "hero" : "ragged");
    case "labels":
      if (chorus) return turn === 0 && few ? first("labels") : turn === 2 && half ? again("labels") : loud("labels");
      return half ? beside("labels") : quiet("labels");
    case "collage":
      if (chorus) return turn === 0 ? (few ? first("fill") : loud("fill")) : turn === 1 && half ? again("fill") : loud("hero");
      return half ? beside("fill") : quiet(pre ? "fill" : "ragged");
    case "matrix":
      return chorus ? loud("lamps", { block: l.ordinal % 2 === 1 }) : { layout: "lamps", side: 0, tall: 0.8 };
    case "showtime":
      return { layout: "boards", side: 0, tall: chorus ? 1 : 0.8 };
    case "wave":
      return chorus ? loud("fill") : pre ? { layout: "fill", side: 0, tall: 0.9 } : quiet("fill");
    case "concrete":
      // (columns are for characters: an English line keeps its phrases on rows across the wall)
      if (!l.han) return chorus ? loud("ragged") : quiet("ragged");
      if (chorus) return l.last ? loud("fill") : loud("columns");
      return half ? beside("columns", 0.9) : { layout: "columns", side: 0, tall: 0.9 };
    case "monolith":
      if (l.n > 16 || !l.han) return chorus ? loud("hero") : quiet("hero");
      // the character changes sides with every line of a chorus
      return { layout: "giant", side: chorus && l.ordinal % 2 === 1 ? (l.lean < 0 ? 1 : -1) : l.lean, tall: chorus ? 1 : 0.9 };
  }
}

/** A 構圖 picked by hand in the 排版 editor (the catalogue of 電影感), as a sheet sets it. */
const EDITED: Partial<Record<TypeRecipeId, PosterLayout>> = {
  whisper: "ragged",
  "vertical-column": "columns",
  "brush-write": "columns",
  cross: "columns",
  "giant-word": "giant",
  bleed: "giant",
  window: "giant",
  scatter: "labels",
  poster: "fill",
  "grid-poem": "fill",
  echo: "fill",
  split: "hero",
  "title-card": "boards",
};

/** The sheet with the layout the operator picked for its line: what it stands on follows, so ground and words still agree. */
function asEdited(look: PosterLook, recipe: TypeRecipeId): PosterLook {
  let layout = EDITED[recipe];
  // (a lamp board has one size of letter: smaller ones are too few lamps to read)
  if (layout && look.style === "matrix" && layout !== "giant") layout = "lamps";
  if (!layout || layout === look.layout) return look;
  const quiet = look.tall < 0.95;
  const plain = { ...look, layout, block: false };
  if (layout === "giant") return { ...plain, side: look.side || (look.seed % 2 ? 1 : -1), tall: Math.max(0.9, look.tall), field: false, shape: 0 };
  if (layout === "boards") return { ...plain, side: 0, tall: quiet ? 0.8 : 1, field: false, shape: 0 };
  // (the towering character had a side of the wall; the words take it back)
  const side = look.layout === "giant" ? 0 : look.side;
  return { ...plain, side, tall: quiet ? 0.8 : look.tall, field: quiet && side === 0 && (layout === "fill" || layout === "ragged" || layout === "hero"), shape: side === 0 ? 0 : look.shape };
}

/** Behind a picture beside words: a disc, a half of the wall, a diagonal, or nothing where the ground itself shows all of it. */
function shapeFor(pair: Pair, k: number): number {
  return printsOn(pair) ? [0, 3, 2, 0, 1][k % 5] : [3, 2, 1][k % 3];
}

/** Nothing sung: which sheet the picture gets — one its dark ink can be seen on. */
function aloneState(inks: InkSet, style: PosterStyle, state: InkState): InkState {
  if (style === "matrix" || printsOn(inks[state])) return state;
  const order: Record<InkState, InkState[]> = { calm: ["rise", "loud", "flip"], rise: ["flip", "loud", "calm"], loud: ["flip", "rise", "calm"], flip: ["loud", "rise", "calm"] };
  return order[state].find((s) => printsOn(inks[s])) ?? state;
}

/**
 * The whole song's sheets. `pictured`: the song has something to print (its model, a library one, its AI
 * 背景圖); a section with a photograph of the band has one whatever the poster says. `edited`: the 構圖 the
 * operator picked for a line in the 排版 editor.
 */
export function posterTable(plan: Pick<DesignPlan, "sections"> & Partial<Pick<DesignPlan, "lines">>, lines: readonly LyricLine[], duration: number, poster: Poster, pictured = poster.subject !== "none", edited: (index: number) => TypeRecipeId | null = () => null): PosterTable {
  const inks = inksFor(poster.style, poster.inks);
  const sections = plan.sections ?? [];
  const chorusAt = sections.map((s, i) => (s.kind === "chorus" ? i : -1)).filter((i) => i >= 0);
  const lastChorus = chorusAt.length > 1 ? chorusAt[chorusAt.length - 1] : -1;
  const base = (state: InkState, seed: number): PosterLook => ({ style: poster.style, state, pair: inks[state], layout: "none", side: 0, tall: 1, block: false, field: false, beat: 0, seed, turn: seed, shape: 0 });
  const own = hash32(`poster|${poster.vary}|${poster.style}`);

  const sectionLooks = sections.map((s, i): PosterLook => {
    const mood = SECTION_INK[s.kind] ?? "calm";
    const state = aloneState(inks, poster.style, mood);
    // (a second colour stands behind the picture on every other sheet; where the ground hides its shadows, on all)
    return { ...base(state, i * 7 + (own % 97)), mood, shape: printsOn(inks[state]) && (own + i) % 2 === 0 ? 0 : 1 + ((own + i) % 3), beat: state === "loud" || state === "flip" ? 0.7 : 0.2, turn: i * 3 };
  });

  /** the sheet of a line in section `si`, as the `ordinal`th line of it; `bare`: without the operator's pick */
  const sheetOf = (index: number, si: number | null, ordinal: number, bare = false): PosterLook | null => {
    const made = designed(index, si, ordinal);
    const pick = bare || !made ? null : edited(index);
    return pick ? asEdited(made!, pick) : made;
  };
  const designed = (index: number, si: number | null, ordinal: number): PosterLook | null => {
    const text = sungText(lines[index]);
    if (!text) return null;
    const s = si != null ? sections[si] : undefined;
    const kind: SectionKind = s?.kind ?? "verse";
    const seed = hash32(`${own}|${text}|${ordinal}`) % 9973;
    // a line about death or blood is set quietly: small, on the calm ground, nothing jumps
    if (hasDarkWord(text)) return { ...base("calm", seed), layout: "strip", tall: 0.4, turn: (si ?? 0) * 3 };
    const last = si === lastChorus;
    const state = kind === "chorus" ? chorusState(poster.style, ordinal, last) : (SECTION_INK[kind] ?? "calm");
    // the picture keeps its side for a few lines, then changes over
    const heat = inks.heat;
    const hold = heat > 0.65 ? 2 : 4;
    const lean: -1 | 1 = ((si ?? 0) + Math.floor(ordinal / hold) + own) % 2 === 0 ? -1 : 1;
    const home: -1 | 1 = ((si ?? 0) + own) % 2 === 0 ? -1 : 1;
    const photo = !!s?.media?.assetId;
    const n = roughEms(text);
    let p = place(poster.style, { kind, ordinal, n, lean, home, last, pictured: pictured || photo, han: CJK.test(text) });
    // a photograph the operator gave this section stands beside its words in every style (but on every third sheet of a chorus)
    if (photo && n <= 15 && p.side === 0 && !(kind === "chorus" && ordinal % 3 === 0)) p = { layout: p.layout === "lamps" || p.layout === "labels" || p.layout === "columns" ? p.layout : "fill", side: lean, tall: kind === "chorus" ? 0.95 : 0.8 };
    const energy = Math.min(1, Math.max(0, s?.energy ?? 0.5));
    const beat = kind === "chorus" ? 0.45 + 0.55 * energy : kind === "pre-chorus" ? 0.3 * energy : 0;
    return {
      ...base(state, seed),
      layout: p.layout,
      side: p.side,
      tall: p.tall,
      block: !!p.block,
      field: !!p.field,
      beat: beat * (0.6 + 0.4 * heat),
      turn: (si ?? 0) * 11 + (kind === "chorus" ? ordinal : Math.floor(ordinal / hold)),
      shape: p.side === 0 || p.layout === "giant" ? 0 : shapeFor(inks[state], own + (si ?? 0)),
    };
  };

  const count = new Map<number, number>();
  const sectionOf: (number | null)[] = [];
  const ordinals: number[] = [];
  const out = lines.map((line, index): PosterLook | null => {
    ordinals.push(0);
    const si = sungText(line) ? sectionIndexForLine(plan as DesignPlan, lines as LyricLine[], index, duration) : null;
    sectionOf.push(si);
    if (!sungText(line)) return null;
    const ordinal = count.get(si ?? -1) ?? 0;
    count.set(si ?? -1, ordinal + 1);
    ordinals[index] = ordinal;
    return sheetOf(index, si, ordinal);
  });
  const says = new Map((plan.lines ?? []).map((l) => [l?.lineId, l?.styleOverride]));
  const table: PosterTable = {
    sections: sectionLooks,
    lines: out,
    sectionOf,
    spans: sections.map((s) => [s.start, s.end]),
    silent: sections.map((s) => s.lyricStyle === "hidden"),
    shown: lines.map((l) => (says.get(l?.id) ? says.get(l.id) !== "hidden" : null)),
  };
  making.set(table, { sheetOf, ordinals, held: new Map() });
  return table;
}

/** The words of a line, "" when it has none to set (♪, ……, a lone emoji): the wall then belongs to the section's picture. */
function sungText(line: LyricLine | null | undefined): string {
  const text = typeof line?.text === "string" ? line.text.trim() : "";
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

interface Making {
  sheetOf(index: number, si: number | null, ordinal: number, bare?: boolean): PosterLook | null;
  ordinals: number[];
  held: Map<string, PosterLook | null>;
}
const making = new WeakMap<PosterTable, Making>();

/** Where a line is asked for: the section on stage, whether the operator holds it (保持段落); `bare` = as designed, without the operator's own pick. */
export interface LineStage {
  section: number | null;
  held?: boolean;
  bare?: boolean;
  /** the only sections whose lines are part of what is played (循環段落, a section somebody went to): the others have no sheets */
  among?: SectionRange | null;
}

/**
 * The sheet of a line on stage: its own section's — or, for lyrics without times and while the operator
 * holds a section, the sheet it gets in the section that is on. Its words and its ground both ask here,
 * so they always agree.
 */
export function lineLook(table: PosterTable, index: number, stage: LineStage = { section: null }): PosterLook | null {
  const own = table.lines[index] ?? null;
  const at = table.sectionOf[index] ?? null;
  const m = making.get(table);
  if (!own || !m) return own;
  const elsewhere = stage.section != null && at !== stage.section && (at == null || !!stage.held);
  if (!elsewhere && !stage.bare) return own;
  const key = `${index}|${elsewhere ? stage.section : ""}|${stage.bare ? 1 : 0}`;
  let look = m.held.get(key);
  // (without times the line's place in the song stands for its place in the section)
  if (look === undefined) m.held.set(key, (look = elsewhere ? m.sheetOf(index, stage.section, index, stage.bare) : m.sheetOf(index, at, m.ordinals[index], true)));
  return look;
}

/**
 * 歌名字卡 on a poster: the title on the first section's ground — beside what is printed when it is
 * short enough for a half of the wall, else across it.
 */
export function titleLook(table: PosterTable, style: PosterStyle, title: string, pictured: boolean): PosterLook | null {
  const first = table.sections[0] ?? table.lines.find((l) => l != null) ?? null;
  if (!first) return null;
  const n = roughEms(title);
  const beside = pictured && n <= 12 && PICTURE_STYLES.has(style);
  const layout: PosterLayout = style === "labels" ? "labels" : style === "matrix" ? "lamps" : style === "showtime" ? "boards" : style === "concrete" && n <= 12 && CJK.test(title) ? "columns" : "fill";
  return { ...first, layout, side: beside ? -1 : 0, tall: beside ? 0.94 : 0.86, beat: 0, block: false, field: false, shape: beside ? shapeFor(first.pair, first.seed) : 0 };
}

/** After a line is sung its sheet stays this long (s), its words on it, before the section's own picture takes the wall… */
const LINGER = 2.4;
/** …and this long where nothing else is sung for a while. */
const SHORT = 0.6;

/** Whether a line's words are seen: 「不顯示」 is its section's to say (the held one's while the operator holds one), or the line's own. */
export function lineShown(table: PosterTable, index: number, stage: LineStage = { section: null }): boolean {
  const si = stage.held && stage.section != null ? stage.section : (table.sectionOf[index] ?? null);
  return table.shown[index] ?? !(si != null && table.silent[si]);
}

/** Whether a line has a sheet on the song's own clock, where only the sections `among` are played (null = all). */
export const hasSheet = (table: PosterTable, lines: readonly LyricLine[], index: number, among?: SectionRange | null): boolean => lines[index]?.start != null && !!table.lines[index] && isAmong(table.sectionOf[index], among);

/**
 * When the sheet of a timed line leaves the wall (song time): with the next line's start or its section's end where
 * that is near, else a while after it is sung. A section the operator holds does not end.
 */
export function sheetEnd(table: PosterTable, lines: readonly LyricLine[], duration: number, index: number, held = false, among: SectionRange | null = null): number | null {
  let after = index + 1;
  while (after < lines.length && !hasSheet(table, lines, after)) after++;
  const next = lines[after]?.start ?? Infinity;
  const off = goneBy(table, lines, duration, index, held, next);
  if (off == null || off < next || !isAhead(table.sectionOf[after], among)) return off;
  // (the line it was to make way for does not come, a loop goes round before it: the sheet stays until then, also one
  // that was sung over from the section before. All that was planned before that moment stays as it was, for pressing
  // 循環段落 must not change what is on the wall)
  return Math.max(off, held ? Infinity : (table.spans[among?.[1] ?? -1]?.[1] ?? Infinity));
}

/** …where the next sheet comes at `next`. */
function goneBy(table: PosterTable, lines: readonly LyricLine[], duration: number, index: number, held: boolean, next: number): number | null {
  const span = table.lines[index] ? lineSpan(lines as LyricLine[], index, duration) : null;
  if (!span) return null;
  const end = span[1];
  if (next <= end) return next;
  const closes = held ? Infinity : (table.spans[table.sectionOf[index] ?? -1]?.[1] ?? Infinity);
  // (a sheet came with a change of the whole wall: only another line's sheet takes it off again within a breath, not
  // the picture, nor a section that ends)
  const least = span[0] + BREATH;
  // (sung on into the next section, or begun so shortly before it that its sheet stays past the start: that one's picture
  // is due, unless a line is about to come, or the section after it: a picture that has the wall for less than a breath
  // is a flicker)
  if (closes <= Math.max(end, least)) {
    const off = Math.max(end, least);
    const over = Math.min(next, table.spans.find((s) => s && off >= s[0] && off < s[1])?.[1] ?? Infinity);
    return over - off < BREATH ? over : off;
  }
  const change = Math.min(next, Math.max(closes, least));
  const until = Math.max(least, end + (change - end < LINGER * 2 ? LINGER : SHORT));
  return change - until < BREATH ? change : until;
}

/** The last timed line that has begun at `t` (-1 = none), and the one after it. */
function around(table: PosterTable, lines: readonly LyricLine[], t: number, among?: SectionRange | null): [before: number, after: number] {
  let before = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!hasSheet(table, lines, i, among)) continue;
    if ((lines[i].start as number) > t) return [before, i];
    before = i;
  }
  return [before, -1];
}

/** The line that was just sung and is still on the wall: a sheet goes as a whole, its words with it (null = none, or one is being sung). */
function lingeringLine(table: PosterTable, lines: readonly LyricLine[], duration: number, stage: LineStage, t: number): number | null {
  const [i] = around(table, lines, t, stage.among);
  if (i < 0 || !lineShown(table, i, stage)) return null;
  const own = table.sectionOf[i] ?? null;
  const end = lineSpan(lines as LyricLine[], i, duration)?.[1] ?? Infinity;
  // (another section's line stays on in this one when it was sung into it, or just before it, or while this one is held)
  if (own !== stage.section && !stage.held && t < (table.spans[own ?? -1]?.[1] ?? Infinity)) return null;
  return t >= end && t < (sheetEnd(table, lines, duration, i, stage.held, stage.among) ?? end) ? i : null;
}

/**
 * The line whose sheet is on the wall at `t` on the song's own clock: the one being sung (`sung`), or the one that
 * just was. A ♪ or an empty line has no sheet of its own, so the words before it may still be up.
 */
export function sheetLine(table: PosterTable, lines: readonly LyricLine[], duration: number, stage: LineStage, sung: number | null, t: number): number | null {
  if (sung != null && table.lines[sung]) return sung;
  return lingeringLine(table, lines, duration, stage, t);
}

export interface LookAt {
  /** the operator holds this section (保持段落) */
  held?: boolean;
  /** the words are switched off: the picture has the wall all through */
  muted?: boolean;
  /** the song is running and brings its lines by itself; false while it stands still and while lines are cued by hand */
  running?: boolean;
  /** the wall follows the song's own clock, running or paused (default: as `running`): what stands on it is what would be there at this moment */
  timed?: boolean;
  /** when the song's title card is up (歌名字卡; song time, s): the picture has the wall before it and after it */
  card?: readonly [number, number] | null;
  /** the only sections whose lines are part of what is played (LineStage) */
  among?: SectionRange | null;
}

/**
 * The sheet on the wall: that of the line whose words are up (`sheetLine`), else the section's own picture; a
 * section that opens with a line this near opens on its sheet. A line whose words are not there (cued away by
 * hand, 不顯示) leaves the picture up: half a sheet without its words is nothing to look at.
 */
export function posterLookAt(
  table: PosterTable,
  lines: readonly LyricLine[],
  duration: number,
  sectionIndex: number | null,
  lineIndex: number | null,
  t: number,
  { held = false, muted = false, running = true, timed = running, card = null, among = null }: LookAt = {},
): { look: PosterLook | null; line: number | null; alone?: AloneSpan } {
  const now = lineIndex != null ? lineLook(table, lineIndex, { section: sectionIndex, held }) : null;
  if (now) return { look: now, line: lineIndex };
  const own = (sectionIndex != null ? table.sections[sectionIndex] : null) ?? table.sections[0] ?? null;
  if (!timed) return { look: own, line: null };
  const span = sectionIndex != null ? table.spans[sectionIndex] : undefined;
  // (held, the picture stays past the section's end; what it goes through until then is what it would have been:
  // the plates are counted from `closes`, and pressing 保持段落 must not turn the print over. Held while the song is
  // still on its way there, it has the time from the song's start to the section's own)
  const ahead = held && !!span && t < span[0];
  const opens = ahead ? 0 : (span?.[0] ?? -Infinity);
  const closes = ahead ? span[0] : (span?.[1] ?? Infinity);
  const until = held && !ahead ? Infinity : closes;
  if (muted) return { look: own, line: null, alone: { opens, from: opens, to: until, closes } };
  const stage = { section: sectionIndex, held };
  const [before, after] = around(table, lines, t, among);
  // (a song that stands still there has no words to come: the empty sheet would stand as long as the pause)
  // (…its own first line, or one that begins inside it although it belongs to the next: a word before the bar line)
  const mine = after >= 0 && (table.sectionOf[after] === sectionIndex || (lines[after].start as number) < closes);
  if (running && mine && (before < 0 || table.sectionOf[before] !== sectionIndex) && lineShown(table, after, stage)) {
    if (t >= opens && (lines[after].start as number) - opens < BREATH) return { look: table.lines[after], line: null };
  }
  // the picture has the wall from the section's start, or from the going of the last sheet that was up, to the coming
  // of the next one, or the section's end (a line that is not shown takes nothing from it)
  let from = opens;
  let up = before;
  while (up >= 0 && (!hasSheet(table, lines, up, among) || !lineShown(table, up, stage))) up--;
  if (up >= 0) from = Math.max(from, Math.min(t, sheetEnd(table, lines, duration, up, held, among) ?? -Infinity));
  let to = until;
  if (card && t < card[0]) to = Math.min(to, card[0]);
  else if (card && t >= card[1]) from = Math.max(from, card[1]);
  // (the next one as the song is written, whether it comes or a loop goes round before it: what the picture goes
  // through is counted by it, and pressing 循環段落 must not turn the print over either)
  for (let i = 0; i < lines.length; i++) {
    if (!hasSheet(table, lines, i) || !lineShown(table, i, stage)) continue;
    if ((lines[i].start as number) <= t && !isAhead(table.sectionOf[i], among)) continue;
    to = Math.min(to, lines[i].start as number);
    break;
  }
  return { look: own, line: null, alone: { opens, from, to, closes } };
}

/**
 * The stretch of the song in which a section's own picture has the wall (song time, s): when the section begins and
 * ends as it is planned, and from when to when nothing else is up (`to`: Infinity while the operator holds the
 * section). What it goes through in that time: plates.ts.
 */
export interface AloneSpan {
  opens: number;
  from: number;
  to: number;
  closes: number;
}
