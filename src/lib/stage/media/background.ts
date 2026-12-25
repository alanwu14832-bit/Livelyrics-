// AI 背景圖 on the stage: which generated still shows, how strongly, and where the words clear it.
// One source of truth for the live StageEngine and the export's OfflineStage: both call the same
// pure steps once per frame with their own dt, so the projection and the exported video match
// frame for frame.
//
// - Gate: a still is only drawn through the LED safety pass with its flash measurement (the
//   renderer refuses it otherwise). backgroundsCanShow says whether a project's settings allow it,
//   so the panels can say so before anyone pays for an image.
// - Choice: by plan section, floor(sectionIndex × n / sectionCount), so a change lands on a section
//   boundary and holds while the operator holds, loops, freezes or scrubs a section.
// - Opacity (the shader's uBackgroundAmt): the look's own darkness (a blackout look is 0, tweened
//   across a director transition), the console's 畫面強度 (live), a 1 s fade-in when a still first
//   becomes available and a 0.5 s dip through 0 when the still changes. On the live stage the still
//   on screen also dips out (0.25 s) when it is deleted or switched off, when the gate closes and
//   when the last still goes (stepLiveBackground). The 黑場 (B) overlay covers the canvas, still
//   included, like the scene.
// - Motion (round 33): a still may have a generated motion clip (stageMotionOf). The clip loops behind
//   the scene in the still's place and goes through exactly the same tint, cap, clearance and safety
//   pass. Around the loop point the picture dissolves to the still itself (motionSeam), so the loop has
//   no seam whatever the clip's last frame is; a clip that is not ready, or fails, is simply the still.
// - Clearance: the words' box (the type layer's readable and display words, or the measured DOM
//   lyric box) eased like the scene programs' knockout — fast attack, slow release, edges that grow
//   fast and shrink slowly — and grown by the shader's feather, so full clearance covers the text
//   box ± 0.02 (what scripts/legibility.cjs measures) whatever the image holds.
// - Plate (round 36): with `output.backdrop = "plate"` the still is the main picture outside the
//   words' box: its own tones up to PLATE_LUMA_CAP, half its own colour and half the look's, the
//   scene's shapes riding on it a little dimmed. The gate, the choice by section, the fades, the
//   clearance and the safety pass are the texture's; only the compose differs (uBackgroundPlate).

