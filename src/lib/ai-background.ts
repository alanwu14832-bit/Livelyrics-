import type { Asset } from "./types";

export const MAX_AI_BACKGROUNDS = 3;
export const MAX_AI_BACKGROUND_BYTES = 8 * 1024 * 1024;
export const AI_BACKGROUND_TAG = "AI 生成";

export function isAiBackground(asset: Pick<Asset, "tags">): boolean {
  return asset.tags?.includes(AI_BACKGROUND_TAG) === true;
}

export interface AiBackgroundStatus {
  saved: number;
  used: number;
  remaining: number;
  running: boolean;
}
