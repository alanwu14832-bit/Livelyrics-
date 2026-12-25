// 律動 for the cinema look (round 46). A poster is printed and takes a new pose with a cut; a film is one shot, so
// nothing here jumps, shakes or pumps. The scene's own movement is gathered on the hits: every one pushes it on (a wave
// runs, a tunnel comes nearer, a cloth is drawn through), and until the next it goes slowly. What is lit in the picture
// burns brighter and throws more light with every hit (finish.ts); the one that begins a bar opens the light from one
// side, the next one from the other, and lets go of it slowly; where the picture is dark that light is two lamps that
// strike down through the air. The model turns with them, what hangs or stands loose on
// it swings over with every beat, and its lamps take the hits (sculpture/pose.ts). As the music gets louder the camera
// comes a little nearer. Built the same way by the live stage and by the export. Pure. The pass: scenes/camera.ts.

import type { RGB } from "./color";
import type { FinishDraw } from "./finish";
import { amountOf, LEVELS, shareOf, type Groove, type GrooveLevel } from "./groove";
import { HUSH, HUSH_MOST, LAMPS, LIGHT_DOWN, LIGHT_UP } from "./scenes/camera";
import type { HandOver } from "./scenes/words-mask";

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
  /** 0–1: as much of all this as the operator leaves */
  share: number;
  /** the model has turned this far from where its camera has it (degrees: to the side, up, leaning) */
  turn: [number, number, number];
  /** -1…1: what can swing on it is over on one side with one beat, on the other with the next */
  sway: number;
  /** the words' box in uv (x0, y0, x1, y1; y up) and how much the light keeps off it, 0–1 */
  box: [number, number, number, number];
  boxAmount: number;
  /** …and its way there from the line before (words-place.ts) */
  over?: HandOver;
}

/** Seconds of the scene's own clock a full hit is worth: it goes them within a third of a second… */
export const SURGE = 0.75;
/**
 * …and until the next one falls (for a second at most) a full hit slows it by this much. Without that the pushes were
 * lost in the movement that went on anyway: on two of three recordings the picture moved no more on a strong hit than
 * just before it. Slow music gives back what it takes, quick music runs up to twice as fast. (Both for a scene that goes
 * at least this many of its seconds in one by itself: a slower one is pushed and held back less, `takes`.)
 */
export const LULL = 0.7;
/**
 * How much nearer the camera is in this song's loudest music, and at the end of the bar before a louder section. Never on
 * a hit: that is a picture that pumps, and it was tried — 1.8 % on every strong hit changed nothing in how much the
 * picture answers three real recordings (×1.89, ×1.86, ×1.80 with it; ×1.89, ×1.85, ×1.79 without).
 */
export const NEAR = { loud: 0.03, lift: 0.02 } as const;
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
  level?: GrooveLevel | number | null;
  /** 0–1: how much of a picture there is at all (`pictureOf`; missing = all of it): lamps that struck across a black wall would be all there is on it. They are light and it is a share of the colour, so it goes into them squared. */
  picture?: number;
  /** everything struck so far (the export: `struckBy` the groove; the live stage: `driven`) */
  drive: number;
  /** the words as the finish keeps its light off them */
  words?: Pick<FinishDraw, "lyricBox" | "lyricAmount" | "lyricOver"> | null;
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
    // (never back on the first beat of the louder section: it is let go of over the bars that follow)
    zoom: 1 + k * (NEAR.loud * clamp(g.loud, 0, 1) + NEAR.lift * clamp(g.near, 0, 1)),
    light: k * seen(open * on),
    side: g.pose % 2 ? 1 : -1,
    beam: clamp(c.picture ?? 1, 0, 1) ** 2 * k * (0.6 + 0.4 * clamp(g.loud, 0, 1)) * seen(Math.max(open * on, 0.7 * low + 0.5 * high)),
    fan: 1 - open,
    hush: k * clamp(g.hush, 0, 1),
    low: k * seen(low),
    high: k * seen(high),
    share: shareOf(c.level),
    turn: [TURN.yaw * k * Math.sin(at), TURN.pitch * k * Math.sin(0.61 * at), 0],
    sway: k * (0.4 + 0.6 * clamp(g.loud, 0, 1)) * clamp(g.sway, -1.2, 1.2),
    ...clearOf(c.words),
  };
}

/** Where the camera's light makes way: for these words, or for none (the export draws one moment with them and without). */
export const clearOf = (words: CameraInput["words"]): Pick<CameraDraw, "box" | "boxAmount" | "over"> => ({
  box: words?.lyricBox ?? [0, 0, 0, 0],
  boxAmount: words ? clamp(words.lyricAmount, 0, 1) : 0,
  over: words?.lyricOver,
});

