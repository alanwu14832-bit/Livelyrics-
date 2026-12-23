// 看成品 (round 31): the song's private review state, stored with the project document
// (`visualReview`, never edited by the client) and restored by coerceProject.
//
//   lease  the request reviewing now: one at a time per song, released when the request ends and
//          expiring on its own when a function was killed.
//   seen   stamps of the programs that were already looked at, so an automatic review is never paid
//          for twice — also when a stale tab writes an older copy of the plan (without `review`) back.
//   due    when Claude finished, in a run of this song, what its 音樂祭看板 shows and nobody has looked at
//          yet (round 43). Only the pipeline sets it; a paid look, a pick by hand and a plan from
//          anywhere else take it away.

import { normalizePoster } from "@/lib/poster/spec";
import { monumentKey } from "@/lib/stage/monument/spec";
import { programKey } from "@/lib/stage/program/validate";
import { sculptureKey } from "@/lib/stage/sculpture/stored";
import type { DesignPlan, Project, SceneProgram } from "@/lib/types";

export interface ReviewLease {
  id: string;
  /** epoch ms */
  until: number;
}

interface StoredReviewState {
  lease?: ReviewLease;
  /** stamps of the programs that were looked at (the newest last) */
  seen?: string[];
  /** epoch ms */
  due?: number;
}
type StoredProject = Project & { visualReview?: StoredReviewState };

/** how many looked-at programs a song remembers */
const SEEN_MAX = 12;

/** Read by coerceProject: old documents need no migration. */
export function restoreReviewState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const { lease, seen, due } = raw as { lease?: Partial<ReviewLease>; seen?: unknown; due?: unknown };
  const state: StoredReviewState = {};
  if (lease && typeof lease.id === "string" && lease.id.length <= 64 && typeof lease.until === "number" && Number.isFinite(lease.until)) {
    state.lease = { id: lease.id, until: lease.until };
  }
  if (Array.isArray(seen)) {
    const stamps = seen.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 32).slice(-SEEN_MAX);
    if (stamps.length) state.seen = stamps;
  }
  if (typeof due === "number" && Number.isFinite(due)) state.due = due;
  writeState(project, state);
}

const stateOf = (project: Project): StoredReviewState => (project as StoredProject).visualReview ?? {};

function writeState(project: Project, { lease, seen, due }: StoredReviewState): void {
  if (lease || seen?.length || due != null) (project as StoredProject).visualReview = { ...(lease ? { lease } : {}), ...(seen?.length ? { seen } : {}), ...(due != null ? { due } : {}) };
  else delete (project as StoredProject).visualReview;
}

export function reviewLease(project: Project): ReviewLease | null {
  return stateOf(project).lease ?? null;
}

export function setLease(project: Project, lease: ReviewLease | null): void {
  writeState(project, { ...stateOf(project), lease: lease ?? undefined });
}

export function reviewRunning(project: Project, now = Date.now()): boolean {
  const lease = reviewLease(project);
  return !!lease && lease.until > now;
}

/** Identifies a program: its code and when it was written. */
export function programStamp(program: Pick<SceneProgram, "source" | "createdAt">): string {
  return programKey(`${program.createdAt ?? ""}|${program.source}`);
}

/** The program with this stamp was already looked at (whatever became of its `review` field since). */
export function reviewSeen(project: Project, stamp: string): boolean {
  return (stateOf(project).seen ?? []).includes(stamp);
}

export function markSeen(project: Project, stamps: readonly string[]): void {
  const state = stateOf(project);
  writeState(project, { ...state, seen: [...(state.seen ?? []).filter((s) => !stamps.includes(s)), ...stamps].slice(-SEEN_MAX) });
}

/** When Claude finished the poster a look is due for (epoch ms), or null. */
export function reviewDue(project: Project): number | null {
  return stateOf(project).due ?? null;
}

export function setReviewDue(project: Project, at: number | null): void {
  writeState(project, { ...stateOf(project), due: at ?? undefined });
}

/** What the operator picks by hand: the look and its poster, the 立體主角 (its size is no pick), the 雕塑畫面. */
function picksOf(plan: DesignPlan | null | undefined): string {
  const { sculpture, monument } = plan?.sceneProgram ?? {};
  return JSON.stringify([normalizePoster(plan?.poster), sculpture ? sculptureKey({ ...sculpture, size: undefined }) : "", monumentKey(monument)]);
}

/**
 * Called with the plan as it was `before` a change that came from the page. A pick by hand is final: neither
 * what it replaced nor what it brought back is looked at on its own any more, only when the button asks.
 */
export function settleHandPick(project: Project, before: DesignPlan | null | undefined): void {
  if (picksOf(project.plan) === picksOf(before)) return;
  setReviewDue(project, null);
  const written = [before?.sceneProgram, project.plan?.sceneProgram].flatMap((p) => (p?.engine === "claude" ? [programStamp(p)] : []));
  if (written.length) markSeen(project, [...new Set(written)]);
}
