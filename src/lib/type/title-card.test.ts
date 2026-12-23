// 歌名字卡 (round 38): when the card shows, what it says, and that it is composed by the song's own
// type system with real glyph boxes (nothing is drawn by an image model).

import { describe, expect, it } from "vitest";
import { FONT_IDS } from "../schema";
import { FONTS, fontStack } from "../font-meta";
import { DEFAULT_OUTPUT, normalizeOutput, outputPatchOf, patchOutput } from "../output";
import { createDemoProject } from "../stage/demo";
import type { LyricLine, Project } from "../types";
import type { CanvasSpec } from "./model";
import { composeProjectLine } from "./prepare";
import { normalizeTypeSystem } from "./normalize";
import { approxMeasure } from "./text";
import {
  TITLE_CARD_GAP,
  TITLE_CARD_HOLD,
  TITLE_CARD_IN,
  TITLE_CARD_LINE_ID,
  TITLE_CARD_MAX_CHARS,
  TITLE_CARD_SCALES,
  titleCardEnabled,
  titleCardLine,
  titleCardNote,
  titleCardShowing,
  titleCardText,
  titleCardWindow,
} from "./title-card";
import { VOICES } from "./vocab";

const line = (id: string, text: string, start: number | null): LyricLine => ({ id, text, start, end: null });
const on = (p: Project, over: Partial<Project> = {}): Project => ({ ...p, ...over, output: { ...p.output, titleCard: true } });
const CANVAS: CanvasSpec = { width: 1920, height: 1080, safe: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } };

describe("歌名字卡: the song's setting", () => {
  it("is off unless the song turned it on, and only the on state is stored", () => {
    expect(titleCardEnabled(DEFAULT_OUTPUT)).toBe(false);
    expect(titleCardEnabled(null)).toBe(false);
    expect("titleCard" in normalizeOutput({})).toBe(false);
    expect("titleCard" in normalizeOutput({ titleCard: false })).toBe(false);
    expect("titleCard" in normalizeOutput({ titleCard: "yes" })).toBe(false);
    const stored = patchOutput(DEFAULT_OUTPUT, { titleCard: true });
    expect(stored.titleCard).toBe(true);
    // other edits leave it alone; turning it off removes the stored value
    expect(patchOutput(stored, { finish: false }).titleCard).toBe(true);
    expect(patchOutput(stored, { backdrop: "plate" }).titleCard).toBe(true);
    expect("titleCard" in patchOutput(stored, { titleCard: false })).toBe(false);
  });

  it("the console's whole-output save spells the off state out, so turning it off reaches the server", () => {
    const stored = patchOutput(DEFAULT_OUTPUT, { titleCard: true });
    const local = patchOutput(stored, { titleCard: false });
    // sent as it is, the server would keep its stored `true`
    expect(patchOutput(stored, local).titleCard).toBe(true);
    expect(outputPatchOf(local).titleCard).toBe(false);
    expect("titleCard" in patchOutput(stored, outputPatchOf(local))).toBe(false);
    expect(patchOutput(DEFAULT_OUTPUT, outputPatchOf(stored)).titleCard).toBe(true);
  });
});

const meta = (title: string, artist: string) => ({ meta: { ...createDemoProject().meta, title, artist } });

describe("歌名字卡: what it says", () => {
  it("is the title, with the artist under it; a missing or over-long title is no card", () => {
    expect(titleCardText(meta("  夜雨\n未眠 ", " 林晚晴 "))).toEqual({ title: "夜雨 未眠", artist: "林晚晴" });
    expect(titleCardText(meta("River Stones", ""))).toEqual({ title: "River Stones", artist: "" });
    expect(titleCardText(meta("   ", "誰"))).toBeNull();
    expect(titleCardText(meta("字".repeat(TITLE_CARD_MAX_CHARS + 1), "誰"))).toBeNull();
    expect(titleCardText(meta("字".repeat(TITLE_CARD_MAX_CHARS), "誰"))?.title).toHaveLength(TITLE_CARD_MAX_CHARS);
    // an artist credit long enough to be a paragraph is left out, the title still shows
    expect(titleCardText(meta("歌", "a".repeat(80)))).toEqual({ title: "歌", artist: "" });
    expect(titleCardText(null)).toBeNull();
  });
});

