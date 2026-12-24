// Pure real-time feature extraction for the live analysers (media element / microphone).
// Kept free of Web Audio so it can be unit tested with synthetic frames.

import type { LiveAudioFeatures } from "../stage/protocol";

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : Number.isFinite(x) ? x : 0);

/** Exponential follower with separate attack/release time constants (seconds). */
function follow(prev: number, target: number, dt: number, attack: number, release: number): number {
  const tau = target > prev ? attack : release;
  if (dt <= 0) return prev;
  if (tau <= 0) return target;
  return prev + (target - prev) * (1 - Math.exp(-dt / tau));
}

export interface AdaptiveRangeOptions {
  /** the window never gets narrower than this (dB) */
  minRange: number;
  initialPeak: number;
  initialFloor: number;
  /** values below this absolute level (dB) read as silence */
  gate: number;
  /** seconds for the peak to relax towards quieter material */
  peakRelease?: number;
  /** seconds for the floor to rise towards louder material */
  floorRise?: number;
}

/**
 * Tracks a running loud reference (instant attack, slow release) and quiet reference (fast
 * fall, slow rise) of a dB signal and maps the current value into 0..1 between them, so the
 * output adapts to any input gain (line-in, room mic, quiet master) within a few seconds.
 */
export class AdaptiveRange {
  private peak: number;
  private floor: number;
  constructor(private readonly o: AdaptiveRangeOptions) {
    this.peak = o.initialPeak;
    this.floor = o.initialFloor;
  }

  update(db: number, dt: number): number {
    const x = Number.isFinite(db) ? db : -200;
    if (x < this.o.gate) {
      // silence: let the references relax slowly but do not learn from it
      const tau = (this.o.peakRelease ?? 8) * 2;
      this.peak = follow(this.peak, this.o.initialPeak, dt, tau, tau);
      return 0;
    }
    this.peak = x > this.peak ? x : follow(this.peak, x, dt, 0, this.o.peakRelease ?? 8);
    this.floor = x < this.floor ? follow(this.floor, x, dt, 0, 0.4) : follow(this.floor, x, dt, this.o.floorRise ?? 6, 0);
    const range = Math.max(this.o.minRange, this.peak - this.floor);
    return clamp01((x - (this.peak - range)) / range);
  }
}

/** what lies this far (dB) below the loudest is the room, and from how far on a sound counts for less */
const ROOM = 37;
const QUIET = 22;

/**
 * The loudest an input has been for some minutes. An adaptive range makes a song of anything that goes on for long
 * enough, the audience and the air conditioning between two songs as well: what lies far below the loudest is that.
 * One of them is kept for an input while it is in use, so the next song's analyser goes on with it (live.ts).
 */
export class Loudest {
  /** dBFS; nobody has played yet: everything is louder than this */
  private db = -60;

  /** How much a sound of `db` (dBFS) counts, `dt` s after the last one: 1 for a band that plays, 0 for the room it plays in. */
  read(db: number, dt: number): number {
    const x = Number.isFinite(db) ? db : -200;
    // (a plug that is pushed in or a squeal is not a band: it takes a while to be loud. While it is quiet hardly
    // anything is forgotten: a break of ten minutes does not make a band of the room)
    if (x > this.db) this.db = Math.min(x, this.db + 3 * dt);
    else this.db = Math.max(x, -60, this.db - (this.db - x < QUIET ? 0.05 : 0.002) * dt);
    return clamp01((ROOM - (this.db - x)) / (ROOM - QUIET));
  }
}

/** One tap of a run: when (s), and which beat of the run it is (a beat somebody left out is counted all the same). */
interface Tap {
  at: number;
  n: number;
}

const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** How long a beat lasts (s) by the line through some taps, at least two of them. */
function beatOf(taps: readonly Tap[]): number {
  const n = mean(taps.map((t) => t.n));
  return taps.reduce((sum, t) => sum + (t.n - n) * t.at, 0) / taps.reduce((sum, t) => sum + (t.n - n) ** 2, 0);
}

/** The taps that lie on the beat most of them keep: without the ones a hand slipped at. */
function steady(taps: readonly Tap[]): Tap[] {
  const each: number[] = [];
  for (let i = 0; i < taps.length; i++) for (let k = 0; k < i; k++) each.push((taps[i].at - taps[k].at) / (taps[i].n - taps[k].n));
  const period = middle(each);
  const from = middle(taps.map((t) => t.at - t.n * period));
  return taps.filter((t) => Math.abs(t.at - t.n * period - from) <= Math.max(0.06, 0.1 * period));
}

