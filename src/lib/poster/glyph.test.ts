// 音樂祭看板: which character may stand as tall as the wall.

import { describe, expect, it } from "vitest";
import { FUNCTION_CHARS, mayTower, PICTURE_CHARS, speltTitle, titleGlyph } from "./glyph";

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

describe("a title that is spelt, a character a plate", () => {
  it("in its own order, without its particles", () => {
    expect(speltTitle("夜雨未眠")).toEqual(["夜", "雨", "未", "眠"]);
    expect(speltTitle("雨夜花")).toEqual(["雨", "夜", "花"]);
    expect(speltTitle("我的海")).toEqual(["我", "海"]);
    expect(speltTitle("海岸線！")).toEqual(["海", "岸", "線"]);
    // (a negation says everything: 無人海岸 is no sea of people)
    expect(speltTitle("無人海岸")).toEqual(["無", "人", "海", "岸"]);
    expect(speltTitle("我們不說")).toEqual(["我", "們", "不", "說"]);
  });
  it("not one the wall cannot say in full: a long one, one character, one in Latin letters, a mixed one", () => {
    for (const title of ["把名字寫進風裡", "海", "River Stones", "The 夜 Song", "1989", "", "…！", "的了"]) expect(speltTitle(title), title).toEqual([]);
  });
  it("nor one with the same character twice in a row: two plates would be one that stands", () => {
    expect(speltTitle("慢慢跳舞")).toEqual([]);
    expect(speltTitle("天黑黑")).toEqual([]);
    expect(speltTitle("人外人")).toEqual(["人", "外", "人"]);
  });
  it("nor one that holds a dark word: no part of it stands as tall as the wall", () => {
    for (const title of ["想死的夜", "吞藥", "血海", "自殺", "葬花"]) expect(speltTitle(title), title).toEqual([]);
  });
});
