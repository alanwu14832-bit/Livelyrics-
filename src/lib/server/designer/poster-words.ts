// 音樂祭看板 (round 43): what the operator's words, and a show's arc, ask of a poster when no Claude reads them.
// A poster is one style, one set of inks and one thing for the whole song, so 「副歌更熱血」 and 「主歌用直排」 move
// the whole song's. What the words say nothing about stays the operator's pick. Deterministic.

import { INK_SET_IDS, INK_SETS, type InkSetId } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { libraryModel } from "@/lib/stage/sculpture/library";
import { hexToHsl, hueDistance } from "./color";
import { parseInstruction } from "./instruction";
import { asksForThing, isGrave, rankStyles, SOBER, type PosterInput } from "./poster-choice";
import { sculptureWish } from "./sculpture-choice";

/** Said (and looked for by the design overview) when an instruction was understood and the wall is what it was. */
export const CINEMA_ONLY = "這個指示只改了電影感；牆上的看板沒有變，風格與墨色可以在「畫面風格」直接換。";

// ---------------------------------------------------------------------------
// names
// ---------------------------------------------------------------------------

/** What people call them besides the labels on the panel. */
const STYLE_WORDS: Record<PosterStyle, readonly string[]> = { print: ["網點"], billboard: ["滿版"], labels: ["標籤", "貼紙"], collage: ["撕紙", "拼貼"], matrix: ["點陣", "燈牌"], showtime: ["秀場"], wave: ["波浪"], concrete: ["直排", "直書"], monolith: ["頂天"] };
const INK_WORDS: Partial<Record<InkSetId, readonly string[]>> = { acid: ["螢光"], blush: ["酒紅", "粉紅", "粉色"], violet: ["檸檬"], taxi: ["計程車"], show: ["桃金"], peach: ["蜜桃"] };

type Name = { word: string; label: boolean; style?: PosterStyle; inks?: InkSetId };
/** Longest first: 「水泥直排」 is a style, 「水泥」 an ink set; 「夜行燈牌」 are inks, 「燈牌」 a style. */
const NAMES: readonly Name[] = [
  ...POSTER_STYLES.flatMap((style): Name[] => [{ word: POSTER_STYLE_INFO[style].label, label: true, style }, ...STYLE_WORDS[style].map((word) => ({ word, label: false, style }))]),
  ...INK_SET_IDS.flatMap((inks): Name[] => [{ word: INK_SETS[inks].label, label: true, inks }, ...(INK_WORDS[inks] ?? []).map((word) => ({ word, label: false, inks }))]),
].sort((a, b) => b.word.length - a.word.length);

/** 「不要黑白」「先別換成拼貼」: the words before a name that turn it down. */
const TURNED_DOWN = /(?:不要|不用|不想|不是|別|拿掉|取消|去掉|關掉)[^，,。；;！!？?\n]{0,6}$/;

/** The styles and ink sets the words name, in the order they are said, and the words without the names on the panel. */
function readNames(words: string): { named: Name[]; rest: string } {
  const hits: Array<Name & { at: number }> = [];
  let left = words;
  let rest = words;
  for (const n of NAMES)
    for (let at = left.indexOf(n.word); at >= 0; at = left.indexOf(n.word)) {
      const gap = "　".repeat(n.word.length);
      if (!TURNED_DOWN.test(words.slice(0, at))) hits.push({ ...n, at });
      left = left.slice(0, at) + gap + left.slice(at + n.word.length);
      if (n.label) rest = rest.slice(0, at) + gap + rest.slice(at + n.word.length);
    }
  return { named: hits.sort((a, b) => a.at - b.at), rest };
}

/** The words with the names on the panel taken out: 「網點海報」 asks for a poster, not for the design's 海報 typeface. */
export const withoutNames = (words: string): string => readNames(words).rest;

/** The words ask for a 音樂祭看板, by name or by one of its styles' (so a song without one gets it). */
export function namesPoster(words: string): boolean {
  const at = words.search(/(?<!廣告|電子)看板/);
  return (at >= 0 && !TURNED_DOWN.test(words.slice(0, at))) || readNames(words).named.some((n) => n.label && n.style);
}

// ---------------------------------------------------------------------------
// heat and colour
// ---------------------------------------------------------------------------

const heatOf = (id: InkSetId) => INK_SETS[id].heat;
const loudOf = (id: InkSetId) => hexToHsl(INK_SETS[id].loud.ground);
const isGrey = (id: InkSetId) => loudOf(id).s < 0.15;
/** How far apart two ink sets are in colour, by their choruses (degrees; a grey one is a quarter turn from any colour). */
const apart = (a: InkSetId, b: InkSetId) => (a === b ? 0 : isGrey(a) || isGrey(b) ? 90 : hueDistance(loudOf(a).h, loudOf(b).h));
const nearest = <T>(list: readonly T[], cost: (x: T) => number): T | undefined => list.reduce<T | undefined>((best, x) => (best === undefined || cost(x) < cost(best) ? x : best), undefined);

/** The sets words and arcs may land on: 秀場 and 夜行 belong to one style each, and grief wears the sober ones. */
function inkPool(poster: Poster, song: PosterInput): InkSetId[] {
  const grave = isGrave(song);
  return INK_SET_IDS.filter((id) => (id !== "show" || poster.style === "showtime") && (id !== "night" || poster.style === "matrix") && (!grave || SOBER.includes(id)));
}

