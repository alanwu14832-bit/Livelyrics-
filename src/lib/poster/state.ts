// 音樂祭看板: what every line of a song looks like. A poster is not one picture that moves: each line is a
// sheet of its own (which ground, where the words stand, what is printed beside them) and the song cuts
// from sheet to sheet. The table is made once per plan and lyric from the sections, the line's place in
// its section and its length; no clock, no randomness beyond the song's own `vary`. Pure.

import { sectionIndexForLine, lineSpan } from "../timeline";
import { hash32 } from "../type/rng";
import { hasDarkWord } from "../type/sensitive";
import type { DesignPlan, LyricLine, SectionKind } from "../types";
import { INK_SETS, type InkState, type Pair } from "./inks";
import type { Poster, PosterStyle } from "./spec";

/** How a line is set: rows that fill their field, one spaced row, tilted labels, upright columns, a cropped giant character. */
export type PosterLayout = "fill" | "strip" | "labels" | "columns" | "giant" | "none";

export interface PosterLook {
  style: PosterStyle;
  state: InkState;
  pair: Pair;
  layout: PosterLayout;
  /** where the words stand: -1 the left half (the picture on the right), 1 the right half, 0 the whole width */
  side: -1 | 0 | 1;
  /** 0–1: how much of the readable height the words take */
  tall: number;
  /** a row may be printed as a block of ink with the letters cut out */
  block: boolean;
  /** 0–1: how hard the rows answer the beat */
  beat: number;
  /** changes with every sheet: the arrangement inside the layout */
  seed: number;
  /** changes when the printed picture takes a new angle */
  turn: number;
  /** which plain shape stands behind the picture (0 = none) */
  shape: number;
  /** 0 a fine screen – 1 dots the size of a head: the picture alone on the wall */
  coarse: number;
}

export interface PosterTable {
  /** a section with nothing sung in it */
  sections: PosterLook[];
  /** by line index; null = an empty line */
  lines: (PosterLook | null)[];
  /** the section each line belongs to */
  sectionOf: (number | null)[];
}

const STATE_OF: Record<SectionKind, InkState> = { intro: "calm", verse: "calm", "pre-chorus": "rise", chorus: "loud", bridge: "rise", solo: "flip", breakdown: "calm", outro: "calm", interlude: "rise" };

/** Styles that change their ground from line to line in a chorus (the others keep one ground for most of it). */
const RESTLESS: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["billboard", "labels", "matrix", "showtime"]);
/** Styles with a printed picture that needs a side of the wall. */
export const PICTURE_STYLES: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["print", "labels", "collage", "monolith"]);

/** The line's length in ems, near enough to choose a layout (the type engine measures it properly). */
export function roughEms(text: string): number {
  let n = 0;
  for (const c of text) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)) n += 1;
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
}

/** Where a line stands in this style. `lean` is the side the picture is on now, `n` the line's ems. */
function place(style: PosterStyle, kind: SectionKind, ordinal: number, n: number, lean: -1 | 1, last: boolean): Place {
  const chorus = kind === "chorus";
  const pre = kind === "pre-chorus";
  // a half of the wall holds a short line; a long one needs the whole width
  const half = n <= 15;
  switch (style) {
    case "print":
      if (chorus) return ordinal % 3 === 2 && half ? { layout: "fill", side: lean, tall: 0.95 } : { layout: "fill", side: 0, tall: 1 };
      if (pre) return { layout: "fill", side: 0, tall: 0.62 };
      return half ? { layout: "fill", side: lean, tall: n <= 6 ? 0.7 : 0.88 } : { layout: "fill", side: 0, tall: 0.62 };
    case "billboard":
      if (chorus) return { layout: "fill", side: 0, tall: 1, block: true };
      if (pre) return { layout: "fill", side: 0, tall: 0.75, block: true };
      return ordinal % 2 === 0 && n <= 13 ? { layout: "strip", side: 0, tall: 0.4 } : { layout: "fill", side: 0, tall: 0.55 };
    case "labels":
      if (chorus) return ordinal % 3 === 2 && half ? { layout: "labels", side: lean, tall: 0.95 } : { layout: "labels", side: 0, tall: 1 };
      return half ? { layout: "labels", side: lean, tall: 0.86 } : { layout: "labels", side: 0, tall: 0.8 };
    case "collage":
      if (chorus) return ordinal % 3 === 2 && half ? { layout: "fill", side: lean, tall: 0.95 } : { layout: "fill", side: 0, tall: 1 };
      return half ? { layout: "fill", side: lean, tall: 0.82 } : { layout: "fill", side: 0, tall: 0.66 };
    case "matrix":
      return { layout: "fill", side: 0, tall: chorus ? 1 : pre ? 0.8 : 0.66 };
    case "showtime":
      return { layout: "fill", side: 0, tall: chorus ? 1 : pre ? 0.72 : 0.56 };
    case "wave":
      return { layout: "fill", side: 0, tall: chorus ? 1 : pre ? 0.86 : 0.7 };
    case "concrete":
      if (chorus && last) return { layout: "fill", side: 0, tall: 1 };
      if (chorus) return { layout: "columns", side: 0, tall: 1 };
      return { layout: "columns", side: lean, tall: 0.86 };
    case "monolith":
      if (chorus) return ordinal % 2 === 0 ? { layout: "fill", side: 0, tall: 1 } : { layout: "giant", side: lean, tall: 1 };
      return half ? { layout: "giant", side: lean, tall: 0.9 } : { layout: "strip", side: 0, tall: 0.5 };
  }
}

