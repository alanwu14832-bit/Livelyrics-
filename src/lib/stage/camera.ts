// 律動 for the cinema look (round 46). A poster is printed and takes a new pose with a cut; a film is one shot, so
// nothing here jumps, shakes or pumps. The scene's own movement is gathered on the hits: every one pushes it on (a wave
// runs, a tunnel comes nearer, a cloth is drawn through), and until the next it goes slowly. What is lit in the picture
// burns brighter and throws more light with every hit (finish.ts); the one that begins a bar opens the light from one
// side, the next one from the other, and lets go of it slowly; the model turns with them. As the music gets louder the
// camera comes a little nearer. Built the same way by the live stage and by the export. Pure. The pass: scenes/camera.ts.

import { amountOf, LEVELS, type Groove, type GrooveLevel } from "./groove";
import { LIGHT_DOWN, LIGHT_UP } from "./scenes/camera";

export interface CameraDraw {
  /** the picture is shown this many times its size (1 = all of it is seen) */
  zoom: number;
  /** 0–1: how far the light has opened with the last strong hit… */
  light: number;
  /** …from the left (-1) or from the right (1) */
  side: 1 | -1;
  /** 0–1: how much the last low hit still presses, and the last high one, gone before the next: what is lit burns with them */
  low: number;
  high: number;
  /** the model has turned this far from where its camera has it (degrees: to the side, up, leaning) */
  turn: [number, number, number];
  /** the words' box in uv (x0, y0, x1, y1; y up) and how much the light keeps off it, 0–1 */
  box: [number, number, number, number];
  boxAmount: number;
}

/** Seconds of the scene's own clock a full hit is worth: it goes them within a third of a second… */
export const SURGE = 0.75;
/**
 * …and until the next one falls (for a second at most) a full hit slows it by this much. Without that the pushes were
 * lost in the movement that went on anyway: on two of three recordings the picture moved no more on a strong hit than
 * just before it. Slow music gives back what it takes, quick music runs up to twice as fast.
 */
export const LULL = 0.7;
/** How much nearer the camera is in this song's loudest music, on a hit, and at the end of the bar before a louder section. */
export const NEAR = { loud: 0.03, hit: 0.018, lift: 0.02 } as const;
/** How far the model turns (degrees), and how much of that way one full hit is worth (radians of a slow swing). */
export const TURN = { yaw: 8, pitch: 2, step: 0.8 } as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface CameraInput {
  groove: Groove | null | undefined;
  /** the section's reactivity as the stage resolved it (0 = the music does nothing to this picture) */
  reactivity: number | null | undefined;
  /** …and as much of it as the operator left */
  level?: GrooveLevel | null;
  /** everything struck so far (the export: `struckBy` the groove; the live stage: `driven`) */
  drive: number;
  words?: { box: [number, number, number, number]; amount: number } | null;
}

/** What the music does to the finished picture now; null = nothing. */
export function cameraOf(c: CameraInput): CameraDraw | null {
  const g = c.groove;
  const k = amountOf(c.reactivity, c.level);
  if (!g || k <= 0) return null;
  const light = clamp(g.stamp + Math.abs(g.shove), 0, 1) * k;
  const at = Number.isFinite(c.drive) ? c.drive * TURN.step : 0;
  return {
    zoom: 1 + k * (NEAR.loud * clamp(g.loud, 0, 1) + NEAR.hit * light + NEAR.lift * clamp(g.lift, 0, 1)),
    light,
    side: g.pose % 2 ? 1 : -1,
    low: k * clamp(g.press, 0, 1),
    high: k * clamp(Math.abs(g.knock), 0, 1),
    turn: [TURN.yaw * k * Math.sin(at), TURN.pitch * k * Math.sin(0.61 * at), 0],
    box: c.words?.box ?? [0, 0, 0, 0],
    boxAmount: c.words ? clamp(c.words.amount, 0, 1) : 0,
  };
}

/** Clocks wrap to keep float precision in the shaders (as the stage's own do). */
const CLOCK_WRAP = 3600;

/** What the hits have come to. */
export interface Struck {
  /** all of them, added up (groove.ts) */
  drive: number;
  /** how far they have put a scene's clock ahead of its own pace (s) */
  ahead: number;
}

export const UNSTRUCK: Struck = { drive: 0, ahead: 0 };

/** What they have come to at this moment of the song. */
export const struckBy = (g: Pick<Groove, "drive" | "rest"> | null | undefined): Struck => (g ? { drive: g.drive, ahead: SURGE * g.drive - LULL * g.rest } : UNSTRUCK);

/** A scene's clock with the hits that have fallen; it never runs back. A picture the music does nothing to runs on its own clock. */
export function surged(clock: number, ahead: number, reactivity: number | null | undefined, level?: GrooveLevel | null): number {
  if (amountOf(reactivity, level) <= 0 || !Number.isFinite(ahead)) return clock;
  const x = (clock + (level ? LEVELS[level] : 1) * ahead) % CLOCK_WRAP;
  return x < 0 ? x + CLOCK_WRAP : x;
}

/**
 * The live stage's own sum of what is struck: goes on with every hit. When the song is moved, another one is loaded or
 * a microphone takes over, the hits are counted from somewhere else, and the scene must not leap with them.
 */
export function driven(sum: Struck, before: Struck | null, now: Struck | null): Struck {
  if (!before || !now) return sum;
  const by = now.drive - before.drive;
  const on = now.ahead - before.ahead;
  return by >= 0 && by < 3 && Math.abs(on) < 3 ? { drive: sum.drive + by, ahead: sum.ahead + on } : sum;
}

/**
 * What the pass does to a pixel's light (a mirror of the shader for the tests): `l` its luma (display), `u`, `v` where
 * it is, `clear` how much of the light there is at the words.
 */
export function lightGain(l: number, u: number, v: number, d: Pick<CameraDraw, "light" | "side">, clear = 1): number {
  const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const near = 0.78 * (0.5 + d.side * (u - 0.5)) + 0.22 * v;
  const lin = l * l + 0.004;
  const up = smooth(0.2, 0.95, near) * Math.min(LIGHT_UP.most, LIGHT_UP.at / lin);
  const down = (1 - smooth(0, 0.5, near)) * Math.min(LIGHT_DOWN.most, LIGHT_DOWN.at / lin);
  return 1 + d.light * clear * (up - down);
}
