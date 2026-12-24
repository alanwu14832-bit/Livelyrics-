// Deterministic stage state for offline rendering (the video export): everything the live
// StageEngine derives from the wall clock is derived from song time here.
//
// - trackStateAt: the StageState the console would publish while playing the track at t
//   (line, section, no overrides, no live audio: the analysis envelopes drive the scene).
// - buildSceneClock: the shaders' scene clock as a pure function of t. Live, the clock is
//   integrated frame by frame from the section's speed and the smoothed energy; here the same
//   integral is precomputed on a 20 Hz grid from song start, so frame t of an export is the
//   same whether the export starts at 0 or in the middle of the song.
// - offlineSceneFrame: the director's output (current slot, outgoing slot and section
//   transition) computed from the section boundaries instead of the moment a change arrived.

import { beatAt } from "./media/model";
import { struckBy, takes } from "./camera";
import { changeProgress } from "./change";
import { clockRate, type DirectorFrame, type SceneSlot, type SceneTarget } from "./director";
import { follow, rawFeatures } from "./features";
import { grooveAt } from "./groove";
import { DEFAULT_OVERRIDES, type StageState } from "./protocol";
import { clamp, lyricLookAt, resolveLook, type StageLook } from "./resolve";
import { posterState } from "../poster/view";
import { lineIndexAt, sectionIndexAt } from "../timeline";
import type { Project } from "../types";
import { activeProgram, programCode } from "./program/model";

/** The console's published state while TRACK playback passes song time t. */
export function trackStateAt(project: Project, t: number): StageState {
  const duration = project.meta?.duration || project.analysis?.duration || 0;
  return {
    projectId: project.id,
    mode: "track",
    t,
    playing: true,
    sentAt: 0,
    lineIndex: project.lyrics ? lineIndexAt(project.lyrics, t, duration) : null,
    lineStartedAt: 0,
    sectionIndex: sectionIndexAt(project.plan, t),
    overrides: { ...DEFAULT_OVERRIDES },
    audio: { level: 0, bass: 0, onset: 0, beatPhase: 0 },
  };
}

/** Grid step of the precomputed scene clock (the analysis envelope rate). */
export const SCENE_CLOCK_STEP = 0.05;
const CLOCK_WRAP = 3600;

export interface SceneClock {
  /** scene clock (uTime) at song time t, wrapped to [0, 3600) like the live director's */
  at(t: number): number;
  /** unwrapped value (tests, transitions) */
  raw(t: number): number;
  /** smoothed energy the clock integrates with at t */
  energyAt(t: number): number;
  /** 律動: how far what has been struck by t has put it ahead (s; camera.ts), as much of it as each section takes */
  ahead(t: number): number;
}

function paramsAt(project: Project, t: number): { speed: number; reactivity: number } {
  const plan = project.plan;
  const i = sectionIndexAt(plan, t);
  const sp = i != null && plan ? plan.sections[i]?.sceneParams : undefined;
  return { speed: clamp(sp?.speed ?? 0.35, 0, 1, 0.35), reactivity: clamp(sp?.audioReactivity ?? 0.4, 0, 1, 0.4) };
}

/**
 * Precompute the scene clock for a project. Energy is smoothed with the live mixer's
 * attack / release (0.12 s / 0.6 s) at the grid step, so the clock speeds up with the music the
 * same way the live one does.
 */
