// 字卡質感 (round 39): the picture of the title card's letters the image model is shown, rendered
// here with the stage's own type layer (the same fonts, the same layout), and the layout key the
// material will be stored under.

import { aiBackgroundShape } from "@/lib/ai-background";
import { outputAspect } from "@/lib/output";
import { TITLE_GLYPH_SIZE } from "@/lib/title-material";
import type { Project } from "@/lib/types";
import { TypeLayer } from "@/components/stage/type/TypeLayer";

export interface TitleGlyphs {
  canvas: HTMLCanvasElement;
  /** the card's layout key */
  layout: string;
  /** false: a face did not load in time, the letters may be a fallback font's */
  fontsReady: boolean;
}

/** The card's glyphs for this project, or null when it has no card (off, no title, legacy lyric style). */
export async function renderTitleGlyphs(project: Project): Promise<TitleGlyphs | null> {
  if (typeof document === "undefined" || !project.plan?.typeSystem) return null;
  const host = document.createElement("div");
  Object.assign(host.style, { position: "fixed", left: "-10000px", top: "0", width: "1px", height: "1px", overflow: "hidden", pointerEvents: "none" });
  host.setAttribute("aria-hidden", "true");
  document.body.append(host);
  const layer = new TypeLayer(host);
  try {
    const fontsReady = await layer.prepare(project);
    const size = TITLE_GLYPH_SIZE[aiBackgroundShape(outputAspect(project.output))];
    const out = layer.titleGlyphs(project, size.width, size.height);
    return out && out.key ? { canvas: out.canvas, layout: out.key, fontsReady } : null;
  } finally {
    layer.destroy();
    host.remove();
  }
}

/** The canvas as the base64 of a PNG (what POST /api/projects/[id]/title-card takes). */
export function glyphsBase64(canvas: HTMLCanvasElement): string {
  const url = canvas.toDataURL("image/png");
  return url.slice(url.indexOf(",") + 1);
}

/**
 * How the stage will show a material: the picture seen only through the letters (a 2D preview; the
 * stage also holds the letters' brightness up, which this does not show).
 */
export function previewMaterial(glyphs: HTMLCanvasElement, material: CanvasImageSource, target: HTMLCanvasElement): void {
  target.width = glyphs.width;
  target.height = glyphs.height;
  const ctx = target.getContext("2d");
  if (!ctx) return;
  ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(material, 0, 0, target.width, target.height);
  // white letters keep the material, the black surround removes it
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(glyphs, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}
