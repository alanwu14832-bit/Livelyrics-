// Tap tempo + beat clock for LIVE mode without a microphone: the operator taps T on the beat;
// the steady beat under the taps gives the tempo and the phase, better the longer it is tapped.
// The first tap of a run is the first beat of a bar (round 46), so the bar is known as well.
// Pure (times in seconds are passed in).

import { TapTempo, type Count } from "@/lib/audio/live-features";

export class TapClock {
  private readonly taps: TapTempo;
  private period: number | null = null;
  private anchor: number | null = null;
  /** which beat of its bar the anchor is (null = nobody has counted) */
  private place: number | null = null;

  constructor(resetAfter = 2, maxTaps = 32) {
    this.taps = new TapTempo(resetAfter, maxTaps);
  }

  /** Register a tap at `now` (s). Returns the current tempo (BPM) or null before two taps. */
  tap(now: number): number | null {
    const tapped = this.taps.tap(now);
    // (switch bounce is not a tap)
    if (this.taps.last !== now) return this.bpm;
    // (two or three taps know a tempo to some percent: one that is known already, and nearly the same, is the better one)
    const known = tapped != null && this.period != null && this.taps.count < 4 && Math.abs((this.period * tapped) / 60 - 1) < 0.08;
    if (tapped != null && !known) this.period = 60 / tapped;
    this.anchor = this.taps.on;
    this.place = this.taps.beat;
    return this.bpm;
  }

  /** Seed a tempo (e.g. the analysed studio BPM) without taps; keeps an existing anchor. */
  setBpm(bpm: number, now: number): void {
    if (!Number.isFinite(bpm) || bpm <= 0) return;
    this.period = 60 / Math.min(300, Math.max(20, bpm));
    if (this.anchor == null) this.anchor = now;
  }

  get bpm(): number | null {
    return this.period ? Math.round((60 / this.period) * 10) / 10 : null;
  }

  /** taps in the current run */
  get count(): number {
    return this.taps.count;
  }

  /** What has been tapped, for somebody else to keep (the microphone's analyser); null before the first tap. */
  get counted(): Count | null {
    return this.anchor == null || this.place == null ? null : { period: this.period, anchor: this.anchor, place: this.place };
  }

  /** 0..1 position inside the beat, or null without a tempo. */
  phase(now: number): number | null {
    if (!this.period || this.anchor == null) return null;
    const x = (now - this.anchor) / this.period;
    return x - Math.floor(x);
  }

  /** The beat of the bar that is running (0–3), or null while nobody has tapped one. */
  beat(now: number): number | null {
    if (this.place == null || !this.period || this.anchor == null) return null;
    return (((this.place + Math.floor((now - this.anchor) / this.period)) % 4) + 4) % 4;
  }

  reset(): void {
    this.taps.reset();
    this.period = null;
    this.anchor = null;
    this.place = null;
  }
}
