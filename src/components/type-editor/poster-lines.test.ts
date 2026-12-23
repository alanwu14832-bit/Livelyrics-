import { describe, expect, it } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { POSTER_STYLES, type Poster } from "@/lib/poster/spec";
import { posterViewOf } from "@/lib/poster/view";
import { TYPE_RECIPE_IDS } from "@/lib/schema";
import { DEFAULT_OUTPUT } from "@/lib/output";
import { createTypeSystem, nudgeTo, setRecipe, type EditContext } from "@/lib/type/edit";
import type { Composition } from "@/lib/type/model";
import { composeProjectLine } from "@/lib/type/prepare";
import type { Project, TypeSystem } from "@/lib/types";
import { giantFits, POSTER_RECIPE_IDS, posterPlan, posterRecipe, type PosterRecipe } from "./poster-lines";

const lyrics = testLyrics();
lyrics.lines[0].text = "我們在大雨裡跳舞";
lyrics.lines[1].text = "Hold me closer tonight";
const canvas = { width: 1920, height: 1080, safe: DEFAULT_OUTPUT.lyricSafe };
const measure = (t: string) => [...t].length * 0.6;

function make(poster: Partial<Poster> = {}) {
  const plan = testPlan();
  const ctx: EditContext = { lines: lyrics.lines, sections: plan.sections, duration: 40 };
  const system = createTypeSystem("mv-card", ctx);
  const project = { id: "p1", meta: { title: "雨", duration: 40 }, lyrics, analysis: null, plan: { ...plan, typeSystem: system, poster: { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0, ...poster } } } as unknown as Project;
  return { ctx, system, project };
}
const line = (project: Project, system: TypeSystem, index = 0) => {
  const plan = posterPlan(project, system)!;
  return { plan, shown: posterRecipe(plan, index), comp: composeProjectLine(plan, lyrics.lines, index, canvas, measure, { duration: 40 })!.comp };
};

/** The layout a composition was really set in, read off its pieces. */
function laidAs(c: Composition): PosterRecipe {
  if (c.pieces.some((p) => p.role === "chip" && p.tilt)) return "scatter";
  if (c.pieces.some((p) => p.role === "giant")) return "giant-word";
  // (a board has four lines drawn inside it)
  if (c.pieces.filter((p) => p.role === "chip" && p.rect!.w < 20).length >= 2) return "title-card";
  if (c.recipe !== "poster" || c.poster!.look.style === "matrix") return c.recipe as PosterRecipe;
  // one size far above the others: a phrase of one row among small ones
  const sizes = c.pieces.filter((p) => p.role === "main").map((p) => p.glyphs[0].h);
  return c.poster!.rows?.up === 1 && Math.max(...sizes) > Math.min(...sizes) * 1.6 ? "split" : "poster";
}

describe("排版 on a 音樂祭看板", () => {
  it("there is no poster plan for a song in 電影感", () => {
    const { project, system } = make({ on: false });
    expect(posterPlan(project, system)).toBeNull();
  });

  it("each of the seven picks is set as its tile says, and every stored 構圖 as the engine sets it", () => {
    // 一字頂天 stands on one side of the wall: a sheet that has one
    const { project, system, ctx } = make({ style: "monolith" });
    expect(giantFits(project, system, 0, ctx, canvas)).toBe(true);
    for (const id of POSTER_RECIPE_IDS) {
      const got = line(project, setRecipe(system, "l0", id, ctx));
      expect(got.shown).toBe(id);
      expect(laidAs(got.comp)).toBe(id);
    }
    for (const id of TYPE_RECIPE_IDS) {
      const got = line(project, setRecipe(system, "l0", id, ctx));
      expect([id, laidAs(got.comp)]).toEqual([id, got.shown]);
    }
  });

  it("a line nobody touched shows the layout its sheet gives it, in every style", () => {
    for (const style of POSTER_STYLES) {
      const { project, system } = make({ style });
      const got = line(project, system);
      expect([style, laidAs(got.comp)]).toEqual([style, got.shown]);
    }
  });

  it("says when a giant character does not fit: a Latin line; a sheet that takes the whole wall makes room for one", () => {
    for (const style of POSTER_STYLES) {
      const { project, system, ctx } = make({ style });
      expect(giantFits(project, system, 1, ctx, canvas), style).toBe(false);
      expect(giantFits(project, system, 0, ctx, canvas), style).toBe(true);
    }
  });

  it("the tiles' plan carries the sheet's own inks; a nudge moves the words", () => {
    const { project, system, ctx } = make();
    const now = line(project, system);
    expect(now.comp.poster!.colors.ground).toBe(posterViewOf(now.plan)!.table.lines[0]!.pair.ground);
    const moved = line(project, nudgeTo(system, "l0", -0.03, 0, ctx));
    expect(moved.comp.readBounds.x - now.comp.readBounds.x).toBeCloseTo(-57.6, 0);
  });
});
