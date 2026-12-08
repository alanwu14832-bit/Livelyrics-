import type { Asset } from "./types";

/** AI 背景圖 kept at once per song (deleting one frees its place). */
export const MAX_AI_BACKGROUNDS = 3;
/** Lifetime ceiling of billable image-provider calls per song (timeouts and discarded images count). */
export const MAX_AI_BACKGROUND_CALLS = 9;
export const MAX_AI_BACKGROUND_BYTES = 8 * 1024 * 1024;
/** Display label only. Whether an asset is a generated background is decided by `Asset.origin`. */
export const AI_BACKGROUND_TAG = "AI 生成";
export const AI_BACKGROUND_ORIGIN = "ai-background" as const;

export type AiBackgroundProvider = "gemini" | "openai";
export const AI_BACKGROUND_PROVIDER_LABEL: Record<AiBackgroundProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
};

/** A still the server generated and stored (never decided by a user-editable tag). */
export function isAiBackground(asset: Pick<Asset, "origin">): boolean {
  return asset.origin === AI_BACKGROUND_ORIGIN;
}

/** A generated still the stage may draw: an image the operator has not taken off the stage. */
export function isStageBackground(asset: Pick<Asset, "origin" | "stageOff" | "mimeType">): boolean {
  return isAiBackground(asset) && asset.stageOff !== true && typeof asset.mimeType === "string" && asset.mimeType.startsWith("image/");
}

// ---------------------------------------------------------------------------
// The shape a still is generated in: the project's output canvas (src/lib/output.ts outputAspect)
// ---------------------------------------------------------------------------

export type AiBackgroundShape = "landscape" | "portrait" | "square";

/** landscape ≥ 1.5, portrait ≤ 0.67, anything between is generated square (the renderer cover-crops). */
export function aiBackgroundShape(aspect: number): AiBackgroundShape {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return "landscape";
  if (aspect >= 1.5) return "landscape";
  if (aspect <= 0.67) return "portrait";
  return "square";
}

/** What each provider is asked for, and the width / height the returned still is checked against. */
export const AI_BACKGROUND_SHAPES: Record<AiBackgroundShape, { gemini: string; openai: string; ratio: number }> = {
  landscape: { gemini: "16:9", openai: "1536x864", ratio: 16 / 9 },
  portrait: { gemini: "9:16", openai: "864x1536", ratio: 9 / 16 },
  square: { gemini: "1:1", openai: "1024x1024", ratio: 1 },
};

// ---------------------------------------------------------------------------
// GET / POST /api/projects/[id]/ai-backgrounds
// ---------------------------------------------------------------------------

/** Why the feature is off: no image key on the server, or a cloud deployment without LIVELYRICS_PASSWORD. */
export type AiBackgroundDisabledReason = "no-key" | "needs-password";

/**
 * The song's AI background state. GET always answers it for an existing project (also when the
 * feature is off, so stored stills can be managed without a key); POST answers the same shape.
 */
export interface AiBackgroundStatus {
  /** a key is configured and the deployment is not an open cloud one */
  enabled: boolean;
  disabledReason?: AiBackgroundDisabledReason;
  /** which provider's key is configured (also when the feature is off because of the password rule) */
  provider?: AiBackgroundProvider;
  /** stills stored now (assets with origin "ai-background") */
  kept: number;
  /** MAX_AI_BACKGROUNDS */
  maxKept: number;
  /** billable provider calls this song has used (never decreases for a billed call) */
  calls: number;
  /** MAX_AI_BACKGROUND_CALLS */
  maxCalls: number;
  /** a generation request is running for this song now */
  running: boolean;
  /** 繁中: why a press would be refused right now (absent when a press can generate) */
  blocked?: string;
}

export interface AiBackgroundResponse extends AiBackgroundStatus {
  /** the project's asset list (the generated stills included) */
  assets: Asset[];
  /** POST only: the id of the still this request created */
  created?: string;
}

/**
 * POST body. One request generates exactly one still. `expectCalls` is the `calls` the page last
 * read: a different stored value (a stale tab, a double click, a replay) answers 409 and nothing is
 * bought. The client loops for several stills.
 */
export interface AiBackgroundRequest {
  expectCalls: number;
}
