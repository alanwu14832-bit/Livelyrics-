// Picture and sound at the same moment (round 46).
//
// The stage is drawn for one moment of the song, and between that moment and what a hall sees and hears lie two
// delays the console used to ignore:
//
//  - The sound. The song plays through the browser's audio engine (audio/live.ts), and the player's clock says which
//    sample went into it, not which one leaves the loudspeaker: some 10–50 ms later on the computer's own output,
//    100–300 ms later over Bluetooth. The engine knows how long (AudioContext baseLatency + outputLatency).
//  - The picture. A frame is seen about two screen refreshes after it was drawn, and a projector, a LED processor,
//    a television or a wireless link then takes its own time. No page can ask them for it: the operator says it.
//
// So the wall is drawn a little ahead of the player's clock, or, over Bluetooth, a little behind it, and a drum and
// the picture it moves arrive together. People notice a picture that comes later than its sound from about 45 ms on
// (ITU-R BT.1359). The delay belongs to the rig and not to a song: one number for this browser, whatever is played.

/** what the browser itself needs to show a frame it has drawn, s (two refreshes at 60 Hz) */
export const DRAW_DELAY = 0.033;
/** the longest screen delay that can be set, s */
export const SCREEN_DELAY_MAX = 0.5;
export const SCREEN_DELAY_STEP = 0.01;
/** a sound output that says it is later than this is not believed, s */
export const SOUND_DELAY_MAX = 0.4;
/** beyond this the wall is too far ahead for what is measured now to belong to it, s */
export const AHEAD_OF_HEARING = 0.06;

const range = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo);

/** 0–0.5 s on a 1 ms grid. */
export function clampScreenDelay(seconds: number): number {
  return Math.round(range(seconds, 0, SCREEN_DELAY_MAX) * 1000) / 1000;
}

/**
 * How much further on in the song than the player's clock the wall is drawn, s: what the screen takes, less what the
 * sound still takes (0 = nobody knows, or the sound does not come from this computer). Negative when the sound is later.
 */
export function pictureLead(screen: number, sound = 0): number {
  return DRAW_DELAY + clampScreenDelay(screen) - range(sound, 0, SOUND_DELAY_MAX);
}

/**
 * The song's time `lead` further on. Inside a looped section (`loop`: its start, and where playback jumps back) the
 * wall goes round with the sound: never a glimpse of the section behind the loop, nor of the one before it.
 */
export function ahead(t: number, lead: number, duration = 0, loop: { start: number; end: number } | null = null): number {
  let at = t + lead;
  if (loop && loop.end > loop.start && t >= loop.start && t < loop.end) {
    if (at >= loop.end) at = loop.start + ((at - loop.end) % (loop.end - loop.start));
    else at = Math.max(at, loop.start);
  }
  return Math.max(0, duration > 0 ? Math.min(at, Math.max(t, duration)) : at);
}

/** a song's clock that is this far (s) from where it should have run to has been moved */
const MOVED = 0.3;

/**
 * Where in the song the sound now runs from: where it was started, or gone to. A loudspeaker that comes late is still
 * silent just after that, and the wall, drawn for what is heard, would show the moment before it: a blink of the last
 * section, or of the last line. It waits on the frame that was gone to instead.
 */
export class RunsFrom {
  private last: { t: number; now: number } | null = null;
  private from = 0;

  /** `t`: the song's time (s) at `now` (s, any steady clock); `runs`: it is running; `rate`: how fast. */
  read(t: number, now: number, runs: boolean, rate = 1): number {
    const last = this.last;
    if (!runs || !last || !(Math.abs(t - (last.t + (now - last.now) * rate)) < MOVED)) this.from = t;
    this.last = runs ? { t, now } : null;
    return this.from;
  }
}

/** A counted beat `lead` seconds further on: where in the beat, and in which beat of its bar (0–3). */
export function beatAhead<B extends { beatPhase: number; bar?: number }>(beat: B, bpm: number | null | undefined, lead: number): B {
  if (!bpm || !(bpm > 0) || !Number.isFinite(lead)) return beat;
  const x = beat.beatPhase + (lead * bpm) / 60;
  const whole = Math.floor(x);
  return { ...beat, beatPhase: x - whole, ...(beat.bar != null ? { bar: (((beat.bar + whole) % 4) + 4) % 4 } : {}) };
}

/** another loudspeaker, not the wobble of a reading, s */
const JUMP = 0.04;
/** how slowly the wobble is followed, s */
const SETTLE = 2;

/** What the audio engine says about its output wobbles by some milliseconds from one look to the next; a change of loudspeaker is a jump. */
export class SoundDelay {
  private value = 0;
  private at = Number.NEGATIVE_INFINITY;

  /** `reading`: the engine's own estimate, s; `now` in s. */
  read(reading: number, now: number): number {
    const r = range(reading, 0, SOUND_DELAY_MAX);
    const dt = now - this.at;
    this.at = now;
    if (!(dt >= 0 && dt < 1) || Math.abs(r - this.value) > JUMP) this.value = r;
    else this.value += (r - this.value) * (1 - Math.exp(-dt / SETTLE));
    return this.value;
  }
}

/** What was measured, given out again when it is heard (a loudspeaker that comes `late` s after the engine). */
export class HeardLater<T> {
  private readonly line: Array<{ at: number; value: T }> = [];

  through(value: T, now: number, late: number): T {
    const line = this.line;
    if (line.length && now < line[line.length - 1].at) line.length = 0;
    line.push({ at: now, value });
    const from = now - Math.max(0, late);
    // (the last one that is old enough; the ones before it are never asked for again)
    while (line.length > 1 && line[1].at <= from) line.shift();
    return line[0].value;
  }

  clear(): void {
    this.line.length = 0;
  }
}

// ---------------------------------------------------------------------------
// The screen's delay: one number for this browser, shared by every console in it
// ---------------------------------------------------------------------------

export const SCREEN_DELAY_KEY = "livelyrics:console:screen-delay";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadScreenDelay(store: StorageLike | null = storage()): number {
  try {
    return clampScreenDelay(Number.parseFloat(store?.getItem(SCREEN_DELAY_KEY) ?? "0"));
  } catch {
    return 0;
  }
}

let known: number | null = null;
let listening = false;
const listeners = new Set<() => void>();

function tell(): void {
  for (const l of [...listeners]) l();
}

/** The delay that is set, s (0 until somebody sets one). Another tab's change counts at once. */
export function screenDelay(): number {
  if (!listening && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    listening = true;
    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== SCREEN_DELAY_KEY) return;
      known = null;
      tell();
    });
  }
  known ??= loadScreenDelay();
  return known;
}

export function setScreenDelay(seconds: number, store: StorageLike | null = storage()): void {
  const next = clampScreenDelay(seconds);
  if (next === screenDelay()) return;
  known = next;
  try {
    store?.setItem(SCREEN_DELAY_KEY, String(next));
  } catch {
    /* a blocked or full storage: the setting holds until the page is closed */
  }
  tell();
}

/** For useSyncExternalStore. */
export function onScreenDelay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
