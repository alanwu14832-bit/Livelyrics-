// Round 41: a chorus line beside a 3D model keeps to its own side of the wall (it never becomes the
// poster that spreads across the readable width), and still grows toward its floor.

import { describe, expect, it } from "vitest";
import { composeMonumentProgram } from "@/lib/stage/monument/compose";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import { sectionComposition } from "@/lib/stage/program/model";
import { offlineDesign } from "@/lib/server/designer/offline";
import { AUDIT_SONGS, auditInput } from "@/lib/server/designer/testing/audit-songs";
import { pieceBox } from "./model";
import { composeProjectLine } from "./prepare";
import { resolveLine } from "./resolve";
import { approxMeasure } from "./text";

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

  it("keeps every glyph and every quote mark on its own side of the clear air before the model", () => {
    const canvas = { width: 1920, height: 1080, safe: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } };
    let marks = 0;
    for (const song of AUDIT_SONGS) {
      const own = auditInput(song);
      const designed = offlineDesign(own);
      const plan = { ...designed, typeSystem: designed.typeSystem!, sceneProgram: composeSculptureProgram({ model: "mirror-ball", sections: designed.sections, seed: 3 })! };
      own.lyrics!.lines.forEach((l, i) => {
        const c = composeProjectLine(plan, own.lyrics!.lines, i, canvas, approxMeasure, { duration: designed.sections.at(-1)!.end });
        const k = plan.sections.findIndex((s) => l.start != null && l.start >= s.start && l.start < s.end);
        const zone = k >= 0 ? sectionComposition(plan, k)?.zone : null;
        if (!c || !zone || zone.w >= 0.6) return;
        const left = zone.x + zone.w / 2 < 0.5;
        for (const p of c.comp.pieces) {
          if (p.role !== "bracket") continue;
          marks++;
          // the model's room starts 0.045 of the width away from the zone (sculpture/pose.ts stageRoom)
          const box = pieceBox(p);
          if (left) expect(box.x + box.w).toBeLessThanOrEqual((zone.x + zone.w + 0.032) * canvas.width);
          else expect(box.x).toBeGreaterThanOrEqual((zone.x - 0.032) * canvas.width);
        }
      });
    }
    expect(marks).toBeGreaterThan(4);
  });

  it("keeps every word on its side of a 雕塑畫面, whichever side that is, also the words that would run off the wall", () => {
    const canvas = { width: 1920, height: 1080, safe: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } };
    let bled = 0;
    let lines = 0;
    for (const song of AUDIT_SONGS) {
      const own = auditInput(song);
      const designed = offlineDesign(own);
      for (const mirror of [false, true]) {
        // every line asks to run off the wall (the designer hands that layout to a few key lines)
        const ts = designed.typeSystem!;
        const typeSystem = { ...ts, lines: ts.lines.map((x) => ({ ...x, recipe: "bleed" as const })) };
        const plan = { ...designed, typeSystem, sceneProgram: composeMonumentProgram({ form: "ribbon", mirror, sections: designed.sections, seed: 3 }) };
        own.lyrics!.lines.forEach((l, i) => {
          const c = composeProjectLine(plan, own.lyrics!.lines, i, canvas, approxMeasure, { duration: designed.sections.at(-1)!.end });
          const k = plan.sections.findIndex((s) => l.start != null && l.start >= s.start && l.start < s.end);
          const zone = k >= 0 ? sectionComposition(plan, k)?.zone : null;
          if (!c || !zone) return;
          lines++;
          if (c.res.hint.recipe === "bleed" && c.res.hint.key) bled++;
          for (const p of c.comp.pieces) {
            if (p.role === "grid" || p.role === "bracket") continue;
            const box = pieceBox(p);
            const what = `${song.key} ${l.text} ${p.role}`;
            if (mirror) expect(box.x, what).toBeGreaterThanOrEqual((zone.x - 0.05) * canvas.width);
            else expect(box.x + box.w, what).toBeLessThanOrEqual((zone.x + zone.w + 0.05) * canvas.width);
          }
        });
      }
    }
    expect(lines).toBeGreaterThan(100);
    expect(bled).toBeGreaterThan(10);
  });
});