/** The whole song's sheets. */
export function posterTable(plan: Pick<DesignPlan, "sections">, lines: readonly LyricLine[], duration: number, poster: Poster): PosterTable {
  const inks = INK_SETS[poster.inks];
  const sections = plan.sections ?? [];
  const chorusAt = sections.map((s, i) => (s.kind === "chorus" ? i : -1)).filter((i) => i >= 0);
  const lastChorus = chorusAt.length > 1 ? chorusAt[chorusAt.length - 1] : -1;
  const base = (state: InkState, seed: number): PosterLook => ({ style: poster.style, state, pair: inks[state], layout: "none", side: 0, tall: 1, block: false, beat: 0, seed, turn: seed, shape: 0, coarse: 0 });
  const own = hash32(`poster|${poster.vary}|${poster.style}`);

  const sectionLooks = sections.map((s, i): PosterLook => {
    const state = STATE_OF[s.kind] ?? "calm";
    const alone = s.kind === "solo" || s.kind === "interlude" || s.kind === "breakdown";
    return { ...base(state, i * 7 + (own % 97)), coarse: alone ? 1 : s.kind === "chorus" ? 0.6 : 0.25, shape: alone ? 0 : (own + i) % 5, beat: state === "loud" || state === "flip" ? 0.7 : 0.2, turn: i * 3 };
  });

  const count = new Map<number, number>();
  const sectionOf: (number | null)[] = [];
  const out = lines.map((line, index): PosterLook | null => {
    const text = typeof line?.text === "string" ? line.text.trim() : "";
    const si = text ? sectionIndexForLine(plan as DesignPlan, lines as LyricLine[], index, duration) : null;
    sectionOf.push(si);
    if (!text) return null;
    const s = si != null ? sections[si] : undefined;
    const kind: SectionKind = s?.kind ?? "verse";
    const ordinal = count.get(si ?? -1) ?? 0;
    count.set(si ?? -1, ordinal + 1);
    const seed = hash32(`${own}|${text}|${ordinal}`) % 9973;
    // a line about death or blood is set quietly: small, on the calm ground, nothing jumps
    if (hasDarkWord(text)) return { ...base("calm", seed), layout: "strip", tall: 0.4, turn: (si ?? 0) * 3 };
    const last = si === lastChorus;
    const state = kind === "chorus" ? chorusState(poster.style, ordinal, last) : (STATE_OF[kind] ?? "calm");
    // the picture keeps its side for a few lines, then changes over
    const heat = inks.heat;
    const hold = heat > 0.65 ? 2 : 4;
    const lean: -1 | 1 = ((si ?? 0) + Math.floor(ordinal / hold) + own) % 2 === 0 ? -1 : 1;
    const p = place(poster.style, kind, ordinal, roughEms(text), lean, last);
    const energy = Math.min(1, Math.max(0, s?.energy ?? 0.5));
    const beat = kind === "chorus" ? 0.45 + 0.55 * energy : kind === "pre-chorus" ? 0.3 * energy : 0;
    return {
      ...base(state, seed),
      layout: p.layout,
      side: p.side,
      tall: p.tall,
      block: !!p.block,
      beat: beat * (0.6 + 0.4 * heat),
      turn: (si ?? 0) * 11 + (kind === "chorus" ? ordinal : Math.floor(ordinal / hold)),
      shape: p.side === 0 ? 0 : (own + (si ?? 0)) % 5,
    };
  });
  return { sections: sectionLooks, lines: out, sectionOf };
}

/**
 * 歌名字卡 on a poster: the title on the first section's ground — beside what is printed when it is
 * short enough for a half of the wall, else across it.
 */
export function titleLook(table: PosterTable, style: PosterStyle, title: string, pictured: boolean): PosterLook | null {
  const first = table.sections[0] ?? table.lines.find((l) => l != null) ?? null;
  if (!first) return null;
  const n = roughEms(title);
  const beside = pictured && n <= 12 && (style === "print" || style === "labels" || style === "collage" || style === "concrete");
  const layout: PosterLayout = style === "labels" ? "labels" : style === "concrete" && n <= 12 ? "columns" : "fill";
  return { ...first, layout, side: beside ? -1 : 0, tall: beside ? 0.94 : 0.86, beat: 0, block: false, shape: beside ? first.shape : 0, coarse: 0 };
}

/** After a line ends, its sheet stays this long (s) before the section's own picture takes the wall. */
const LINGER = 2.4;

/**
 * The sheet on the wall: the current line's; between lines the one just sung (its words gone) while the
 * next is near, else the section's own picture.
 */
export function posterLookAt(table: PosterTable, lines: readonly LyricLine[], duration: number, sectionIndex: number | null, lineIndex: number | null, t: number): { look: PosterLook | null; line: number | null } {
  if (lineIndex != null && table.lines[lineIndex]) return { look: table.lines[lineIndex], line: lineIndex };
  const own = sectionIndex != null ? (table.sections[sectionIndex] ?? null) : null;
  let before = -1;
  let after = -1;
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i]?.start;
    if (s == null || !table.lines[i]) continue;
    if (s <= t) before = i;
    else {
      after = i;
      break;
    }
  }
  if (before >= 0 && table.sectionOf[before] === sectionIndex) {
    const end = lineSpan(lines as LyricLine[], before, duration)?.[1] ?? t;
    const next = after >= 0 && table.sectionOf[after] === sectionIndex ? (lines[after].start as number) : Infinity;
    if (t - end < LINGER && (next - end < LINGER * 2 || t - end < 0.6)) return { look: table.lines[before], line: null };
  }
  return { look: own ?? table.sections[0] ?? null, line: null };
}
