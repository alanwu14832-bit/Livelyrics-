// Font registry metadata, kept free of next/font so it can be imported from server
// code (designer), unit tests and the browser alike. src/lib/fonts.ts loads the actual
// font files and re-exports everything here.

import type { FontId } from "./schema";

export interface FontInfo {
  id: FontId;
  /** 中文顯示名 */
  label: string;
  cssVar: string;
  cjk: boolean;
  generic: "sans-serif" | "serif" | "cursive";
  /**
   * The weights the loaded face really has (a variable face: its range in steps of 100). A canvas
   * asked for another weight synthesizes a smeared faux bold, so the type painter snaps to these.
   */
  weights: readonly number[];
}

export const FONTS: Record<FontId, FontInfo> = {
  "noto-sans-tc": { id: "noto-sans-tc", label: "思源黑體", cssVar: "--font-noto-sans-tc", cjk: true, generic: "sans-serif", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  "noto-serif-tc": { id: "noto-serif-tc", label: "思源宋體", cssVar: "--font-noto-serif-tc", cjk: true, generic: "serif", weights: [200, 300, 400, 500, 600, 700, 800, 900] },
  "lxgw-wenkai-tc": { id: "lxgw-wenkai-tc", label: "霞鶩文楷", cssVar: "--font-lxgw-wenkai-tc", cjk: true, generic: "serif", weights: [300, 400, 700] },
  huninn: { id: "huninn", label: "粉圓", cssVar: "--font-huninn", cjk: true, generic: "sans-serif", weights: [400] },
  "chiron-hei-hk": { id: "chiron-hei-hk", label: "昭源黑體", cssVar: "--font-chiron-hei-hk", cjk: true, generic: "sans-serif", weights: [200, 300, 400, 500, 600, 700, 800, 900] },
  iansui: { id: "iansui", label: "芫荽", cssVar: "--font-iansui", cjk: true, generic: "cursive", weights: [400] },
  "cactus-classical-serif": { id: "cactus-classical-serif", label: "仙人掌明體", cssVar: "--font-cactus-classical-serif", cjk: true, generic: "serif", weights: [400] },
  // round 38: display faces. Each covers all 5,401 common Traditional characters (Big5 level 1); a rarer
  // character falls back to 思源黑體 (the type layer's stack, fontStack below).
  "wdxl-lubrifont-tc": { id: "wdxl-lubrifont-tc", label: "Lubrifont 海報窄體", cssVar: "--font-wdxl-lubrifont-tc", cjk: true, generic: "sans-serif", weights: [400] },
  "lxgw-marker-gothic": { id: "lxgw-marker-gothic", label: "LXGW 麥克筆體", cssVar: "--font-lxgw-marker-gothic", cjk: true, generic: "sans-serif", weights: [400] },
  "chiron-goround-tc": { id: "chiron-goround-tc", label: "Chiron GoRound 圓體", cssVar: "--font-chiron-goround-tc", cjk: true, generic: "sans-serif", weights: [200, 300, 400, 500, 600, 700, 800, 900] },
  "chocolate-classical-sans": { id: "chocolate-classical-sans", label: "Chocolate 古典黑體", cssVar: "--font-chocolate-classical-sans", cjk: true, generic: "sans-serif", weights: [400] },
  "uoq-mun-then-khung": { id: "uoq-mun-then-khung", label: "宇文天穹", cssVar: "--font-uoq-mun-then-khung", cjk: true, generic: "serif", weights: [400] },
  "bebas-neue": { id: "bebas-neue", label: "Bebas Neue", cssVar: "--font-bebas-neue", cjk: false, generic: "sans-serif", weights: [400] },
  anton: { id: "anton", label: "Anton", cssVar: "--font-anton", cjk: false, generic: "sans-serif", weights: [400] },
  "space-grotesk": { id: "space-grotesk", label: "Space Grotesk", cssVar: "--font-space-grotesk", cjk: false, generic: "sans-serif", weights: [300, 400, 500, 600, 700] },
  "playfair-display": { id: "playfair-display", label: "Playfair Display", cssVar: "--font-playfair-display", cjk: false, generic: "serif", weights: [400, 500, 600, 700, 800, 900] },
};

/** The weight a face really draws for `wanted` (the nearest it has; ties go heavier). */
export function snapWeight(font: FontId, wanted: number): number {
  const list = FONTS[font]?.weights ?? [400];
  let best = list[0] ?? 400;
  for (const w of list) if (Math.abs(w - wanted) < Math.abs(best - wanted) || (Math.abs(w - wanted) === Math.abs(best - wanted) && w > best)) best = w;
  return best;
}

/**
 * CSS font-family for lyric text: Latin font first (it has no CJK glyphs, so the
 * browser falls through to the CJK font for Chinese characters), then CJK font.
 */
export function fontStack(cjkFont: FontId, latinFont?: FontId): string {
  const cjk = FONTS[cjkFont] ?? FONTS["noto-sans-tc"];
  const parts: string[] = [];
  if (latinFont && FONTS[latinFont] && !FONTS[latinFont].cjk) parts.push(`var(${FONTS[latinFont].cssVar})`);
  parts.push(`var(${cjk.cssVar})`);
  // a face without the character (a Latin face, or a display face's rarer characters) falls to 思源黑體, not to a system font
  if (cjk.id !== "noto-sans-tc") parts.push(`var(${FONTS["noto-sans-tc"].cssVar})`);
  parts.push(cjk.generic);
  return parts.join(", ");
}
