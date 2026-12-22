import { describe, expect, it } from "vitest";
import { FLAT_SOURCE } from "@/lib/stage/monument/compose";
import { FORM_IDS } from "@/lib/stage/monument/forms";
import { MATERIAL_IDS } from "@/lib/stage/monument/light";
import type { Findings } from "./findings";
import { PIECE_DOC, pieceWish, rankMaterials, rankPieces, wallPiece } from "./piece-choice";
import { composerSalt, offlineSceneProgram, programFromDraft, redrawSalt, sculptureFromDraft } from "./scene-program";
import { offlineDesign } from "./offline";
import { lookOfPlan } from "./recent";
import { wallThing } from "./concept";
import type { DesignerInput } from "./types";

const f = (families: string[], genre: string | null = null, temperature = "cool") =>
  ({ imagery: families.map((id, i) => ({ family: { id, name: id }, weight: 10 - i * 2, count: 3 })), genre: genre ? { id: genre } : null, hints: { temperature } }) as unknown as Findings;

// a song of moods: nothing in it can be named or drawn
const LINES = ["我們什麼都沒有說", "誰也沒有開口", "後來都變得沉默", "慢慢慢慢變得更慢", "就讓它這樣吧", "這樣也沒有關係"];
const req = (over: Partial<DesignerInput> = {}): DesignerInput =>
  ({
    meta: { title: "慢流", artist: "測試樂團", duration: 200, fileName: "a.wav" },
    songId: "p-test",
    analysis: null,
    lyrics: { lines: LINES.map((text, i) => ({ id: `l${i}`, text, start: 10 + i * 12, end: 18 + i * 12 })), synced: true },
    research: null,
    ...over,
  }) as unknown as DesignerInput;

