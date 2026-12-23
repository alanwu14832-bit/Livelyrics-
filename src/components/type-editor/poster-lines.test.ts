import { describe, expect, it } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { POSTER_STYLES, type Poster } from "@/lib/poster/spec";
import { posterViewOf } from "@/lib/poster/view";
import { TYPE_RECIPE_IDS } from "@/lib/schema";
import { DEFAULT_OUTPUT } from "@/lib/output";
import { createTypeSystem, nudgeTo, setRecipe, setRotate, setScale, type EditContext } from "@/lib/type/edit";
import type { Composition } from "@/lib/type/model";
import { normalizeTypeSystem } from "@/lib/type/normalize";
import { composeProjectLine, drawnHint } from "@/lib/type/prepare";
import { resolveLine } from "@/lib/type/resolve";
import type { Project, TypeSystem } from "@/lib/types";
import { insteadOfGiant, POSTER_RECIPE_IDS, posterPlan, posterRecipe, posterRecipeIds, type PosterRecipe } from "./poster-lines";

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
  // (a board has four lines drawn inside it; the head of its arrow lies turned, like the labels)
  if (c.pieces.filter((p) => p.role === "chip" && p.rect!.w < 20).length >= 2) return "title-card";
  if (c.pieces.some((p) => p.role === "chip" && p.tilt)) return "scatter";
  if (c.pieces.some((p) => p.role === "giant")) return "giant-word";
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

  it("says what a line gets where a giant character does not fit (a Latin one), and a sheet that takes the whole wall makes room for one", () => {
    for (const style of POSTER_STYLES) {
      const { project, system, ctx } = make({ style });
      const giant = (index: number) => line(project, setRecipe(system, `l${index}`, "giant-word", ctx), index).comp;
      expect(insteadOfGiant(giant(1)), style).toBe(laidAs(giant(1)));
      expect(["poster", "split"], style).toContain(insteadOfGiant(giant(1)));
      expect(insteadOfGiant(giant(0)), style).toBeNull();
    }
  });

  it("every layout a style offers gives the line another sheet than the others", () => {
    for (const style of POSTER_STYLES) {
      const { project, system, ctx } = make({ style });
      const seen = posterRecipeIds(style).map((id) => JSON.stringify(line(project, setRecipe(system, "l0", id, ctx)).comp.pieces.map((p) => [p.role, p.glyphs.map((g) => [g.ch, Math.round(g.x), Math.round(g.y), Math.round(g.h)])])));
      expect([style, new Set(seen).size]).toEqual([style, seen.length]);
    }
  });

  it("a repeat on the other side of the wall shows, and starts from, the nudge that is on the wall", () => {
    const again = { ...lyrics, lines: lyrics.lines.map((l, i) => (i === 2 || i === 3 ? { ...l, text: lyrics.lines[0].text } : l)) };
    let met = 0;
    let moved = 0;
    for (const style of POSTER_STYLES)
      for (const vary of [0, 1, 2, 3]) {
        const { project: base, system, ctx: c } = make({ style, vary });
        const project = { ...base, lyrics: again } as Project;
        const ctx = { ...c, lines: again.lines };
        const nudged = nudgeTo(system, "l0", 0.1, 0, ctx);
        const plan = posterPlan(project, nudged)!;
        const table = posterViewOf(plan)!.table.lines;
        const index = [2, 3].find((i) => table[i]!.side !== table[0]!.side);
        if (index == null) continue;
        met++;
        const id = again.lines[index].id;
        const at = `${style} ${vary} ${table[0]!.side} → ${table[index]!.side}`;
        const res = resolveLine(plan, again.lines, index, { duration: 40 })!;
        const drawn = drawnHint(plan, again.lines, index, res);
        expect(drawn.dx, at).toBe(table[index]!.side === -table[0]!.side ? -0.1 : 0);
        const mid = (ts: TypeSystem) => {
          const b = composeProjectLine(posterPlan(project, ts)!, again.lines, index, canvas, measure, { duration: 40 })!.comp.readBounds;
          return b.x + b.w / 2;
        };
        const own = { ...ctx, drawnDx: drawn.dx };
        // an arrow moves it that way, from where it is (or not at all, at the wall's edge); another edit leaves it there
        const left = mid(nudgeTo(nudged, id, drawn.dx - 0.02, 0, own));
        expect(left, at).toBeLessThanOrEqual(mid(nudged));
        if (left < mid(nudged) - 10) moved++;
        expect(mid(setRotate(nudged, id, 1, own)), at).toBeCloseTo(mid(nudged), -1);
      }
    expect(met).toBeGreaterThan(3);
    expect(moved).toBeGreaterThan(1);
  });

  it("回到原位: a repeat that is put back stays where its sheet sets it, at its size and angle, and a redesign keeps that", () => {
    const again = { ...lyrics, lines: lyrics.lines.map((l, i) => (i === 2 ? { ...l, text: lyrics.lines[0].text } : l)) };
    const { project: base, system, ctx: c } = make();
    const project = { ...base, lyrics: again } as Project;
    const ctx = { ...c, lines: again.lines };
    const drawn = (ts: TypeSystem) => {
      const plan = posterPlan(project, ts)!;
      return drawnHint(plan, again.lines, 2, resolveLine(plan, again.lines, 2, { duration: 40 })!);
    };
    const plain = { dx: 0, dy: 0, scale: 1, rotate: 0 };
    expect(drawn(system)).toMatchObject(plain);
    const edits: Array<[string, (ts: TypeSystem, id: string, on: boolean, at: EditContext) => TypeSystem]> = [
      ["位置", (ts, id, on, at) => nudgeTo(ts, id, on ? 0.1 : 0, on ? 0.05 : 0, at)],
      ["大小", (ts, id, on, at) => setScale(ts, id, on ? 1.3 : 1, at)],
      ["角度", (ts, id, on, at) => setRotate(ts, id, on ? 5 : 0, at)],
    ];
    const cases = [...edits.map((e) => [e]), edits];
    for (const which of cases) {
      const at = which.map((w) => w[0]).join("、");
      const first = which.reduce((ts, [, set]) => set(ts, "l0", true, ctx), system);
      expect(drawn(first), at).not.toMatchObject(plain);
      const back = which.reduce((ts, [, set]) => set(ts, "l2", false, { ...ctx, drawnDx: drawn(ts).dx }), first);
      expect(drawn(back), at).toMatchObject(plain);
      const kept = normalizeTypeSystem(JSON.parse(JSON.stringify(back)), { lines: again.lines, sections: ctx.sections, duration: 40, voice: "mv-card", keepEdits: true }).system;
      expect(drawn(kept), at).toMatchObject(plain);
    }
  });

  it("on a tall wall, whose two halves lie over each other, a repeat is nudged the way the first one is", () => {
    const again = { ...lyrics, lines: lyrics.lines.map((l, i) => (i === 2 || i === 3 ? { ...l, text: lyrics.lines[0].text } : l)) };
    let met = 0;
    for (const style of POSTER_STYLES)
      for (const vary of [0, 1, 2, 3]) {
        const { project: base, system, ctx } = make({ style, vary });
        const project = { ...base, lyrics: again, output: { ...DEFAULT_OUTPUT, preset: "custom", width: 1080, height: 1920 } } as Project;
        const plan = posterPlan(project, nudgeTo(system, "l0", 0.08, 0, { ...ctx, lines: again.lines }))!;
        const table = posterViewOf(plan)!.table.lines;
        for (const index of [2, 3]) {
          if (!table[0]!.side || table[index]!.side !== -table[0]!.side) continue;
          met++;
          expect(drawnHint(plan, again.lines, index, resolveLine(plan, again.lines, index, { duration: 40 })!).dx, `${style} ${vary} ${index}`).toBe(0.08);
        }
      }
    expect(met).toBeGreaterThan(3);
  });

  it("the tiles' plan carries the sheet's own inks; a nudge moves the words", () => {
    const { project, system, ctx } = make();
    const now = line(project, system);
    expect(now.comp.poster!.colors.ground).toBe(posterViewOf(now.plan)!.table.lines[0]!.pair.ground);
    const moved = line(project, nudgeTo(system, "l0", -0.03, 0, ctx));
    expect(moved.comp.readBounds.x - now.comp.readBounds.x).toBeCloseTo(-57.6, 0);
  });
});
