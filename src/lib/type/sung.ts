// 電影感: the words light up as they are sung (round 46). A line is on the wall whole from its first moment, or nobody
// could sing along with it; what is still to come is printed at a little over half strength, and every word comes up to
// full with the voice. Where the lyric knows the times of its words those count, a moment early: a word that lights
// before it is heard leads the eye, one that lights after it looks like a mistake. Most songs only know when their
// lines begin. When a word of those is sung nobody can say, so their words come up on the beats, well inside the time
// the line is sung for. Pure: the stage and the export light the same word on the same frame.

import { prepareLine } from "../stage/lyrics/model";
import { LEVELS } from "../stage/groove";
import { NO_LINE_END } from "../stage/lyrics/tokenize";
import { SECONDS_PER_WEIGHT, unitWeight, type TimedUnit } from "../stage/lyrics/timing";
import type { LyricLine } from "../types";
import type { Composition } from "./model";
import { splitsWord } from "./text";

/** How strongly a word is printed before its turn: it reads at 3 : 1 where a word that is sung reads at the stage's own floor. */
export const AHEAD = 0.6;
/** …and with 跟著節奏動 turned to 輕. */
export const AHEAD_SOFT = 0.78;
/** The same for any share of it (0–1): a setting that is changed in the middle of a line slides, and with none of it left every word is up. */
export const aheadOf = (share: number): number => (share >= LEVELS.soft ? AHEAD_SOFT + ((AHEAD - AHEAD_SOFT) * (Math.min(1, share) - LEVELS.soft)) / (1 - LEVELS.soft) : 1 + ((AHEAD_SOFT - 1) * Math.max(0, share)) / LEVELS.soft);
/** Seconds a word takes to come up. */
export const RISE = 0.22;
/** A word whose time is known begins to come up this long (s) before it is sung. */
export const LEAD = 0.12;
/** Every word is up this long (s) before the line goes, whatever its times say. */
const DONE = 0.4;
/** Where only the line has a time: how much of the time its words are reckoned to take they are given, with a beat to fall on and without one. */
const ON_BEATS = 0.75;
const NO_BEATS = 0.6;
/**
 * The same for a line with far more time than words (the last one before a break): the time it is reckoned to be sung
 * for grows with the gap after it, and nobody sings five words across ten seconds. They are up at the pace of speech.
 */
const paceOf = (p: { units: readonly TimedUnit[]; sungDuration: number }) => {
  const natural = p.units.reduce((s, u) => s + unitWeight(u), 0) * SECONDS_PER_WEIGHT;
  return p.sungDuration > natural ? natural / p.sungDuration : 1;
};

/** The last beat at or before a moment of the song (s). */
export type BeatBefore = (t: number) => number | null;

/** Which words of a line are lit when: seconds after the line's start, for each of its units. */
export type Lights = readonly number[];

const isLetter = (u: TimedUnit) => u.kind === "cjk" || u.kind === "latin";

/** The letters unit `i` goes with: itself, for a mark or a space the ones before it, for an opening mark the ones after it. */
function carrier(units: readonly TimedUnit[], i: number): number {
  if (isLetter(units[i])) return i;
  const opens = units[i].kind === "punct" && NO_LINE_END.has(units[i].text);
  for (const step of opens ? [1, -1] : [-1, 1]) for (let k = i + step; k >= 0 && k < units.length; k += step) if (isLetter(units[k])) return k;
  return i;
}

/** The first character of the word unit `i` is part of. */
function wordStart(units: readonly TimedUnit[], i: number): number {
  let k = i;
  while (k > 0 && splitsWord(units, k - 1)) k--;
  return k;
}

/** When the words of line `index` light up. null = the line has no time of its own (it is cued by hand). */
export function lightsOf(lines: readonly LyricLine[], index: number, o: { duration: number; beat?: BeatBefore | null }): Lights | null {
  const p = prepareLine(lines, index, { maxChars: 16, maxLines: 2, songDuration: o.duration, emphasis: [] });
  if (!p?.span || !p.units.length) return null;
  const [start, end] = p.span;
  const last = Math.max(0, end - start - DONE);
  const pace = paceOf(p);
  return p.units.map((_, i) => {
    const k = carrier(p.units, i);
    // (each character of a word whose time is known has its own share of it)
    if (p.wordTimed) return Math.min(last, Math.max(0, p.units[k].t0 - LEAD));
    const t = p.units[wordStart(p.units, k)].t0 * pace;
    const beat = o.beat?.(start + t * ON_BEATS) ?? null;
    return Math.min(last, Math.max(0, beat != null ? beat - start : t * NO_BEATS));
  });
}

/** How strongly a word is printed `t` seconds after its line's start. */
export function lightAt(at: number, t: number, ahead: number): number {
  const x = Math.min(1, Math.max(0, (t - at) / RISE));
  return ahead + (1 - ahead) * (1 - (1 - x) * (1 - x) * (1 - x));
}

/** Changes whenever a line with these lights has to be drawn again: while a word comes up, once it is up, and when those that wait are printed at another strength. */
export function lightsKey(lights: Lights, t: number, ahead = AHEAD): string {
  let up = 0;
  let coming = false;
  for (const at of lights) {
    if (t >= at + RISE) up++;
    else if (t > at) coming = true;
  }
  const wait = up < lights.length ? `@${ahead.toFixed(3)}` : "";
  return coming ? `${up}~${t.toFixed(3)}${wait}` : `${up}${wait}`;
}

/** Whether a composition's words are lit one after another: not a sheet of the 音樂祭看板 (its parts come with the voice), and not a line that is written as it is sung. */
export function litByVoice(comp: Pick<Composition, "poster" | "enter">): boolean {
  return !comp.poster && comp.enter !== "write";
}
