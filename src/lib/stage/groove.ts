// 律動 (round 46): what the wall does with the music from moment to moment. The words come with the voice and
// the plates with the bars, but nothing answered the drums: measured on three recordings the wall changed on a
// strong hit no more often than at any other time. Here every hit of the song (audio/hits.ts) is something to
// see: it sets one more print out behind the picture, a low one presses, a high one knocks sideways; the first of a
// bar strikes a new pose, and the count begins anew; the bar before a louder section steps nearer. When the music
// stops, nothing moves. All of it is a function of the song's clock, so the live stage and the export show the same
// thing at the same moment. Pure.

import { barAt, barsOf, type Bars } from "../audio/bars";
import { hitsOf } from "../audio/hits";
import type { AudioAnalysis, DesignPlan } from "../types";
import { FALL } from "./change";

export interface Groove {
  /** 0–1: how deep the last low hit still presses: all of it on the hit, gone within a quarter of a second */
  press: number;
  /** -1…1: how far the last high hit has knocked things aside, to the left and to the right in turn */
  knock: number;
  /** how many poses have been struck: the wall turns with the bar, on its first beat */
  pose: number;
  /** 0–1: how far this pose may go from rest (the same as long as it stands) */
  swing: number;
  /**
   * 0–1: the hit that struck this pose, letting go slowly and evenly all the way to the next one (the camera on a
   * finished picture, camera.ts: light and distance, no edges)
   */
  stamp: number;
  /** -1…1: the same, aside, as far as that hit was a high one */
  shove: number;
  /** s since this pose was struck (NEVER = none has been) */
  since: number;
  /**
   * -1…1: what can swing (a lantern, a pair of wings, a guitar on its stand) is over on one side with one beat and on
   * the other with the next; when the music stops it comes back to the middle
   */
  sway: number;
  /** everything struck so far, added up: goes on with each hit and stands still between them */
  drive: number;
  /** the time since each of them (s, REST at most), as much of it as the hit was worth, added up: what a hit has pushed on may rest for as long */
  rest: number;
  /** 0–1: how loud the music is here, between this song's own quiet and its own loud */
  loud: number;
  /** 0–1: the last bar before a louder section, a step nearer with every beat */
  lift: number;
  /** 0–1: the same, and let go of slowly over the bars after it: the loudest moment is no step back */
  near: number;
  /** 0–1: the last beat before it: everything holds its breath, and is let go of on the first one */
  hush: number;
  /** the poses and the hits that are known, for a sheet that is up only a while (`standing`): all of a song's, the ones still to come as well; of a band on stage the last ones */
  poses: readonly Posed[];
  accents: readonly Accent[];
  /** the hits of the last moments (RECENT), the oldest first: each of them is still to be seen somewhere (poster/strips.ts) */
  recent: readonly Accent[];
}

/** No pose has been struck yet: a number all the same. */
export const NEVER = 1e6;

/** A wall that hears nothing. */
export const STILL: Groove = { press: 0, knock: 0, pose: 0, swing: 0, stamp: 0, shove: 0, since: NEVER, sway: 0, drive: 0, rest: 0, loud: 0, lift: 0, near: 0, hush: 0, poses: [], accents: [], recent: [] };

/** Two accents are never nearer than this (s): quicker ones would be a tremble, and the LED flash rules count them. */
export const ACCENT_GAP = 0.24;
/** A level of no more than this is nothing: what has been loud dies away and never gets to 0. */
export const DEAF = 0.005;
/**
 * A pose changes the whole picture at once, and the flash rules count that as two. So the wall turns with the bars: the
 * shortest part of one (a half, one, two, four) that lasts at least this long, in the loudest and in the quietest
 * music (s)…
 */
export const TURN = { loud: 1.15, calm: 2.3 } as const;
/** …and never nearer than this to another one, or to the coming and going of the sheet it stands on (s). */
export const TURN_GAP = 1.1;
/** Bars nobody plays the first beat of turn nothing: after this many of the parts it waited for, the next strong hit does. */
const WAITS = 2.5;
/** Where a song has no bars: the strongest hits, this far apart (s). */
export const TURN_FREE = { loud: 1.5, calm: 3 } as const;
/** A hit this near a bar line is on it (s). */
const ON = 0.075;
/** The hits of a pose fill it (`Stand.out`) when all of them have fallen: together at least this much of a full one, and this much where nobody knows what is still to come. */
export const FULL = { least: 1.6, open: 3.2 } as const;
/** A sheet that comes this soon after a hit comes on it (s). */
const ARRIVES = 0.1;
/** A hit this near the beginning of a section is the one it begins on (s: a frame of an exported file). */
const LANDS = 0.034;
/** How long a press takes to be gone (s): short where it is loud, as long as a chord rings where it is quiet. */
export const RELEASE = { loud: 0.27, calm: 0.6 } as const;
/** …and a stamp, where no other follows (s). */
export const HOLD = { loud: 0.62, calm: 1.2 } as const;
/** …and, in the quietest music, to be there (s). */
export const SWELL = 0.07;
/** For this long a hit is still to be seen somewhere (s): a bar of a slow song. */
export const RECENT = 2.6;
/** What a hit has pushed on rests for this long at most (s; `rest`). */
export const REST = 1;
/** A hit at least this strong throws something of its own. */
export const STRONG = 0.3;
/**
 * What swings is over on the other side a sixth of a second after the beat, waits there this long for the next one, and
 * then takes this long back to the middle (s). It goes over with every beat, or with every second one where they come
 * quicker than `quick`: as people nod. Where nobody counts them it never turns round sooner than `least`.
 */
export const SWAY = { wait: 0.9, back: 1.5, quick: 0.4, least: 0.42 } as const;
/** What the bar before a louder section has brought near goes back over this long (s; `near`). */
export const LET_GO = 6;

export interface Accent {
  /** s, on the clock the accents are asked with */
  t: number;
  weight: number;
  low: number;
  high: number;
  /** which way a high one knocks */
  side: 1 | -1;
  loud: number;
  /** how long it takes to be there (s): a drum in loud music at once, a chord in a quiet verse swells */
  attack: number;
  /** the next accent (s; Infinity = none known) */
  next: number;
  /** how many strong ones there have been, this one counted (0-based), and the beat of the bar it falls on (0–3; without bars, the fourth of them is the last) */
  n: number;
  beat: number;
  /** the side what can swing goes over to with it (0 = it stays where it is) */
  over: 1 | -1 | 0;
  /** what the wall has from here on */
  pose: number;
  swing: number;
  drive: number;
  /** …and what it has rested before this one */
  rest: number;
  /** the hit that struck this pose */
  posed: Posed | null;
}

