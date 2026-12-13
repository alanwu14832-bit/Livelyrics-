// AI 背景圖: the song's private generation state, stored with the project document
// (`aiBackgroundGeneration`, never edited by the client) and restored by coerceProject.
//
//   calls  billable provider calls this song has used (MAX_AI_BACKGROUND_CALLS for its lifetime).
//          Counted atomically before each provider request; given back only when the provider
//          answered with a non-2xx status (nothing was billed).
//   lease  the request generating now: one at a time per song, released when the request ends and
//          expiring on its own when a function was killed.
//
// The number of stills kept at once (MAX_AI_BACKGROUNDS) is counted from the assets themselves, so
// deleting a still frees its place.

import { isAiBackground, MAX_AI_BACKGROUND_CALLS, MAX_AI_BACKGROUNDS, type AiBackgroundStatus } from "@/lib/ai-background";
import { MAX_ASSETS_PER_PROJECT } from "@/lib/assets";
import type { Project } from "@/lib/types";
import { disabledMessage, type AiBackgroundAccess } from "./ai-background-access";

export interface BackgroundLease {
  id: string;
  /** epoch ms */
  until: number;
}

export interface BackgroundState {
  calls: number;
  lease?: BackgroundLease;
}

/** Private storage extension. Old project documents need no migration. */
type StoredProject = Project & { aiBackgroundGeneration?: BackgroundState };

const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/**
 * Read the stored state. Documents written before the call ceiling stored `used` (stills ever
 * saved); both are read and the larger wins, so no call is forgotten.
 */
export function restoreBackgroundState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const { used, calls, lease } = raw as { used?: unknown; calls?: unknown; lease?: Partial<BackgroundLease> };
  const stored = Math.max(count(used), count(calls));
  const validLease = lease && typeof lease.id === "string" && lease.id.length <= 64 && typeof lease.until === "number" && Number.isFinite(lease.until);
  if (!stored && !validLease) return;
  writeBackgroundState(project, { calls: stored, ...(validLease ? { lease: { id: lease.id!, until: lease.until! } } : {}) });
}

export function keptBackgrounds(project: Pick<Project, "assets">): number {
  return (project.assets ?? []).filter(isAiBackground).length;
}

/** The state with its migration applied: a song never has fewer calls than stills kept. */
export function readBackgroundState(project: Project): BackgroundState {
  const state = (project as StoredProject).aiBackgroundGeneration;
  const calls = Math.max(count(state?.calls), keptBackgrounds(project));
  return state?.lease ? { calls, lease: state.lease } : { calls };
}

export function writeBackgroundState(project: Project, state: BackgroundState): void {
  (project as StoredProject).aiBackgroundGeneration = state.lease ? { calls: state.calls, lease: state.lease } : { calls: state.calls };
}

export function leaseActive(state: BackgroundState, now = Date.now()): boolean {
  return !!state.lease && state.lease.until > now;
}

/** Why the song cannot buy a still now (繁中), or null. `processing`: the live pipeline status. */
export function stateRefusal(project: Project, state: BackgroundState, processing: boolean, now = Date.now()): string | null {
  if (leaseActive(state, now)) return "這首歌正在生成一張背景圖，請等它完成。";
  if (!project.plan) return "主視覺設計完成後才能生成背景圖。";
  if (processing) return "這首歌正在處理中，完成後才能生成背景圖。";
  if (keptBackgrounds(project) >= MAX_AI_BACKGROUNDS) return `這首歌已保留 ${MAX_AI_BACKGROUNDS} 張 AI 背景圖，請先刪除一張再生成。`;
  if (state.calls >= MAX_AI_BACKGROUND_CALLS) return `這首歌的 AI 背景圖已經生成 ${MAX_AI_BACKGROUND_CALLS} 次，達到上限，不能再生成。`;
  if (project.assets.length >= MAX_ASSETS_PER_PROJECT) return `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），請先移除不需要的素材。`;
  return null;
}

export function backgroundStatus(project: Project, access: AiBackgroundAccess, processing: boolean, now = Date.now()): AiBackgroundStatus {
  const state = readBackgroundState(project);
  const blocked = !access.enabled ? disabledMessage(access) : access.keyProblem ?? stateRefusal(project, state, processing, now);
  return {
    enabled: access.enabled,
    ...(access.disabledReason ? { disabledReason: access.disabledReason } : {}),
    ...(access.provider ? { provider: access.provider } : {}),
    kept: keptBackgrounds(project),
    maxKept: MAX_AI_BACKGROUNDS,
    calls: state.calls,
    maxCalls: MAX_AI_BACKGROUND_CALLS,
    running: leaseActive(state, now),
    ...(blocked ? { blocked } : {}),
    // round 32: only Gemini's request carries reference pictures
    ...(access.enabled && access.provider === "gemini" ? { references: true } : {}),
  };
}
