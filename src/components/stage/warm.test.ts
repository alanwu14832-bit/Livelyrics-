import { describe, expect, it } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { posterFaces } from "@/lib/type/poster";
import { createTypeSystem } from "@/lib/type/edit";
import type { Project } from "@/lib/types";
import { typeFaces } from "./warm";

const lyrics = testLyrics();
const plan = testPlan();
const typed = { ...plan, typeSystem: createTypeSystem("mv-card", { lines: lyrics.lines, sections: plan.sections, duration: 40 }) };
const project = (over: Partial<Project["plan"]> = {}, base: unknown = typed) => ({ id: "p1", meta: { title: "雨夜", duration: 40 }, lyrics, analysis: null, plan: { ...(base as object), ...over } }) as unknown as Project;

describe("the next song's faces, loaded before it is on stage", () => {
  it("are the ones its type is set in, not the design's typography", () => {
    const got = typeFaces(project())!;
    expect(got.fonts).toEqual(typed.typeSystem.fonts);
    expect(got.weights).toContain(700);
    for (const ch of `雨夜${lyrics.lines[0].text.replace(/\s/g, "")}`) expect(got.text).toContain(ch);
  });

  it("with a 音樂祭看板: that style's faces, and its large character", () => {
    const poster = { on: true, style: "showtime", inks: "show", subject: "none", glyph: "港", vary: 0 };
    const got = typeFaces(project({ poster } as never))!;
    const faces = posterFaces("showtime", 1);
    expect(got.fonts).toEqual({ cjk: faces.cjk, latin: faces.latin });
    expect(got.weights).toContain(faces.weight);
    expect(got.text).toContain("港");
  });

  it("a plan without 字體藝術 has none (its typography is loaded instead)", () => {
    expect(typeFaces(project({}, plan))).toBeNull();
    expect(typeFaces({ ...project(), plan: null } as Project)).toBeNull();
  });
});