export interface Posed {
  t: number;
  weight: number;
  low: number;
  high: number;
  side: 1 | -1;
  loud: number;
  attack: number;
  swing: number;
  /** when the next one is struck (s; Infinity = none known) */
  next: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);

// ---- how loud a moment is, for this song

interface Loudness {
  rate: number;
  curve: Float32Array;
}

/** How much of the song tells how loud it is at a moment (s): a phrase, not a syllable. */
const LOUD_OVER = 1;

/** A song mastered loud keeps its verse within a tenth of its chorus: what counts is where a moment lies between the song's own quiet and loud. */
function loudnessOf(a: AudioAnalysis): Loudness {
  const rate = a.envelopeRate > 0 ? a.envelopeRate : 20;
  const e = Array.isArray(a.energy) ? a.energy : [];
  const n = e.length;
  const curve = new Float32Array(n);
  if (!n) return { rate, curve };
  const half = Math.max(1, Math.round((rate * LOUD_OVER) / 2));
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + clamp(num(e[i]), 0, 1);
  const mean = (i: number) => {
    const from = Math.max(0, i - half);
    const to = Math.min(n, i + half + 1);
    return (sum[to] - sum[from]) / (to - from);
  };
  for (let i = 0; i < n; i++) curve[i] = mean(i);
  const heard = Array.from(curve).filter((v) => v > 0.02).sort((x, y) => x - y);
  if (!heard.length) return { rate, curve: new Float32Array(n) };
  const q = (p: number) => heard[Math.min(heard.length - 1, Math.floor(p * heard.length))];
  const lo = q(0.1);
  const hi = Math.max(q(0.9), lo + 0.06);
  // (a song that never changes is loud all through, as far as it is loud at all)
  const flat = clamp(1 - (q(0.9) - lo) / 0.12, 0, 1);
  for (let i = 0; i < n; i++) curve[i] = curve[i] <= 0.02 ? 0 : lerp(clamp((curve[i] - lo) / (hi - lo), 0, 1), clamp(curve[i] * 1.3, 0, 1), flat);
  return { rate, curve };
}

function loudAt(l: Loudness, t: number): number {
  const n = l.curve.length;
  if (!n) return 0;
  const x = clamp(t * l.rate, 0, n - 1);
  const i = Math.floor(x);
  return lerp(l.curve[i], l.curve[Math.min(n - 1, i + 1)], x - i);
}

// ---- the song's accents

type Section = Pick<DesignPlan["sections"][number], "start" | "end" | "kind" | "energy">;

/** 跟著節奏動, a song's own setting (output.groove): what is left of it. */
export const LEVELS = { soft: 0.45, off: 0 } as const;
export type GrooveLevel = keyof typeof LEVELS;

/** How much of it a section's designer wants (`audioReactivity`, 0–1): nothing at 0, all at about 0.75. The operator's setting is on top of that. */
export function amountOf(reactivity: number | null | undefined, level?: GrooveLevel | number | null): number {
  const r = typeof reactivity === "number" && Number.isFinite(reactivity) ? reactivity : 0.4;
  return r <= 0 ? 0 : clamp(0.55 + 0.6 * r, 0, 1) * shareOf(level);
}

/** What is left of it at that setting (a number: on the way from one to another). */
export const shareOf = (level: GrooveLevel | number | null | undefined): number => (typeof level === "number" ? clamp(num(level), 0, 1) : level ? LEVELS[level] : 1);

/** How much a section lets the drums move the wall: a chorus and a solo all of it. */
export function sectionGain(s: Pick<Section, "kind" | "energy"> | null | undefined): number {
  if (!s) return 0.85;
  if (s.kind === "chorus" || s.kind === "solo") return 1;
  return 0.7 + 0.3 * clamp(num(s.energy), 0, 1);
}

interface Strike {
  t: number;
  weight: number;
  low: number;
  high: number;
}

/** A kick on the beat is at least this strong, however softly it stands in the curves beside a snare or a crash… */
const KICK = 0.62;
/** …and what lies between two beats and not low (a hat, a strummed string) counts for this much of itself, where the beats are quick and where they are slow. */
const BETWEEN = { quick: 0.3, slow: 0.7 } as const;

/** Which of them fall on a beat. */
function onBeat(beats: readonly number[], hits: readonly { t: number }[]): boolean[] {
  let j = 0;
  return hits.map((h) => {
    while (j + 1 < beats.length && Math.abs(beats[j + 1] - h.t) <= Math.abs(beats[j] - h.t)) j++;
    return Math.abs(beats[j] - h.t) <= 0.06;
  });
}

/** The beats a listener's foot would follow: the song's, where the count is sure and the drums do play on it. [] = nobody can tell. */
function footOf(a: AudioAnalysis, hits: readonly Strike[]): readonly number[] {
  const beats = Array.isArray(a.beats) ? a.beats : [];
  if (beats.length < 8 || !(a.bpmConfidence >= 0.45) || !hits.length) return [];
  const on = onBeat(beats, hits);
  // (a grid that lies between the drums: more of what is low falls off it than on it)
  let [onLow, offLow] = [0, 0];
  hits.forEach((h, i) => {
    if (h.low < 0.3) return;
    if (on[i]) onLow += h.low * h.weight;
    else offLow += h.low * h.weight;
  });
  return offLow > BESIDE * onLow ? [] : beats;
}
/** (a bass in eighths puts as much between the beats as on them: that alone is no wrong count) */
const BESIDE = 1.25;

const everyOf = (beats: readonly number[]) => (beats[beats.length - 1] - beats[0]) / (beats.length - 1);

/**
 * What that foot does with the hits. In the curves a hat between two beats is as strong as the snare and twice as strong
 * as the kick, so a wall that took them as they are trembled in eighths and showed no beat at all. Where the song's grid
 * can be trusted the beat leads: its kicks are full hits, and what is played between is less than it is.
 */
