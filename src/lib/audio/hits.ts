// Where the music hits (round 45): a kick, a snare, a struck chord. Read from the curves every stored song
// already has (onset, bass and brightness, 20 values a second) and its beat grid, so a song uploaded long ago
// is read as a new one is. Against attacks found in the sound itself (three recordings) this finds nine of ten
// of the strong ones, half of them within 14 ms of where they are. Pure.

import type { AudioAnalysis } from "../types";

export interface Hit {
  /** song time (s) */
  t: number;
  /** 0–1: how hard, against the song's hardest and what is around it */
  force: number;
  /** 0–1: how much of it lies low (a kick, a bass note)… */
  low: number;
  /** …and how much high (a snare, a clap, a crash) */
  high: number;
}

/** An onset value under this is the tail of something, or noise. */
const FLOOR = 0.12;
/** The onset curve is a maximum over 50 ms: a hit this near a beat, or the middle of one, is on it. */
const SNAP = 0.032;
/** What is around a hit: this long before and after it (s). */
const AROUND = 3;

const cache = new WeakMap<object, readonly Hit[]>();
const NONE: readonly Hit[] = [];
const unit = (x: unknown) => (typeof x === "number" && x > 0 ? Math.min(1, x) : 0);

/** The song's hits in the order they come (made once per analysis). */
export function hitsOf(analysis: AudioAnalysis | null | undefined): readonly Hit[] {
  if (!analysis || !Array.isArray(analysis.onset) || analysis.onset.length < 3) return NONE;
  let hits = cache.get(analysis);
  if (!hits) cache.set(analysis, (hits = read(analysis)));
  return hits;
}

function read(a: AudioAnalysis): Hit[] {
  const rate = a.envelopeRate > 0 ? a.envelopeRate : 20;
  const onset = a.onset;
  const n = onset.length;
  const at = (c: readonly number[] | undefined, i: number) => unit(c?.[Math.max(0, Math.min(n - 1, i))]);
  const span = Math.round(AROUND * rate);
  const beats = a.bpmConfidence >= 0.35 && Array.isArray(a.beats) ? a.beats : [];
  let k = 0;
  const out: Hit[] = [];
  for (let j = 0; j < n; j++) {
    const v = at(onset, j);
    // (the first of a level top, so a hit that fills two values is one hit)
    if (v < FLOOR || (j > 0 && at(onset, j - 1) >= v) || at(onset, j + 1) > v) continue;
    let near = 0;
    for (let i = Math.max(0, j - span); i <= Math.min(n - 1, j + span); i++) if (onset[i] > near) near = onset[i];
    // a hit in a quiet verse is as clear to the ear as one in a chorus: half of its force is against its own surroundings
    const force = Math.min(1, 0.45 * v + 0.55 * (v / Math.max(0.3, unit(near))));
    const rise = (c: readonly number[]) => Math.max(at(c, j), at(c, j + 1)) - Math.min(at(c, j - 1), at(c, j - 2));
    const low = Math.min(1, Math.max(0, rise(a.bass) / 0.3));
    const bright = Math.min(1, Math.max(0, rise(a.brightness) / 0.35));
    let t = j / rate;
    // onto the grid, which is a good deal finer than the curve
    while (k + 1 < beats.length && beats[k + 1] <= t + SNAP) k++;
    if (beats.length > 1) {
      const from = beats[k];
      const next = beats[k + 1] ?? from + (from - (beats[k - 1] ?? from));
      const spots = [from, 0.5 * (from + next), next];
      const best = spots.reduce((p, q) => (Math.abs(q - t) < Math.abs(p - t) ? q : p));
      if (Math.abs(best - t) <= SNAP) t = best;
    }
    const last = out[out.length - 1];
    if (last && t - last.t < 1.5 / rate) {
      // two tops either side of one attack
      if (force > last.force) out[out.length - 1] = { t: last.t, force, low: Math.max(low, last.low), high: Math.max(last.high, bright, 1 - low) };
      continue;
    }
    out.push({ t, force, low, high: Math.max(bright, 1 - low) });
  }
  return out;
}
