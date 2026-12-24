// 音樂祭看板: the prints a wall goes through while nobody sings (round 45). One picture that stands for half a
// minute is a still, and a new one every bar is a slideshow: what separates them is the phrase. So the wall
// counts as the music does. The bars are the whole song's (audio/bars.ts), eight of them are a phrase, and a
// phrase has a shape: a loud one takes its first half in twos and its second in ones, one that leads somewhere
// halves its steps, a quiet one turns once. It begins at home (the wide view, the sheet's own inks) and its last
// plate is the turn. Pure: the live stage, a paused one and the export get the same plate at the same moment.

import { barAt, type Bars } from "../audio/bars";
import { BREATH } from "./spec";
import type { AloneSpan, PosterLook } from "./state";

export type Pace = "calm" | "rise" | "loud";

export interface Plate {
  /** counted through the section (0 = its first, home, and what a still shows) */
  n: number;
  phrase: number;
  /** its place in the phrase, of how many */
  step: number;
  of: number;
  /** the last of a phrase that is not quiet: the one plate in the sheet's other inks */
  turn: boolean;
  /** which character of the title stands on it (-1 = none: the song's own) */
  letter: number;
}

export const HOME: Plate = { n: 0, phrase: 0, step: 0, of: 1, turn: false, letter: -1 };

/** How a section goes through its plates: as its place in the song asks, whatever inks its picture had to take. */
export const paceOf = ({ state, mood = state }: Pick<PosterLook, "state" | "mood">): Pace => (mood === "loud" || mood === "flip" ? "loud" : mood);

/** What is counted lasts about this long (s): a bar, two or four of a fast song's, or half of a slow one's. */
const UNIT = { least: 1.5, most: 3 } as const;
const PHRASE = 8;

/** How many bars are counted as one. */
export function barsPerUnit(length: number): number {
  let k = 1;
  while (k < 16 && length * k < UNIT.least) k *= 2;
  return k === 1 && length >= UNIT.most ? 0.5 : k;
}

/** The lengths of a phrase's plates, in units. */
export function phraseShape(pace: Pace, size: number): number[] {
  const out: number[] = [];
  let left = size;
  if (pace === "loud") {
    for (let twos = Math.floor(size / 4 + 0.25); twos > 0; twos--) {
      out.push(2);
      left -= 2;
    }
    while (left-- > 0) out.push(1);
  } else if (pace === "rise") {
    while (left > 1) {
      const step = Math.ceil(left / 2);
      out.push(step);
      left -= step;
    }
    if (left) out.push(1);
  } else {
    if (size < 4) return [size];
    if (size < 6) return [Math.ceil(size / 2), Math.floor(size / 2)];
    while (left > 5) {
      out.push(4);
      left -= 4;
    }
    out.push(left);
  }
  return out;
}

/**
 * How long the next phrase is with `left` units to go. A rest of a bar or two belongs to the phrase before it, and
 * twelve are four and eight: the long one, which builds, comes last (a quiet section takes them in three even steps).
 */
function phraseOf(pace: Pace, left: number): number {
  if (left <= PHRASE + 2) return left;
  return left === PHRASE + 4 ? (pace === "calm" ? left : left - PHRASE) : PHRASE;
}

/** On how many of a phrase's last plates a title of so many characters is spelt (0 = there is no room for it; the section's `first` plate is home, and says none of it). */
function speltOn(letters: number, plates: number, first: boolean): number {
  if (letters < 2) return 0;
  if (letters === 2 && plates >= 6) return 4;
  return letters <= plates - (first ? 1 : 0) ? letters : 0;
}

/** When bar `i` begins; between two bars for a half, and on past either end of the song. */
function barStart(bars: Bars, i: number): number {
  const { starts, length } = bars;
  const at = (k: number) => (k < 0 ? starts[0] + k * length : k < starts.length ? starts[k] : starts[starts.length - 1] + (k - starts.length + 1) * length);
  const lo = Math.floor(i);
  return lo === i ? at(lo) : at(lo) + (at(lo + 1) - at(lo)) * (i - lo);
}

/**
 * The plate on the wall at `t`. `letters`: how many characters the title is spelt with, on the last plates of a
 * section that is not quiet (0 = it is not), and only where every one of them is seen: a part of a title says
 * something else. No plate comes within BREATH of the picture's own coming or going — two whole changes of the wall
 * that near each other are a flicker —, so a picture that comes back just before a cut comes with the new plate.
 * A section the operator holds goes on past its planned end in phrases of eight; until then it is the same section.
 */
export const plateAt = (bars: Bars | null | undefined, span: AloneSpan, pace: Pace, t: number, letters = 0): Plate => plateOn(bars, span, pace, t, letters).plate;

