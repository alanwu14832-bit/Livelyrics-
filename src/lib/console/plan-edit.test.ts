import { describe, expect, it } from "vitest";
import type { DesignPlan } from "@/lib/types";
import { adoptShared, patchSection, sceneBank, withoutPoster } from "./plan-edit";
import { section, testPlan } from "./test-fixtures";

describe("patchSection", () => {
  it("returns a new plan with only that section changed", () => {
    const plan = testPlan();
    const next = patchSection(plan, 1, { scene: "tunnel", lyricStyle: "impact", lyricPlacement: "upper-third", lyricScale: 1.234 });
    expect(next).not.toBe(plan);
    expect(next.sections[1]).toMatchObject({ scene: "tunnel", lyricStyle: "impact", lyricPlacement: "upper-third", lyricScale: 1.23 });
    expect(next.sections[0]).toBe(plan.sections[0]);
    expect(plan.sections[1].scene).toBe("nebula"); // not mutated
  });

  it("clamps lyric scale and ignores invalid values", () => {
    const plan = testPlan();
    expect(patchSection(plan, 0, { lyricScale: 5 }).sections[0].lyricScale).toBe(1.8);
    expect(patchSection(plan, 0, { lyricScale: 0.1 }).sections[0].lyricScale).toBe(0.6);
    // @ts-expect-error invalid scene id on purpose
    expect(patchSection(plan, 0, { scene: "lasers" })).toBe(plan);
    expect(patchSection(plan, 0, { lyricScale: Number.NaN })).toBe(plan);
    expect(patchSection(plan, 9, { scene: "grid" })).toBe(plan);
  });

  it("returns the same plan when nothing changes", () => {
    const plan = testPlan();
    expect(patchSection(plan, 0, { scene: "nebula", lyricScale: 1 })).toBe(plan);
  });
});

describe("音樂祭看板: what a window takes from another, and what it saves", () => {
  const poster = { on: true, style: "print" as const, inks: "ember", subject: "own", glyph: "", vary: 0 };
  const program = (title: string) => ({ version: 1, engine: "offline", title, concept: "", source: "x", sections: [], enabled: true }) as unknown as NonNullable<DesignPlan["sceneProgram"]>;

  it("the picture is taken along only with a poster", () => {
    const mine = { ...testPlan(), sceneProgram: program("夜車") };
    expect(adoptShared(mine, { ...mine, sceneProgram: program("雨傘") })).toBe(mine);
    const next = adoptShared(mine, { ...mine, poster, sceneProgram: program("雨傘") });
    expect(next).toMatchObject({ poster, sceneProgram: { title: "雨傘" } });
    expect(next.sections).toBe(mine.sections);
    // (a message that names no picture takes none away)
    expect(adoptShared(mine, { poster }).sceneProgram?.title).toBe("夜車");
  });

  it("a plan is saved without its poster, and a song without one as it is", () => {
    expect(withoutPoster({ ...testPlan(), poster })).toEqual(testPlan());
    expect(withoutPoster(testPlan())).toEqual(testPlan());
  });
});

describe("sceneBank", () => {
  it("starts with the plan's scenes in order, without blackout, then fills to 9", () => {
    const plan = testPlan([
      section("s0", 0, 8, { scene: "bokeh" }),
      section("s1", 8, 16, { scene: "blackout" }),
      section("s2", 16, 24, { scene: "tunnel" }),
      section("s3", 24, 32, { scene: "bokeh" }),
    ]);
    const bank = sceneBank(plan);
    expect(bank).toHaveLength(9);
    expect(bank.slice(0, 4)).toEqual(["bokeh", "tunnel", "motif", "gradient"]);
    expect(bank).not.toContain("blackout");
    expect(new Set(bank).size).toBe(9);
  });

  it("works without a plan", () => {
    expect(sceneBank(null)).toHaveLength(9);
  });
});