function felt(beats: readonly number[], hits: readonly Strike[]): Strike[] {
  if (!beats.length) return [...hits];
  const on = onBeat(beats, hits);
  const between = lerp(BETWEEN.quick, BETWEEN.slow, clamp((everyOf(beats) - 0.5) / 0.4, 0, 1));
  return hits.map((h, i) => (on[i] ? { ...h, weight: h.low >= 0.5 ? Math.max(h.weight, KICK * h.low) : h.weight } : h.low < 0.3 ? { ...h, weight: h.weight * between } : h));
}

/** Where eighths come quicker than ACCENT_GAP only one of two neighbours can be shown: the one on the beat, unless the other is more than this many times as strong. */
const LEADS = 2;

/** The strongest first: none within ACCENT_GAP of one that is taken. */
function thin(all: readonly Strike[], beats: readonly number[]): Strike[] {
  const leads = beats.length && everyOf(beats) / 2 < ACCENT_GAP ? onBeat(beats, all) : [];
  const worth = all.map((s, i) => (leads[i] ? LEADS : 1) * s.weight);
  const order = all.map((_, i) => i).sort((x, y) => worth[y] - worth[x] || x - y);
  const taken = new Uint8Array(all.length);
  const kept = new Uint8Array(all.length);
  for (const i of order) {
    if (taken[i]) continue;
    kept[i] = 1;
    for (let j = i - 1; j >= 0 && all[i].t - all[j].t < ACCENT_GAP; j--) taken[j] = 1;
    for (let j = i + 1; j < all.length && all[j].t - all[i].t < ACCENT_GAP; j++) taken[j] = 1;
  }
  return all.filter((_, i) => kept[i]);
}

/**
 * Where guitars fill every gap the drums hardly show in the curves, though everybody hears the beat: in loud music
 * whose grid the found hits do agree with, the beats without one are struck as well, more lightly, low and high in
 * turn as the others around them are.
 */
function withBeats(a: AudioAnalysis, strikes: readonly Strike[], loud: Loudness, gain: (t: number) => number): Strike[] {
  const beats = Array.isArray(a.beats) ? a.beats : [];
  if (beats.length < 8 || !(a.bpmConfidence >= 0.45)) return [...strikes];
  const near = new Int32Array(beats.length).fill(-1);
  let j = 0;
  for (let i = 0; i < beats.length; i++) {
    while (j < strikes.length && strikes[j].t < beats[i] - ACCENT_GAP) j++;
    for (let k = j; k < strikes.length && strikes[k].t < beats[i] + ACCENT_GAP; k++) {
      if (near[i] < 0 || Math.abs(strikes[k].t - beats[i]) < Math.abs(strikes[near[i]].t - beats[i])) near[i] = k;
    }
  }
  const on = (i: number) => near[i] >= 0 && Math.abs(strikes[near[i]].t - beats[i]) < 0.06;
  const added: Strike[] = [];
  for (let i = 0; i < beats.length; i++) {
    if (near[i] >= 0) continue;
    const l = loudAt(loud, beats[i]);
    if (l < 0.5) continue;
    // (on both sides of it: before the drums come in, and in a break, there are none to be hidden)
    const agree = [0, 0];
    const lean = [0, 0];
    for (let k = Math.max(0, i - 8); k <= Math.min(beats.length - 1, i + 8); k++) {
      if (!on(k)) continue;
      agree[k < i ? 0 : 1]++;
      lean[k & 1] += strikes[near[k]].high - strikes[near[k]].low;
    }
    if (Math.min(agree[0], agree[1]) < 3) continue;
    const snare = lean[i & 1] > lean[1 - (i & 1)] + 0.5;
    added.push({ t: beats[i], weight: 0.55 * heardAt(l) * gain(beats[i]), low: snare ? 0.2 : 1, high: snare ? 1 : 0.2 });
  }
  return added.length ? [...strikes, ...added].sort((x, y) => x.t - y.t) : [...strikes];
}

/** Which of them strike a pose: the first of the bar, wherever something is struck there. */
function turnsOf(strikes: readonly Strike[], loudOf: (t: number) => number, bars: Bars | null, sections: readonly Section[]): Uint8Array {
  const kept = new Uint8Array(strikes.length);
  if (!strikes.length) return kept;
  const strong = (i: number) => strikes[i].weight >= 0.2;
  if (!bars) {
    // nothing to count: the strongest first, and none within the gap of one that is taken
    const gap = (i: number) => lerp(TURN_FREE.calm, TURN_FREE.loud, Math.sqrt(loudOf(strikes[i].t)));
    for (const i of strikes.map((_, k) => k).filter(strong).sort((x, y) => strikes[y].weight - strikes[x].weight || x - y)) {
      let free = true;
      for (let j = i - 1; free && j >= 0 && strikes[i].t - strikes[j].t < TURN_FREE.calm; j--) if (kept[j] && strikes[i].t - strikes[j].t < Math.min(gap(i), gap(j)) - 1e-6) free = false;
      for (let j = i + 1; free && j < strikes.length && strikes[j].t - strikes[i].t < TURN_FREE.calm; j++) if (kept[j] && strikes[j].t - strikes[i].t < Math.min(gap(i), gap(j)) - 1e-6) free = false;
      if (free) kept[i] = 1;
    }
    return kept;
  }
  const { starts, length } = bars;
  /** the part of a bar the wall turns with, where the music is as loud as at this hit */
  const partAt = (hit: number) => {
    const least = lerp(TURN.calm, TURN.loud, Math.sqrt(loudOf(strikes[hit].t)));
    let every = 0.5;
    while (every < 4 && every * length < least) every *= 2;
    return every;
  };
  // (counted from the bar its section begins on: two bars are the first two of a chorus, not its second and third)
  const first = sections.map((s) => barAt(bars, s.start + 0.35 * length));
  let at = -1;
  let k = 0;
  let last = -1;
  for (let b = 0; b < starts.length - 1; b++) {
    while (at + 1 < first.length && first[at + 1] <= b) at++;
    const from = at >= 0 ? first[at] : 0;
    for (const half of [0, 0.5]) {
      const line = starts[b] + half * (starts[b + 1] - starts[b]);
      for (; k < strikes.length && strikes[k].t < line - ON; k++) {
        // (a quick song whose tempo was read as two thirds of itself, or whose guitar drowns the drums, has next to
        // nothing on its bar lines: a wall that waited for it would stand for a minute)
        if (!strong(k) || strikes[k].t - (last >= 0 ? strikes[last].t : starts[0]) < WAITS * partAt(k) * length) continue;
        kept[k] = 1;
        last = k;
      }
      let hit = -1;
      for (let i = k; i < strikes.length && strikes[i].t <= line + ON; i++) if (strong(i) && (hit < 0 || strikes[i].weight > strikes[hit].weight)) hit = i;
      if (hit < 0) continue;
      if ((b - from + half) % partAt(hit) !== 0) continue;
      if (last >= 0 && strikes[hit].t - strikes[last].t < TURN_GAP) {
        // (a section that begins in the middle of a count begins it anew)
        if (b !== from || half) continue;
        kept[last] = 0;
      }
      kept[hit] = 1;
      last = hit;
    }
  }
  return kept;
}

