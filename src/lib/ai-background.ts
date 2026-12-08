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

export interface AiBackgroundStatus {
  saved: number;
  used: number;
  remaining: number;
  running: boolean;
}