/** Where the music's clock is cut, the camera is where it now belongs this much later (s). */
export const GOES = 0.6;

/** The way there: how much of what the wall showed before the cut is still in it, all of it in the frame of the cut and nothing after `GOES`. */
class Way {
  private left = 0;
  step(cut: boolean, dt: number): number {
    this.left = cut ? 1 : Math.max(0, this.left - Math.max(0, dt) / GOES);
    return this.left * this.left * (3 - 2 * this.left);
  }
  done(): void {
    this.left = 0;
  }
}

/** A camera that does nothing. */
const RESTS: CameraDraw = { zoom: 1, light: 0, side: 1, beam: 0, fan: 1, hush: 0, low: 0, high: 0, share: 0, turn: [0, 0, 0], sway: 0, box: [0, 0, 0, 0], boxAmount: 0 };

/**
 * A film is one shot, whatever the operator does with the song. Where its clock is cut (another place is gone to, a
 * looped section begins again, a microphone takes over, a held picture is let go) the music is somewhere else in one
 * frame, and so it is where it sets in or stops altogether (the first beat somebody counts, a section it does nothing
 * to). The camera and the model go there from where they are; what only a hit lights is gone with its hit.
 */
export class OneShot {
  private shown: CameraDraw = RESTS;
  private off: Pick<CameraDraw, "zoom" | "hush" | "share" | "turn" | "sway"> = RESTS;
  private way = new Way();
  /** whether the music did anything to the picture in the last frame (null = there was none) */
  private heard: boolean | null = null;

  /** What is shown of `now` (`cameraOf`) in this frame, `dt` seconds after the last one; `cut`: the clock was cut between them. */
  go(now: CameraDraw | null, cut: boolean, dt: number): CameraDraw | null {
    const to = now ?? RESTS;
    const goes = cut || (this.heard != null && this.heard !== (now != null));
    this.heard = now != null;
    if (goes) {
      const was = this.shown;
      this.off = { zoom: was.zoom - to.zoom, hush: was.hush - to.hush, share: was.share - to.share, turn: [0, 1, 2].map((i) => was.turn[i] - to.turn[i]) as CameraDraw["turn"], sway: was.sway - to.sway };
    }
    const k = this.way.step(goes, dt);
    if (k <= 0) {
      this.shown = to;
      return now;
    }
    this.shown = {
      ...to,
      zoom: to.zoom + k * this.off.zoom,
      hush: clamp(to.hush + k * this.off.hush, 0, 1),
      share: clamp(to.share + k * this.off.share, 0, 1),
      turn: to.turn.map((x, i) => x + k * this.off.turn[i]) as CameraDraw["turn"],
      sway: to.sway + k * this.off.sway,
    };
    return this.shown;
  }

  /** A stage that is asked for one moment of the song shows that moment, wherever it stood before. */
  at(now: CameraDraw | null): CameraDraw | null {
    this.way.done();
    this.heard = now != null;
    this.shown = now ?? RESTS;
    return now;
  }
}

/** The same way for numbers that are read off the song's clock: how far the song has come, how far a piece has opened. */
export class Carried {
  private shown: readonly number[] | null = null;
  private off: readonly number[] = [];
  private way = new Way();

  /** What is shown of `to` in this frame, `dt` seconds after the last one; `cut`: it is read somewhere else than before. */
  go(to: readonly number[], cut: boolean, dt: number): readonly number[] {
    const was = this.shown;
    const goes = cut && was?.length === to.length;
    if (goes) this.off = was!.map((x, i) => x - to[i]);
    const k = this.way.step(goes, dt);
    this.shown = k > 0 && this.off.length === to.length ? to.map((x, i) => x + k * this.off[i]) : to;
    return this.shown;
  }

  /** It is there at once, whatever was shown before (null: there is nothing to come from). */
  at<T extends readonly number[] | null>(to: T): T {
    this.way.done();
    this.shown = to;
    return to;
  }
}

/**
 * How much of a picture is on the wall: none in a section that is black on purpose (全黑), and as much as 畫面強度
 * (`master`) leaves of any other; from one section to the next as far as the change has come.
 */
export function pictureOf(scene: string, before: string | null | undefined, progress: number | null | undefined, master = 1): number {
  const has = (s: string) => (s === "blackout" ? 0 : 1);
  const p = before == null || progress == null ? 1 : clamp(progress, 0, 1);
  return clamp(master, 0, 1) * (before == null ? has(scene) : has(before) + (has(scene) - has(before)) * p);
}