/** How much a hit counts for where the song is this loud: a soft one is still a hit. */
const heardAt = (loud: number) => 0.45 + 0.55 * Math.sqrt(clamp(loud, 0, 1));

/** Where in its bar a moment falls, in beats (0–4, or a little before; null = there are no bars). */
function placeOf(bars: Bars | null, t: number): number | null {
  if (!bars) return null;
  const b = barAt(bars, t);
  const long = (bars.starts[b + 1] ?? bars.starts[b] + bars.length) - bars.starts[b];
  return (4 * (t - bars.starts[b])) / Math.max(0.1, long);
}

/** (in eighths: a pose is drawn once, not with every frame) */
const swingOf = (weight: number) => Math.max(1, Math.round(8 * clamp(0.25 + 0.95 * weight, 0, 1))) / 8;
const attackOf = (loud: number) => SWELL * (1 - clamp(loud * 1.6, 0, 1));

/** Where what swings was sent last, and when (s). */
interface Swung {
  over: 1 | -1;
  at: number;
}

/** The side it goes over to with a hit at `t`: 0 = it stays. `beat`: how long one lasts (s), `on` whether this hit is on one; null = nobody counts them. */
function overWith(s: Swung, t: number, weight: number, beat: number | null, on: boolean): 1 | -1 | 0 {
  if (weight < STRONG || (beat != null && !on)) return 0;
  const least = beat == null ? SWAY.least : 0.8 * beat * (beat < SWAY.quick ? 2 : 1);
  if (t >= s.at && t - s.at < least) return 0;
  return s.over === 1 ? -1 : 1;
}

/** The strikes with everything that goes on from one to the next. */
export function accentsFrom(strikes: readonly Strike[], loudOf: (t: number) => number, bars: Bars | null = null, sections: readonly Section[] = NO_SECTIONS): Accent[] {
  const poses = turnsOf(strikes, loudOf, bars, sections);
  let side: 1 | -1 = -1;
  let pose = 0;
  let swing = 0;
  let posed: Posed | null = null;
  let drive = 0;
  let rest = 0;
  let n = -1;
  let swung: Swung = { over: 1, at: -Infinity };
  return strikes.map((s, i) => {
    const loud = loudOf(s.t);
    if (i) rest += restOf(strikes[i - 1], s.t);
    const attack = attackOf(loud);
    if (s.high > 0.5) side = side === 1 ? -1 : 1;
    if (poses[i]) {
      pose++;
      swing = swingOf(s.weight);
      if (posed) posed.next = s.t;
      posed = { t: s.t, weight: s.weight, low: s.low, high: s.high, side, loud, attack, swing, next: Infinity };
    }
    if (s.weight >= STRONG) n++;
    drive += s.weight;
    const place = placeOf(bars, s.t);
    const over = overWith(swung, s.t, s.weight, bars ? bars.length / 4 : null, place != null && Math.abs(place - Math.round(place)) < 0.2);
    if (over) swung = { over, at: s.t };
    return { ...s, side, loud, attack, next: strikes[i + 1]?.t ?? Infinity, n: Math.max(0, n), beat: place == null ? Math.max(0, n) % 4 : ((Math.round(place) % 4) + 4) % 4, over, pose, swing, drive, rest, posed };
  });
}

/** How long it has rested on a hit by `t`, as much of it as the hit was worth. */
const restOf = (a: { t: number; weight: number }, t: number) => a.weight * clamp(t - a.t, 0, REST);

// ---- one song, worked out once

interface Song {
  sections: readonly Section[];
  loudness: Loudness;
  accents: Accent[];
  poses: Posed[];
  /** the bars before a louder section: when each of their steps falls (s), and the section's start */
  lifts: { steps: number[]; end: number }[];
}

const songs = new WeakMap<object, Song>();

function liftsOf(a: AudioAnalysis, sections: readonly Section[], loudness: Loudness, bars: Bars | null): Song["lifts"] {
  const beats = Array.isArray(a.beats) ? a.beats : [];
  // (most sections begin on their bar, section-starts.ts. One that had to stay where a voice comes in is prepared for
  // its first beat all the same: the light must not go out on it)
  const firstOf = (start: number) => {
    const line = bars ? bars.starts[barAt(bars, start + 0.08)] : NaN;
    if (bars && start - line <= 0.4 * bars.length) return Math.min(line, start);
    let beat = NaN;
    for (const b of beats) if (b <= start + 0.08) beat = b;
    return start - beat <= 0.2 ? Math.min(beat, start) : start;
  };
  const mean = (from: number, to: number) => {
    let s = 0;
    for (let i = 0; i < 16; i++) s += loudAt(loudness, from + ((to - from) * (i + 0.5)) / 16);
    return s / 16;
  };
  const out: Song["lifts"] = [];
  for (let i = 1; i < sections.length; i++) {
    const s = sections[i];
    const p = sections[i - 1];
    if (!(s.start - p.start > 4)) continue;
    // (what the plan calls quieter dissolves in slowly, change.ts, however loud it is: nothing to get ready for)
    if (p.energy - s.energy >= FALL) continue;
    const louder = s.kind === "chorus" && p.kind !== "chorus" ? 0.02 : 0.22;
    if (mean(s.start, s.start + 4) - mean(s.start - 6, s.start - 1.5) < louder && !(s.kind === "chorus" && p.kind === "pre-chorus")) continue;
    // four beats of it (eight quick ones), or two seconds in quarters
    const end = firstOf(s.start);
    const before = beats.filter((b) => b < end - 0.08 && b > end - 6);
    const beat = before.length > 1 ? (before[before.length - 1] - before[0]) / (before.length - 1) : 0;
    const every = beat > 0 && beat < 0.36 ? 2 : 1;
    const steps: number[] = [];
    if (before.length >= 4 * every) for (let k = 4; k >= 1; k--) steps.push(before[before.length - k * every]);
    else for (let k = 4; k >= 1; k--) steps.push(end - k * 0.5);
    out.push({ steps, end });
  }
  return out;
}