/**
 * Gaps alike, far from the beat that is known (`period`, s), are the beat, whatever they have been counted as: a band
 * that goes on at half the speed is not one that leaves out every other beat, and a run that began with a slip (a tap
 * struck twice, one that came late) is not one at twice the tempo. It takes three of them, or two after a single other
 * one: many tap just four times. What came before those taps says nothing about them but which beat of the bar they are.
 */
function recount(taps: Tap[], period: number): Tap[] {
  if (taps.length < 4) return taps;
  const begun = taps.length === 4;
  const same = taps.slice(begun ? -3 : -4);
  const before = taps[taps.length - same.length - 1];
  const gap = (same[same.length - 1].at - same[0].at) / (same.length - 1);
  if (Math.abs(gap / (begun ? same[0].at - before.at : period) - 1) <= 0.25) return taps;
  if (same.some((t, i) => i > 0 && Math.abs(t.at - same[i - 1].at - gap) > 0.15 * gap)) return taps;
  const from = before.n + Math.round((same[0].at - before.at) / gap);
  return same.map((t, i) => ({ at: t.at, n: from + i }));
}

/**
 * The beat under a run of taps, at least two of them: how long one lasts by all that keep it, and when the last one
 * falls (s) by the last four, so that it goes along with a band that gets faster. (A hand wavers by 10 to 20 ms: that
 * leaves a third of a percent of the tempo after eight taps, and a third of that after sixteen.)
 */
function beatUnder(taps: readonly Tap[]): { period: number; at: number } {
  const last = taps[taps.length - 1];
  const period = beatOf(taps);
  return { period, at: mean(taps.slice(-4).map((t) => t.at + (last.n - t.n) * period)) };
}

/**
 * Tap tempo: the steady beat under the last taps; a gap longer than `resetAfter` starts over. The longer somebody taps,
 * the better it is known. Whoever taps begins on the "one", so the taps count the bar as well (round 46): the first of
 * a run is the first beat of a bar of four.
 */
export class TapTempo {
  private taps: Tap[] = [];
  private line: { period: number; at: number } | null = null;
  constructor(
    private readonly resetAfter = 2,
    private readonly maxTaps = 32,
  ) {}

  /** Register a tap at time `now` (seconds). Returns the tapped BPM once two taps exist, else null. */
  tap(now: number): number | null {
    let last: Tap | undefined = this.taps[this.taps.length - 1];
    // ignore bounces (> 300 BPM)
    if (last && now >= last.at && now - last.at < 0.2) return this.bpm;
    if (last && (now - last.at > this.resetAfter || now < last.at)) {
      this.taps = [];
      this.line = null;
      last = undefined;
    }
    const bpm = this.bpm;
    this.taps.push({ at: now, n: last ? last.n + Math.max(1, bpm ? Math.round(((now - last.at) * bpm) / 60) : 1) : 0 });
    if (this.taps.length > this.maxTaps) this.taps.shift();
    if (this.taps.length < 2) return null;
    if (bpm) this.taps = recount(this.taps, 60 / bpm);
    const on = this.taps.length < 4 ? this.taps : steady(this.taps);
    // (three in a row beside the beat: the band has gone over to another tempo, and what was tapped before says nothing
    // about it. No two of them on one: there is no beat yet)
    const moved = on.length < 2 || this.taps.slice(-3).every((t) => !on.includes(t));
    if (moved) this.taps = this.taps.slice(-4);
    const line = beatUnder(moved ? this.taps : on);
    const lastOn = moved ? this.taps[this.taps.length - 1] : on[on.length - 1];
    this.line = { ...line, at: line.at + (this.taps[this.taps.length - 1].n - lastOn.n) * line.period };
    return this.bpm;
  }

  reset(): void {
    this.taps = [];
    this.line = null;
  }

  /** taps in the current run (the last `maxTaps` of them, since the tempo last changed) */
  get count(): number {
    return this.taps.length;
  }

  /** when the last tap was that counted (s; null = none) */
  get last(): number | null {
    return this.taps[this.taps.length - 1]?.at ?? null;
  }

  /** when the beat of that tap falls (s): the hand is a little early or late, the beat under all of the taps is not */
  get on(): number | null {
    return this.line?.at ?? this.last;
  }

  /** which beat of its bar that tap was: 0–3, the first of a run the "one" */
  get beat(): number {
    return (this.taps[this.taps.length - 1]?.n ?? 0) % 4;
  }

  /** the tempo that is tapped, null before two taps (or for what is none) */
  get bpm(): number | null {
    const bpm = this.line && this.line.period > 0 ? 60 / this.line.period : 0;
    return bpm >= 30 && bpm <= 300 ? bpm : null;
  }
}

