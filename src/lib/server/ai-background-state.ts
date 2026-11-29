import { isAiBackground, MAX_AI_BACKGROUNDS, type AiBackgroundStatus } from "@/lib/ai-background";
import type { Project } from "@/lib/types";

interface BackgroundState {
  used: number;
  lease?: { id: string; until: number };
}

/** Private storage extension. Old project documents need no migration. */
type StoredProject = Project & { aiBackgroundGeneration?: BackgroundState };

export function restoreBackgroundState(project: Project, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const { used, lease } = raw as Partial<BackgroundState>;
  if (typeof used !== "number" || !Number.isSafeInteger(used) || used < 0) return;
  writeBackgroundState(project, {
    used,
    ...(lease && typeof lease.id === "string" && Number.isFinite(lease.until) ? { lease } : {}),
  });
}

export function readBackgroundState(project: Project): BackgroundState {
  const saved = project.assets.filter(isAiBackground).length;
  const state = (project as StoredProject).aiBackgroundGeneration;
  return { ...state, used: Math.max(saved, state?.used ?? 0) };
}

export function writeBackgroundState(project: Project, state: BackgroundState): void {
  (project as StoredProject).aiBackgroundGeneration = state;
}

export function backgroundStatus(project: Project): AiBackgroundStatus {
  const { used, lease } = readBackgroundState(project);
  return {
    saved: project.assets.filter(isAiBackground).length,
    used,
    remaining: Math.max(0, MAX_AI_BACKGROUNDS - used),
    running: !!lease && lease.until > Date.now(),
  };
}
