// 字卡質感 (round 39): what the image model is asked for. It is shown a picture of the title card's
// real glyphs (white on black) and asked to return the same lettering as a material. Nothing of the
// song goes into the text of the prompt: the title and the artist are in the picture only (the
// operator is told so before sending), and no lyric is ever sent.
//
// The stage does not trust the answer's lettering: it uses the picture only as the colour of the
// real glyph mask (src/lib/stage/scenes/type.ts), so the wording here only has to keep the material
// where the letters are and the surround black.

import type { AiBackgroundShape } from "@/lib/ai-background";
import type { TitleMaterial } from "@/lib/title-material";
import type { Project } from "@/lib/types";
import { colourWordEn } from "./background-prompt";

const HEX = /^#[0-9a-f]{6}$/i;

const SHAPE_WORDS: Record<AiBackgroundShape, string> = {
  landscape: "a wide 16:9 frame",
  portrait: "a tall 9:16 frame",
  square: "a square frame",
};

/** The lyric and accent colours of the part of the song the card shows in (the first section). */
export function titleMaterialColours(project: Pick<Project, "plan">): { ink: string; accent: string | null } {
  const first = project.plan?.sections?.[0];
  const ink = first && HEX.test(first.lyricColor ?? "") ? first.lyricColor : "#f5f3ef";
  // the stage's accent is the look's third colour (src/lib/stage/resolve.ts)
  const third = first?.colorway?.[2];
  const accent = typeof third === "string" && HEX.test(third) ? third : null;
  return { ink, accent };
}

export function titleMaterialPrompt(project: Pick<Project, "plan">, material: TitleMaterial, shape: AiBackgroundShape = "landscape"): string {
  const { ink, accent } = titleMaterialColours(project);
  return [
    `The attached image is ${SHAPE_WORDS[shape]} with white lettering on a pure black background.`,
    "Return the same image with only the surface of the lettering changed.",
    "Keep every character, every stroke and every position exactly as it is: the same shapes, the same sizes, the same layout. Do not redraw, correct, translate, add or remove any character, and add no other text.",
    `Render the lettering as ${material.words}, seen flat from the front and lit softly from the upper left, bright overall, in tones of ${colourWordEn(ink)}${accent ? ` with a touch of ${colourWordEn(accent)} in the highlights` : ""}.`,
    "Everything outside the lettering stays pure black: no background texture, no glow or shadow spilling outside the strokes, no frame, no reflections on a floor, no logo or watermark.",
  ].join(" ");
}
