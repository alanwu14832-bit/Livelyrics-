// 看成品 (round 31): the song's private review state, stored with the project document
// (`visualReview`, never edited by the client) and restored by coerceProject.
//
//   lease  the request reviewing now: one at a time per song, released when the request ends and
//          expiring on its own when a function was killed.
//   seen   stamps of the programs that were already looked at, so an automatic review is never paid
//          for twice — also when a stale tab writes an older copy of the plan (without `review`) back.

import type { Project } from "@/lib/types";

export interface ReviewLease {
  id: string;
  /** epoch ms */
  until: number;
}

interface StoredReviewState {
  lease?: ReviewLease;
  /** stamps of the programs that were looked at (the newest last) */
  seen?: string[];
}
type StoredProject = Project & { visualReview?: StoredReviewState };

/** how many looked-at programs a song remembers */
const SEEN_MAX = 12;

/** Read by coerceProject: old documents need no migration. */
export function restoreReviewState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const { lease, seen } = raw as { lease?: Partial<ReviewLease>; seen?: unknown };
  const state: StoredReviewState = {};
  if (lease && typeof lease.id === "string" && lease.id.length <= 64 && typeof lease.until === "number" && Number.isFinite(lease.until)) {
    state.lease = { id: lease.id, until: lease.until };
  }
  if (Array.isArray(seen)) {
    const stamps = seen.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 32).slice(-SEEN_MAX);
    if (stamps.length) state.seen = stamps;
  }
  if (state.lease || state.seen) (project as StoredProject).visualReview = state;
}

export function reviewLease(project: Project): ReviewLease | null {
  return (project as StoredProject).visualReview?.lease ?? null;
}

/** The program with this stamp was already looked at (whatever became of its `review` field since). */
export function reviewSeen(project: Project, stamp: string): boolean {
  return ((project as StoredProject).visualReview?.seen ?? []).includes(stamp);
}

function writeState(project: Project, state: StoredReviewState): void {
  if (state.lease || state.seen?.length) (project as StoredProject).visualReview = { ...(state.lease ? { lease: state.lease } : {}), ...(state.seen?.length ? { seen: state.seen } : {}) };
  else delete (project as StoredProject).visualReview;
}

export function setLease(project: Project, lease: ReviewLease | null): void {
  writeState(project, { seen: (project as StoredProject).visualReview?.seen, ...(lease ? { lease } : {}) });
}

export function markSeen(project: Project, stamps: readonly string[]): void {
  const state = (project as StoredProject).visualReview ?? {};
  const seen = [...(state.seen ?? []).filter((s) => !stamps.includes(s)), ...stamps].slice(-SEEN_MAX);
  writeState(project, { ...state, seen });
}

export function reviewRunning(project: Project, now = Date.now()): boolean {
  const lease = reviewLease(project);
  return !!lease && lease.until > now;
}
