// Round 41: a chorus line beside a 3D model keeps to its own side of the wall (it never becomes the
// poster that spreads across the readable width), and still grows toward its floor.

import { describe, expect, it } from "vitest";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import { sectionComposition } from "@/lib/stage/program/model";
import { offlineDesign } from "@/lib/server/designer/offline";
import { AUDIT_SONGS, auditInput } from "@/lib/server/designer/testing/audit-songs";
import { resolveLine } from "./resolve";

const input = auditInput(AUDIT_SONGS.find((s) => s.key === "ballad")!);

describe("the words' side", () => {
  it("is marked solid only when a model stands in the picture", () => {
    const designed = offlineDesign(input);
    const plan = { ...designed, typeSystem: designed.typeSystem! };
    const chorus = plan.sections.findIndex((s) => s.kind === "chorus");
    expect(sectionComposition(plan, chorus)?.solid).toBe(false);
    const program = composeSculptureProgram({ model: "door", sections: plan.sections, seed: 3 })!;
    const solid = { ...plan, sceneProgram: program };
    expect(sectionComposition(solid, chorus)?.solid).toBe(true);
    const lines = input.lyrics!.lines;
    const at = lines.findIndex((l) => l.start != null && l.start >= plan.sections[chorus].start);
    expect(resolveLine(solid, lines, at, { duration: 90 })?.ctx.solid).toBe(true);
    expect(resolveLine(plan, lines, at, { duration: 90 })?.ctx.solid).toBeUndefined();
  });
});
