// 音樂祭看板: whatever is stored or sent (a browser, a designer's answer, an older plan) becomes a poster the stage can draw, or none.

import { describe, expect, it } from "vitest";
import { PosterSchema } from "../schema";
import { LIBRARY_IDS } from "../stage/sculpture/library";
import { INK_SET_IDS } from "./inks";
import { isPosterStyle, normalizePoster, POSTER_STYLE_INFO, POSTER_STYLES, type Poster } from "./spec";

const GOOD: Poster = { on: true, style: "print", inks: "cobalt", subject: "own", glyph: "風", vary: 3 };

describe("normalizePoster", () => {
  it("leaves a good poster as it is, for every style, ink set and subject", () => {
    for (const style of POSTER_STYLES) for (const inks of INK_SET_IDS) expect(normalizePoster({ ...GOOD, style, inks })).toEqual({ ...GOOD, style, inks });
    for (const subject of ["own", "none", ...LIBRARY_IDS]) expect(normalizePoster({ ...GOOD, subject })!.subject).toBe(subject);
  });

  it("refuses what is no poster or has a style nobody knows", () => {
    for (const raw of [null, undefined, "print", 3, true, [], {}, { ...GOOD, style: "neon" }, { ...GOOD, style: null }, { ...GOOD, style: ["print"] }, { ...GOOD, style: "PRINT" }, { ...GOOD, style: "constructor" }]) expect(normalizePoster(raw)).toBeNull();
    expect(isPosterStyle("wave")).toBe(true);
    expect(isPosterStyle("toString")).toBe(false);
  });

  it("repairs the rest: unknown inks and subjects, wrong types, missing fields", () => {
    expect(normalizePoster({ style: "wave" })).toEqual({ on: true, style: "wave", inks: INK_SET_IDS[0], subject: "own", glyph: "", vary: 0 });
    expect(normalizePoster({ style: "wave", inks: "neon", subject: "a-model-that-left", glyph: 7, vary: "2", on: "yes" })).toEqual({ on: true, style: "wave", inks: INK_SET_IDS[0], subject: "own", glyph: "", vary: 0 });
    expect(normalizePoster({ style: "wave", inks: { id: "sky" }, subject: null, glyph: null, vary: null, on: null })).toEqual({ on: true, style: "wave", inks: INK_SET_IDS[0], subject: "own", glyph: "", vary: 0 });
    // only a plain false switches it off
    expect(normalizePoster({ ...GOOD, on: false })!.on).toBe(false);
    expect(normalizePoster({ ...GOOD, extra: "x" })).toEqual(GOOD);
  });

  it("the character is one letter or digit: the first of a longer text, none of an emoji", () => {
    const glyph = (g: string) => normalizePoster({ ...GOOD, glyph: g })!.glyph;
    expect(glyph("風箏")).toBe("風");
    expect(glyph("  夢 ")).toBe("夢");
    expect(glyph("「海」")).toBe("海");
    expect(glyph("🔥")).toBe("");
    expect(glyph("🔥火")).toBe("火");
    expect(glyph("👨‍👩‍👧")).toBe("");
    expect(glyph("！？")).toBe("");
    // outside the basic plane: one character, not half of one
    expect(glyph("𠮷野家")).toBe("𠮷");
    expect(glyph("A")).toBe("A");
  });

  it("the arrangement is a whole number from 0 to 999", () => {
    const vary = (v: unknown) => normalizePoster({ ...GOOD, vary: v })!.vary;
    expect(vary(-4)).toBe(4);
    expect(vary(2.6)).toBe(3);
    expect(vary(1001)).toBe(1);
    for (const v of [NaN, Infinity, -Infinity, "9", {}]) expect(vary(v)).toBe(0);
    for (const v of [-1e9, -0.4, -1, 0, 12.5, 999.9, 1e18, Number.MAX_VALUE]) {
      expect(Number.isInteger(vary(v))).toBe(true);
      expect(vary(v)).toBeGreaterThanOrEqual(0);
      expect(vary(v)).toBeLessThan(1000);
      expect(Object.is(vary(v), -0)).toBe(false);
    }
  });

  it("is stable, never changes what it was given, and its result is what the plan's schema stores", () => {
    for (const raw of [GOOD, { style: "print", glyph: "🔥火花", vary: -7.6, inks: "x" }, { style: "labels", on: false, subject: LIBRARY_IDS[0] }, { style: "matrix", vary: -0.2 }]) {
      const given = structuredClone(raw);
      const once = normalizePoster(Object.freeze(raw))!;
      expect(normalizePoster(once)).toEqual(once);
      expect(raw).toEqual(given);
      expect(PosterSchema.parse(once)).toEqual(once);
    }
  });

  it("every style has its words for the panel and for the designer, and no two share a name", () => {
    expect(Object.keys(POSTER_STYLE_INFO).sort()).toEqual([...POSTER_STYLES].sort());
    for (const s of POSTER_STYLES) for (const text of Object.values(POSTER_STYLE_INFO[s])) expect(text.trim().length, s).toBeGreaterThan(1);
    expect(new Set(POSTER_STYLES.map((s) => POSTER_STYLE_INFO[s].label)).size).toBe(POSTER_STYLES.length);
  });
});
