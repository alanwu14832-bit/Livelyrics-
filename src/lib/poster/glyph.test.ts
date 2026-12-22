// 音樂祭看板: which character may stand as tall as the wall.

import { describe, expect, it } from "vitest";
import { FUNCTION_CHARS, mayTower, PICTURE_CHARS, titleGlyph } from "./glyph";

describe("the giant character", () => {
  it("is the title's own picture, else its first word that says something, else a capital", () => {
    expect(titleGlyph("雨夜花")).toBe("雨");
    expect(titleGlyph("我在海邊")).toBe("海");
    expect(titleGlyph("The 夜 Song")).toBe("夜");
    expect(titleGlyph("我們的決定")).toBe("決");
    expect(titleGlyph("River Stones")).toBe("R");
    expect(titleGlyph("1989")).toBe("1");
  });
  it("is never a function word, a dark word or a part of one: then there is none", () => {
    for (const title of ["我的", "是你", "死", "血", "葬", "自殺", "", "…！"]) expect(titleGlyph(title), title).toBe("");
    expect(mayTower("的")).toBe(false);
    expect(mayTower("藥", "把藥全部吞下去")).toBe(false);
    expect(mayTower("A")).toBe(false);
    expect(mayTower("燈")).toBe(true);
  });
  it("no character that is a picture is also a function word", () => {
    for (const c of PICTURE_CHARS) expect(FUNCTION_CHARS.has(c), c).toBe(false);
  });
});
