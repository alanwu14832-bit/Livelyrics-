import type { Asset, Project } from "@/lib/types";
import { isAiBackground, MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import type { BackgroundDraw } from "../gl/renderer";
import type { RGB } from "../color";
import type { MediaPixels } from "./draw";
import { fitScale } from "./model";

export function stageBackgrounds(project: Pick<Project, "assets">): Asset[] {
  return (project.assets ?? []).filter((asset) => isAiBackground(asset) && asset.mimeType.startsWith("image/")).slice(0, MAX_AI_BACKGROUNDS);
}

export function backgroundAt(assets: readonly Asset[], time: number, duration: number): Asset | undefined {
  if (!(duration > 0)) return assets[0];
  return assets[Math.max(0, Math.min(assets.length - 1, Math.floor((time / duration) * assets.length)))];
}

export function backgroundDraw(
  asset: Asset,
  pixels: MediaPixels,
  aspect: number,
  primary: RGB,
  accent: RGB,
  box: BackgroundDraw["lyricBox"],
  amount: number,
): BackgroundDraw | null {
  if (!pixels.source || pixels.width <= 0 || pixels.height <= 0) return null;
  const uv = fitScale(aspect, pixels.width / pixels.height, "cover");
  return { key: asset.id, ...pixels, uv, primary, accent, lyricBox: box, lyricAmount: amount };
}
