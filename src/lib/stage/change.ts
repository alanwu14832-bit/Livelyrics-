// 換段 (round 46): when the next section's picture is there. Every change used to run for about a second and began
// slowly, so a chorus was half a second old before the wall showed it: the biggest moment of a song, and the picture
// came late to it. Now music that grows, or goes on as loud, *arrives*: the new picture starts with the first beat, is
// most of the way there a tenth of a second later and only settles after that. Music that falls *lets go*: the old
// picture leaves over a full second. One rule for the live stage, the export, the media and what the consoles say. Pure.

import type { DesignPlan, SectionDesign } from "../types";

export type ChangeKind = SectionDesign["transitionIn"];

/** Seconds a change that lets go takes (and the full-field flash of a stage with LED 安全模式 off). */
export const TRANSITION_SECONDS: Record<ChangeKind, number> = {
  cut: 0,
  fade: 1.0,
  flash: 0.8,
  wipe: 0.95,
  bloom: 1.35,
};

/** …and one that arrives: the kind says how hard it lands. */
export const ARRIVAL_SECONDS: Record<ChangeKind, number> = {
  cut: 0,
  flash: 0.22,
  wipe: 0.35,
  fade: 0.6,
  bloom: 0.6,
};

/** A change whose energy falls at least this much lets go. */
export const FALL = 0.12;

export interface SectionChange {
  /** how long it takes (s; 0 = the new picture at once) */
  seconds: number;
  /** the new picture comes with the first beat and settles; else it takes all that time, evenly */
  arrives: boolean;
}

const energyOf = (s: Pick<SectionDesign, "energy"> | null | undefined) => (typeof s?.energy === "number" && Number.isFinite(s.energy) ? s.energy : null);

/** Incoming minus outgoing section energy (0 = there is nothing to compare). */
export function riseInto(plan: Pick<DesignPlan, "sections"> | null | undefined, to: number | null | undefined, from?: number | null): number {
  const sections = plan?.sections ?? [];
  const cur = to == null ? null : energyOf(sections[to]);
  const prev = to == null ? null : energyOf(sections[from ?? to - 1]);
  return cur == null || prev == null ? 0 : Math.max(-1, Math.min(1, cur - prev));
}

/** How the wall goes into section `to`. `flashes`: LED 安全模式 is off, a designed flash is drawn as one and keeps its length. */
export function sectionChange(plan: Pick<DesignPlan, "sections"> | null | undefined, to: number | null | undefined, flashes = false): SectionChange {
  const s = to == null ? null : plan?.sections?.[to];
  const kind: ChangeKind = s && s.transitionIn in TRANSITION_SECONDS ? s.transitionIn : "fade";
  if (kind === "cut" || !s) return { seconds: 0, arrives: true };
  if (riseInto(plan, to) <= -FALL || (kind === "flash" && flashes)) return { seconds: TRANSITION_SECONDS[kind], arrives: false };
  return { seconds: ARRIVAL_SECONDS[kind], arrives: true };
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1);

/** How much of the new picture is there, this share of the change's time after the first beat. */
export function changeAt(x: number, arrives: boolean): number {
  const p = clamp01(x);
  return arrives ? 1 - (1 - p) ** 3 : p * p * (3 - 2 * p);
}

/**
 * The progress the stage hands on: whoever draws with it (the compositor, a program's tween, the finish) eases it with a
 * smoothstep of its own, so an arrival is handed on as what that smoothstep turns into `changeAt`.
 */
export function changeProgress(x: number, arrives: boolean): number {
  const p = clamp01(x);
  return arrives ? 0.5 - Math.sin(Math.asin(1 - 2 * changeAt(p, true)) / 3) : p;
}

/** The seconds of a change that are over at this `changeProgress` of it. */
export function changeElapsed(progress: number, seconds: number, arrives: boolean): number {
  const p = clamp01(progress);
  return Math.max(0, seconds) * (arrives ? 1 - Math.cbrt(1 - changeAt(p, false)) : p);
}

/** What the consoles call it. */
export function changeName(c: SectionChange): string {
  if (!c.arrives) return "慢慢溶接";
  return c.seconds <= ARRIVAL_SECONDS.wipe ? "第一拍切入" : "第一拍展開";
}