function songOf(analysis: AudioAnalysis, sections: readonly Section[]): Song {
  const had = songs.get(analysis);
  if (had && had.sections === sections) return had;
  const loudness = had?.loudness ?? loudnessOf(analysis);
  // The hit a section begins on is the section's: it falls with its first frame, and is as loud as what it opens. (The
  // two come from different parts of the analysis and lie a few milliseconds apart. The new picture stood there, and the
  // light of its first beat came a frame after it; and where it had been quiet before, that beat only swelled.)
  const lands = (t: number) => sections.find((s) => Math.abs(s.start - t) <= LANDS)?.start ?? t;
  const loudOf = (t: number) => loudAt(loudness, sections.some((s) => s.start === t) ? t + LOUD_OVER / 2 : t);
  let at = 0;
  const gain = (hit: number) => {
    const t = lands(hit);
    if (!sections.length) return sectionGain(null);
    if (sections[at].start > t) at = 0;
    while (at + 1 < sections.length && sections[at + 1].start <= t) at++;
    return sectionGain(sections[at]);
  };
  const played = hitsOf(analysis).map((h) => ({ t: h.t, low: h.low, high: h.high, weight: h.force }));
  const foot = footOf(analysis, played);
  const heard = felt(foot, played).map((h) => ({ ...h, weight: h.weight * heardAt(loudOf(lands(h.t))) * gain(h.t) }));
  const strikes = thin(withBeats(analysis, thin(heard.filter((h) => h.weight >= 0.1), foot), loudness, gain), foot).map((h) => ({ ...h, t: lands(h.t) }));
  const bars = analysis.bpmConfidence >= 0.45 ? barsOf(analysis, sections) : null;
  const accents = accentsFrom(strikes, loudOf, bars, sections);
  const poses = [...new Set(accents.map((a) => a.posed))].filter((p): p is Posed => p != null);
  const song: Song = { sections, loudness, accents, poses, lifts: liftsOf(analysis, sections, loudness, bars) };
  songs.set(analysis, song);
  return song;
}