/** …and since when it has been up, until when it stays (s of the song; what is struck while it stands turns it: moves.ts). */
export function plateOn(bars: Bars | null | undefined, span: AloneSpan, pace: Pace, t: number, letters = 0): { plate: Plate; from: number; to: number } {
  if (!bars || !(bars.length > 0.2) || !Number.isFinite(span.opens) || !Number.isFinite(span.from)) return { plate: HOME, from: span.from, to: span.to };
  const k = barsPerUnit(bars.length);
  // the section's first bar: one that began a moment before it was marked is its own
  const slack = Math.min(0.35, bars.length * 0.2);
  let first = barAt(bars, span.opens);
  while (barStart(bars, first) < span.opens - slack) first++;
  const unit = (j: number) => barStart(bars, first + j * k);
  // as many as there is room to see, on the bars that are really there: a band without a click plays its chorus a
  // little faster than its verse, and a section seldom ends right on a bar line. The last one counted is the turn
  let units = Number.isFinite(span.closes) ? 1 : Infinity;
  while (units < 4096 && unit(units) <= span.closes - BREATH) units++;
  const due = span.from + BREATH;
  const last = span.to - BREATH;
  const ends = Math.min(span.to, span.closes) - BREATH;
  let now = HOME;
  let came = span.from;
  let n = 0;
  for (let j = 0, phrase = 0; phrase < 4096; phrase++) {
    const over = j >= units;
    const left = over ? Infinity : units - j;
    const size = phraseOf(pace, left);
    const shape = phraseShape(pace, size);
    const cuts: number[] = [];
    for (let s = 0, at = j; s < shape.length; at += shape[s++]) cuts.push(unit(at));
    const spelt = size === left && pace !== "calm" ? speltOn(letters, shape.length, phrase === 0) : 0;
    const begins = shape.length - spelt;
    const whole = spelt > 0 && cuts[shape.length - 1] <= ends && cuts[begins + 1] >= due;
    for (let step = 0; step < shape.length; step++, n++) {
      const cut = cuts[step];
      if (n > 0 && cut >= due && (cut > t || cut > last)) return { plate: now, from: came, to: cut > last || (cut > ends && cut < span.closes) ? span.to : cut };
      // (held: the last moment of the section as it was planned gets no plate either, and past that end a picture
      // that has just come back keeps the one it came with)
      if (n > 0 && (cut < due ? over : cut > ends && cut < span.closes)) continue;
      now = { n, phrase, step, of: shape.length, turn: pace !== "calm" && shape.length > 1 && step === shape.length - 1, letter: whole && step >= begins ? (step - begins) % letters : -1 };
      came = Math.max(span.from, cut);
    }
    j += size;
  }
  return { plate: now, from: came, to: span.to };
}

/** A view of the giant character: where its middle lies (heights, from the wall's), and how many walls high its square is. */
export type Crop = readonly [x: number, y: number, size: number];
/** The character stands on the wall, cut by two of its edges or more… */
export const WIDE: readonly Crop[] = [[0.12, 0.05, 1.5], [-0.14, -0.09, 1.5], [0, -0.03, 1.75]];
/** …from nearer… */
export const NEAR: readonly Crop[] = [[-0.05, 0.22, 2.1], [0.25, 0.2, 2.1], [-0.32, 0.12, 2.1]];
/** …and whole, in the middle: a character of a title that is being spelt. */
export const WHOLE: Crop = [0, 0, 0.94];

/** How the giant character is printed on a plate: the sheet's inks, the two the other way round, or those of the sheet beside it. */
export type PlateInks = "own" | "swap" | "other";
export interface GiantDress {
  crop: Crop;
  inks: PlateInks;
}

/**
 * The giant character on a plate. Wide and near take turns; a phrase that is not quiet turns ground and character
 * over in its second half (in its own inks: the song keeps its colour) and ends in its other inks. The views move on
 * with every phrase, so sixteen bars hold no plate twice. `home`: which view this section begins with.
 */
export function giantDress(p: Plate, home: number, pace: Pace): GiantDress {
  const inks: PlateInks = p.turn ? "other" : pace === "calm" || p.letter >= 0 || p.step === 0 ? "own" : p.phrase % 2 === 0 ? (p.step % 4 === 2 || p.step > 3 ? "swap" : "own") : p.step % 4 === 2 ? "own" : "swap";
  if (p.letter >= 0) return { crop: WHOLE, inks };
  const near = p.step % 2 === 1;
  const views = near ? NEAR : WIDE;
  // (the second phrase takes the near views in the order of the first, turned over; a quiet one, which is never
  // turned over, moves on with them as with the wide ones)
  const at = home + (p.step >> 1) + (near && pace !== "calm" ? (p.phrase >> 1) + (p.turn ? p.phrase : 0) : p.phrase);
  return { crop: views[((at % 3) + 3) % 3], inks };
}