/** A beat somebody counts: how long one lasts (s; null = not known yet), when one fell (s, on the clock of performance.now) and which of its bar that was (0–3). */
export interface Count {
  period: number | null;
  anchor: number;
  place: number;
}

export interface ExtractorOptions {
  sampleRate: number;
  fftSize: number;
  /** nudge the beat grid towards detected onsets (default true) */
  phaseLock?: boolean;
  /** an input that hears a room (a microphone, a line from the desk) and how loud that has been: what the room does on its own is no music */
  room?: Loudest;
}

/** The change in a steady noise stays below two fifths of what it changes by all the time; a hit is one and a half times that and more. */
const STEADY = 1.5;
/** A hit is known this long after it has sounded (s): it has to stand out in the analyser's window, and to be read. */
const HEARD = 0.02;

/**
 * Turns analyser snapshots (time-domain samples + dB spectrum) into smoothed 0..1 features and
 * a beat phase driven by setBpm / tap tempo, gently phase-locked to detected onsets.
 */
export class LiveFeatureExtractor {
  private readonly binHz: number;
  private readonly bassBins: number;
  private readonly fluxBins: number;
  private prevSpectrum: Float32Array | null = null;
  private lastTime: number | null = null;
  private readonly levelRange = new AdaptiveRange({ minRange: 24, initialPeak: -16, initialFloor: -46, gate: -70 });
  private readonly bassRange = new AdaptiveRange({ minRange: 24, initialPeak: -20, initialFloor: -52, gate: -85 });
  private level = 0;
  private bass = 0;
  private onset = 0;
  private fluxMean = 0;
  private fluxPeak = 1;
  private prevOnsetRaw = 0;
  private lastOnsetAt = -Infinity;
  private period: number | null = null;
  /** the tempo somebody has given (s a beat): what is heard corrects it, and does not run away with it */
  private told: number | null = null;
  private anchor: number | null = null;
  private readonly taps = new TapTempo();
  /** which beat of its bar the anchor is (null = nobody has counted) */
  private place: number | null = null;
  private readonly phaseLock: boolean;
  private readonly room: Loudest | null;

  constructor(opts: ExtractorOptions) {
    this.binHz = opts.sampleRate / opts.fftSize;
    const nBins = opts.fftSize / 2;
    this.bassBins = Math.max(1, Math.min(nBins, Math.round(150 / this.binHz)));
    this.fluxBins = Math.max(2, Math.min(nBins, Math.round(8000 / this.binHz)));
    this.phaseLock = opts.phaseLock ?? true;
    this.room = opts.room ?? null;
  }

  /** current tempo in BPM (0 when none is set) */
  get bpm(): number {
    return this.period ? 60 / this.period : 0;
  }

  setBpm(bpm: number, now: number): void {
    if (!Number.isFinite(bpm) || bpm <= 0) {
      this.period = this.told = null;
      return;
    }
    this.period = this.told = 60 / Math.min(300, Math.max(20, bpm));
    if (this.anchor == null) this.anchor = now;
  }

  /** Manual beat: re-anchors the phase to the beat that is tapped and updates the tapped tempo. */
  tap(now: number): void {
    const bpm = this.taps.tap(now);
    if (this.taps.last !== now) return; // a bounce
    if (bpm != null) this.period = this.told = 60 / bpm;
    this.anchor = this.taps.on;
    this.place = this.taps.beat;
  }

  /** Keep the beat that somebody else counts; null = nobody does any more (the tempo stays, the bar is not known). */
  follow(count: Count | null): void {
    this.taps.reset();
    this.place = count?.place ?? null;
    if (!count) return;
    // (the tempo that was given before, told again with a new "one": what has been heard since knows it better)
    if (count.period && count.period !== this.told) this.period = this.told = count.period;
    this.anchor = count.anchor;
  }

  /** The beat of the bar that is running (0–3), once somebody has tapped; null before. */
  beatOfBar(now: number): number | null {
    if (this.place == null || !this.period || this.anchor == null) return null;
    return (((this.place + Math.floor((now - this.anchor) / this.period)) % 4) + 4) % 4;
  }

  beatPhase(now: number): number {
    if (this.period && this.anchor != null) {
      const x = (now - this.anchor) / this.period;
      const f = x - Math.floor(x);
      return clamp01(f);
    }
    // no tempo: a saw that restarts on every detected onset (fully decayed when nothing happens)
    if (!Number.isFinite(this.lastOnsetAt)) return 1;
    return clamp01((now - this.lastOnsetAt) / 0.5);
  }