export function buildSceneClock(project: Project): SceneClock {
  const duration = Math.max(1, project.meta?.duration || project.analysis?.duration || 0);
  const n = Math.ceil(duration / SCENE_CLOCK_STEP) + 2;
  const acc = new Float64Array(n + 1);
  const energy = new Float32Array(n + 1);
  const rate = new Float32Array(n + 1);
  const analysis = project.analysis ?? null;
  // (what the hits have come to, all of it, and what the scene took: a section the music does nothing to takes none)
  const struck = (t: number) => struckBy(grooveAt(analysis, project.plan, t)).ahead;
  const all = new Float64Array(n + 1);
  const taken = new Float64Array(n + 1);
  const share = new Float32Array(n + 1);
  const base = trackStateAt(project, 0);
  let e = rawFeatures(analysis, base, 0).energy;
  for (let k = 0; k <= n; k++) {
    const t = k * SCENE_CLOCK_STEP;
    if (k > 0) e = follow(e, rawFeatures(analysis, base, t).energy, SCENE_CLOCK_STEP, 0.12, 0.6);
    energy[k] = e;
    const { speed, reactivity } = paramsAt(project, t);
    rate[k] = clockRate(speed, e);
    if (k < n) acc[k + 1] = acc[k] + SCENE_CLOCK_STEP * rate[k];
    share[k] = takes(rate[k], reactivity, project.output?.groove);
    all[k] = struck(t);
    if (k > 0) taken[k] = taken[k - 1] + share[k - 1] * (all[k] - all[k - 1]);
  }
  const raw = (t: number): number => {
    if (!Number.isFinite(t)) return 0;
    if (t <= 0) return t * rate[0];
    const x = t / SCENE_CLOCK_STEP;
    const k = Math.floor(x);
    if (k >= n) return acc[n] + (t - n * SCENE_CLOCK_STEP) * rate[n];
    return acc[k] + (t - k * SCENE_CLOCK_STEP) * rate[k];
  };
  const energyAt = (t: number): number => {
    const k = Math.min(n, Math.max(0, Math.floor(t / SCENE_CLOCK_STEP)));
    return energy[k];
  };
  const ahead = (t: number): number => {
    if (!(t > 0)) return 0;
    const k = Math.min(n, Math.floor(t / SCENE_CLOCK_STEP));
    return taken[k] + share[k] * (struck(t) - all[k]);
  };
  return {
    raw,
    energyAt,
    ahead,
    at: (t) => {
      const v = raw(t) % CLOCK_WRAP;
      return v < 0 ? v + CLOCK_WRAP : v;
    },
  };
}

export interface OfflineSceneFrame extends DirectorFrame {
  state: StageState;
  look: StageLook;
  lyricLook: StageLook;
  /** the outgoing section's look while a transition runs (專屬畫面: its program state) */
  previousLook?: StageLook | null;
}

function targetOf(look: StageLook): SceneTarget {
  return { scene: look.scene, params: look.params, colorway: look.colorway, lookKey: look.lookKey };
}

/**
 * The director's frame at song time t during continuous playback: the section's look, and
 * while its change (look.change, change.ts) still runs, the previous section as the outgoing
 * slot. Same rules as SceneDirector: a cut never transitions, an unchanged look only
 * transitions for "flash" or where the song has a picture of its own, the first section never does.
 */
export function offlineSceneFrame(project: Project, t: number, clock: SceneClock): OfflineSceneFrame {
  const state = posterState(project, trackStateAt(project, t), t);
  const look = resolveLook(project, state, t);
  const lyricLook = lyricLookAt(project, state, t, look);
  const current: SceneSlot = { target: targetOf(look), clock: clock.at(t) };
  let previous: SceneSlot | null = null;
  let transition: DirectorFrame["transition"] = null;
  let previousLook: StageLook | null = null;
  const idx = look.sectionIndex;
  const sections = project.plan?.sections ?? [];
  const kind = look.transitionIn;
  if (idx != null && idx > 0 && sections[idx] && kind !== "cut") {
    const start = sections[idx].start;
    const duration = look.change.seconds;
    const elapsed = t - start;
    if (elapsed >= 0 && elapsed < duration) {
      const prevLook = resolveLook(project, { ...state, sectionIndex: idx - 1 }, t);
      const program = activeProgram(project.plan);
      const own = program != null && programCode(program) != null && prevLook.scene !== "blackout" && look.scene !== "blackout";
      if (own || prevLook.lookKey !== look.lookKey || kind === "flash") {
        const prevClock = clock.raw(start) + elapsed * clockRate(prevLook.params.speed, clock.energyAt(t));
        previous = { target: targetOf(prevLook), clock: ((prevClock % CLOCK_WRAP) + CLOCK_WRAP) % CLOCK_WRAP };
        previousLook = prevLook;
        transition = { kind, progress: changeProgress(elapsed / duration, look.change.arrives), arrives: look.change.arrives };
      }
    }
  }
  // (nobody presses a scene key in a file: the change that runs is the section's own)
  return { state, look, lyricLook, current, previous, transition, entering: transition, previousLook };
}

/** Beat index for the shaders' uBeatN: the analysis grid (live counts beats since the page opened). */
export function beatIndexAt(project: Project, t: number): number {
  return beatAt(project.analysis, t)?.index ?? 0;
}
