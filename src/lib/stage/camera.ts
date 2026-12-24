// 律動 for the cinema look (round 46). A poster is printed and takes a new pose with a cut; a film is one shot, so
// nothing here jumps, shakes or pumps. The scene's own movement is gathered on the hits: every one pushes it on (a wave
// runs, a tunnel comes nearer, a cloth is drawn through), and until the next it goes slowly. What is lit in the picture
// burns brighter and throws more light with every hit (finish.ts); the one that begins a bar opens the light from one
// side, the next one from the other, and lets go of it slowly; where the picture is dark that light is two lamps that
// strike down through the air. The model turns with them, what hangs or stands loose on
// it swings over with every beat, and its lamps take the hits (sculpture/pose.ts). As the music gets louder the camera
// comes a little nearer. Built the same way by the live stage and by the export. Pure. The pass: scenes/camera.ts.

import type { RGB } from "./color";
import { amountOf, LEVELS, type Groove, type GrooveLevel } from "./groove";
import { HUSH, HUSH_MOST, LAMPS, LIGHT_DOWN, LIGHT_UP } from "./scenes/camera";

export interface CameraDraw {
  /** the picture is shown this many times its size (1 = all of it is seen) */
  zoom: number;
  /** 0–1: how far the light has opened with the last strong hit… */
  light: number;
  /** …from the left (-1) or from the right (1) */
  side: 1 | -1;
  /** 0–1: how bright the lamps above the frame burn on that side: with that hit, and again, less, with every one until the next… */
  beam: number;
  /** …and how far they have swung away as the light lets go */
  fan: number;
  /** 0–1: how far the picture's light has sunk in the last beat before a louder section, which then begins in full light */
  hush: number;
  /** 0–1: how much the last low hit still presses, and the last high one, gone before the next: what is lit burns with them */
  low: number;
  high: number;
  /** the model has turned this far from where its camera has it (degrees: to the side, up, leaning) */
  turn: [number, number, number];
  /** -1…1: what can swing on it is over on one side with one beat, on the other with the next */
  sway: number;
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

/**
 * A light as strong as the eye takes it: half the light is much more than half as bright. The hits of a song come to a
 * fifth or a third of a full one here (weight, share, level); taken as they were, nobody saw them on a dark picture.
 */
export const seen = (x: number): number => clamp(x, 0, 1) ** 0.6;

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
  // the last beat before a louder section: the lamps go out on it and strike no more, whatever the drums still play;
  // the first beat of the new one has them all back
  const last = clamp(g.lift, 0, 1) > 0.99;
  const on = last ? clamp(1 - 3 * clamp(g.hush, 0, 1), 0, 1) : 1;
  const open = clamp(g.stamp + Math.abs(g.shove), 0, 1);
  const low = last ? 0 : clamp(g.press, 0, 1);
  const high = last ? 0 : clamp(Math.abs(g.knock), 0, 1);
  const at = Number.isFinite(c.drive) ? c.drive * TURN.step : 0;
  return {
    zoom: 1 + k * (NEAR.loud * clamp(g.loud, 0, 1) + NEAR.hit * k * open + NEAR.lift * clamp(g.lift, 0, 1)),
    light: k * seen(open * on),
    side: g.pose % 2 ? 1 : -1,
    beam: k * (0.6 + 0.4 * clamp(g.loud, 0, 1)) * seen(Math.max(open * on, 0.7 * low + 0.5 * high)),
    fan: 1 - open,
    hush: k * clamp(g.hush, 0, 1),
    low: k * seen(low),
    high: k * seen(high),
    turn: [TURN.yaw * k * Math.sin(at), TURN.pitch * k * Math.sin(0.61 * at), 0],
    sway: k * (0.4 + 0.6 * clamp(g.loud, 0, 1)) * clamp(g.sway, -1.2, 1.2),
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

/** The lamps' light at a place on the wall, 0–1 (a mirror of the shader's `lamps`): `aspect` the wall's width in heights of it. */
export function lampsAt(u: number, v: number, aspect: number, d: Pick<CameraDraw, "side" | "fan">): number {
  const x = LAMPS.x * aspect - d.side * (u - 0.5) * aspect;
  const y = LAMPS.y - v;
  const a = Math.atan2(x, y);
  const one = (a - LAMPS.look[0] + LAMPS.away[0] * d.fan) / LAMPS.wide[0];
  const two = (a - LAMPS.look[1] - LAMPS.away[1] * d.fan) / LAMPS.wide[1];
  const t = clamp((LAMPS.reach - Math.hypot(x, y)) / (LAMPS.reach - LAMPS.near), 0, 1);
  return t * t * (3 - 2 * t) * (LAMPS.power[0] * Math.exp(-one * one) + LAMPS.power[1] * Math.exp(-two * two));
}

/** The lamps' colour (linear): the song's own, a little paler, and as bright to the eye as any other would be. */
export function lampColour(colour: RGB): RGB {
  const lin = colour.map((x) => clamp(Number.isFinite(x) ? x : 0, 0, 1) ** 2);
  const top = Math.max(...lin, 1e-4);
  const pale = lin.map((x) => 0.3 + (0.7 * x) / top);
  const y = 0.2126 * pale[0] + 0.7152 * pale[1] + 0.0722 * pale[2];
  return pale.map((x) => Math.min(2.6, (0.8 * x) / y)) as RGB;
}

/** The light (linear) the lamps add to a pixel whose luma (display) is `l`. */
export const lampLight = (l: number, u: number, v: number, aspect: number, d: Pick<CameraDraw, "beam" | "side" | "fan">): number => (d.beam * lampsAt(u, v, aspect, d) * LAMPS.most * LAMPS.most) / (l * l + LAMPS.most);

/** What the last beat before a louder section leaves of a pixel (display) whose luma is `l` (a mirror of the shader for the tests). */
export const hushGain = (l: number, hush: number): number => Math.sqrt(1 - hush * Math.min(1 - HUSH * HUSH, HUSH_MOST / Math.max(l * l, 1e-5)));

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