/** What a picture is to the camera and the finish: a scene; a 雕塑 (lit and finished by its own pass, never enlarged); a 看板 (printed, with the music in its own drawing); or no picture at all. */
export type Picture = "scene" | "piece" | "sheet" | "black";

export interface PictureShares {
  /** 0–1: how much of the picture that is on the wall is a scene: it has the camera's way, the lamps and the finish */
  scene: number;
  /** …and how much of it is no 看板: the light opens over it, and sinks before a louder section */
  film: number;
  /** 0–1: how much of the wall this section's photograph is laid over: a 看板 has it printed on itself, and a black wall before that has none */
  laid: number;
}

/**
 * One picture goes over into another of its kind most of the time. But a scene key lays a scene over a 雕塑 or a 看板 and
 * key 0 takes it away again: what only the one gets comes and goes with it, along the change, and not in its first
 * frame. A black wall is as what it came from.
 */
export function sharesOf(now: Picture, before: Picture | null | undefined, progress: number | null | undefined): PictureShares {
  const x = before == null || progress == null ? 1 : clamp(progress, 0, 1);
  const p = x * x * (3 - 2 * x);
  const of = (kind: Picture) => (now === kind ? p : 0) + (before === kind ? 1 - p : 0);
  const some = 1 - of("black");
  return {
    scene: some > 1e-6 ? of("scene") / some : 1,
    film: some > 1e-6 ? 1 - of("sheet") / some : 1,
    laid: now === "sheet" ? of("scene") + of("piece") : 1 - of("sheet"),
  };
}

/** Clocks wrap to keep float precision in the shaders (as the stage's own do). */
const CLOCK_WRAP = 3600;

/** What the hits have come to. */
export interface Struck {
  /** all of them, added up (groove.ts) */
  drive: number;
  /** how far they have put a scene's clock ahead of its own pace (s), if it takes all of them */
  ahead: number;
}

export const UNSTRUCK: Struck = { drive: 0, ahead: 0 };

/** What they have come to at this moment of the song. */
export const struckBy = (g: Pick<Groove, "drive" | "rest"> | null | undefined): Struck => (g ? { drive: g.drive, ahead: SURGE * g.drive - LULL * g.rest } : UNSTRUCK);

/**
 * What of that (0–1) a scene takes that goes `rate` of its seconds in one by itself (director.ts, `clockRate`): nothing
 * where the music does nothing to the picture, as much as the operator left, and less where it is slow. A calm scene
 * stays calm that way, and between two hits it goes slower but never backwards. What is taken is added up as the song
 * goes: with another section, or another setting, the scene goes on from where it is.
 */
export const takes = (rate: number, reactivity: number | null | undefined, level?: GrooveLevel | number | null): number =>
  amountOf(reactivity, level) > 0 ? shareOf(level) * clamp(rate / LULL, 0, 1) || 0 : 0;

/**
 * How much of the beat's own punch (uPulse, uBass, uOnset) still reaches a picture: all of it while the operator leaves
 * anything, for the picture weighs it with its reactivity, and that carries the setting; none of it once it is off.
 */
export const punchOf = (share: number): number => clamp(share / LEVELS.soft, 0, 1);

/** A scene's clock with what it has taken. */
export function surged(clock: number, ahead: number): number {
  if (!Number.isFinite(ahead)) return clock;
  const x = (clock + ahead) % CLOCK_WRAP;
  return x < 0 ? x + CLOCK_WRAP : x;
}

/**
 * The live stage's own sum of what is struck, and of what the scene took of it (`share`, from `takes`): goes on with
 * every hit. When the song is moved, another one is loaded or a microphone takes over, the hits are counted from
 * somewhere else, and the scene must not leap with them.
 */
export function driven(sum: Struck, before: Struck | null, now: Struck | null, share = 1): Struck {
  if (!before || !now) return sum;
  const by = now.drive - before.drive;
  const on = now.ahead - before.ahead;
  return by >= 0 && by < 3 && Math.abs(on) < 3 ? { drive: sum.drive + by, ahead: sum.ahead + share * on } : sum;
}

/**
 * A box of the wall (uv) as it lies in the picture before the camera shows that `zoom` times as large. The words are
 * laid on afterwards and stay where they are: what makes way for them in the picture, or takes their shape, does so
 * where they will be.
 */
export const underLens = (box: readonly number[], zoom: number): [number, number, number, number] =>
  (zoom > 1 ? box.map((v) => (v - 0.5) / zoom + 0.5) : [...box]) as [number, number, number, number];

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