  /** Features for a silent frame (analyser unavailable / disposed), keeping the beat clock running. */
  silent(now: number, ahead = 0): LiveAudioFeatures {
    this.lastTime = now;
    this.level = this.bass = this.onset = 0;
    return { level: 0, bass: 0, onset: 0, ...this.beat(now, ahead) };
  }

  /** The beat `ahead` seconds from now, where a tempo is counted; without one a beat is only known once it is heard. */
  private beat(now: number, ahead: number): Pick<LiveAudioFeatures, "beatPhase" | "bar"> {
    const at = this.period && this.anchor != null ? now + ahead : now;
    const bar = this.beatOfBar(at);
    return { beatPhase: this.beatPhase(at), ...(bar != null ? { bar } : {}) };
  }

  process(timeDomain: Float32Array, spectrumDb: Float32Array, now: number, ahead = 0): LiveAudioFeatures {
    const dt = this.lastTime == null ? 1 / 60 : Math.min(0.5, Math.max(0, now - this.lastTime));
    this.lastTime = now;

    let ss = 0;
    for (let i = 0; i < timeDomain.length; i++) {
      const v = timeDomain[i];
      if (Number.isFinite(v)) ss += v * v;
    }
    const levelDb = 20 * Math.log10(Math.sqrt(ss / Math.max(1, timeDomain.length)) + 1e-9);

    let bassPower = 0;
    for (let k = 1; k < this.bassBins && k < spectrumDb.length; k++) {
      const db = spectrumDb[k];
      if (Number.isFinite(db)) bassPower += 10 ** (db / 10);
    }
    const bassDb = 10 * Math.log10(bassPower + 1e-12);

    // log-spectral flux (dB rises per bin), half-wave rectified
    let flux = 0;
    const prev = this.prevSpectrum;
    const bins = Math.min(this.fluxBins, spectrumDb.length);
    if (prev && prev.length === spectrumDb.length) {
      for (let k = 1; k < bins; k++) {
        const a = Math.max(-100, Number.isFinite(spectrumDb[k]) ? spectrumDb[k] : -100);
        const b = Math.max(-100, Number.isFinite(prev[k]) ? prev[k] : -100);
        if (a > b) flux += a - b;
      }
      flux /= bins;
      prev.set(spectrumDb);
    } else {
      this.prevSpectrum = Float32Array.from(spectrumDb);
    }

    // (a range that adapts makes a song of whatever goes on for long enough: how much of this one is the band's)
    const near = this.room ? this.room.read(levelDb, dt) : 1;
    const level01 = this.levelRange.update(levelDb, dt) * near;
    const bass01 = this.bassRange.update(bassDb, dt) * near;
    this.level = follow(this.level, level01, dt, 0.03, 0.25);
    this.bass = follow(this.bass, bass01, dt, 0.025, 0.2);

    // adaptive onset scaling: running mean, decaying peak of the excess
    this.fluxMean = follow(this.fluxMean, flux, dt, 0.6, 0.6);
    const excess = Math.max(0, flux - this.fluxMean);
    this.fluxPeak = Math.max(0.5, excess > this.fluxPeak ? excess : follow(this.fluxPeak, excess, dt, 0, 4));
    const full = this.room ? Math.max(this.fluxPeak, STEADY * this.fluxMean) : this.fluxPeak;
    const onsetRaw = level01 > 0 ? clamp01(excess / full) * near : 0;
    this.onset = Math.max(onsetRaw, this.onset * Math.exp(-dt / 0.12));

    if (onsetRaw >= 0.5 && onsetRaw > this.prevOnsetRaw && now - this.lastOnsetAt >= 0.1) this.onOnset(now);
    this.prevOnsetRaw = onsetRaw;

    return { level: clamp01(this.level), bass: clamp01(this.bass), onset: clamp01(this.onset), ...this.beat(now, ahead) };
  }

  private onOnset(now: number): void {
    this.lastOnsetAt = now;
    if (!this.phaseLock || !this.period || this.anchor == null) return;
    // pull the grid a little towards onsets that land near a predicted beat, and its tempo a little less
    const x = (now - HEARD - this.anchor) / this.period;
    const beats = Math.round(x);
    const err = x - beats;
    if (Math.abs(err) > 0.2) return;
    // (counted on from this beat: a corrected tempo must not move the ones that are long over)
    this.anchor += (beats + 0.2 * err) * this.period;
    if (this.place != null) this.place = (((this.place + beats) % 4) + 4) % 4;
    if (this.told == null) return;
    const period = this.period * (1 + (0.02 * err) / Math.max(1, beats));
    this.period = Math.min(this.told * 1.06, Math.max(this.told * 0.94, period));
  }
}
