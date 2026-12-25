// The song's bars (round 45). The analysis finds the beats, not which of them is the "one"; counted from wherever a
// section happens to be marked, every section had bars of its own. Here one count runs through the whole song: the
// kick and the bass say where the bar begins, the snare where it does not, and most sections start on one. A
// tracker that drops or adds a beat somewhere is followed (the count slips there, once). Four beats a bar. Pure.

import type { AudioAnalysis } from "../types";
import { hitsOf } from "./hits";

export interface Bars {
  /** when each bar begins (s), from before the song's start to past its end */
  starts: readonly number[];
  /** the usual length of a bar (s) */
  length: number;
}

const BEATS = 4;
/** A hit this near a beat is on it (s). */
const ON = 0.07;
/** What it takes to believe that the count has slipped: as much as this many clear beats that say so. */
const SLIP = 7;

const median = (list: readonly number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

const cache = new WeakMap<object, WeakMap<object, Bars | null>>();
const NO_MARKS: readonly { start: number }[] = [];

/** `sections`: where the song's sections start (most of them on a bar). Null = the song has no grid. Made once per song and set of sections. */
export function barsOf(analysis: AudioAnalysis | null | undefined, sections: readonly { start: number }[] = NO_MARKS): Bars | null {
  if (!analysis) return null;
  let of = cache.get(analysis);
  if (!of) cache.set(analysis, (of = new WeakMap()));
  let bars = of.get(sections);
  if (bars === undefined) of.set(sections, (bars = read(analysis, sections)));
  return bars;
}

function read(a: AudioAnalysis, sections: readonly { start: number }[]): Bars | null {
  const bpm = Number.isFinite(a.bpm) && a.bpm > 30 && a.bpm < 300 ? a.bpm : 0;
  let beats: number[] = Array.isArray(a.beats) ? a.beats.filter((b) => Number.isFinite(b)) : [];
  const end = Math.max(a.duration || 0, beats[beats.length - 1] ?? 0, sections[sections.length - 1]?.start ?? 0);
  if (beats.length < 2) {
    if (!bpm) return null;
    beats = Array.from({ length: Math.min(4000, Math.ceil((end * bpm) / 60) + 2) }, (_, i) => (i * 60) / bpm);
  }
  const n = beats.length;
  const period = median(beats.slice(1).map((b, i) => b - beats[i]));
  if (!(period > 0.1)) return null;

  // what is heard on each beat: how much of it low, how much high
  const low = new Float64Array(n);
  const high = new Float64Array(n);
  const hits = hitsOf(a);
  let j = 0;
  for (let i = 0; i < n; i++) {
    while (j < hits.length && hits[j].t < beats[i] - ON) j++;
    for (let k = j; k < hits.length && hits[k].t <= beats[i] + ON; k++) {
      // (how low it goes is measured on the bass itself. Weighed with the force of the whole stroke, a kick under a
      // snare would beat the same kick alone, and a song with one on every beat would be counted from its backbeat)
      low[i] = Math.max(low[i], hits[k].low);
      high[i] = Math.max(high[i], hits[k].force * hits[k].high);
    }
  }
  // a section that starts by a beat speaks for it (the song's own start says nothing)
  const mark = new Float64Array(n);
  const marks = [...(Array.isArray(a.sections) ? a.sections : []), ...sections];
  for (const s of marks) {
    if (!(s?.start > 0.5)) continue;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(beats[i] - s.start) < Math.abs(beats[best] - s.start)) best = i;
    const off = Math.abs(beats[best] - s.start) / period;
    if (off < 0.35) mark[best] = Math.min(2, mark[best] + 1.2 * (1 - off / 0.35));
  }

  // the likeliest count: each beat is one more than the one before, or the count has slipped
  const score = (i: number, state: number) =>
    state === 0 ? 1.1 * low[i] + 0.25 * high[i] + mark[i] : state === 2 ? 0.75 * low[i] + 0.2 * high[i] : 0.55 * high[i];
  // (with nothing at all to go by: from the first beat)
  let best = Array.from({ length: BEATS }, (_, s) => score(0, s) + (s === 0 ? 1e-3 : 0));
  const from: Uint8Array[] = [];
  for (let i = 1; i < n; i++) {
    const back = new Uint8Array(BEATS);
    const next: number[] = [];
    let top = 0;
    for (let s = 1; s < BEATS; s++) if (best[s] > best[top]) top = s;
    for (let s = 0; s < BEATS; s++) {
      const before = (s + BEATS - 1) % BEATS;
      const slips = best[top] - SLIP > best[before];
      back[s] = slips ? top : before;
      next.push((slips ? best[top] - SLIP : best[before]) + score(i, s));
    }
    from.push(back);
    best = next;
  }
  let state = 0;
  for (let s = 1; s < BEATS; s++) if (best[s] > best[state]) state = s;
  const ones: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    if (state === 0) ones.push(beats[i]);
    if (i > 0) state = from[i - 1][state];
  }
  ones.reverse();
  // (where the count slipped two ones may lie closer than a bar: the later one is the one)
  const starts: number[] = [];
  for (const t of ones) {
    if (starts.length && t - starts[starts.length - 1] < 2.5 * period) starts.pop();
    starts.push(t);
  }
  const length = BEATS * period;
  if (!starts.length) starts.push(beats[0]);
  // carried on past both ends
  while (starts[0] > -length) starts.unshift(starts[0] - length);
  while (starts[starts.length - 1] < end + 2 * length) starts.push(starts[starts.length - 1] + length);
  return { starts, length };
}

/** Which beat of its bar is running at `t` (0–3; null = there are no bars). */
export function beatOfBar(bars: Bars | null, t: number): number | null {
  if (!bars) return null;
  const b = barAt(bars, t);
  const long = (bars.starts[b + 1] ?? bars.starts[b] + bars.length) - bars.starts[b];
  return Math.min(3, Math.max(0, Math.floor((4 * (t - bars.starts[b])) / Math.max(0.1, long) + 1e-3)));
}

/** The bar that is running at `t`: the last one that has begun (0 = the first in the list). */
export function barAt(bars: Bars, t: number): number {
  let lo = 0;
  let hi = bars.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars.starts[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