describe("歌名字卡: when it shows", () => {
  const demo = createDemoProject();
  const base = on(demo);
  const withLines = (lines: LyricLine[], over: Partial<Project> = {}) => on(demo, { lyrics: { ...demo.lyrics, lines }, ...over });

  it("is off for a song that did not turn it on", () => {
    expect(titleCardWindow(demo)).toBeNull();
    expect(titleCardShowing(demo, 3, null)).toBe(false);
  });

  it("enters a little into the song and has left before the first sung line", () => {
    const eight = withLines([line("l0", "第一句", 8), line("l1", "第二句", 12)]);
    expect(titleCardWindow(eight)).toEqual([TITLE_CARD_IN, 8 - TITLE_CARD_GAP]);
    expect(titleCardShowing(eight, 0.2, null)).toBe(false);
    expect(titleCardShowing(eight, 3, null)).toBe(true);
    expect(titleCardShowing(eight, 7.5, null)).toBe(false);
    // the demo song's own first line is at 8 s
    expect(titleCardWindow(base)).toEqual([TITLE_CARD_IN, 7]);
  });

  it("on a 音樂祭看板 it gives way to the first sheet: no picture for the second between the two", () => {
    const poster = { on: true, style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0 } as const;
    const wall = (start: number, on = true) => withLines([line("l0", "第一句", start)], { plan: { ...demo.plan!, poster: { ...poster, on } } });
    expect(titleCardWindow(wall(8))).toEqual([TITLE_CARD_IN, 8]);
    expect(titleCardShowing(wall(8), 7.9, null)).toBe(true);
    // the hold ends a moment before the first line: it stays for that moment; long before it, it does not
    expect(titleCardWindow(wall(9.6))).toEqual([TITLE_CARD_IN, 9.6]);
    expect(titleCardWindow(wall(12))).toEqual([TITLE_CARD_IN, TITLE_CARD_IN + TITLE_CARD_HOLD]);
    // a poster that is switched off is the design: the breath is back
    expect(titleCardWindow(wall(8, false))).toEqual([TITLE_CARD_IN, 8 - TITLE_CARD_GAP]);
    expect(titleCardNote(wall(3))).toContain("4 秒");
  });

  it("never stays longer than its hold, however long the intro is", () => {
    const long = withLines([line("l0", "第一句", 45)]);
    expect(titleCardWindow(long)).toEqual([TITLE_CARD_IN, TITLE_CARD_IN + TITLE_CARD_HOLD]);
    expect(titleCardShowing(long, 20, null)).toBe(false);
  });

  it("an intro too short to hold it shows none", () => {
    expect(titleCardWindow(withLines([line("l0", "第一句", 2)]))).toBeNull();
    expect(titleCardWindow(withLines([line("l0", "第一句", 0)]))).toBeNull();
    expect(titleCardWindow(withLines([line("l0", "第一句", 4.4)]))).not.toBeNull();
  });

  it("the first sung line is the earliest timed line with text: empty and untimed lines do not count", () => {
    const mixed = withLines([line("l0", "   ", 1), line("l1", "還沒對時間", null), line("l2", "第一句", 9), line("l3", "更早的一句", 6)]);
    expect(titleCardWindow(mixed)).toEqual([TITLE_CARD_IN, 5]);
  });

  it("a song cued live (no timed line) shows it for its first seconds, and any current line replaces it", () => {
    const live = withLines([line("l0", "第一句", null), line("l1", "第二句", null)]);
    expect(titleCardWindow(live)).toEqual([TITLE_CARD_IN, TITLE_CARD_IN + TITLE_CARD_HOLD]);
    expect(titleCardShowing(live, 2, null)).toBe(true);
    expect(titleCardShowing(live, 2, 0)).toBe(false);
    expect(titleCardShowing(live, Number.NaN, null)).toBe(false);
    // a very short piece: never past its end
    expect(titleCardWindow(withLines([], { meta: { ...demo.meta, duration: 5 } }))).toEqual([TITLE_CARD_IN, 5]);
  });

  it("no title, no card", () => {
    expect(titleCardWindow(on(demo, { meta: { ...demo.meta, title: "" } }))).toBeNull();
  });

  it("the console's line says when it shows, or why it cannot", () => {
    expect(titleCardNote(demo)).toBe("前奏時顯示歌名與團名，第一句歌詞之前會退場。");
    const shown = titleCardNote(base);
    expect(shown).toContain("0:00 到 0:07");
    expect(shown).toContain(`「${demo.meta.title}」`);
    expect(titleCardNote(on(demo, { meta: { ...demo.meta, title: "" } }))).toContain("沒有歌名");
    expect(titleCardNote(withLines([line("l0", "第一句", 2)]))).toContain("第一句歌詞太早開始");
    // the reason is told before the switch is turned on, too
    expect(titleCardNote({ ...withLines([line("l0", "第一句", 2)]), output: demo.output })).toContain("第一句歌詞太早開始");
    expect(titleCardNote(on(demo, { meta: { ...demo.meta, title: "字".repeat(TITLE_CARD_MAX_CHARS + 1) } }))).toContain("不適合做成字卡");
  });
});