describe("雕塑畫面: which piece a song gets", () => {
  it("the lyric's images lead, the genre follows, a worn form waits", () => {
    expect(rankPieces(f(["flower", "heart"]))[0]).toBe("lily");
    expect(rankPieces(f(["wings", "freedom", "sky"]))[0]).toBe("wing");
    expect(rankPieces(f(["moon", "universe"]))[0]).toBe("ring");
    expect(rankPieces(f(["sea", "river"]))[0]).toBe("ribbon");
    expect(rankPieces(f([], "folk"))[0]).toBe("veil");
    expect(rankPieces(f(["flower", "heart"]), { looks: [{ form: "piece", texture: "lily" }] as never })[0]).not.toBe("lily");
    expect(new Set(rankPieces(f([])))).toEqual(new Set(FORM_IDS));
  });

  it("the material follows the temperature, the genre and a dark lyric", () => {
    expect(rankMaterials(f([], null, "cool"))[0]).toBe("silver");
    expect(rankMaterials(f([], null, "warm"))[0]).toBe("champagne");
    expect(rankMaterials(f([], "metal"))[0]).toBe("obsidian");
    expect(rankMaterials(f(["snow"]))[0]).toBe("ice");
    expect(rankMaterials(f([], "pop"), { dark: true })[0]).toBe("obsidian");
    expect(new Set(rankMaterials(f([])))).toEqual(new Set(MATERIAL_IDS));
  });

  it("an instruction can ask for one, name its parts, or refuse it", () => {
    expect(pieceWish("換成雕塑")).toEqual({ kind: "any" });
    expect(pieceWish("我要液態銀的緞帶雕塑")).toEqual({ kind: "any", form: "ribbon", material: "silver" });
    expect(pieceWish("雕塑，要像翅膀，金色的")).toEqual({ kind: "any", form: "wing", material: "champagne" });
    expect(pieceWish("不要雕塑，主角用畫的")).toEqual({ kind: "none" });
    expect(pieceWish("多一點花瓣")).toEqual({ kind: null });
    expect(pieceWish(null)).toEqual({ kind: null });
    expect(wallPiece(f(["sea"]), { turn: 5, instruction: "珍珠的海芋雕塑" })).toEqual({ form: "lily", material: "pearl" });
  });

  it("the offline designer gives a song without a nameable thing a piece first, another kind of picture next, and another piece later", () => {
    const plan = offlineDesign(req());
    const at = (salt: number) => offlineSceneProgram(req(), plan, salt, undefined, { check: false, pieces: true, models: true });
    const first = at(0);
    expect(first.recipe).toMatch(/^piece\/[a-z]+\/[a-z]+\/song#0$/);
    expect(first.monument).toBeTruthy();
    expect(first.sections.map((s) => s.sectionId)).toEqual(plan.sections.map((s) => s.id));
    expect(at(1).monument).toBeUndefined();
    expect(at(2).monument).toBeUndefined();
    const again = at(3);
    expect(again.monument).toBeTruthy();
    expect((again.monument as { form: string }).form).not.toBe((first.monument as { form: string }).form);
    // the same press is the same picture
    expect(at(3)).toEqual(again);
    // switched off (the tests of the drawn forms), or asked for something flat or a model: no piece
    expect(offlineSceneProgram(req(), plan, 0, undefined, { check: false }).monument).toBeUndefined();
    expect(offlineSceneProgram({ ...req(), instruction: "平面的畫面" }, plan, 0, undefined, { check: false, pieces: true }).monument).toBeUndefined();
    expect(offlineSceneProgram({ ...req(), instruction: "不要雕塑，主角用畫的" }, plan, 0, undefined, { check: false, pieces: true }).monument).toBeUndefined();
    // asked for by name: whatever the turn, even where pieces are off
    expect((offlineSceneProgram({ ...req(), instruction: "換成圓環雕塑" }, plan, 1, undefined, { check: false }).monument as { form: string }).form).toBe("ring");
  });

  it("a song whose image is a thing keeps its model first", () => {
    const r = req({ lyrics: { lines: ["紙船漂在水面上", "摺一隻紙船給你", "紙船載著我的願望", "大海上的船"].map((text, i) => ({ id: `l${i}`, text, start: i * 10, end: i * 10 + 8 })), synced: true } } as never);
    const plan = offlineDesign(r);
    const kinds = [0, 1, 2, 3, 4].map((salt) => offlineSceneProgram(r, plan, salt, undefined, { check: false, pieces: true, models: true }).recipe!.split("/")[0]);
    expect(kinds[0]).toBe("model");
    expect(kinds[1]).toBe("piece");
    expect(kinds[4]).toBe("piece");
    // …unless the library's last two songs both showed a thing: the third is a piece
    const looks = [{ form: "model", texture: "lantern" }, { form: "model", texture: "tree" }];
    expect(offlineSceneProgram({ ...r, recentLooks: looks }, plan, 0, undefined, { check: false, pieces: true, models: true }).recipe).toMatch(/^piece\//);
    expect(offlineSceneProgram({ ...r, recentLooks: looks.slice(0, 1) }, plan, 0, undefined, { check: false, pieces: true, models: true }).recipe).toMatch(/^model\//);
  });

  it("a redraw never comes back with the same piece, and the look is remembered", () => {
    const plan = offlineDesign(req());
    const program = offlineSceneProgram({ ...req(), instruction: "換成雕塑" }, plan, 0, undefined, { check: false });
    const worn = { ...plan, sceneProgram: program };
    const salt = redrawSalt({ ...req(), instruction: "換成雕塑" }, worn, composerSalt(program) + 1);
    const next = offlineSceneProgram({ ...req(), instruction: "換成雕塑" }, worn, salt, undefined, { check: false });
    expect((next.monument as { form: string }).form).not.toBe((program.monument as { form: string }).form);
    expect(lookOfPlan(worn)).toMatchObject({ form: "piece", texture: (program.monument as { form: string }).form });
    expect(wallThing({ title: "x", recipe: "piece/ribbon/silver/song#0" })).toBe("一件巨大的液態銀緞帶");
  });
});

describe("雕塑畫面: Claude's draft", () => {
  it("names a piece where a model would stand", () => {
    expect(sculptureFromDraft("piece:lily/pearl")).toMatchObject({ sculpture: null, monument: { form: "lily", material: "pearl" }, errors: [] });
    expect(sculptureFromDraft("piece: ring")).toMatchObject({ monument: { form: "ring", material: "silver" } });
    expect(sculptureFromDraft("piece:cube/silver").errors[0]).toContain("cube");
    for (const id of FORM_IDS) expect(PIECE_DOC).toContain(`${id}（`);
    for (const id of MATERIAL_IDS) expect(PIECE_DOC).toContain(`${id}（`);
  });

  it("the stage's composition holds; Claude's words about each section stay", () => {
    const plan = offlineDesign(req());
    const draft = {
      title: "慢流",
      concept: "一條慢慢翻身的緞帶",
      rationale: "",
      sculpture: "piece:ribbon/silver",
      // not used for a piece, so whatever is in it (nothing here) is no reason to ask Claude again
      source: "",
      keyMoment: null,
      sections: plan.sections.map((s) => ({ sectionId: s.id, mode: 2, params: [1, 1, 1, 1], zone: { x: 0.3, y: 0.3, w: 0.6, h: 0.6 }, relation: "behind", note: `這段 ${s.id}` })),
    };
    const { program, errors } = programFromDraft(draft, plan, { model: "m", now: new Date(0) });
    expect(errors).toEqual([]);
    expect(program!.engine).toBe("claude");
    expect(program!.source).toBe(FLAT_SOURCE);
    expect((program!.monument as { form: string }).form).toBe("ribbon");
    for (const s of program!.sections) {
      expect(s.zone.w).toBeLessThan(0.45);
      expect(s.relation).toBe("plain");
      expect(s.note).toBe(`這段 ${s.sectionId}`);
    }
  });
});
