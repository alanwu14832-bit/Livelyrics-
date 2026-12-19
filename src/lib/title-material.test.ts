import { describe, expect, it } from "vitest";
import { isAiBackground, isAiStill, isStageBackground, isTitleMaterial } from "./ai-background";
import { coerceAssets } from "./assets";
import { isTitleLayoutKey, stageTitleMaterial, TITLE_GLYPH_SIZE, TITLE_MATERIALS, titleLayoutKey, titleMaterialById, titleMaterialOf } from "./title-material";
import type { Asset } from "./types";

const asset = (over: Partial<Asset>): Asset => ({ id: "a1", kind: "image", name: "x", mimeType: "image/png", file: "a1.png", width: 1376, height: 768, bytes: 10, createdAt: "2026-12-19T00:00:00.000Z", ...over });

describe("title material: the asset marker", () => {
  const material = asset({ id: "m1", origin: "ai-background", titleCard: "abc123xyz" });
  const still = asset({ id: "s1", origin: "ai-background" });
  const upload = asset({ id: "u1", titleCard: "abc123xyz" });

  it("is a generated asset that names a card layout, never an upload carrying the field", () => {
    expect(isTitleMaterial(material)).toBe(true);
    expect(isTitleMaterial(still)).toBe(false);
    expect(isTitleMaterial(upload)).toBe(false);
  });

  it("is never a still or a stage background (it takes no still's place and is never drawn behind the scene)", () => {
    expect(isAiBackground(material)).toBe(true);
    expect(isAiStill(material)).toBe(false);
    expect(isStageBackground(material)).toBe(false);
    expect(isAiStill(still)).toBe(true);
    expect(isStageBackground(still)).toBe(true);
  });

  it("survives a stored document only on a generated image, with a well-formed key", () => {
    const file = (a: Asset, id: string, ext = "png") => ({ ...a, id, file: `${id}.${ext}` });
    const [m1, u1, m2, m3] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc", "dddddddddddd"];
    const stored = coerceAssets([
      file(material, m1),
      file(upload, u1),
      { ...file(asset({ origin: "ai-background" }), m2), titleCard: "../../etc" },
      { ...file(asset({ origin: "ai-background", kind: "video", mimeType: "video/webm", duration: 8 }), m3, "webm"), motionOf: "s1", titleCard: "abc123xyz" },
    ]);
    expect(stored).toHaveLength(4);
    expect(stored.find((a) => a.id === m1)?.titleCard).toBe("abc123xyz");
    expect(stored.find((a) => a.id === u1)?.titleCard).toBeUndefined();
    expect(stored.find((a) => a.id === m2)?.titleCard).toBeUndefined();
    expect(stored.find((a) => a.id === m3)?.titleCard).toBeUndefined();
  });
});

describe("title material: the layout key", () => {
  it("is short, well formed and stable", () => {
    const key = titleLayoutKey("__title-card|夏夜的最後一班車|浮島樂團|title-card|1920|1080");
    expect(isTitleLayoutKey(key)).toBe(true);
    expect(titleLayoutKey("__title-card|夏夜的最後一班車|浮島樂團|title-card|1920|1080")).toBe(key);
  });

  it("changes with anything in the composition key", () => {
    const base = titleLayoutKey("title|a|b|1920|1080|1.5");
    for (const other of ["title|a|b|1920|1080|1.25", "title|a|c|1920|1080|1.5", "title|a|b|1080|1920|1.5", "title|A|b|1920|1080|1.5"]) expect(titleLayoutKey(other)).not.toBe(base);
  });

  it("rejects anything that is not a key", () => {
    for (const bad of ["", "abc", "../x", "ABC12345", "a".repeat(25), 12, null, undefined]) expect(isTitleLayoutKey(bad)).toBe(false);
  });
});

describe("title material: what the stage may use", () => {
  const made = asset({ id: "m1", origin: "ai-background", titleCard: "layout0001" });

  it("is the song's material when it was made for the card on screen", () => {
    expect(titleMaterialOf([asset({ id: "s1", origin: "ai-background" }), made])?.id).toBe("m1");
    expect(stageTitleMaterial([made], "layout0001")?.id).toBe("m1");
  });

  it("is nothing for another layout, a switched-off material, no card, or a file that is not an image", () => {
    expect(stageTitleMaterial([made], "layout0002")).toBeNull();
    expect(stageTitleMaterial([{ ...made, stageOff: true }], "layout0001")).toBeNull();
    expect(stageTitleMaterial([made], null)).toBeNull();
    expect(stageTitleMaterial([{ ...made, mimeType: "video/webm" }], "layout0001")).toBeNull();
    expect(stageTitleMaterial([], "layout0001")).toBeNull();
  });
});

describe("title material: the catalogue", () => {
  it("has distinct ids and labels, and words without song content", () => {
    expect(new Set(TITLE_MATERIALS.map((m) => m.id)).size).toBe(TITLE_MATERIALS.length);
    expect(new Set(TITLE_MATERIALS.map((m) => m.label)).size).toBe(TITLE_MATERIALS.length);
    for (const m of TITLE_MATERIALS) expect(m.words).toMatch(/^[a-z ,-]+$/);
    expect(titleMaterialById("chrome")?.label).toBe("鏡面鉻");
    expect(titleMaterialById("velvet")).toBeNull();
    expect(titleMaterialById(3)).toBeNull();
  });

  it("asks for the glyph picture in the size Gemini answers in", () => {
    expect(TITLE_GLYPH_SIZE.landscape).toEqual({ width: 1376, height: 768 });
    expect(TITLE_GLYPH_SIZE.portrait).toEqual({ width: 768, height: 1376 });
    expect(TITLE_GLYPH_SIZE.square).toEqual({ width: 1024, height: 1024 });
  });
});