describe("歌名字卡: composed by the song's own type system", () => {
  const demo = createDemoProject();
  const { system } = normalizeTypeSystem({ voice: "mv-card" }, { lines: demo.lyrics.lines, sections: demo.plan!.sections, duration: demo.meta.duration, voice: "mv-card" });
  const plan = { ...demo.plan!, typeSystem: system };
  const text = { title: "示範之歌", artist: "Livelyrics Band" };
  const window: [number, number] = [TITLE_CARD_IN, 7];

  it("is one title-card line: the title, the artist as its second line, the song's system otherwise", () => {
    const card = titleCardLine(plan, text, window);
    expect(card.lines).toEqual([{ id: TITLE_CARD_LINE_ID, text: "示範之歌", translation: "Livelyrics Band", start: TITLE_CARD_IN, end: 7 }]);
    expect(card.plan.typeSystem.lines).toHaveLength(1);
    expect(card.plan.typeSystem.lines[0]).toMatchObject({ lineId: TITLE_CARD_LINE_ID, recipe: "title-card", emphasis: [] });
    expect(card.plan.typeSystem.sections).toEqual([]);
    // the voice, the fonts and the parameters are the song's
    expect(card.plan.typeSystem.voice).toBe(plan.typeSystem.voice);
    expect(card.plan.typeSystem.fonts).toEqual(plan.typeSystem.fonts);
    // the song's own plan is not touched
    expect(plan.typeSystem.lines.some((l) => l.lineId === TITLE_CARD_LINE_ID)).toBe(false);
    // no artist: no second line
    expect("translation" in titleCardLine(plan, { title: "歌", artist: "" }, window).lines[0]).toBe(false);
  });

  it("is the same object from frame to frame (the composer's caches hold), and another for another text or scale", () => {
    const a = titleCardLine(plan, text, window);
    expect(titleCardLine(plan, text, window)).toBe(a);
    expect(titleCardLine(plan, { ...text, title: "另一首" }, window)).not.toBe(a);
    const big = titleCardLine(plan, text, window, 1.8);
    expect(big).not.toBe(a);
    expect(big.plan.typeSystem.lines[0].edit).toEqual({ scale: 1.8 });
    expect(a.plan.typeSystem.lines[0].edit).toBeUndefined();
    expect(titleCardLine(plan, text, window, 1.8)).toBe(big);
  });

  it("composes to real glyph boxes for the title and the artist, inside the canvas, at every scale it may take", () => {
    let last = 0;
    for (const scale of [...TITLE_CARD_SCALES].reverse()) {
      const card = titleCardLine(plan, text, window, scale);
      const r = composeProjectLine(card.plan, card.lines, 0, CANVAS, approxMeasure, { duration: 73, songTitle: "" })!;
      expect(r.comp.recipe).toBe("title-card");
      const glyphs = r.comp.pieces.flatMap((p) => p.glyphs.map((g) => g.ch)).join("");
      for (const ch of "示範之歌") expect(glyphs).toContain(ch);
      expect(glyphs.replace(/\s/g, "")).toContain("LivelyricsBand".slice(0, 4));
      const b = r.comp.bounds;
      expect(b.x).toBeGreaterThanOrEqual(-1);
      expect(b.y).toBeGreaterThanOrEqual(-1);
      expect(b.x + b.w).toBeLessThanOrEqual(CANVAS.width + 1);
      expect(b.y + b.h).toBeLessThanOrEqual(CANVAS.height + 1);
      // a larger scale is a larger card
      expect(r.comp.readBounds.w).toBeGreaterThanOrEqual(last - 1);
      last = r.comp.readBounds.w;
    }
    expect(TITLE_CARD_SCALES.at(-1)).toBe(1);
    expect([...TITLE_CARD_SCALES].sort((x, y) => y - x)).toEqual([...TITLE_CARD_SCALES]);
  });
});

