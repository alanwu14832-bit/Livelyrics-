// AI 背景圖's motion clips (round 33): the song's private generation state, stored with the project
// document (`aiMotion`, never edited by the client) and restored by coerceProject.
//
//   calls    billable motion calls this song has used (MAX_AI_MOTION_CALLS for its lifetime). Counted
//            atomically before the provider is asked; given back only when nothing was produced.
//   pending  the clip being made: its still, the provider's interaction id once the start answered,
//            and the lease of the request working on it now (starting it, or fetching the result).
//            One at a time per song.
//   failed   why the last clip did not arrive, for a page that comes back later.

import { MAX_AI_MOTION_CALLS } from "@/lib/ai-background";
import type { Project } from "@/lib/types";

export interface MotionLease {
  id: string;
  /** epoch ms */
  until: number;
}

export interface MotionPending {
  id: string;
  /** the still's asset id */
  still: string;
  /** epoch ms */
  startedAt: number;
  /** the provider's interaction (absent while the start request is still out) */
  interaction?: string;
  model?: string;
  /** round 37: the accepted request carried the still as the last frame too (the clip is a seamless loop) */
  loop?: boolean;
  lease?: MotionLease;
}

export interface MotionFailure {
  still: string;
  message: string;
  /** ISO */
  at: string;
}

export interface MotionState {
  calls: number;
  pending?: MotionPending;
  failed?: MotionFailure;
}

type StoredProject = Project & { aiMotion?: MotionState };

const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? Math.min(v, MAX_AI_MOTION_CALLS * 4) : 0);
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** Read by coerceProject: old documents need no migration. */
export function restoreMotionState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const r = raw as { calls?: unknown; pending?: Record<string, unknown>; failed?: Record<string, unknown> };
  const state: MotionState = { calls: count(r.calls) };
  const p = r.pending;
  if (p && typeof p === "object") {
    const id = text(p.id, 64);
    const still = text(p.still, 64);
    const startedAt = time(p.startedAt);
    if (id && still && startedAt) {
      const pending: MotionPending = { id, still, startedAt };
      const interaction = text(p.interaction, 200);
      const model = text(p.model, 64);
      if (interaction) pending.interaction = interaction;
      if (model) pending.model = model;
      if (p.loop === true) pending.loop = true;
      const lease = p.lease as Partial<MotionLease> | undefined;
      const leaseId = text(lease?.id, 64);
      const until = time(lease?.until);
      if (leaseId && until) pending.lease = { id: leaseId, until };
      state.pending = pending;
    }
  }
  const f = r.failed;
  if (f && typeof f === "object") {
    const still = text(f.still, 64);
    const message = text(f.message, 400);
    const at = text(f.at, 40);
    if (still && message && at) state.failed = { still, message, at };
  }
  if (state.calls || state.pending || state.failed) writeMotionState(project, state);
}

export function readMotionState(project: Project): MotionState {
  const state = (project as StoredProject).aiMotion;
  return { calls: count(state?.calls), ...(state?.pending ? { pending: state.pending } : {}), ...(state?.failed ? { failed: state.failed } : {}) };
}

export function writeMotionState(project: Project, state: MotionState): void {
  if (!state.calls && !state.pending && !state.failed) delete (project as StoredProject).aiMotion;
  else (project as StoredProject).aiMotion = { calls: state.calls, ...(state.pending ? { pending: state.pending } : {}), ...(state.failed ? { failed: state.failed } : {}) };
}

/** A request is working on the pending clip right now. */
export function motionLeaseActive(pending: MotionPending | undefined, now = Date.now()): boolean {
  return !!pending?.lease && pending.lease.until > now;
}
