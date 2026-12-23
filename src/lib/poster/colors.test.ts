import { describe, expect, it } from "vitest";
import { SECTION_KINDS } from "../schema";
import type { DesignPlan } from "../types";
import { posterShown, sectionColors, sectionInks, songColors } from "./colors";
import { INK_SETS, INK_SET_IDS } from "./inks";

const poster = (inks: string, on = true) => ({ on, style: "print", inks, subject: "none", glyph: "", vary: 0 }) as unknown as DesignPlan["poster"];
const design = { keyVisual: { palette: [{ hex: "#101010" }, { hex: "#ff8800" }] } };
const colorway = ["#000001", "#000002", "#000003"];

describe("the colours a song is known by", () => {
  it("are the design's own without a poster, and with one switched off", () => {
    for (const p of [undefined, null, poster("cobalt", false)]) {
      const plan = { ...design, poster: p } as Parameters<typeof songColors>[0];
      expect(posterShown(plan)).toBe(false);
      expect(songColors(plan)).toEqual(["#101010", "#ff8800"]);
      expect(sectionInks(plan, "chorus")).toBeNull();
      expect(sectionColors(plan, { kind: "chorus", colorway })).toEqual(colorway);
    }
    expect(songColors(null)).toEqual([]);
    expect(posterShown(null)).toBe(false);
  });

  it("are the poster's inks while it is on: a chorus is known by its loud ground", () => {
    for (const id of INK_SET_IDS) {
      const plan = { ...design, poster: poster(id) } as Parameters<typeof songColors>[0];
      expect(posterShown(plan)).toBe(true);
      const colors = songColors(plan);
      expect(colors[0]).toBe(INK_SETS[id].calm.ground);
      expect(new Set(colors).size).toBe(colors.length);
      expect(colors).not.toContain("#ff8800");
      for (const kind of SECTION_KINDS) {
        const [ground, main, accent] = sectionColors(plan, { kind, colorway });
        expect([ground, main, accent].every((c) => /^#[0-9a-f]{6}$/i.test(c))).toBe(true);
      }
      expect(sectionColors(plan, { kind: "chorus", colorway })[0]).toBe(INK_SETS[id].loud.ground);
      expect(sectionColors(plan, { kind: "verse", colorway })[0]).toBe(INK_SETS[id].calm.ground);
    }
  });

  it("an unknown ink set falls back to the design rather than showing nothing", () => {
    const plan = { ...design, poster: poster("nope") } as Parameters<typeof songColors>[0];
    expect(songColors(plan)).toEqual(["#101010", "#ff8800"]);
  });
});
