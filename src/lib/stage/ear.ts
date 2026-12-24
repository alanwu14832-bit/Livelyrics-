// What a wall hears of a band on stage (round 46). The console listens, and says thirty times a second how loud it is,
// how deep and how hard something was struck; what a wall makes of that (which sound is a hit, which pose it strikes
// and from which side, where the bars are: groove.ts) was worked out by every window on its own frames. Two
// projections of one song, and the console's preview beside them, struck their poses on different hits and from
// different sides: each had begun to listen at another moment, and looked at the sound at others. So the ear goes with
// the states (protocol.ts, createStageStore): it takes its steps at the moments they were sent, the same ones in every
// window, however often that window draws. A window that opens later is given the console's ear, with the project. Pure.

import { LiveGroove, type Groove, type LiveCount, type LiveSound } from "./groove";

/**
 * A sound is looked at once more this long after it was sent (s), unless a newer one has come by then: a hit right at the
 * end of the gap after the last one (ACCENT_GAP) would otherwise be answered a state later, or not at all (one in twelve
 * of the hits of three recordings).
 */
const AGAIN = 1 / 60;

const SILENCE: LiveSound = { level: 0, bass: 0, onset: 0 };

/** All an ear knows, as one window tells it another. */
export interface EarMemory {
  /** the song it has listened to, and since when (s, the clock the states are sent by) */
  id: string;
  since: number;
  heard: unknown;
  /** the last sound, where it has not been looked at again yet */
  again: { sound: LiveSound; at: number } | null;
}

export class StageEar {
  private id = "";
  private since = Infinity;
  private live = new LiveGroove();
  private again: EarMemory["again"] = null;

  /** Nothing has been heard yet (of `id`). */
  forget(id = "") {
    this.id = id;
    this.since = Infinity;
    this.live = new LiveGroove();
    this.again = null;
  }

  /** What is heard of song `id` in the state that was sent at `at` (s). Null: the wall goes by the song itself there, not by ear. */
  hear(id: string, sound: LiveSound | null, at: number) {
    if (id !== this.id) this.forget(id);
    this.look(at);
    this.again = sound && { sound, at: at + AGAIN };
    if (sound) this.since = Math.min(this.since, at);
    if (this.since < Infinity) this.live.hear(sound ?? SILENCE, at);
  }

  private look(now: number) {
    const again = this.again;
    if (!again || now < again.at) return;
    this.again = null;
    this.live.hear(again.sound, again.at);
  }

  /** What the wall does with it at `now` (s, the clock the states are sent by). Null while nothing has been heard: no microphone, no clock. */
  read(now: number): Groove | null {
    this.look(now);
    return this.live.read(now);
  }

  /** The bars that have been counted, or taken from the hits (null = none yet). */
  get counts(): LiveCount | null {
    return this.live.counts;
  }

  /** (null = there is nothing to tell) */
  memory(): EarMemory | null {
    return this.since < Infinity ? { id: this.id, since: this.since, heard: this.live.memory(), again: this.again } : null;
  }

  /** Goes on from what another window has heard. Of the same song, whoever has listened longer knows more: a console that was reloaded turns no wall round. */
  recall(memory: EarMemory | null | undefined) {
    if (!memory || (memory.id === this.id && memory.since > this.since)) return;
    const live = LiveGroove.from(memory.heard);
    if (!live) return;
    this.id = memory.id;
    this.since = memory.since;
    this.live = live;
    this.again = memory.again;
  }
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** An ear's memory from the wire: null for anything that is not one. */
export function sanitizeEar(raw: unknown): EarMemory | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || !finite(raw.since) || !isRecord(raw.heard)) return null;
  // (what is in a sound is looked at where it is heard, what is in a memory where it is taken over: groove.ts)
  const again = isRecord(raw.again) && isRecord(raw.again.sound) && finite(raw.again.at) ? { sound: raw.again.sound as unknown as LiveSound, at: raw.again.at } : null;
  return { id: raw.id, since: raw.since, heard: raw.heard, again };
}
