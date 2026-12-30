// 後製 (round 35): what the finish pass is given for a frame, built the same way by the live stage
// and by the export, and a mirror of its compose maths for the tests. Shaders:
// src/lib/stage/scenes/finish.ts.

import type { ProjectOutput } from "@/lib/types";
import type { CameraDraw } from "./camera";
import { FINISH_CORE, FINISH_DENSITY, FINISH_FLOOR, FINISH_HIT, FINISH_KNEE, FINISH_TINT_MIX } from "./scenes/finish";
import { clearOfWords, type HandOver } from "./scenes/words-mask";
import type { Sculpture } from "./sculpture/spec";
import { handOver, type WordsPlace } from "./words-place";

type RGB = readonly [number, number, number];

export interface FinishDraw {
  /** 0..1 light spilling off the lit shapes */
  glow: number;
  /** 0..1 wide soft light across the frame */
  mist: number;
  /** 0..1 light carried by the air, away from where the frame's light gathers (round 40) */
  shaft: number;
  /** 0..1 the tone curve, the shadows' lean and the saturation */
  grade: number;
  /** the spread light's lean (the look's accent), scaled to luma 1 */
  tint: [number, number, number];
  /** the shadows' lean (the look's ground colour), scaled to luma 1 */
  shadow: [number, number, number];
  /** the words' box in uv (x0, y0, x1, y1; y up) */
  lyricBox: [number, number, number, number];
  /** 0..1 how much of the added light the box takes out */
  lyricAmount: number;
  /** the light's way there from the line before (words-place.ts) */
  lyricOver?: HandOver;
}

/** The words the light keeps off: `amount` of them is on the wall, at `place`. */
export interface FinishWords {
  place: WordsPlace;
  amount: number;
  /** the words are drawn by the type pass, which keeps its own contrast: the box takes out less */
  typeLayer: boolean;
}

const W: RGB = [0.2126, 0.7152, 0.0722];
const luma = (c: RGB) => c[0] * W[0] + c[1] * W[1] + c[2] * W[2];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** No channel of a lean goes past this multiple of neutral. */
const LEAN_MAX = 2.4;

/** A colour as a lean: scaled to luma 1, pulled toward neutral when it is nearly grey or nearly black, and held to a gentle chroma. */
export function leanOf(color: RGB, strength = 1): [number, number, number] {
  const l = luma(color);
  if (!(l > 0.004)) return [1, 1, 1];
  const top = Math.max(color[0], color[1], color[2]);
  const bottom = Math.min(color[0], color[1], color[2]);
  const chroma = top > 0 ? (top - bottom) / top : 0;
  const k = clamp01(strength) * smoothstep(0.05, 0.3, chroma);
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    // no channel leans further than 2.2× or below 0.35×: a saturated blue ground must not turn the shadows neon
    const scaled = Math.min(2.2, Math.max(0.35, color[i] / l));
    out[i] = 1 + (scaled - 1) * k;
  }
  let n = luma(out);
  let lean: [number, number, number] = [out[0] / n, out[1] / n, out[2] / n];
  // bringing a dark hue (blue, violet) up to luma 1 can push its channel far out: pull the whole lean in
  const top2 = Math.max(lean[0], lean[1], lean[2]);
  if (top2 > LEAN_MAX) {
    const pull = (LEAN_MAX - 1) / (top2 - 1);
    lean = [1 + (lean[0] - 1) * pull, 1 + (lean[1] - 1) * pull, 1 + (lean[2] - 1) * pull];
    n = luma(lean);
    lean = [lean[0] / n, lean[1] / n, lean[2] / n];
  }
  return lean;
}

/** 後製 is on unless the song's output turned it off. */
export function finishEnabled(output: Pick<ProjectOutput, "finish"> | null | undefined): boolean {
  return output?.finish !== false;
}

/**
 * The finish for a frame. `colorway`: the look's [ground, primary, accent] as display sRGB 0..1.
 * `energy` 0..1 (the section's): a chorus spills a little more light than a verse.
 */
export function finishFor(opts: {
  colorway: readonly [RGB, RGB, RGB];
  energy: number;
  /** 0..1 how much of the light the air carries away from it (`streamsFrom`), all of it when not given */
  streams?: number;
  words: FinishWords;
}): FinishDraw {
  const e = clamp01(Number.isFinite(opts.energy) ? opts.energy : 0.5);
  const { place, amount, typeLayer } = opts.words;
  return {
    glow: 0.85 + 0.3 * e,
    mist: 0.3 + 0.1 * e,
    shaft: (0.35 + 0.35 * e) * clamp01(opts.streams ?? 1),
    grade: 1,
    tint: leanOf(opts.colorway[2]),
    shadow: leanOf(opts.colorway[0]),
    lyricBox: place.box ?? [0, 0, 0, 0],
    lyricAmount: place.box ? clamp01(amount) * (typeLayer ? 0.7 : 1) : 0,
    lyricOver: handOver(place),
  };
}

/** What the light does in this moment. */
export interface FinishLight extends Pick<FinishDraw, "glow" | "mist" | "shaft"> {
  /** …and what the hits add to those three where there is little light around (scenes/finish.ts, FINISH_HIT) */
  more: [number, number, number];
  /** 0..1 how much brighter what is lit burns, likewise */
  hit: number;
}

/**
 * 律動: the finish's light with the hits in it. A low one (a kick) swells wide and soft through the air, a high one (a
 * snare) flares close to the lit shapes and down the shafts.
 */