/** Index of the last accent that has fallen by `t` (-1 = none). */
function lastAt(accents: readonly Accent[], t: number): number {
  let lo = 0;
  let hi = accents.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (accents[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** What there is of an accent `x` seconds after it: it lets go quickly at first. */
function left(a: Accent, x: number): number {
  if (x < 0) return 0;
  // it is over before the next one, so that each is seen by itself
  const release = Math.max(0.12, Math.min(lerp(RELEASE.calm, RELEASE.loud, a.loud), 0.92 * (a.next - a.t)));
  if (x >= release) return 0;
  const k = 1 - x / release;
  return k * k * (a.attack > 0 ? clamp(x / a.attack, 0, 1) : 1);
}

/** …and of the hit that struck the pose: evenly, until just before the next one (at first a little quicker). */
function holding(p: Posed, x: number): number {
  if (x < 0) return 0;
  const release = Math.max(0.2, Math.min(lerp(HOLD.calm, HOLD.loud, p.loud), 0.96 * (p.next - p.t)));
  if (x >= release) return 0;
  const k = 1 - x / release;
  return k * (0.6 + 0.4 * k) * (p.attack > 0 ? clamp(x / p.attack, 0, 1) : 1);
}

/** (a crash on the kick knocks as well as it presses, but one of the two leads) */
const aside = (h: { low: number; high: number }) => Math.max(0, h.high - 0.4 * h.low);

const stampOf = (p: Posed, t: number) => clamp(holding(p, t - p.t) * p.weight * p.low, 0, 1);
const shoveOf = (p: Posed, t: number) => clamp(holding(p, t - p.t) * p.weight * aside(p), 0, 1) * p.side || 0;

/**
 * How far over it is `s` seconds after the beat that sent it (0–1, a little past it, 1). It has weight: the beat pushes it,
 * so it leaves slowly, is at its quickest a tenth of a second later and there after a third of a second. (It used to leave
 * at full speed, three quarters of the way in one tenth: a lantern's edges crossed all their fields of the wall at once,
 * which is what the flash limiter counts.)
 */
function overOf(s: number): number {
  const [k, w] = [5.5, 6.5];
  return 1 - Math.exp(-k * s) * (Math.cos(w * s) + (k / w) * Math.sin(w * s));
}

/** Where what swings is at `t` (-1…1): over to the other side with a little more way than it needs, and back to the middle when nothing sends it on. */
function swayOf(recent: readonly Accent[], t: number): number {
  let from = 0;
  let to = 0;
  let at = t - 60;
  const where = (x: number) => {
    const s = clamp(x - at, 0, 60);
    const way = overOf(s);
    const home = clamp((s - SWAY.wait) / SWAY.back, 0, 1);
    return lerp(from, to, way) * (1 - home * home * (3 - 2 * home));
  };
  for (const a of recent) {
    if (!a.over) continue;
    from = where(a.t);
    to = a.over * (0.4 + 0.6 * clamp(a.weight, 0, 1));
    at = a.t;
  }
  return where(t);
}

/** The wall's motion at `t` from a run of accents (the song's, or the ones a microphone has heard). */
export function grooveFrom(accents: readonly Accent[], t: number): Omit<Groove, "loud" | "lift" | "near" | "hush" | "poses"> {
  const i = lastAt(accents, t);
  if (i < 0) return { press: 0, knock: 0, pose: 0, swing: 0, stamp: 0, shove: 0, since: NEVER, sway: 0, drive: 0, rest: 0, accents, recent: [] };
  let first = i;
  while (first > 0 && t - accents[first - 1].t < RECENT) first--;
  const a = accents[i];
  const k = left(a, t - a.t) * a.weight;
  const step = 1 - clamp((t - a.t) / 0.34, 0, 1);
  const p = a.posed;
  const recent = t - a.t < RECENT ? accents.slice(first, i + 1) : [];
  return {
    press: clamp(k * a.low, 0, 1),
    knock: clamp(k * aside(a), 0, 1) * a.side || 0,
    pose: a.pose,
    swing: a.swing,
    stamp: p ? stampOf(p, t) : 0,
    shove: p ? shoveOf(p, t) : 0,
    since: p ? Math.max(0, t - p.t) : NEVER,
    sway: swayOf(recent, t),
    drive: a.drive - a.weight * step * step * step,
    rest: a.rest + restOf(a, t),
    accents,
    recent,
  };
}

/** How a sheet that is up only for a while stands: the same from one pose to the next, but for what the hits add. */
export interface Stand {
  /** how many poses it has taken since it came (0 = it stands as it arrived) */
  n: number;
  swing: number;
  /** how loud the music was when this pose was struck, or when the sheet came */
  loud: number;
  /**
   * 0–1: how much of all that falls while it stands so has fallen. It grows with every hit, by as much as the hit is
   * worth, and never comes back before the next pose: to the LED flash rules (safety.ts) that is one change of the
   * wall however many hits there are, where anything that went out and came back with each would be two of them.
   */
  out: number;
}

/** What had been struck by `t`, all added up. */
function struckBy(accents: readonly Accent[], t: number): number {
  const i = lastAt(accents, t);
  return i >= 0 ? accents[i].drive : accents.length ? accents[0].drive - accents[0].weight : 0;
}

/**
 * How a sheet that came at `from` and goes at `to` (s, on the groove's own clock) stands at `t`. Only a pose well
 * inside its time turns it, since its own coming and going change the whole wall as well; the hit it came on is its
 * first.
 */
export function standing(g: Groove | null | undefined, t: number, from = -Infinity, to = Infinity): Stand {
  const out: Stand = { n: 0, swing: 0, loud: 0.5, out: 0 };
  if (!g) return out;
  let last: Posed | null = null;
  let next = to;
  for (const p of g.poses) {
    if (p.t < from + TURN_GAP || p.t > to - TURN_GAP) continue;
    if (p.t > t) {
      next = p.t;
      break;
    }
    out.n++;
    last = p;
  }
  if (last) out.swing = last.swing;
  const hits = g.accents;
  const begin = (last ? last.t : from - ARRIVES) - 1e-6;
  const came = lastAt(hits, last ? last.t : from + ARRIVES);
  const heard = last ?? (came >= 0 && from - hits[came].t < RECENT ? hits[came] : (hits[came + 1] ?? hits[came]));
  if (heard) out.loud = heard.loud;
  const a = hits[lastAt(hits, t)];
  if (!a || a.t < begin) return out;
  const before = struckBy(hits, begin);
  const all = Math.max(next < Infinity ? FULL.least : FULL.open, struckBy(hits, next - 1e-6) - before);
  // (a chord in a quiet verse swells: it is not there at once)
  const swell = a.attack > 0 ? clamp((t - a.t) / a.attack, 0, 1) : 1;
  out.out = clamp((a.drive - a.weight * (1 - swell) - before) / all, 0, 1);
  return out;
}

/**
 * The song's groove at `t`. Null without an analysis: a wall that cannot hear stands still. `running` false (the
 * song stands): nothing is pressed or knocked, the pose it had stays. `looping` (循環段落): the section goes round, so no
 * louder one comes after it, and its own beginning is not arrived at again and again.
 */
export function grooveAt(analysis: AudioAnalysis | null | undefined, plan: Pick<DesignPlan, "sections"> | null | undefined, t: number, running = true, looping = false): Groove | null {
  if (!analysis || !Array.isArray(analysis.onset) || !analysis.onset.length || !Number.isFinite(t)) return null;
  const song = songOf(analysis, plan?.sections ?? NO_SECTIONS);
  const g = grooveFrom(song.accents, t);
  let lift = 0;
  let near = 0;
  let hush = 0;
  for (const l of looping ? [] : song.lifts) {
    if (t >= l.end) {
      const gone = clamp((t - l.end) / LET_GO, 0, 1);
      near = Math.max(near, 1 - gone * gone * (3 - 2 * gone));
      continue;
    }
    if (t < l.steps[0]) continue;
    for (const s of l.steps) if (t >= s) lift += 1 / l.steps.length;
    near = Math.max(near, lift);
    // (down before the beat is over, so that it is dark when the first one falls)
    const last = l.steps[l.steps.length - 1];
    const x = clamp((t - last) / clamp(0.75 * (l.end - last), 0.15, 0.45), 0, 1);
    hush = x * x * (3 - 2 * x);
  }
  // (a song that stands still holds the frame it was stopped on: the poses, and what the last hits left under the
  // words. Only what would still be fading is gone)
  return { ...g, ...(running ? {} : { press: 0, knock: 0, stamp: 0, shove: 0 }), loud: loudAt(song.loudness, t), lift, near, hush: running ? hush : 0, poses: song.poses };
}

const NO_SECTIONS: readonly Section[] = [];

/** The accents of a song (tests, tools). */
export const accentsOf = (analysis: AudioAnalysis, plan?: Pick<DesignPlan, "sections"> | null): readonly Accent[] => songOf(analysis, plan?.sections ?? NO_SECTIONS).accents;

// ---- a band on stage: what the microphone hears (or somebody counts)

/** A beat is never told earlier than this, s (the longest screen delay that can be set, and drawing the frame). */
export const BEAT_AHEAD_MAX = 0.6;

export interface LiveSound {
  level: number;
  bass: number;
  onset: number;
  /** 0–1 inside the beat; `clock`: a beat to keep even where nothing is heard (the band's MIDI clock, the tempo the operator taps) */
  beat?: number;
  clock?: boolean;
  /** which beat of its bar that is (0–3), where somebody counts them */
  bar?: number | null;
  /** how much further on that beat is than what is heard (s): it is told early where the screen is late, and a drum is not */
  ahead?: number;
  /** 0–1: how loud the music should be here (the section's energy), for a wall that is told the beat and hears nothing */
  expect?: number;
}

const real = (x: unknown): x is number => typeof x === "number" && !Number.isNaN(x);
const maybe = (x: unknown) => x === null || real(x);
const numbers = (x: unknown, keys: readonly string[]) => typeof x === "object" && x !== null && keys.every((k) => real((x as Record<string, unknown>)[k]));
const list = (x: unknown, most: number, is: (v: unknown) => boolean) => Array.isArray(x) && x.length <= most && x.every(is);
const HIT = ["t", "weight", "low", "high", "side", "loud", "attack", "swing", "next"] as const;
const isPosed = (x: unknown) => numbers(x, HIT);
const isAccent = (x: unknown) => numbers(x, [...HIT, "n", "beat", "over", "pose", "drive", "rest"]) && ((x as Accent).posed === null || isPosed((x as Accent).posed));
/** How many of the hits, of the poses and of the bars it has heard an ear keeps. */
const KEEPS = { accents: 64, poses: 601, bars: 4096 } as const;

/** What a beat is worth where only the clock is known: the "one" a full hit, the backbeat less. Kick and snare in turn. */
const COUNTED = [1, 0.7, 0.8, 0.7] as const;
/** A hit this near a counted beat is on it (s): it was heard a little late, and taps are a hand's. */
const ON_COUNT = 0.11;
/** Where nobody counts, what the wall strikes its poses on stands for its bars: they are taken to be this long (s). */
const FREE_BAR = 2;

/**
 * The bars of a band on stage, as they have fallen, for what a wall goes through while nobody sings (poster/plates.ts):
 * the ones somebody counts, else the hits it turned on. `at`: up to when they are known — nothing is counted on in
 * advance, and where the count or the music stops the wall keeps the plate it has.
 */
export interface LiveCount {
  bars: Bars;
  at: number;
}

/**
 * The same motion from what is heard now: a rise of the onset (or of the bass) is a hit. Nothing is known in
 * advance here, so a hit is as strong as it is when it is noticed, and there at once: it is late as it is. Where
 * somebody counts the beats (a clock, the operator's taps) the wall turns with the bar, as it does with a recording.
 */
export class LiveGroove {
  private accents: Accent[] = [];
  private low: { bass: number; onset: number; at: number }[] = [];
  /** the last sound: when it was heard, how loud it was (it is, until the next one), and whether it was one at all */
  private at: number | null = null;
  private here = 0;
  private silent = true;
  private loud = 0;
  private side: 1 | -1 = -1;
  private pose = 0;
  private swing = 0;
  private posed: Posed | null = null;
  private poses: readonly Posed[] = [];
  private drive = 0;
  private rest = 0;
  private n = -1;
  private swung: Swung = { over: 1, at: -Infinity };
  /** the count: how many beats there have been, when the last one fell (s), how long one lasts (s; 0 = not known yet), and the one the wall has turned on */
  private lastBeat = 0;
  private beats = -1;
  private beatAt: number | null = null;
  private period = 0;
  private turned: number | null = null;
  /** when its bars began (s), how long one is, which of the count it is in, and up to when that has been heard */
  private ones: readonly number[] = [];
  private measure = -1;
  private long = 0;
  private known = -Infinity;

  reset() {
    Object.assign(this, new LiveGroove());
  }

  /** All it knows, for a wall that begins to listen later (ear.ts). */
  memory(): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this));
  }

  /** One that goes on from there; null where that is not a memory of one (it comes from another window, which may be older or newer). */
  static from(raw: unknown): LiveGroove | null {
    const live = new LiveGroove();
    const from = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    for (const key of Object.keys(live)) if (!LiveGroove.KNOWS[key]?.(from[key])) return null;
    for (const key of Object.keys(live)) (live as unknown as Record<string, unknown>)[key] = from[key];
    return live;
  }

  private static readonly KNOWS: Readonly<Record<string, (x: unknown) => boolean>> = {
    accents: (x) => list(x, KEEPS.accents, isAccent),
    low: (x) => list(x, 1024, (p) => numbers(p, ["bass", "onset", "at"])),
    at: maybe,
    here: real,
    silent: (x) => typeof x === "boolean",
    loud: real,
    side: (x) => x === 1 || x === -1,
    pose: real,
    swing: real,
    posed: (x) => x === null || isPosed(x),
    poses: (x) => list(x, KEEPS.poses, isPosed),
    drive: real,
    rest: real,
    n: real,
    swung: (x) => numbers(x, ["over", "at"]),
    lastBeat: real,
    beats: real,
    beatAt: maybe,
    period: real,
    turned: maybe,
    ones: (x) => list(x, KEEPS.bars, real),
    measure: real,
    long: real,
    known: real,
  };

  /** (null = none yet) */
  get counts(): LiveCount | null {
    return this.ones.length ? { bars: { starts: this.ones, length: this.long || FREE_BAR }, at: this.known } : null;
  }

  /** One more bar has begun. A count that is put right soon after a one moves that one: it is the same bar. */
  private opens(now: number, length: number) {
    const same = this.ones.length > 0 && now - this.ones[this.ones.length - 1] < 0.6 * length;
    this.ones = [...(same ? this.ones.slice(0, -1) : this.ones), now].slice(-KEEPS.bars);
  }

  /** The count goes on: true on the first reading of a new beat. */
  private count(beat: number, bar: number | null, now: number): boolean {
    const tick = beat < this.lastBeat - 0.5;
    this.lastBeat = beat;
    if (tick) {
      const long = this.beatAt == null ? 0 : now - this.beatAt;
      if (long > 0.18 && long < 2.2) this.period = this.period && Math.abs(long - this.period) < 0.3 * this.period ? lerp(this.period, long, 0.25) : long;
      this.beatAt = now;
      this.beats++;
    }
    // (the nearest that agrees: the bar may be read a moment before or after the beat)
    if (bar != null) this.beats += [0, 1, 2, -1][(((bar - this.beats) % 4) + 4) % 4];
    return tick;
  }

  /** Whether a hit at `now` strikes a new pose. `at`: which beat of the count it belongs to, `onBeat` whether it is on it. */
  private turns(now: number, weight: number, onBeat: boolean, at: number | null): boolean {
    if (weight < 0.2) return false;
    if (!this.posed || now < this.posed.t) return true;
    const since = now - this.posed.t;
    const l = Math.sqrt(this.loud);
    if (at == null || !(this.period > 0)) return since >= lerp(TURN_FREE.calm, TURN_FREE.loud, l);
    if (since < TURN_GAP) return false;
    let every = 2;
    while (every < 16 && every * this.period < lerp(TURN.calm, TURN.loud, l)) every *= 2;
    if (at % every === 0 && at !== this.turned && onBeat) return true;
    // (somebody counts something the band does not play: a wall that waited for it would never turn)
    return since >= 2.5 * every * this.period;
  }

  /** (how loud it is taken to be goes after what is heard: a band that stops, the camera goes back as slowly as it came) */
  private loudAt(now: number): number {
    const dt = this.at == null || now < this.at ? 0 : now - this.at;
    return this.loud + (this.here - this.loud) * (1 - Math.exp(-dt / 0.8));
  }

  /** One more sound, heard at `now` (s, a clock that runs on). */
  hear(sound: LiveSound, now: number) {
    const level = clamp(num(sound.level), 0, 1);
    const bass = clamp(num(sound.bass), 0, 1);
    const onset = clamp(num(sound.onset), 0, 1);
    const beat = clamp(num(sound.beat), 0, 1);
    const bar = typeof sound.bar === "number" && sound.bar >= 0 && sound.bar <= 3 ? Math.floor(sound.bar) : null;
    const clocked = sound.clock === true;
    const counted = clocked || bar != null;
    const deaf = level <= DEAF;
    this.loud = this.loudAt(now);
    this.at = now;
    this.silent = deaf && !clocked;
    this.here = this.silent ? 0 : deaf ? clamp(num(sound.expect ?? 0.8), 0, 1) : level;
    const fell = counted && this.count(beat, bar, now);
    const tick = fell && clocked;
    const measure = Math.floor(this.beats / 4);
    const one = counted && measure > this.measure && this.beats % 4 === 0;
    this.measure = measure;
    if (this.silent) {
      // (what comes after it rises from here: the first hit of a band that has stopped is the one everybody waits for)
      this.low = [{ at: now, bass, onset }];
      return;
    }
    if (counted) {
      // (a hand's tempo wavers. With a length that wavered too the bars would be taken in twos now, and in ones the next moment: plates.ts)
      if (Math.abs(4 * this.period - this.long) > 0.1 * this.long) this.long = 4 * this.period;
      if (one) this.opens(now, 4 * this.period);
      if (one || fell) this.known = now + 0.25 * this.period;
    }
    // (a wall that is only told the beat is as loud as it should be from the first one)
    if (deaf && !this.accents.length) this.loud = this.here;
    const last = this.accents[this.accents.length - 1];
    // (where the states come seldom, a console's window behind another one, the last sound is all there is to rise from)
    const before = this.low[this.low.length - 1];
    this.low = this.low.filter((p) => now - p.at <= 0.12 && p.at <= now);
    if (!this.low.length && before && before.at <= now) this.low = [before];
    const under = (k: "bass" | "onset") => Math.min(1, ...this.low.map((p) => p[k]));
    const up = this.low.length ? onset - under("onset") : 0;
    const boom = this.low.length ? bass - under("bass") : 0;
    this.low.push({ at: now, bass, onset });
    if (last && now < last.t) this.accents = [];
    // Where in its beat a hit falls. The count runs a little ahead of the band where the screen is late: a drum that is
    // heard now belongs to where the count was that long ago
    const long = this.period || 0.5;
    const x = tick ? beat : beat - clamp(num(sound.ahead ?? 0), 0, BEAT_AHEAD_MAX) / long;
    const own = x - Math.floor(x);
    const onBeat = Math.min(own, 1 - own) * long <= ON_COUNT;
    // (with a clock every beat has been struck when it was told: the drum that plays it is the same hit)
    const had = clocked && !tick && onBeat;
    // (and the beat that is coming is told as well: a hit so close before it that both cannot be shown leaves it the wall)
    const soon = clocked && this.period > 0 && !tick && !onBeat && (1 - beat) * long < ACCENT_GAP;
    if (!had && !soon && (!last || now - last.t >= ACCENT_GAP || now < last.t) && (tick || (up > 0.16 && onset > 0.24) || (boom > 0.22 && bass > 0.35))) {
      // (the beat it belongs to: one that is heard just before it is on it)
      const at = counted ? this.beats + Math.floor(x) + (own > 0.5 ? 1 : 0) : null;
      const place = at == null ? null : ((at % 4) + 4) % 4;
      const kick = place != null && place % 2 === 0;
      const told = tick && up <= 0 && boom <= 0;
      const low = told ? (kick ? 1 : 0.2) : clamp(boom / 0.25, 0, 1);
      const high = told ? (kick ? 0.2 : 1) : Math.max(1 - low, clamp((up - boom) / 0.4, 0, 1));
      const weight = clamp(told ? COUNTED[place ?? 0] : Math.max(onset, bass * 0.9, tick ? 0.6 : 0), 0, 1) * heardAt(this.loud);
      if (high > 0.5) this.side = this.side === 1 ? -1 : 1;
      if (this.turns(now, weight, onBeat, at)) {
        this.pose++;
        this.swing = swingOf(weight);
        this.turned = at;
        if (this.posed && now < this.posed.t) this.poses = [];
        this.posed = { t: now, weight, low, high, side: this.side, loud: this.loud, attack: 0, swing: this.swing, next: Infinity };
        // (as many as fall on one sheet: a long solo without a line turns on every bar, and what a sheet has been through is counted from its start)
        this.poses = [...this.poses.slice(1 - KEEPS.poses), this.posed];
        if (!counted) {
          this.opens(now, FREE_BAR);
          this.long = FREE_BAR;
          this.known = now;
        }
      }
      this.drive += weight;
      if (last) this.rest += restOf(last, now);
      if (weight >= STRONG) this.n++;
      const n = Math.max(0, this.n);
      if (last) last.next = now;
      const over = overWith(this.swung, now, weight, counted ? long : null, onBeat);
      if (over) this.swung = { over, at: now };
      // (as many as fall on one sheet: what has fallen on it before that is not counted again)
      this.accents = [...this.accents.slice(1 - KEEPS.accents), { t: now, weight, low, high, side: this.side, loud: this.loud, attack: 0, next: Infinity, n, beat: place ?? n % 4, over, pose: this.pose, swing: this.swing, drive: this.drive, rest: this.rest, posed: this.posed }];
      this.low = [];
    }
  }

  /** The wall's motion at `now` from all that has been heard. Null while that is nothing: no microphone, no clock. */
  read(now: number): Groove | null {
    if (this.silent && !this.accents.length) return null;
    return { ...grooveFrom(this.accents, now), loud: this.loudAt(now), lift: 0, near: 0, hush: 0, poses: this.poses };
  }

  /** Both at once. */
  update(sound: LiveSound | null | undefined, now: number): Groove | null {
    if (!sound) return null;
    this.hear(sound, now);
    return this.read(now);
  }
}