import type { Asset } from "@/lib/types";
import { isAiStill, isStageBackground, MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import type { BackgroundDraw } from "../gl/renderer";
import type { RGB } from "../color";
import type { ActiveSafety } from "../safety";
import type { MediaPixels } from "./draw";
import { fitScale } from "./model";

/** x0, y0, x1, y1 as fractions of the canvas (y down unless a name says uv). */
export type Box = [number, number, number, number];

/** The words' box is grown by this (uv) on the CPU before the media shader's wordsMask falls away from it. */
export const BACKGROUND_FEATHER = 0.055;
/** The still's brightest contribution (sRGB luma): the scene programs' knockout level, under the wall's "lit" 0.2. */
export const BACKGROUND_LUMA_CAP = 0.16;
/**
 * Round 36, the still as the main picture ("plate"): its brightest contribution (sRGB luma, before the
 * LED cap). Bright enough to carry the frame, well under the lyric ink, and all of it leaves the
 * words' box like the texture does.
 */
export const PLATE_LUMA_CAP = 0.55;
/** How much of the plate is the still's own colour; the rest is its tones in the look's primary and accent. */
export const PLATE_OWN_COLOUR = 0.5;
/** The plate's tones are lifted by this before the cap: a generated still is usually darker than a stage picture. */
export const PLATE_GAIN = 1.2;
/**
 * The plate leaves the words' box completely, like the texture, but comes back over this distance
 * (fractions of the frame's height, rounded corners): a soft dark around the words, not a rectangle.
 */
export const PLATE_FEATHER = 0.22;
/** The scene's own light where the plate shows: its shapes ride on the picture instead of covering it. */
export const PLATE_SCENE = 0.8;
/** A change of 底紋 / 主畫面 on the live stage eases over this long (s). */
export const PLATE_EASE_SECONDS = 0.6;
/** Below this opacity the still is not drawn at all (the frame is the scene's own). */
export const BACKGROUND_MIN_AMOUNT = 0.01;
/** Lyric clearance: time constants (s) of the attack and the release, like the scene's koMask. */
export const CLEAR_ATTACK = 0.05;
export const CLEAR_RELEASE = 0.25;
/** A still that first becomes available fades in over this long (s). */
export const FADE_IN_SECONDS = 1;
/** A change of still dips to 0 over this long and comes back over as long again (s). */
export const SWITCH_SECONDS = 0.25;
/** The DOM lyric box (legacy lyric styles) is re-measured at most this often, or when the line changes (ms). */
export const LEGACY_BOX_MS = 200;

const clamp01 = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Stills can show with these LED safety settings: safe mode on with its flash limiter (the measured pass). */
export function backgroundsCanShow(safety: Pick<ActiveSafety, "on" | "flashLimit"> | null | undefined): boolean {
  return !!safety && safety.on === true && safety.flashLimit === true;
}

/** The generated stills the stage may draw, in stored order (malformed entries are skipped, never thrown on). */
export function stageBackgrounds(project: { assets?: unknown } | null | undefined): Asset[] {
  const list: unknown[] = project && Array.isArray(project.assets) ? project.assets : [];
  const out: Asset[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const asset = raw as Asset;
    if (typeof asset.id !== "string" || !asset.id || !isStageBackground(asset)) continue;
    out.push(asset);
    if (out.length >= MAX_AI_BACKGROUNDS) break;
  }
  return out;
}

/**
 * Every generated still with its file and on/off state, whether the still is the main picture, and
 * whether 後製 is off: part of the render caches' keys (key still, style frames).
 */
export function backgroundsKey(project: { assets?: unknown; output?: { backdrop?: unknown; finish?: unknown } | null } | null | undefined): string {
  const list: unknown[] = project && Array.isArray(project.assets) ? project.assets : [];
  const parts: string[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Asset;
    if (typeof a.id !== "string" || !isAiStill(a)) continue;
    parts.push(`${a.id}:${typeof a.file === "string" ? a.file : ""}:${a.stageOff === true ? 0 : 1}`);
  }
  const output = project?.output;
  return `${parts.join(",")}${output?.backdrop === "plate" ? "|plate" : ""}${output?.finish === false ? "|plain" : ""}`;
}

/** Which of n stills a section shows (-1 when there are none): the song's sections split into n runs. */
export function backgroundIndex(sectionIndex: number | null | undefined, sectionCount: number, n: number): number {
  if (!(n >= 1)) return -1;
  const stills = Math.floor(n);
  const count = Number.isFinite(sectionCount) ? Math.floor(sectionCount) : 0;
  if (count <= 0 || typeof sectionIndex !== "number" || !Number.isFinite(sectionIndex)) return 0;
  const i = Math.min(count - 1, Math.max(0, Math.floor(sectionIndex)));
  return Math.min(stills - 1, Math.floor((i * stills) / count));
}

/** 1 for a lit look, 0 for a blackout look; across a transition it follows the director's progress. */
export function sceneLight(current: string, previous: string | null | undefined, progress: number | null | undefined): number {
  const on = (scene: string) => (scene === "blackout" ? 0 : 1);
  const c = on(current);
  if (previous == null || progress == null || !Number.isFinite(progress)) return c;
  const p = on(previous);
  return p + (c - p) * smooth(progress);
}

// ---------------------------------------------------------------------------
// the still on screen: fade in, dip on a change

export interface BackgroundFade {
  /** the still on screen (asset id), null = none */
  id: string | null;
  /** 0..1 linear ramp of its opacity */
  level: number;
  /** seconds the current rise takes (a first appearance is slower than a switch) */
  rise: number;
}

export const NO_FADE: BackgroundFade = { id: null, level: 0, rise: FADE_IN_SECONDS };

/**
 * One frame of the still's fade. `want` is the still the section asks for, when its pixels are
 * there (null otherwise). A new still dips the old one to 0 over SWITCH_SECONDS, then rises over as
 * long again; a still that appears where none was fades in over FADE_IN_SECONDS. dt <= 0 (the first
 * frame, the start of a pre-roll) settles at once.
 */
export function stepFade(prev: BackgroundFade, want: string | null, dt: number): BackgroundFade {
  if (!(dt > 0)) return { id: want, level: want ? 1 : 0, rise: FADE_IN_SECONDS };
  let { id, level, rise } = prev;
  if (want !== id) {
    if (id == null) {
      id = want;
      level = 0;
      rise = FADE_IN_SECONDS;
    } else {
      // a dip: coming back (the same still asked for again mid-dip, or the next one) is as fast as going down
      level -= dt / SWITCH_SECONDS;
      if (level > 0) return { id, level, rise: SWITCH_SECONDS };
      return { id: want, level: 0, rise: want ? SWITCH_SECONDS : FADE_IN_SECONDS };
    }
  }
  if (id == null) return NO_FADE;
  return { id, level: Math.min(1, level + dt / Math.max(1e-3, rise)), rise };
}

// ---------------------------------------------------------------------------
// lyric clearance

export interface Clearance {
  /** the box being cleared (fractions, y down), held after the words go */
  box: Box | null;
  /** 0..1 how much of the still is taken out inside it */
  amount: number;
}

export const NO_CLEARANCE: Clearance = { box: null, amount: 0 };

const approach = (cur: number, target: number, dt: number, tau: number) => target + (cur - target) * Math.exp(-dt / tau);

function validBox(b: Box | null | undefined): Box | null {
  if (!b || b.length !== 4 || !b.every((v) => Number.isFinite(v))) return null;
  return b[2] > b[0] && b[3] > b[1] ? b : null;
}

/**
 * One frame of the words' clearance. While a line shows and its box is known the amount rises with
 * CLEAR_ATTACK; otherwise it falls with CLEAR_RELEASE over the last box. A box edge that grows the box
 * moves with the attack, one that shrinks it with the release, so a new line elsewhere is covered at
 * once and the old place lets the still back in slowly. Nothing is ever cleared without a box (no
 * fallback to the whole placement area). dt <= 0 settles at once.
 */
export function stepClearance(prev: Clearance, textBox: Box | null, showing: boolean, dt: number): Clearance {
  const box = validBox(textBox);
  const target = showing && box ? 1 : 0;
  if (!(dt > 0)) return { box: box ? [...box] : prev.box, amount: target };
  let next = prev.box;
  if (box) {
    if (!next || prev.amount < 0.01) next = [...box];
    else
      next = [
        approach(next[0], box[0], dt, box[0] < next[0] ? CLEAR_ATTACK : CLEAR_RELEASE),
        approach(next[1], box[1], dt, box[1] < next[1] ? CLEAR_ATTACK : CLEAR_RELEASE),
        approach(next[2], box[2], dt, box[2] > next[2] ? CLEAR_ATTACK : CLEAR_RELEASE),
        approach(next[3], box[3], dt, box[3] > next[3] ? CLEAR_ATTACK : CLEAR_RELEASE),
      ];
  }
  let amount = approach(prev.amount, target, dt, target > prev.amount ? CLEAR_ATTACK : CLEAR_RELEASE);
  if (target === 0 && amount < 1e-3) amount = 0;
  return { box: next, amount };
}

/**
 * The clearance for the shader: uv (y up), grown by BACKGROUND_FEATHER on every side, so the
 * light only starts to come back well outside the text box (wordsMask is 1 over all of this box).
 */
export function clearanceUv(c: Clearance): { box: Box; amount: number } {
  if (!c.box || !(c.amount >= 0.002)) return { box: [0, 0, 0, 0], amount: 0 };
  const [x0, y0, x1, y1] = c.box;
  const f = BACKGROUND_FEATHER;
  return { box: [x0 - f, 1 - y1 - f, x1 + f, 1 - y0 + f], amount: Math.min(1, c.amount) };
}

/** The DOM lyric box needs a new measurement (it reads layout): every LEGACY_BOX_MS, or at once on a new line. */
export function shouldMeasure(last: { at: number; line: number | null } | null, now: number, line: number | null): boolean {
  return !last || last.line !== line || now - last.at >= LEGACY_BOX_MS || now < last.at;
}

// ---------------------------------------------------------------------------
// the frame

export interface BackgroundState {
  fade: BackgroundFade;
  clearance: Clearance;
}

export function initialBackground(): BackgroundState {
  return { fade: NO_FADE, clearance: NO_CLEARANCE };
}

export interface BackgroundStep {
  /** stageBackgrounds(project) */
  assets: readonly Asset[];
  /** backgroundsCanShow(safety) */
  open: boolean;
  sectionIndex: number | null;
  /** the plan's section count */
  sectionCount: number;
  /** the still's decoded pixels are there */
  ready: (asset: Asset) => boolean;
  /** the words' box (fractions, y down), null = no words */
  textBox: Box | null;
  /** a lyric line is on screen */
  showing: boolean;
  dt: number;
  /** a section has just arrived and has taken the words before it along: their place is the still's again at once (words-place.ts), unless the still itself is on its way out */
  arrives?: boolean;
}

/** Advance the still's state by one frame (the same call on the stage and in the export). */
export function stepBackground(prev: BackgroundState, s: BackgroundStep): BackgroundState {
  const index = s.open ? backgroundIndex(s.sectionIndex, s.sectionCount, s.assets.length) : -1;
  const chosen = index >= 0 ? s.assets[index] : undefined;
  const want = chosen && s.ready(chosen) ? chosen.id : null;
  return { fade: stepFade(prev.fade, want, s.dt), clearance: stepClearance(prev.clearance, s.textBox, s.showing, s.arrives && prev.fade.id === want ? 0 : s.dt) };
}

/** The still on screen this frame, if any. */
export function shownBackground(state: BackgroundState, assets: readonly Asset[]): Asset | null {
  const id = state.fade.id;
  return id ? (assets.find((a) => a.id === id) ?? null) : null;
}

// ---------------------------------------------------------------------------
// the live stage: a still that leaves fades out
//
// The live list changes under the stage (a still deleted or switched off, 閃爍限制 turned off, the
// last still gone). The still on screen then dips out over SWITCH_SECONDS like any other change,
// instead of vanishing in one frame: its Asset is kept until the dip ends, and the stage keeps its
// pixels loaded for as long (heldBackgrounds). The renderer still draws it only through the measured
// safety pass, so a still can only fade where it could show. The export's list never changes while
// it renders; it steps with stepBackground / shownBackground.

/** The live stage's state: the fade, the clearance, and the still on screen. */
export interface LiveBackground extends BackgroundState {
  /** the still on screen; kept after it leaves the list until its fade-out ends */
  shown: Asset | null;
}

export function initialLiveBackground(): LiveBackground {
  return { ...initialBackground(), shown: null };
}

/**
 * One live frame: stepBackground, and the still on screen found in the list or, while it fades out
 * after leaving the list, kept from the frame before. A closed gate (`open: false`) and an empty list
 * both ask for no still, so the one on screen dips out like any change.
 */
export function stepLiveBackground(prev: LiveBackground, s: BackgroundStep): LiveBackground {
  const next = stepBackground(prev, s);
  const id = next.fade.id;
  const shown = id ? (s.assets.find((a) => a.id === id) ?? (prev.shown?.id === id ? prev.shown : null)) : null;
  // an id with no Asset behind it (not reachable through these steps) shows nothing, never a stale still
  return { fade: id && !shown ? NO_FADE : next.fade, clearance: next.clearance, shown };
}

/** The stills the live stage keeps loaded: its list, plus the still fading out after it left the list. */
export function heldBackgrounds(list: readonly Asset[], live: Pick<LiveBackground, "shown">): Asset[] {
  const leaving = live.shown;
  return leaving && !list.some((a) => a.id === leaving.id) ? [...list, leaving] : [...list];
}

// ---------------------------------------------------------------------------
// round 33: a still's motion clip
//
// The clip was generated from the still, so its first frame is the still. It loops; for
// MOTION_SEAM_SECONDS after the loop point and before the next one the picture is dissolved toward
// the still, which is all there is at the loop point itself. The stage plays the clip on its own
// running clock (the picture moves while the song is paused, like the scene); the export uses song
// time, so a frame of the video is the same from any range start.

/** How long the dissolve to the still lasts on each side of the loop point (s). */
export const MOTION_SEAM_SECONDS = 0.6;
/**
 * Round 37: the same for a clip generated with the still as its first and its last frame
 * (`Asset.motionLoop`). The clip comes back to the still by itself, so the dissolve only has to cover
 * what a model and a video codec leave between "the same frame" and the stored still.
 */
export const MOTION_LOOP_SEAM_SECONDS = 0.25;

/** Where a clip of `duration` seconds is at `seconds` on the clock (0 when the duration is unknown). */
export function motionTime(seconds: number, duration: number): number {
  if (!(duration > 0) || !Number.isFinite(seconds)) return 0;
  return ((seconds % duration) + duration) % duration;
}

/**
 * How much of the still shows at `time` seconds into the clip: 1 at the loop point, 0 away from it.
 * `loop`: the clip ends on its still (round 37), so the dissolve is the short one.
 */
export function motionSeam(time: number, duration: number, loop = false): number {
  if (!(duration > 0) || !Number.isFinite(time)) return 1;
  const seam = Math.min(loop ? MOTION_LOOP_SEAM_SECONDS : MOTION_SEAM_SECONDS, duration / 4);
  const t = motionTime(time, duration);
  return 1 - smooth(Math.min(t, duration - t) / seam);
}

/** The clip's length for the loop: what the file says once it is known, else the asset's record. */
export function motionDuration(clip: Pick<Asset, "duration">, measured?: number | null): number {
  if (typeof measured === "number" && Number.isFinite(measured) && measured > 0) return measured;
  return typeof clip.duration === "number" && Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
}

/** A look as the director holds it: scene and [background, primary, accent]. */
export interface BackgroundLook {
  scene: string;
  colorway: readonly string[];
}

export interface BackgroundFrame {
  current: BackgroundLook;
  /** the outgoing look while a director transition runs, else null */
  previous: BackgroundLook | null;
  /** the transition's progress 0..1, null = none */
  progress: number | null;
  /** the console's 畫面強度 (live; the export passes 1): above 1 does not brighten the still */
  master: number;
  /** round 36: 0..1 how much the still is the main picture (0 = the dim texture); absent = 0 */
  plate?: number;
  color: (hex: string) => RGB;
}

/** The still's opacity this frame (0..1): the look's darkness × the fade × the master intensity. */
export function backgroundAmount(state: BackgroundState, f: Pick<BackgroundFrame, "current" | "previous" | "progress" | "master">): number {
  const tween = f.previous && f.progress != null;
  const light = sceneLight(f.current.scene, tween ? f.previous!.scene : null, tween ? f.progress : null);
  const master = Number.isFinite(f.master) ? clamp01(f.master) : 1;
  return light * smooth(state.fade.level) * master;
}

/** One live frame of the 底紋 / 主畫面 choice: eased, so a change in the panel never steps the picture. dt <= 0 settles at once. */
export function stepPlate(prev: number | null, target: boolean, dt: number): number {
  const goal = target ? 1 : 0;
  if (prev == null || !(dt > 0) || !Number.isFinite(prev)) return goal;
  const next = goal + (prev - goal) * Math.exp(-dt / (PLATE_EASE_SECONDS / 3));
  return Math.abs(next - goal) < 0.002 ? goal : clamp01(next);
}

/** The tint: the look's primary and accent, tweened from the outgoing look's across a transition. */
export function backgroundTint(f: BackgroundFrame): { primary: RGB; accent: RGB } {
  const pick = (look: BackgroundLook, i: number): RGB => f.color(look.colorway[i] ?? look.colorway[0] ?? "#000000");
  const primary = pick(f.current, 1);
  const accent = pick(f.current, 2);
  if (!f.previous || f.progress == null || !Number.isFinite(f.progress)) return { primary, accent };
  const k = smooth(f.progress);
  const mix = (a: RGB, b: RGB): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  return { primary: mix(pick(f.previous, 1), primary), accent: mix(pick(f.previous, 2), accent) };
}

/** Cover-fit of the still on the output canvas (centred). */
export function backgroundUv(canvasAspect: number, width: number, height: number): { sx: number; sy: number } {
  return fitScale(canvasAspect, width / Math.max(1, height), "cover");
}

/** The renderer's draw for the still on screen, or null when it adds nothing this frame. */
export function backgroundDraw(asset: Asset, pixels: MediaPixels, aspect: number, state: BackgroundState, f: BackgroundFrame): BackgroundDraw | null {
  if (!pixels.source || !(pixels.width > 0) || !(pixels.height > 0)) return null;
  const amount = backgroundAmount(state, f);
  if (!(amount >= BACKGROUND_MIN_AMOUNT)) return null;
  const { primary, accent } = backgroundTint(f);
  const clear = clearanceUv(state.clearance);
  return {
    key: asset.id,
    source: pixels.source,
    version: pixels.version,
    width: pixels.width,
    height: pixels.height,
    uv: backgroundUv(aspect, pixels.width, pixels.height),
    primary,
    accent,
    lyricBox: clear.box,
    lyricAmount: clear.amount,
    amount,
    plate: clamp01(Number.isFinite(f.plate) ? (f.plate as number) : 0),
  };
}