/** A step hotter or calmer, as near in colour as one gets; the present set when it is the last on that side. */
function inksStep(poster: Poster, song: PosterInput, up: boolean): InkSetId {
  const from = heatOf(poster.inks);
  const aim = up ? from + 0.3 : from - 0.25;
  const side = inkPool(poster, song).filter((id) => (up ? heatOf(id) - from : from - heatOf(id)) > 0.09);
  return nearest(side, (id) => Math.abs(heatOf(id) - aim) / 0.25 + apart(poster.inks, id) / 120) ?? poster.inks;
}

/** The set whose chorus is nearest to a hue. */
const inksOfHue = (poster: Poster, song: PosterInput, hue: number): InkSetId => nearest(inkPool(poster, song).filter((id) => !isGrey(id)), (id) => hueDistance(loudOf(id).h, hue)) ?? poster.inks;

/** How close an arc's heat has to be met: within it the present set stays, so applying an arc twice changes nothing more. */
const ARC_REACH = 0.13;

/**
 * A song's place in a show's arc: its inks as hot as the arc's energy (0–1) asks, as near in colour to the present
 * ones as that allows. The style, what is printed and the arrangement stay the operator's.
 */
export function posterForArc(poster: Poster, energy: number, song: PosterInput): Poster {
  const aim = 0.2 + 0.75 * Math.min(1, Math.max(0, energy));
  const off = (id: InkSetId) => Math.abs(heatOf(id) - aim);
  if (off(poster.inks) <= ARC_REACH) return poster;
  const pool = inkPool(poster, song);
  const near = pool.filter((id) => off(id) <= ARC_REACH);
  const inks = near.length ? nearest(near, (id) => apart(poster.inks, id)) : nearest(pool, (id) => off(id) * 1000 + apart(poster.inks, id));
  return { ...poster, inks: inks ?? poster.inks };
}

// ---------------------------------------------------------------------------
// styles from quiet to loud
// ---------------------------------------------------------------------------

const LOUDNESS: Record<PosterStyle, number> = { concrete: 0, wave: 1, print: 2, monolith: 2, collage: 3, matrix: 3, labels: 4, showtime: 4, billboard: 5 };

/** A quiet style gives way to the song's next louder one; one that is not quiet stays (its inks get hotter). */
function louder(poster: Poster, song: PosterInput): PosterStyle {
  if (LOUDNESS[poster.style] > 1) return poster.style;
  return rankStyles(song).find((s) => LOUDNESS[s] > 1) ?? "collage";
}

/** The song's quiet style, or upright columns (waves for a lyric without Chinese). 「留白」 is the columns' own. */
function calmer(poster: Poster, song: PosterInput, empty: boolean): PosterStyle {
  const han = (song.lyrics?.lines ?? []).some((l) => /\p{Script=Han}/u.test(l?.text ?? ""));
  const quiet = (empty && han ? undefined : rankStyles(song).find((s) => LOUDNESS[s] <= 1)) ?? (han ? "concrete" : "wave");
  return LOUDNESS[quiet] < LOUDNESS[poster.style] ? quiet : poster.style;
}

// ---------------------------------------------------------------------------
// the words
// ---------------------------------------------------------------------------

/** 「更大聲」 and 「留白」 say something about a poster and nothing about the design's scenes (instruction.ts). */
const LOUD_WORDS = /大聲|吵一點|更吵/;
const EMPTY_WORDS = /(?<!不要|別|太多)留白(?!太多|少)/;

/** The poster as the words ask for it. Nothing understood, or already so: the same picks. */
export function posterByWords(poster: Poster, words: string, song: PosterInput): Poster {
  const next = { ...poster };
  const { named, rest } = readNames(words);
  const intents = parseInstruction(rest);
  const style = named.findLast((n) => n.style)?.style;
  if (style) next.style = style;

  // the chorus is what a song's inks are known by: what is said of it, or of the whole song, counts first
  const main = (i: (typeof intents)[number]) => !i.targets || i.targets.includes("chorus");
  const push = intents.reduce((sum, i) => sum + Math.sign(i.energy) * (main(i) ? 1 : 0.5), 0) + (LOUD_WORDS.test(words) ? 1 : 0) - (EMPTY_WORDS.test(words) ? 1 : 0);
  if (!style && push) next.style = push > 0 ? louder(poster, song) : calmer(poster, song, EMPTY_WORDS.test(words));

  const inks = named.findLast((n) => n.inks)?.inks;
  const coloured = intents.filter((i) => i.mono || i.hue != null);
  const colour = coloured.findLast(main) ?? coloured[coloured.length - 1];
  if (inks) next.inks = inks;
  else if (colour) next.inks = colour.mono ? "mono" : inksOfHue(next, song, colour.hue!);
  else if (push) next.inks = inksStep({ ...next, inks: poster.inks }, song, push > 0);

  const wish = sculptureWish(words);
  if (wish.kind === "none") next.subject = "none";
  else if (wish.id && asksForThing(words)) next.subject = wish.id;
  return next;
}

/** What changed, for the log (繁中). */
export function posterDifference(from: Poster, to: Poster): string[] {
  return [
    ...(from.style === to.style ? [] : [`看板換成「${POSTER_STYLE_INFO[to.style].label}」`]),
    ...(from.inks === to.inks ? [] : [`看板的墨色換成「${INK_SETS[to.inks].label}」`]),
    ...(from.subject === to.subject ? [] : [to.subject === "none" ? "看板不印主角" : `看板的主角換成「${libraryModel(to.subject)?.name ?? "這首歌自己的模型"}」`]),
  ];
}
