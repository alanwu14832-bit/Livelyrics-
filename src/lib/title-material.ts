// 字卡質感 (round 39): an image model gives the 歌名字卡's letters a material, and the letters stay the
// font's.
//
// How the characters stay correct: the model never draws what the audience reads. The browser renders
// the card's real glyphs (the song's fonts, the stage's own layout) white on black and sends that
// picture; the model returns the same lettering restyled as a material; the stage then uses that
// picture only as the fill colour *inside the real glyph mask* (src/lib/stage/scenes/type.ts). A
// stroke the model changed, moved or invented is simply not drawn, and where its lettering drifted off
// the real glyphs (its black surround) the plain lyric colour shows.
//
// The material belongs to one layout of the card. It is stored as a generated asset that names the
// layout key it was made for (`Asset.titleCard`, server-set); when the card's layout changes (title,
// artist, fonts, type system, output canvas) the key no longer matches and the stage shows the plain
// card until a new material is made.
//
// Cost: one press is one image request, counted against the song's AI 背景圖 calls
// (MAX_AI_BACKGROUND_CALLS); a song keeps one material, the new one replaces the old.

import { isTitleMaterial, type AiBackgroundShape } from "./ai-background";
import type { Asset } from "./types";

export interface TitleMaterial {
  id: string;
  /** 繁中 label */
  label: string;
  /** what the model is asked for (English, no song content) */
  words: string;
}

/**
 * The materials on offer. All of them are light-emitting or reflective on purpose: the stage keeps
 * the letters at least as readable as the plain lyric colour (the fill's luminance has a floor), so
 * a material that lives in its darks (ink wash, charcoal) would be flattened.
 */
export const TITLE_MATERIALS: readonly TitleMaterial[] = [
  { id: "foil", label: "金屬箔", words: "brushed metal foil with fine grain and soft specular highlights" },
  { id: "chrome", label: "鏡面鉻", words: "polished liquid chrome with smooth cool reflections" },
  { id: "neon", label: "霓虹燈管", words: "glowing neon glass tubing with a bright core and a softer edge" },
  { id: "holo", label: "全像虹彩", words: "iridescent holographic film with slow rainbow gradients" },
  { id: "stone", label: "石刻", words: "pale carved stone with chiselled bevels and fine surface grain" },
];

export function titleMaterialById(id: unknown): TitleMaterial | null {
  return typeof id === "string" ? (TITLE_MATERIALS.find((m) => m.id === id) ?? null) : null;
}

/**
 * The picture of the glyphs the browser sends, per output shape: the size Gemini answers in at 1K
 * (the model returns the same shape, and the stage stretches the answer back over the frame).
 */
export const TITLE_GLYPH_SIZE: Record<AiBackgroundShape, { width: number; height: number }> = {
  landscape: { width: 1376, height: 768 },
  portrait: { width: 768, height: 1376 },
  square: { width: 1024, height: 1024 },
};
/** White letters on black compress to a few tens of kilobytes; anything near this is not that picture. */
export const MAX_TITLE_GLYPH_BYTES = 1_500_000;

/** Display label of a title material in the library. */
export const TITLE_MATERIAL_TAG = "字卡質感";

const KEY = /^[a-z0-9]{4,24}$/;
export function isTitleLayoutKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
}

/**
 * The layout key of a title card: a short hash of its composition key (every input of the layout —
 * text, fonts, type system, canvas, safe area, scale). Two 32-bit FNV-1a hashes with different
 * offsets, base 36.
 */
export function titleLayoutKey(compositionKey: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < compositionKey.length; i++) {
    const c = compositionKey.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** The song's title material, on the stage or switched off (a song keeps one). */
export function titleMaterialOf(assets: readonly Asset[] | null | undefined): Asset | null {
  return (assets ?? []).find((a) => a && typeof a.id === "string" && isTitleMaterial(a)) ?? null;
}

/** The material the stage may use for a card with this layout key: stored, switched on, an image, and made for it. */
export function stageTitleMaterial(assets: readonly Asset[] | null | undefined, layoutKey: string | null | undefined): Asset | null {
  if (!layoutKey) return null;
  const m = titleMaterialOf(assets);
  return m && m.stageOff !== true && m.titleCard === layoutKey && typeof m.mimeType === "string" && m.mimeType.startsWith("image/") ? m : null;
}

/**
 * POST /api/projects/[id]/title-card (answers AiBackgroundResponse). `glyphs`: the card's letters as
 * a base64 PNG of exactly TITLE_GLYPH_SIZE for the output's shape; `layout`: the layout key that
 * picture shows; `expectCalls`: the `calls` the page last read (a stale value answers 409, nothing is bought).
 */
export interface TitleMaterialRequest {
  glyphs: string;
  layout: string;
  material: string;
  expectCalls: number;
}
