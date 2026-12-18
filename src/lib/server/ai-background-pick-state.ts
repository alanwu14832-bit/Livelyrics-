// 「請設計師挑一張」: the song's private pick state, stored with the project document
// (`aiBackgroundPick`, never edited by the client) and restored by coerceProject.
//
//   lease   the request asking Claude now: one at a time per song, released when the request ends and
//           expiring on its own when a function was killed.
//   result  the designer's last answer and the stills it was made for. Advisory: nothing reads it to
//           switch a still. Whether it still applies is decided from the assets (`pickIsCurrent`), so
//           deleting or generating a still needs no write here.

import { MAX_AI_BACKGROUNDS, PICK_NOTE_MAX, PICK_SUMMARY_MAX, type AiBackgroundPick, type AiBackgroundPickVerdict } from "@/lib/ai-background";
import type { Project } from "@/lib/types";

export interface PickLease {
  id: string;
  /** epoch ms */
  until: number;
}

interface StoredPickState {
  lease?: PickLease;
  result?: AiBackgroundPick;
}
type StoredProject = Project & { aiBackgroundPick?: StoredPickState };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isFile = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;

/** A stored answer, or null when anything about it is off (it is advice: a doubtful one is dropped). */
function coerceResult(raw: unknown): AiBackgroundPick | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== "string" || !Number.isFinite(Date.parse(r.at)) || !isId(r.best) || typeof r.summary !== "string" || !r.summary.trim()) return null;
  if (!Array.isArray(r.verdicts) || !Array.isArray(r.stills)) return null;
  const verdicts: AiBackgroundPickVerdict[] = [];
  for (const v of r.verdicts as unknown[]) {
    const item = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    if (!isId(item.id) || typeof item.keep !== "boolean" || typeof item.note !== "string") return null;
    verdicts.push({ id: item.id, keep: item.keep, note: item.note.slice(0, PICK_NOTE_MAX) });
  }
  const stills: AiBackgroundPick["stills"] = [];
  for (const s of r.stills as unknown[]) {
    const item = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
    if (!isId(item.id) || !isFile(item.file)) return null;
    stills.push({ id: item.id, file: item.file });
  }
  const ids = new Set(verdicts.map((v) => v.id));
  const kept = new Set(stills.map((s) => s.id));
  if (verdicts.length < 2 || verdicts.length > MAX_AI_BACKGROUNDS || ids.size !== verdicts.length) return null;
  if (stills.length > MAX_AI_BACKGROUNDS || kept.size !== stills.length || !ids.has(r.best) || [...ids].some((id) => !kept.has(id))) return null;
  const skipped = Array.isArray(r.skipped) ? (r.skipped as unknown[]).filter((id): id is string => isId(id) && kept.has(id) && !ids.has(id)) : [];
  return { at: r.at, best: r.best, verdicts, summary: r.summary.slice(0, PICK_SUMMARY_MAX), stills, ...(skipped.length ? { skipped } : {}) };
}

/** Read by coerceProject: old documents need no migration. */
export function restorePickState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const { lease, result } = raw as { lease?: Partial<PickLease>; result?: unknown };
  const state: StoredPickState = {};
  if (lease && typeof lease.id === "string" && lease.id.length <= 64 && typeof lease.until === "number" && Number.isFinite(lease.until)) {
    state.lease = { id: lease.id, until: lease.until };
  }
  const answer = coerceResult(result);
  if (answer) state.result = answer;
  if (state.lease || state.result) (project as StoredProject).aiBackgroundPick = state;
}

function writeState(project: Project, state: StoredPickState): void {
  if (state.lease || state.result) (project as StoredProject).aiBackgroundPick = { ...(state.lease ? { lease: state.lease } : {}), ...(state.result ? { result: state.result } : {}) };
  else delete (project as StoredProject).aiBackgroundPick;
}

export function pickLease(project: Project): PickLease | null {
  return (project as StoredProject).aiBackgroundPick?.lease ?? null;
}

export function pickResult(project: Project): AiBackgroundPick | null {
  return (project as StoredProject).aiBackgroundPick?.result ?? null;
}

export function setPickLease(project: Project, lease: PickLease | null): void {
  writeState(project, { result: (project as StoredProject).aiBackgroundPick?.result, ...(lease ? { lease } : {}) });
}

/** Store the designer's answer (replacing the last one), or forget it with null. */
export function setPickResult(project: Project, result: AiBackgroundPick | null): void {
  writeState(project, { lease: (project as StoredProject).aiBackgroundPick?.lease, ...(result ? { result } : {}) });
}

export function pickRunning(project: Project, now = Date.now()): boolean {
  const lease = pickLease(project);
  return !!lease && lease.until > now;
}
