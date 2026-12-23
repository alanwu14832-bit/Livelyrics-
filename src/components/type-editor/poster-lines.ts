// The 排版 editor on a song with a 音樂祭看板: a line has seven layouts there, not the catalogue of 構圖. They
// are stored as the line's recipe (the edit the poster's layout engine reads, src/lib/type/poster.ts), so a
// song that goes back to 電影感 keeps a sensible composition, and one that comes from there keeps what was
// picked. Everything is asked of the plan as the wall shows it (posterProject). Pure.

import { roughEms, type PosterLayout } from "@/lib/poster/state";
import { posterProject, posterViewOf } from "@/lib/poster/view";
import { setRecipe, type EditContext } from "@/lib/type/edit";
import type { CanvasSpec } from "@/lib/type/model";
import { composeProjectLine } from "@/lib/type/prepare";
import { hasTypeSystem } from "@/lib/type/resolve";
import type { DesignPlan, Project, TypeSystem } from "@/lib/types";

export type PosterRecipe = "poster" | "split" | "whisper" | "scatter" | "title-card" | "vertical-column" | "giant-word";

export const POSTER_RECIPES: Record<PosterRecipe, { label: string; description: string }> = {
  poster: { label: "滿版", description: "幾行字一樣寬，字少的那一行最大。" },
  split: { label: "一大一小", description: "一個詞放到最大，其餘的字小小地排在上下；先挑強調字裡的詞。" },
  whisper: { label: "平排", description: "字一樣大、靠左的幾行，安靜。" },
  scatter: { label: "標籤", description: "一張大的斜貼，其餘是幾張小標籤。" },
  "title-card": { label: "招牌", description: "每一小句放進一塊平面招牌，鋪滿整面牆。" },
  "vertical-column": { label: "直排", description: "由右到左的直排；英文句子改成靠左的幾行。" },
  "giant-word": { label: "一字頂天", description: "一個字比牆還高，整句放在旁邊；先挑強調字裡的字。" },
};

export const POSTER_RECIPE_IDS = Object.keys(POSTER_RECIPES) as PosterRecipe[];

const OF_LAYOUT: Record<PosterLayout, PosterRecipe> = {
  fill: "poster",
  lamps: "poster",
  hero: "split",
  ragged: "whisper",
  strip: "whisper",
  labels: "scatter",
  boards: "title-card",
  columns: "vertical-column",
  giant: "giant-word",
  none: "poster",
};

/** The plan with this type system as the wall shows it, when a poster is on. */
export function posterPlan(project: Project, system: TypeSystem): (DesignPlan & { typeSystem: TypeSystem }) | null {
  if (!project.plan) return null;
  const plan = posterProject({ ...project, plan: { ...project.plan, typeSystem: system } }).plan;
  return posterViewOf(plan) && hasTypeSystem(plan) ? plan : null;
}

/** The layout a line shows on the poster: the one picked for it (its sheet was made for it), else the one its sheet gives it. */
export function posterRecipe(plan: DesignPlan, index: number): PosterRecipe {
  return OF_LAYOUT[posterViewOf(plan)?.table.lines[index]?.layout ?? "fill"];
}

/** A character taller than the wall needs a side of it and a Han character: without them 一字頂天 comes out as 滿版. */
export function giantFits(project: Project, system: TypeSystem, index: number, ctx: EditContext, canvas: CanvasSpec): boolean {
  const line = project.lyrics.lines[index];
  const plan = line ? posterPlan(project, setRecipe(system, line.id, "giant-word", ctx)) : null;
  const made = plan && composeProjectLine(plan, project.lyrics.lines, index, canvas, roughEms, { duration: project.meta.duration, songTitle: project.meta.title });
  return !!made?.comp.pieces.some((p) => p.role === "giant");
}
