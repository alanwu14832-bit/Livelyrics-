// 音樂祭看板: which character may stand as tall as the wall.

import { describe, expect, it } from "vitest";
import { FUNCTION_CHARS, mayTower, PICTURE_CHARS, titleGlyph, towerGlyphs } from "./glyph";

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

describe("the characters that take the wall in turn", () => {
  it("the song's own first, then the others of its title in its order and round to its beginning, four at most", () => {
    expect(towerGlyphs("夜雨未眠", "雨")).toEqual(["雨", "未", "眠", "夜"]);
    expect(towerGlyphs("雨夜花", titleGlyph("雨夜花"))).toEqual(["雨", "夜", "花"]);
    // (「裡」 says nothing at that size: after 風 the title begins again)
    expect(towerGlyphs("把名字寫進風裡", "風")).toEqual(["風", "名", "字", "寫"]);
    // a character the designer took from the lyric: it comes first, the title follows
    expect(towerGlyphs("雨夜花", "傘")).toEqual(["傘", "雨", "夜", "花"]);
    // the same character twice is one
    expect(towerGlyphs("慢慢跳舞", "慢")).toEqual(["慢", "跳", "舞"]);
  });
  it("never a function word nor a dark one; a title without Chinese has its capital alone; no character, none", () => {
    expect(towerGlyphs("我的海", "海")).toEqual(["海"]);
    expect(towerGlyphs("River Stones", "R")).toEqual(["R"]);
    expect(towerGlyphs("雨夜花", "")).toEqual([]);
    for (const c of towerGlyphs("把藥全部吞下去的夜", "夜")) expect(mayTower(c, "把藥全部吞下去的夜"), c).toBe(true);
  });
});
