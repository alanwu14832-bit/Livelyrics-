// Where the light makes way for the words, and how that goes from one line to the next (round 46).
//
// The scene programs, the models, the finish and the lamps all keep their light off the words' box. Another line is
// another box, and the light used to leave the one place and come back to the other in a single frame: on the beat the
// line begins on, together with everything else that happens there, half the wall blinked and it was not the music.
// Now the new place is cleared while the old words leave, so everything that goes dark goes dark together and before the
// new words come up; the light goes back to where the old ones were after that. Two boxes and not one that travels:
// whatever stands between two lines keeps its light.
//
// Where a section arrives (change.ts) nothing is handed over: the last words are gone with the old picture, on the beat,
// and so is their dark. What stands opposite the words often changes sides on that beat, to where the last line was, and
// a chorus used to begin with its subject in the dark for half a second. A photograph is the exception: it dissolves over
// the whole change, and lit up where the last words had stood just as it left. It keeps their place until it has gone.

import { SETTLED, type HandOver } from "./scenes/words-mask";

/** A box in uv: x0, y0, x1, y1; y up. */
export type UvBox = [number, number, number, number];

/** Seconds in which the light has left the place of a new line, with the words that leave (TypeLayer.ts, HURRY)… */
export const MAKE_WAY = 0.08;
/** …and in which it is back where the line before it was. */
export const COME_BACK = 0.45;
/** With no more of the last words than this on the wall there is nothing to hand over: the next line has its place at once. */
const BARELY = 0.05;

export interface WordsPlace {
  /** the words' box; kept while they fade out; null = there have been none */
  box: UvBox | null;
  /** 0–1: how far the light has made way there */
  here: number;
  /** where the line before them was, and how much of that is clear still */
  was: UvBox | null;
  left: number;
  /** seconds since the one took over from the other, and how much of the light was gone from the old place then (0–1, whatever is on the wall now) */
  since: number;
  from: number;
  /** how much of the words was on the wall */
  amount: number;
}

export const NO_PLACE: WordsPlace = { box: null, here: 1, was: null, left: 0, since: COME_BACK, from: 0, amount: 0 };

const soft = (x: number) => {
  const t = x > 0 ? (x < 1 ? x : 1) : 0;
  return t * t * (3 - 2 * t);
};

const sound = (b: readonly number[] | null | undefined): b is UvBox => !!b && b.length === 4 && b.every((v) => Number.isFinite(v)) && b[2] > b[0] && b[3] > b[1];
const same = (a: UvBox, b: UvBox) => a.every((v, i) => Math.abs(v - b[i]) < 1e-3);

/** The same as the shaders take it (scenes/words-mask.ts). */
export const handOver = (p: WordsPlace): HandOver => (p.was ? { was: p.was, move: [p.here, p.left] } : SETTLED);

/** Fractions of the canvas counted from the top (the type layer's bounds) as uv. */
export const uvBox = (b: readonly [number, number, number, number] | null): UvBox | null => (b ? [b[0], 1 - b[3], b[2], 1 - b[1]] : null);

/**
 * One frame, `dt` seconds after the one before. `words`: the box of the words that are up now (null = none: the place
 * is kept while they fade). `amount`: how much of the words is on the wall, 0–1. The first words after NO_PLACE, and
 * those that come up on a wall without any, have their place at once: so does a still. `arrives`: a section has just
 * done so, and has taken the words before it along (TypeLayer.arrives); a line sung over the bar has its place still.
 */
export function stepPlace(prev: WordsPlace, words: UvBox | null, amount: number, dt: number, arrives = false): WordsPlace {
  const box = sound(words) ? words : prev.box;
  if (!box) return NO_PLACE;
  // (what was there in the frame before: the new line's own first step is no sign of the old one)
  if (arrives || !prev.box || !(prev.amount > BARELY) || !(amount > 0)) return { ...NO_PLACE, box, amount };
  if (!same(box, prev.box)) {
    // (lines that come faster than the light: of the two places that were clear the clearer one is let go slowly)
    const older = prev.left > prev.here;
    // (the shaders keep the light off by both, the place and how much of the words is up. The last line may have been on
    // its way out when this one came: its place was half lit again, and the new words must not clear it once more)
    const from = (older ? prev.left : prev.here) * prev.amount;
    return { box, here: 0, was: older ? prev.was : prev.box, left: Math.min(1, from / amount), since: 0, from, amount };
  }
  if (!prev.was) return { ...prev, box, here: 1, amount };
  const since = prev.since + (dt > 0 ? dt : 0);
  if (since >= COME_BACK) return { ...NO_PLACE, box, amount };
  return { box, here: soft(since / MAKE_WAY), was: prev.was, left: Math.min(1, (prev.from * (1 - soft(since / COME_BACK))) / amount), since, from: prev.from, amount };
}

/** The words as a layer of the wall has them: their place, and how much of them is up. */
export interface WordsHeld {
  place: WordsPlace;
  amount: number;
}

export const NO_WORDS: WordsHeld = { place: NO_PLACE, amount: 0 };

/** How much of the words is up after `dt` seconds more of showing them, or of not. */
export const stepAmount = (amount: number, showing: boolean, dt: number): number => amount + ((showing ? 1 : 0) - amount) * (dt > 0 ? 1 - Math.exp(-dt / 0.25) : 1);

/** One frame of the words as a photograph has them. `cut`: a section has arrived, and its photograph with it, in one frame. */
export function stepWords(prev: WordsHeld, words: UvBox | null, showing: boolean, dt: number, cut = false): WordsHeld {
  const amount = cut && !words ? 0 : stepAmount(prev.amount, showing, dt);
  return { place: stepPlace(prev.place, words, amount, dt, cut), amount };
}