describe("round 38: the display faces", () => {
  const added = ["wdxl-lubrifont-tc", "lxgw-marker-gothic", "chiron-goround-tc", "chocolate-classical-sans", "uoq-mun-then-khung"] as const;

  it("are registered as CJK faces with the weights they really have", () => {
    for (const id of added) {
      expect(FONT_IDS).toContain(id);
      expect(FONTS[id]).toMatchObject({ id, cjk: true });
      expect(FONTS[id].cssVar).toBe(`--font-${id}`);
    }
    expect(FONTS["chiron-goround-tc"].weights).toEqual([200, 300, 400, 500, 600, 700, 800, 900]);
    for (const id of added.filter((f) => f !== "chiron-goround-tc")) expect(FONTS[id].weights).toEqual([400]);
    // every id has its entry, and no two share a CSS variable
    expect(Object.keys(FONTS).sort()).toEqual([...FONT_IDS].sort());
    expect(new Set(Object.values(FONTS).map((f) => f.cssVar)).size).toBe(FONT_IDS.length);
  });

  it("a face without the character falls back to 思源黑體, never straight to a system font", () => {
    for (const id of added) expect(fontStack(id)).toBe(`var(--font-${id}), var(--font-noto-sans-tc), ${FONTS[id].generic}`);
    expect(fontStack("huninn", "anton")).toBe("var(--font-anton), var(--font-huninn), var(--font-noto-sans-tc), sans-serif");
    expect(fontStack("noto-sans-tc")).toBe("var(--font-noto-sans-tc), sans-serif");
  });

  it("each is offered by at least one typographic voice, and every voice's fonts are real CJK / Latin ids", () => {
    const offered = new Set(Object.values(VOICES).flatMap((v) => v.fontsOk.cjk));
    for (const id of added) expect(offered.has(id)).toBe(true);
    for (const v of Object.values(VOICES)) {
      for (const id of v.fontsOk.cjk) expect(FONTS[id]?.cjk).toBe(true);
      for (const id of v.fontsOk.latin) expect(FONTS[id]?.cjk).toBe(false);
      // a voice's own default pair is unchanged and stays first in line
      expect(v.fontsOk.cjk).toContain(v.fonts.cjk);
    }
  });
});