export function litBy(f: Pick<FinishDraw, "glow" | "mist" | "shaft">, music: Pick<CameraDraw, "low" | "high"> | null | undefined): FinishLight {
  const of = (x: number | undefined) => (typeof x === "number" && Number.isFinite(x) ? clamp01(x) : 0);
  const low = of(music?.low);
  const high = of(music?.high);
  return {
    glow: f.glow,
    mist: f.mist,
    shaft: f.shaft,
    more: [f.glow * (0.8 * low + 0.9 * high), f.mist * (1.6 * low + 0.3 * high), f.shaft * (0.8 * low + 1.2 * high)],
    hit: clamp01(low + high),
  };
}

/** The share of a picture pixel's linear light that goes into the glow (the down pass's knee). */
export function brightShare(linearLuma: number): number {
  return smoothstep(FINISH_KNEE[0], FINISH_KNEE[1], linearLuma);
}

/** How much of the added light survives at `uv` (1 well away from the words' box, 1 − amount on it) on a wall `aspect` wide. */
export function clearanceAt(f: Pick<FinishDraw, "lyricBox" | "lyricAmount" | "lyricOver">, u: number, v: number, aspect = 16 / 9): number {
  return clearOfWords([u, v], f.lyricBox, f.lyricAmount, aspect, f.lyricOver);
}

/**
 * The compose pass for one pixel (without the dither): `base` is the picture (display sRGB),
 * `glow`, `mist` and `shaft` the blurred and carried light there (linear), `clear` the words' clearance (clearanceAt),
 * `all` the luma of all the light around it (the mist holds only what is above the knee).
 */
export function finishPixel(base: RGB, glow: RGB, mist: RGB, f: Pick<FinishDraw, "glow" | "mist" | "shaft" | "grade" | "tint" | "shadow"> & Partial<Pick<FinishLight, "hit" | "more">>, clear = 1, shaft: RGB = [0, 0, 0], all = luma(mist)): [number, number, number] {
  // the hit: what is lit burns brighter, the more the less light there is around it
  const still = base.map((v) => v * v) as [number, number, number];
  const alone = Math.min(1, FINISH_HIT.room / (all + 0.0005));
  const burn = 1 + (f.hit ?? 0) * clear * FINISH_HIT.most * alone * smoothstep(0.003, 0.05, luma(still));
  const [glows, mists, shafts] = [f.glow, f.mist, f.shaft].map((v, i) => v + (f.more?.[i] ?? 0) * alone);
  const own0 = still.map((v) => Math.min(1, v * burn)) as [number, number, number];
  // a thin light burns hotter in its core
  const core = smoothstep(0.08, 0.5, luma(own0) - 1.6 * luma(mist)) * FINISH_CORE * f.grade;
  const top = Math.max(...own0);
  const lin0 = own0.map((v) => v + (top - v) * core);
  // only the light the pixel does not already have (a flat field gains nothing)
  let spread: number[] = [0, 1, 2].map((i) => {
    const own = lin0[i];
    // busy light backs off (the wide blur's luma): with a lot of light around, the spread lifts the dark less
    return ((Math.max(glow[i] - own, 0) * glows + Math.max(mist[i] - own, 0) * mists + Math.max(shaft[i] - own, 0) * shafts) * clear) / (1 + FINISH_DENSITY * luma(mist));
  });
  // faint tails fade to nothing: black stays black away from the lit shapes
  const gate = smoothstep(0, FINISH_FLOOR, luma(spread as unknown as RGB));
  spread = spread.map((v) => v * gate);
  const sl = luma(spread as unknown as RGB);
  spread = spread.map((s, i) => s + (sl * f.tint[i] - s) * FINISH_TINT_MIX);
  let col = [0, 1, 2].map((i) => {
    const lin = lin0[i];
    return Math.sqrt(clamp01(lin + spread[i] * (1 - lin)));
  });
  let l = luma(col as unknown as RGB);
  const low = 1 - smoothstep(0.25, 0.55, l);
  col = col.map((c) => c + (c * c * (3 - 2 * c) - c) * 0.26 * f.grade * low);
  l = luma(col as unknown as RGB);
  const lean = smoothstep(0.015, 0.1, l) * (1 - smoothstep(0.22, 0.5, l));
  col = col.map((c, i) => c + (l * f.shadow[i] - c) * 0.16 * f.grade * lean);
  const g = luma(col as unknown as RGB);
  col = col.map((c) => g + (c - g) * (1 + 0.1 * f.grade));
  return [clamp01(col[0]), clamp01(col[1]), clamp01(col[2])];
}

/** A look's part in the finish: its colorway as display sRGB, its section's energy and how much its light streams. */
export interface FinishLook {
  colorway: readonly [RGB, RGB, RGB];
  energy: number;
  /** `streamsFrom`; 1 when not given */
  streams?: number;
}

/**
 * Light streams from what shines, not from what is lit. A 立體主角 without a lamp of its own throws none: a guitar's
 * white plate or a paper wing would only drag pale smears into the dark beside it.
 */
export function streamsFrom(model: Pick<Sculpture, "lights"> | null | undefined): number {
  return model && !model.lights.length ? 0 : 1;
}

/**
 * The finish across a section change: the two looks' colours and energy meet along the transition's
 * progress (0 = the outgoing look, 1 = the incoming one), so the light never steps.
 */
export function finishBetween(current: FinishLook, previous: FinishLook | null, progress: number | null, words: FinishWords): FinishDraw {
  const p = previous && progress != null ? clamp01(progress) : 1;
  const from = previous ?? current;
  const mixc = (a: RGB, b: RGB): RGB => [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p];
  return finishFor({
    colorway: [mixc(from.colorway[0], current.colorway[0]), mixc(from.colorway[1], current.colorway[1]), mixc(from.colorway[2], current.colorway[2])],
    energy: from.energy + (current.energy - from.energy) * p,
    streams: (from.streams ?? 1) + ((current.streams ?? 1) - (from.streams ?? 1)) * p,
    words,
  });
}
