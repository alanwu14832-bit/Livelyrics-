// The 排版 editor on a song with a 音樂祭看板: a line has five layouts there, not the catalogue of 構圖. They
// are stored as the line's recipe (the edit the poster's layout engine reads, src/lib/type/poster.ts), so a
// song that goes back to 電影感 keeps a sensible composition, and one that comes from there keeps what was
// picked. Everything is asked of the plan as the wall shows it (posterProject). Pure.

import { roughEms, type PosterLayout } from "@/lib/poster/state";
import { posterProject, posterViewOf } from "@/lib/poster/view";
import { setRecipe, type EditContext } from "@/lib/type/edit";
import type { CanvasSpec } from "@/lib/type/model";
import { composeProjectLine } from "@/lib/type/prepare";
import { hasTypeSystem, type LineResolution } from "@/lib/type/resolve";
import type { DesignPlan, Project, TypeRecipeId, TypeSystem } from "@/lib/types";

export type PosterRecipe = "poster" | "whisper" | "scatter" | "vertical-column" | "giant-word";

export const POSTER_RECIPES: Record<PosterRecipe, { label: string; description: string }> = {
  poster: { label: "滿版", description: "幾行字拉到一樣寬，把版面填滿。" },
  whisper: { label: "一行到底", description: "字一樣大、字距拉開，排得下就只有一行，安靜。" },
  scatter: { label: "標籤", description: "拆成幾張斜貼的標籤。" },
  "vertical-column": { label: "直排", description: "由右到左的直排；英文句子改成靠左的幾行。" },
  "giant-word": { label: "一字頂天", description: "一個字比牆還高，整句放在旁邊；先挑強調字裡的字。" },
};

export const POSTER_RECIPE_IDS = Object.keys(POSTER_RECIPES) as PosterRecipe[];

const OF_LAYOUT: Record<PosterLayout, PosterRecipe> = { fill: "poster", strip: "whisper", labels: "scatter", columns: "vertical-column", giant: "giant-word", none: "poster" };

/** A 構圖 picked for 電影感, as the poster sets it (the engine's own table, checked against it in the tests); absent = the sheet's own layout. */
const OF_RECIPE: Partial<Record<TypeRecipeId, PosterRecipe>> = {
  whisper: "whisper",
  "vertical-column": "vertical-column",
  "brush-write": "vertical-column",
  cross: "vertical-column",
  "giant-word": "giant-word",
  bleed: "giant-word",
  window: "giant-word",
  scatter: "scatter",
  poster: "poster",
  "grid-poem": "poster",
  "title-card": "poster",
  echo: "poster",
  split: "poster",
};

/** The plan with this type system as the wall shows it, when a poster is on. */
export function posterPlan(project: Project, system: TypeSystem): (DesignPlan & { typeSystem: TypeSystem }) | null {
  if (!project.plan) return null;
  const plan = posterProject({ ...project, plan: { ...project.plan, typeSystem: system } }).plan;
  return posterViewOf(plan) && hasTypeSystem(plan) ? plan : null;
}

/** The layout a line shows on the poster: the one picked for it, else the one its sheet gives it. */
export function posterRecipe(plan: DesignPlan, index: number, res: LineResolution): PosterRecipe {
  const look = posterViewOf(plan)?.table.lines[index];
  const picked = res.hint.recipeFixed ? OF_RECIPE[res.hint.recipe] : undefined;
  return picked ?? OF_LAYOUT[look?.layout ?? "fill"];
}

/** A character taller than the wall needs a side of it and a Han character: without them 一字頂天 comes out as 滿版. */
export function giantFits(project: Project, system: TypeSystem, index: number, ctx: EditContext, canvas: CanvasSpec): boolean {
  const line = project.lyrics.lines[index];
  const plan = line ? posterPlan(project, setRecipe(system, line.id, "giant-word", ctx)) : null;
  const made = plan && composeProjectLine(plan, project.lyrics.lines, index, canvas, roughEms, { duration: project.meta.duration, songTitle: project.meta.title });
  return !!made?.comp.pieces.some((p) => p.role === "giant");
}
