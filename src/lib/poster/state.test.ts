// 音樂祭看板: which sheet every line gets, and which one is on the wall between lines.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AUDIT_SONGS, auditLyrics, EMO_LRC } from "../server/designer/testing/audit-songs";
import { createDemoPlan, DEMO_DURATION } from "../stage/demo";
import { lineAmong, lineIndexAt, lineSpan, sectionIndexAt } from "../timeline";
import { hasDarkWord } from "../type/sensitive";
import type { DesignPlan, LyricLine, SectionKind, TypeRecipeId } from "../types";
import { INK_SET_IDS, inksFor, printsOn } from "./inks";
import { POSTER_STYLES, type Poster, type PosterStyle } from "./spec";
import { lineLook, PICTURE_STYLES, posterLookAt, posterTable, roughEms, sheetEnd, sheetLine, titleLook, type LookAt, type PosterLook, type PosterTable } from "./state";

const PLAN = createDemoPlan();
const T = DEMO_DURATION;
const SONGS = [
  ...AUDIT_SONGS.map((s) => ({ key: s.key, lines: auditLyrics(s).lines })),
  { key: "emo", lines: EMO_LRC.split("\n").map((l, i): LyricLine => ({ id: `l${i}`, text: l.slice(10), start: Number(l.slice(4, 9)), end: null })) },
];
const poster = (style: PosterStyle, over: Partial<Poster> = {}): Poster => ({ on: true, style, inks: "ember", subject: "own", glyph: "", vary: 0, ...over });
const line = (id: number, text: string, start: number | null, end: number | null = null): LyricLine => ({ id: `l${id}`, text, start, end });
/** The demo plan with every section of one kind. */
const allOf = (kind: SectionKind): DesignPlan => ({ ...PLAN, sections: PLAN.sections.map((s) => ({ ...s, kind })) });

/** The wall at `t` as the stage has it on the song's own clock: the line whose sheet is up, then the sheet. `on`: the section, where it is not the song's (held). */
function wallAt(table: PosterTable, lines: readonly LyricLine[], t: number, opts: LookAt & { on?: number | null; plan?: DesignPlan } = {}) {
  const section = opts.on !== undefined ? opts.on : sectionIndexAt(opts.plan ?? PLAN, t);
  const sung = lineIndexAt({ source: "user", synced: true, lines: lines as LyricLine[] }, t, T);
  const line = sheetLine(table, lines, T, { section, held: opts.held }, sung, t);
  return posterLookAt(table, lines, T, section, line, t, opts);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function usable(l: PosterLook, p: Poster, at: string) {
  expect(l.style, at).toBe(p.style);
  expect(l.pair, at).toEqual(inksFor(p.style, p.inks)[l.state]);
  expect([-1, 0, 1], at).toContain(l.side);
  for (const x of [l.tall, l.beat]) {
    expect(x, at).toBeGreaterThanOrEqual(0);
    expect(x, at).toBeLessThanOrEqual(1);
  }
  expect(l.tall, at).toBeGreaterThan(0.2);
  expect(l.shape, at).toBeGreaterThanOrEqual(0);
  expect(l.shape, at).toBeLessThan(4);
  // a flat field lies under quiet words across the wall, a shape behind a picture beside them: never both
  if (l.field) expect([l.side, l.shape, l.tall < 0.95], at).toEqual([0, 0, true]);
  for (const n of [l.seed, l.turn, l.shape]) expect(Number.isInteger(n), at).toBe(true);
}

describe("posterTable", () => {
  it("every line of every audit song gets a sheet, in every style, and every section one of its own", { timeout: 60_000 }, () => {
    for (const style of POSTER_STYLES)
      for (const vary of [0, 1, 2])
        for (const { key, lines } of SONGS) {
          const p = poster(style, { vary, inks: vary === 1 ? "sky" : "ember" });
          const table = posterTable(PLAN, lines, T, p);
          expect(table.lines).toHaveLength(lines.length);
          expect(table.sectionOf).toHaveLength(lines.length);
          expect(table.sections).toHaveLength(PLAN.sections.length);
          table.lines.forEach((l, i) => {
            const at = `${style} ${key} ${lines[i].text}`;
            expect(l, at).not.toBeNull();
            usable(l!, p, at);
            expect(l!.layout, at).not.toBe("none");
          });
          table.sections.forEach((l) => {
            usable(l, p, `${style} section`);
            expect(l.layout).toBe("none");
          });
        }
  });

  it("a line with a dark word, or one that speaks of ending a life, is set quietly: one strip on the calm ground, nothing jumps", () => {
    const emo = SONGS.find((s) => s.key === "emo")!.lines;
    const dark = emo.filter((l) => hasDarkWord(l.text));
    expect(dark.length).toBeGreaterThan(5);
    for (const plan of [PLAN, allOf("chorus")])
      for (const style of POSTER_STYLES) {
        const table = posterTable(plan, emo, T, poster(style, { inks: "acid" }));
        emo.forEach((l, i) => {
          if (!hasDarkWord(l.text)) return;
          expect(table.lines[i], `${style} ${l.text}`).toMatchObject({ layout: "strip", state: "calm", beat: 0, block: false, side: 0, shape: 0 });
          expect(table.lines[i]!.tall).toBeLessThanOrEqual(0.5);
        });
      }
  });

  it("an empty line gets none, and does not count: the lines around it keep their sheets", () => {
    const words = [line(0, "拆掉這面牆", 25), line(1, "讓光進來", 28), line(2, "我不要", 31)];
    const gaps = [words[0], line(8, "", 26), line(9, "  \n", 27), words[1], words[2]];
    for (const style of POSTER_STYLES) {
      const a = posterTable(PLAN, words, T, poster(style));
      const b = posterTable(PLAN, gaps, T, poster(style));
      expect([b.lines[1], b.lines[2]]).toEqual([null, null]);
      expect([b.sectionOf[1], b.sectionOf[2]]).toEqual([null, null]);
      expect([b.lines[0], b.lines[3], b.lines[4]]).toEqual(a.lines);
    }
    expect(posterTable(PLAN, [], T, poster("print")).lines).toEqual([]);
  });

  it("a chorus stands on the loud ground and its other side, never on a verse's; both turn up", () => {
    for (const style of POSTER_STYLES) {
      const states = new Set<string>();
      for (const { lines } of SONGS) {
        const table = posterTable(PLAN, lines, T, poster(style));
        table.lines.forEach((l, i) => {
          const at = table.sectionOf[i];
          if (hasDarkWord(lines[i].text) || at == null) return;
          const chorus = PLAN.sections[at].kind === "chorus";
          expect(["loud", "flip"].includes(l!.state), `${style} ${lines[i].text}`).toBe(chorus);
          if (chorus) states.add(l!.state);
        });
      }
      expect([...states].sort(), style).toEqual(["flip", "loud"]);
    }
  });

  it("the rows answer the beat in a chorus, and a verse stands still", () => {
    const lines = SONGS.find((s) => s.key === "punk")!.lines;
    for (const style of POSTER_STYLES) {
      expect(posterTable(allOf("verse"), lines, T, poster(style)).lines.every((l) => l!.beat === 0)).toBe(true);
      expect(posterTable(allOf("chorus"), lines, T, poster(style)).lines.every((l) => l!.beat > 0)).toBe(true);
    }
  });

  it("only a line that fits half the wall leaves the other half to the picture", () => {
    const long = "我們曾經在午夜的高速公路上追逐一盞永遠不會熄滅的燈";
    expect(roughEms(long)).toBeGreaterThan(15);
    for (const style of POSTER_STYLES)
      for (const kind of ["verse", "chorus", "pre-chorus", "bridge"] as const)
        expect(posterTable(allOf(kind), [0, 1, 2, 3, 4, 5].map((i) => line(i, long, 4 + i * 5)), T, poster(style)).lines.every((l) => l!.side === 0), `${style} ${kind}`).toBe(true);
    // and in the styles with a picture, short verse lines do
    for (const style of PICTURE_STYLES) expect(posterTable(allOf("verse"), [line(0, "把燈調暗", 10)], T, poster(style)).lines[0]!.side, style).not.toBe(0);
  });

  it("without anything to print no sheet keeps a half for it, but beside the towering character", () => {
    for (const style of POSTER_STYLES)
      for (const kind of ["verse", "chorus", "pre-chorus", "bridge"] as const)
        for (const l of posterTable(allOf(kind), [0, 1, 2, 3, 4, 5].map((i) => line(i, "把燈調暗", 4 + i * 5)), T, poster(style, { subject: "none" })).lines) if (l!.layout !== "giant") expect(l!.side, `${style} ${kind}`).toBe(0);
  });

  it("a section with a photograph of the band prints it beside most of its lines, in every style", () => {
    const media = { assetId: "p1", treatment: "full", fit: "cover", opacity: 1, blend: "normal" } as never;
    for (const style of POSTER_STYLES)
      for (const kind of ["verse", "chorus"] as const) {
        const plan = { ...allOf(kind), sections: allOf(kind).sections.map((s) => ({ ...s, media })) };
        const looks = posterTable(plan, [0, 1, 2, 3, 4, 5].map((i) => line(i, "把燈調暗", 4 + i * 5)), T, poster(style, { subject: "none" })).lines;
        const beside = looks.filter((l) => l!.side !== 0 && l!.layout !== "giant").length;
        if (style !== "monolith") expect(beside, `${style} ${kind}`).toBeGreaterThanOrEqual(kind === "verse" ? 6 : 3);
      }
  });

  it("a chorus never shows the same arrangement twice in a row in the styles with rows and phrases", () => {
    for (const style of ["print", "billboard", "collage", "matrix"] as const) {
      const plan = { sections: [{ ...allOf("chorus").sections[0], start: 0, end: T }] };
      const looks = posterTable(plan, [0, 1, 2, 3, 4, 5].map((i) => line(i, "把燈調暗", 4 + i * 5)), T, poster(style)).lines;
      looks.forEach((l, i) => i && expect(`${l!.layout}|${l!.side}|${l!.block}`, `${style} ${i}`).not.toBe(`${looks[i - 1]!.layout}|${looks[i - 1]!.side}|${looks[i - 1]!.block}`));
    }
  });

  it("alone, the picture stands on a ground its dark ink is seen on, in every set", () => {
    for (const inks of INK_SET_IDS)
      for (const style of POSTER_STYLES)
        if (style !== "matrix") for (const l of posterTable(PLAN, [], T, poster(style, { inks })).sections) expect(printsOn(l.pair), `${style} ${inks} ${l.state}`).toBe(true);
  });

  it("a line without a letter in it (♪, ……, an emoji) is an empty line: the picture keeps the wall", () => {
    const lines = [line(0, "拆掉這面牆", 25), line(1, "♪", 28), line(2, "……", 29), line(3, "❤️", 30), line(4, "！？", 31), line(5, "讓光進來", 32)];
    const table = posterTable(PLAN, lines, T, poster("print"));
    expect(table.lines.map((l) => l != null)).toEqual([true, false, false, false, false, true]);
  });

  it("a 構圖 picked in the editor shapes the whole sheet: the ground is made for it", () => {
    const lines = [line(0, "把燈調暗", 10), line(1, "夜太長", 14), line(2, "拆掉這面牆", 25), line(3, "讓光進來", 28)];
    const as = (style: PosterStyle, recipe: TypeRecipeId) => posterTable(PLAN, lines, T, poster(style), true, () => recipe).lines.map((l) => l!);
    const want: [TypeRecipeId, string][] = [["poster", "fill"], ["split", "hero"], ["whisper", "ragged"], ["scatter", "labels"], ["title-card", "boards"], ["vertical-column", "columns"], ["giant-word", "giant"]];
    for (const style of POSTER_STYLES)
      for (const [recipe, layout] of want)
        for (const l of as(style, recipe)) {
          expect(l.layout, `${style} ${recipe}`).toBe(style === "matrix" && layout !== "giant" ? "lamps" : layout);
          usable(l, poster(style), `${style} ${recipe}`);
          // boards take the wall, a towering character a side of it, and neither leaves room for a field
          if (layout === "boards" && style !== "matrix") expect([l.side, l.field, l.shape]).toEqual([0, false, 0]);
          if (layout === "giant") expect([l.side !== 0, l.field, l.shape]).toEqual([true, false, 0]);
        }
    // as designed, for the A/B comparison
    const bare = posterTable(PLAN, lines, T, poster("print"), true);
    const picked = posterTable(PLAN, lines, T, poster("print"), true, () => "title-card");
    lines.forEach((_, i) => expect(lineLook(picked, i, { section: null, bare: true })).toEqual(bare.lines[i]));
  });

  it("depends on the song and the poster alone: no clock, no chance; `vary` gives another arrangement", () => {
    const lines = SONGS[0].lines;
    const random = vi.spyOn(Math, "random");
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const now = vi.spyOn(Date, "now");
    const first = posterTable(PLAN, lines, T, poster("print"));
    vi.setSystemTime(new Date("2031-07-09T12:34:56Z"));
    expect(posterTable(structuredClone(PLAN), structuredClone(lines), T, poster("print"))).toEqual(first);
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(posterTable(PLAN, lines, T, poster("print", { vary: 1 }))).not.toEqual(first);
  });

  it("works without section design or times", () => {
    const table = posterTable({ sections: [] }, [line(0, "把燈調暗", null), line(1, "夜太長", 9)], T, poster("print"));
    expect(table.sections).toEqual([]);
    expect(table.lines.every((l) => l?.state === "calm")).toBe(true);
    // live mode without times: the operator's cues still find their sheets
    expect(posterLookAt(table, [line(0, "把燈調暗", null), line(1, "夜太長", 9)], T, null, 0, 0).look).toBe(table.lines[0]);
  });
});

describe("lineLook", () => {
  const CHORUS = PLAN.sections.findIndex((s) => s.kind === "chorus");
  const VERSE = PLAN.sections.findIndex((s) => s.kind === "verse");
  const lines = [line(0, "把燈調暗", null), line(1, "夜太長", null), line(2, "拆掉這面牆", 25)];
  const table = posterTable(PLAN, lines, T, poster("print"));

  it("a line without a time gets the sheet of the section it is cued in", () => {
    expect(table.sectionOf[0]).toBeNull();
    const loud = lineLook(table, 0, { section: CHORUS })!;
    expect(["loud", "flip"]).toContain(loud.state);
    expect(loud.beat).toBeGreaterThan(0);
    expect(lineLook(table, 0, { section: VERSE })!.state).toBe("calm");
    // …the same one every frame, and the one the ground asks for
    expect(lineLook(table, 0, { section: CHORUS })).toBe(loud);
    expect(posterLookAt(table, lines, T, CHORUS, 0, 30).look).toBe(loud);
  });

  it("a line with a time keeps its own, unless the operator holds a section", () => {
    expect(lineLook(table, 2, { section: VERSE })).toBe(table.lines[2]);
    expect(lineLook(table, 2, { section: VERSE, held: true })!.state).toBe("calm");
    expect(posterLookAt(table, lines, T, VERSE, 2, 26, { held: true }).look).toBe(lineLook(table, 2, { section: VERSE, held: true }));
    expect(lineLook(table, 2, { section: CHORUS, held: true })).toBe(table.lines[2]);
  });
});

describe("titleLook", () => {
  it("a short title stands beside the picture, a long one across the wall, each in its style's own layout", () => {
    for (const style of POSTER_STYLES) {
      const table = posterTable(PLAN, [], T, poster(style));
      const short = titleLook(table, style, "夜雨未眠", true)!;
      const long = titleLook(table, style, "這是一個非常非常非常非常長的歌名", true)!;
      expect(short.side !== 0, style).toBe(PICTURE_STYLES.has(style));
      expect(long.side, style).toBe(0);
      expect(titleLook(table, style, "夜雨未眠", false)!.side, style).toBe(0);
      expect(short.layout).toBe({ labels: "labels", matrix: "lamps", showtime: "boards", concrete: "columns" }[style as string] ?? "fill");
    }
  });
});

describe("posterLookAt", () => {
  // the verse of the demo plan runs from 8 to 24 s; the lines end on their own
  const lines = [line(0, "把燈調暗", 10, 12), line(1, "夜太長", 13, 15), line(2, "想念卻太短", 21, 23)];
  const table = posterTable(PLAN, lines, T, poster("print"));
  const at = (t: number) => wallAt(table, lines, t);

  it("a line that is sung has its own sheet, and between two close lines it stays, words and all", () => {
    for (const [t, i] of [[10, 0], [11.9, 0], [12, 0], [12.99, 0], [13, 1], [22, 2]] as const) expect(at(t), String(t)).toMatchObject({ look: table.lines[i], line: i });
  });
  it("words that are switched off leave the wall to the picture, all through the section", () => {
    for (let t = 8; t < 24; t += 0.25) expect(posterLookAt(table, lines, T, 1, null, t, { muted: true }), String(t)).toMatchObject({ look: table.sections[1], line: null });
  });
  it("so do words that are cued away by hand, and a section or a line set to 不顯示", () => {
    // 手動切換 and Esc: no line, whatever the song's clock says
    for (let t = 8; t < 24; t += 0.25) expect(posterLookAt(table, lines, T, 1, null, t, { running: false }), String(t)).toMatchObject({ look: table.sections[1], line: null });
    const near = [line(0, "把燈調暗", 8.4, 10), ...lines.slice(1)];
    const silent = { ...PLAN, sections: PLAN.sections.map((x, i) => (i === 1 ? { ...x, lyricStyle: "hidden" as const } : x)) };
    const tab = posterTable(silent, near, T, poster("print"));
    // (the stage draws no words of a hidden line, so it asks without one)
    for (let t = 8; t < 24; t += 0.05) {
      const line = sheetLine(tab, near, T, { section: 1 }, null, t);
      expect(line, t.toFixed(2)).toBeNull();
      expect(posterLookAt(tab, near, T, 1, null, t).look, t.toFixed(2)).toBe(tab.sections[1]);
    }
    const alone = { ...PLAN, lines: [{ lineId: "l0", emphasis: [], styleOverride: "hidden" as const, note: "" }] } as DesignPlan;
    const one = posterTable(alone, near, T, poster("print"));
    expect(posterLookAt(one, near, T, 1, null, 8.1).look).toBe(one.sections[1]);
    expect(sheetLine(one, near, T, { section: 1 }, null, 10.1)).toBeNull();
    expect(sheetLine(one, near, T, { section: 1 }, null, 15.1)).toBe(1);
  });
  it("a ♪ has no sheet: the words before it stay as long as before any other gap", () => {
    const notes = [line(0, "把燈調暗", 10, null), line(1, "♪", 12, null), line(2, "夜太長", 14.5, 16)];
    const tab = posterTable(PLAN, notes, T, poster("print"));
    const bare = posterTable(PLAN, [line(0, "把燈調暗", 10, 12), notes[2]], T, poster("print"));
    for (const t of [11, 12.01, 13, 14.4]) expect(wallAt(tab, notes, t).line, String(t)).toBe(wallAt(bare, [line(0, "把燈調暗", 10, 12), notes[2]], t).line);
    expect(wallAt(tab, notes, 13).line).toBe(0);
    for (let t = 8; t < 24; t += 0.05) if (wallAt(tab, notes, t).line == null) expect(wallAt(tab, notes, t).look, t.toFixed(2)).toBe(tab.sections[1]);
  });
  it("a bar of its own before a chorus opens on the sheet of the word that is sung ahead of the chorus", () => {
    // (the pick-up begins inside the short section, and belongs to the one it leads into)
    const [intro, verse, chorus, rest] = PLAN.sections;
    const plan = { ...PLAN, sections: [intro, verse, { ...rest, id: "a", kind: "interlude" as const, start: 24, end: 30 }, { ...rest, id: "fill", kind: "breakdown" as const, start: 30, end: 32 }, { ...chorus, id: "b", start: 32, end: T }] };
    for (const word of [30.6, 31]) {
      const lines = [line(0, "把燈調暗", 10, 12), line(1, "跟著我一起唱", word, word + 4)];
      const tab = posterTable(plan, lines, T, poster("print"));
      expect(tab.sectionOf[1]).toBe(4);
      for (const t of [30.01, word - 0.02]) expect(wallAt(tab, lines, t, { plan }), `${word} ${t}`).toEqual({ look: tab.lines[1], line: null });
      // (before it the break has its picture)
      expect(wallAt(tab, lines, 29.9, { plan }).alone).toBeDefined();
    }
  });
  it("a section that opens with a line this near opens on its sheet, but only while the song runs", () => {
    const near = [line(0, "拆掉這面牆", 24.8, 27)];
    const tab = posterTable(PLAN, near, T, poster("billboard"));
    expect(wallAt(tab, near, 24.01)).toMatchObject({ look: tab.lines[0], line: null });
    // paused at the section's start, or waiting for the first cue: nobody looks at a blank colour for as long as that lasts
    expect(wallAt(tab, near, 24.01, { running: false })).toMatchObject({ look: tab.sections[2], line: null });
  });
  it("a line sung on into the next section stays there when another one is about to come, else that section's picture is due", () => {
    const over = (next: number) => [line(0, "把燈調暗", 22, 24.5), line(1, "拆掉這面牆", next, 28)];
    const soon = posterTable(PLAN, over(25.3), T, poster("print"));
    expect(wallAt(soon, over(25.3), 24.9)).toMatchObject({ look: soon.lines[0], line: 0 });
    const late = posterTable(PLAN, over(26.5), T, poster("print"));
    expect(wallAt(late, over(26.5), 24.9)).toMatchObject({ look: late.sections[2], line: null });
  });
  it("while the operator holds a section, the lines of the others keep their sheets over the gaps between them", () => {
    const CHORUS = 2;
    for (const t of [12, 12.5, 12.99]) {
      const got = wallAt(table, lines, t, { on: CHORUS, held: true });
      expect(got.line, String(t)).toBe(0);
      expect(got.look, String(t)).toBe(lineLook(table, 0, { section: CHORUS, held: true }));
    }
    expect(wallAt(table, lines, 19, { on: CHORUS, held: true })).toMatchObject({ look: table.sections[CHORUS], line: null });
  });
  it("no picture comes up for a moment: between two lines, before the first one of a section, after its last", { timeout: 60_000 }, () => {
    const step = 0.05;
    let met = 0;
    for (const style of POSTER_STYLES)
      for (const { key, lines: song } of SONGS) {
        const tab = posterTable(PLAN, song, T, poster(style));
        let run: { look: PosterLook | null; from: number; sung: boolean } | null = null;
        for (let t = 0; t < T; t += step) {
          const got = wallAt(tab, song, t);
          if (run && got.look === run.look) {
            run.sung ||= got.line != null;
            continue;
          }
          if (run && !run.sung && run.from > 0) {
            met++;
            if (t - run.from < 1.2 - 2 * step) expect.fail(`${style} ${key}: a picture from ${run.from.toFixed(2)} to ${t.toFixed(2)}`);
          }
          run = { look: got.look, from: t, sung: got.line != null };
        }
      }
    expect(met).toBeGreaterThan(20);
  });
  it("in a long gap the section's own picture takes the wall", () => {
    for (const t of [17.5, 19, 20.99]) expect(at(t), String(t)).toMatchObject({ look: table.sections[1], line: null });
  });
  it("before the first line the section shows, and in a section nobody sings in", () => {
    for (const t of [0, 4]) expect(at(t)).toMatchObject({ look: table.sections[0], line: null });
    for (const t of [8, 9.9]) expect(at(t)).toMatchObject({ look: table.sections[1], line: null });
    expect(at(43)).toMatchObject({ look: table.sections[3], line: null });
  });
  it("a sheet does not stay into the next section", () => {
    expect(at(24.01)).toMatchObject({ look: table.sections[2], line: null });
  });

  it("a sheet goes as a whole: the words just sung stay on it until the next one is up, and never into another section", () => {
    const held = (t: number) => sheetLine(table, lines, T, { section: sectionIndexAt(PLAN, t) }, null, t);
    // (「把燈調暗」 ends at 12, the next begins at 13; after that one nothing is sung for six seconds)
    for (const [t, i] of [[11.9, null], [12, 0], [12.99, 0], [13, null], [15, 1], [15.59, 1], [15.61, null], [20.9, null], [23, 2], [23.99, 2], [24, null]] as const) expect(held(t), String(t)).toBe(i);
    expect(sheetEnd(table, lines, T, 0)).toBe(13);
    expect(sheetEnd(table, lines, T, 1)).toBeCloseTo(15.6, 9);
    expect(sheetEnd(table, lines, T, 2)).toBe(24);
    expect(held(9)).toBeNull();
  });

  it("a sheet stands at least a breath: a word at the very end of a section, or one before a rest, does not flash up and go", () => {
    // (0.4 s long, 0.4 s before the chorus that begins at 24; then nothing for a long while)
    const short: LyricLine[] = [{ id: "l0", text: "嘿", start: 23.2, end: 23.6 }];
    const tab = posterTable(PLAN, short, T, poster("print"));
    expect(sheetEnd(tab, short, T, 0)).toBeCloseTo(24.4, 9);
    const held = (t: number) => sheetLine(tab, short, T, { section: sectionIndexAt(PLAN, t) }, null, t);
    for (const [t, i] of [[23.7, 0], [24.1, 0], [24.39, 0], [24.41, null]] as const) expect(held(t), String(t)).toBe(i);
    // (…and the chorus's own picture has the wall from then on, not from the section's start)
    expect(wallAt(tab, short, 24.5)).toMatchObject({ look: tab.sections[2], line: null, alone: { from: expect.closeTo(24.4, 6) } });
    // where another line is about to come, though, that picture would be there for less than a breath: the sheet stays (round 46)
    const before = (at: number) => {
      const two: LyricLine[] = [...short, { id: "l1", text: "再一次", start: at, end: at + 2 }];
      return sheetEnd(posterTable(PLAN, two, T, poster("print")), two, T, 0);
    };
    for (const at of [23.9, 24.2, 24.5, 25.2, 25.55]) expect(before(at), String(at)).toBe(at);
    for (const at of [25.65, 26, 30]) expect(before(at), String(at)).toBeCloseTo(24.4, 9);
    // sung into the chorus, but only just begun: the same
    const over: LyricLine[] = [{ id: "l0", text: "嘿", start: 23.8, end: 24.1 }];
    expect(sheetEnd(posterTable(PLAN, over, T, poster("print")), over, T, 0)).toBeCloseTo(25, 9);
    // before a rest within its section
    const rest: LyricLine[] = [{ id: "l0", text: "嘿", start: 10, end: 10.3 }];
    expect(sheetEnd(posterTable(PLAN, rest, T, poster("print")), rest, T, 0)).toBeCloseTo(11.2, 9);
    // the next line's sheet is the one thing that takes it off sooner
    const next: LyricLine[] = [...rest, { id: "l1", text: "再一次", start: 10.6, end: 13 }];
    expect(sheetEnd(posterTable(PLAN, next, T, poster("print")), next, T, 0)).toBe(10.6);
  });

  it("sung on into a break, it does not leave the break's own picture a moment before the next section's comes", () => {
    // (a break from 24 to 32 s, then a chorus that is sung a second after it began; the verse's last line has no end of its own)
    const [intro, verse, chorus, rest] = PLAN.sections;
    const plan = { ...PLAN, sections: [intro, verse, { ...rest, id: "a", kind: "interlude" as const, start: 24, end: 32 }, { ...chorus, id: "b", start: 32, end: 48 }, { ...chorus, id: "c", start: 48, end: T }] };
    const offAt = (last: number) => {
      const lines = [line(0, "把燈調暗", 10, 12), line(1, "等待有人把它點燃", last), line(2, "跟著我唱", 33.2, 36)];
      return sheetEnd(posterTable(plan, lines, T, poster("print")), lines, T, 1);
    };
    // it is over ten seconds after it began: well inside the break the picture comes then…
    expect(offAt(20)).toBeCloseTo(30, 9);
    expect(offAt(20.7)).toBeCloseTo(30.7, 9);
    // …but not for less than a breath
    for (const last of [20.9, 21.2, 21.5, 21.8, 21.95]) expect(offAt(last), String(last)).toBe(32);
    // (and past the break it is the chorus's to say)
    expect(offAt(22.3)).toBe(33.2);
  });

  it("a word so close before a section that its sheet stays past the start leaves the wall to the next line, not to a picture for a moment (round 46)", () => {
    // (it is over in the section it begins in; its sheet stands for a breath, into the next one)
    const two = (next: number): LyricLine[] => [line(0, "嘿", 23.3, 23.9), line(1, "再一次", next, next + 2)];
    const off = (next: number) => sheetEnd(posterTable(PLAN, two(next), T, poster("print")), two(next), T, 0);
    for (const next of [24.6, 25, 25.6]) expect(off(next), String(next)).toBe(next);
    for (const next of [25.8, 28]) expect(off(next), String(next)).toBeCloseTo(24.5, 9);
  });

  it("where one section goes round, only its own lines have sheets (round 46)", () => {
    // the chorus is 24 to 40 s: a line of the verse is sung into it, one of its own ends early, and the next section's comes ahead of the bar
    const song = [line(0, "把燈調暗", 20, 24.5), line(1, "等待有人把它點燃", 26, 29), line(2, "跟著我唱", 34, 37), line(3, "再靠近一點", 39.2, 44)];
    const tab = posterTable(PLAN, song, T, poster("print"));
    expect(tab.sectionOf).toEqual([1, 2, 2, 3]);
    const at = (t: number, among: [number, number] | null) => {
      const stage = { section: 2, among };
      const sung = lineAmong(PLAN, { source: "user", synced: true, lines: song }, t, T, among);
      const up = sheetLine(tab, song, T, stage, sung, t);
      return { up, ...posterLookAt(tab, song, T, 2, up, t, { among }) };
    };
    // …as the song has it: the line before is on at the first beat, the next section's word takes the last sheet away
    expect([24.2, 24.4, 24.8, 39.3].map((t) => at(t, null).up)).toEqual([0, 0, null, 3]);
    // …going round: the chorus opens on its picture, which has the wall from the first beat on
    expect(at(24.2, [2, 2])).toMatchObject({ up: null, line: null, look: tab.sections[2], alone: { opens: 24, from: 24, to: 26 } });
    // (its last sheet stays its time; no picture comes up for the moment that is left, and nobody else's words)
    expect(sheetEnd(tab, song, T, 2)).toBe(39.2);
    expect(sheetEnd(tab, song, T, 2, false, [2, 2])).toBe(40);
    for (const t of [37.5, 39.1, 39.3, 39.99]) expect(at(t, [2, 2]), String(t)).toMatchObject({ up: 2, line: 2 });
    // from there on the song goes on: the next section's word is part of it
    expect(at(39.3, [2, 5]).up).toBe(3);
    expect(at(24.2, [2, 5]).up).toBeNull();
  });

  it("pressing 循環段落 changes nothing on the wall: what is up was planned with the next section's early word, and stays when that does not come (round 46)", () => {
    // the chorus is 24 to 40 s; the section after it is sung a second before its bar line
    const early = line(1, "再靠近一點", 39, 44);
    const wall = (song: LyricLine[]) => {
      const tab = posterTable(PLAN, song, T, poster("print"));
      return (t: number, among: [number, number] | null) => {
        const sung = lineAmong(PLAN, { source: "user", synced: true, lines: song }, t, T, among);
        return posterLookAt(tab, song, T, 2, sheetLine(tab, song, T, { section: 2, among }, sung, t), t, { among });
      };
    };
    // nobody sings in it: one picture, whose plates are counted until that word
    const bare = wall([line(0, "把燈調暗", 12, 15), early]);
    expect(bare(30, null).alone).toMatchObject({ opens: 24, from: 24, to: 39 });
    for (const among of [[0, 2], [2, 2]] as Array<[number, number]>) {
      for (let t = 24; t < 39; t += 0.25) expect(bare(t, among), String(t)).toEqual(bare(t, null));
      for (const t of [39, 39.3, 39.99]) expect(bare(t, among), String(t)).toEqual(bare(38.9, null));
    }
    // a line whose sheet has made way for the picture before that word would have come: so it does
    const sung = wall([line(0, "把燈調暗", 25, 27), early]);
    expect(sung(38, null)).toMatchObject({ line: null, alone: { to: 39 } });
    for (let t = 24; t < 39; t += 0.25) expect(sung(t, [0, 2]), String(t)).toEqual(sung(t, null));
    for (const t of [39, 39.3, 39.99]) expect(sung(t, [0, 2]), String(t)).toEqual(sung(38.9, null));
  });

  it("…nor under a line that was sung over from the section before: its sheet is there until the loop goes round, not only until that word (round 46)", () => {
    // (a break of four seconds with nobody's lines but the end of the verse's last one, and the chorus's word 0.7 s ahead of its bar line)
    const [intro, verse, chorus, rest] = PLAN.sections;
    const plan = { ...PLAN, sections: [intro, verse, { ...rest, id: "a", kind: "interlude" as const, start: 24, end: 28 }, { ...chorus, id: "b", start: 28, end: 48 }, { ...chorus, id: "c", start: 48, end: T }] } as DesignPlan;
    const song = [line(0, "把燈調暗", 12, 15), line(1, "等待有人把它點燃", 21, 26.4), line(2, "跟著我唱", 27.3, 31)];
    const tab = posterTable(plan, song, T, poster("print"));
    expect(tab.sectionOf).toEqual([1, 1, 3]);
    expect(sheetEnd(tab, song, T, 1)).toBe(27.3);
    // (in the first round of the loop the sections before it are played too)
    expect(sheetEnd(tab, song, T, 1, false, [0, 2])).toBe(28);
    const at = (t: number, among: [number, number] | null) => {
      const sung = lineAmong(plan, { source: "user", synced: true, lines: song }, t, T, among);
      return posterLookAt(tab, song, T, 2, sheetLine(tab, song, T, { section: 2, among }, sung, t), t, { among });
    };
    for (let t = 24; t < 27.3; t += 0.1) expect(at(t, [0, 2]), String(t)).toEqual(at(t, null));
    for (const t of [27.3, 27.6, 27.99]) expect(at(t, [0, 2]), String(t)).toEqual(at(27.2, null));
    // from the second round on that line is nobody's here: the break is its own picture, whole
    expect(sheetLine(tab, song, T, { section: 2, among: [2, 2] }, null, 25)).toBeNull();
  });

  it("whoever looks at any moment of a song sees words or a picture, never a sheet its words have left", { timeout: 60_000 }, () => {
    for (const style of POSTER_STYLES)
      for (const { key, lines: song } of SONGS) {
        const tab = posterTable(PLAN, song, T, poster(style));
        for (let t = 0; t < T; t += 0.1) {
          const section = sectionIndexAt(PLAN, t);
          const got = wallAt(tab, song, t);
          // (only the breath before a section's first line stands on that line's sheet without them)
          const opening = song.some((l) => l.start != null && l.start > t && l.start - t < 1.2 && l.start - PLAN.sections[section!].start < 1.2);
          if (got.line == null && got.look !== tab.sections[section!] && !opening) expect.fail(`${style} ${key} ${t.toFixed(1)}: a sheet without its words`);
        }
      }
  });

  it("over a whole song: always a sheet, and it is that of the line that is sung", () => {
    for (const { key, lines: song } of SONGS) {
      const tab = posterTable(PLAN, song, T, poster("labels"));
      const lyrics = { source: "user" as const, synced: true, lines: song };
      for (let t = 0; t < T; t += 0.1) {
        const i = lineIndexAt(lyrics, t, T);
        const got = posterLookAt(tab, song, T, sectionIndexAt(PLAN, t), i, t);
        expect(got.look, `${key} ${t}`).not.toBeNull();
        expect(got.line, `${key} ${t}`).toBe(i);
        // its words are gone only once they are sung
        if (i == null) for (let k = 0; k < song.length; k++) if (got.look === tab.lines[k]) expect(t).toBeGreaterThanOrEqual(lineSpan(song, k, T)![1] - 1e-9);
      }
    }
  });
});

describe("the picture's own stretch of the wall", () => {
  // the verse of the demo plan runs from 8 to 24 s
  const lines = [line(0, "把燈調暗", 10, 12), line(1, "夜太長", 13, 15), line(2, "想念卻太短", 21, 23)];
  const table = posterTable(PLAN, lines, T, poster("print"));
  const at = (t: number, opts: LookAt = {}) => wallAt(table, lines, t, opts);
  const hiding = (id: string) => posterTable({ ...PLAN, lines: [{ lineId: id, emphasis: [], styleOverride: "hidden" as const, note: "" }] } as DesignPlan, lines, T, poster("print"));

  it("runs from the section's start to its first line, from the going of one sheet to the coming of the next, and to the section's end", () => {
    expect(at(4).alone).toEqual({ opens: 0, from: 0, to: 8, closes: 8 });
    expect(at(9).alone).toEqual({ opens: 8, from: 8, to: 10, closes: 24 });
    // (「夜太長」 is on the wall until 15.6; the next line begins at 21)
    const gap = at(18).alone!;
    expect([gap.opens, gap.closes]).toEqual([8, 24]);
    expect(gap.from).toBeCloseTo(15.6, 9);
    expect(gap.to).toBe(21);
    // (the chorus has no line of its own in this song)
    expect(at(30).alone).toEqual({ opens: 24, from: 24, to: 40, closes: 40 });
  });
  it("a line whose words are up has none, nor has a wall whose lines are cued by hand", () => {
    expect(at(11).alone).toBeUndefined();
    expect(at(13.5).alone).toBeUndefined();
    expect(at(18, { running: false }).alone).toBeUndefined();
  });
  it("a song that is paused has the stretch it would have running: nothing on the wall jumps", () => {
    for (const t of [4, 9, 18, 30]) expect(at(t, { running: false, timed: true }).alone, String(t)).toEqual(at(t).alone);
    // …but not the empty sheet of a line that is about to come: that would stand there as long as the pause
    const soon = [line(0, "把燈調暗", 8.6, 12)];
    const tab = posterTable(PLAN, soon, T, poster("print"));
    expect(wallAt(tab, soon, 8.2)).toEqual({ look: tab.lines[0], line: null });
    expect(wallAt(tab, soon, 8.2, { running: false, timed: true })).toEqual({ look: tab.sections[1], line: null, alone: { opens: 8, from: 8, to: 8.6, closes: 24 } });
  });
  it("words that are switched off give the picture the whole section; a held section does not end, and still knows when it was to", () => {
    expect(posterLookAt(table, lines, T, 1, null, 11, { muted: true }).alone).toEqual({ opens: 8, from: 8, to: 24, closes: 24 });
    expect(wallAt(table, lines, 30, { on: 2, held: true }).alone).toEqual({ opens: 24, from: 24, to: Infinity, closes: 40 });
  });
  it("a section that is held while the song is still on its way there has the time from the song's start to its own", () => {
    expect(posterLookAt(table, [], T, 2, null, 4, { held: true }).alone).toEqual({ opens: 0, from: 0, to: 24, closes: 24 });
    expect(posterLookAt(table, [], T, 2, null, 23.9, { held: true, muted: true }).alone).toEqual({ opens: 0, from: 0, to: 24, closes: 24 });
    expect(posterLookAt(table, [], T, 2, null, 24, { held: true }).alone).toEqual({ opens: 24, from: 24, to: Infinity, closes: 40 });
    // (between the lines of the sections before it too)
    const gap = wallAt(table, lines, 18, { on: 2, held: true }).alone!;
    expect([gap.opens, gap.to, gap.closes]).toEqual([0, 21, 24]);
    expect(gap.from).toBeCloseTo(15.6, 1);
  });
  it("a line that is not shown neither ends it nor begins it", () => {
    expect(posterLookAt(hiding("l2"), lines, T, 1, null, 18).alone!.to).toBe(24);
    // (「夜太長」 is not shown: the picture has been up since the sheet before it went, and does not begin again at 15.6)
    const past = hiding("l1");
    const own = sheetEnd(past, lines, T, 0)!;
    expect(own).toBeLessThanOrEqual(13);
    for (const t of [13.5, 16, 20]) expect(posterLookAt(past, lines, T, 1, null, t).alone, String(t)).toEqual({ opens: 8, from: own, to: 21, closes: 24 });
  });
  it("the song's title card takes the wall as a line does: the picture goes when it comes and comes when it goes", () => {
    const card = [2, 6] as const;
    expect(at(1, { card }).alone).toEqual({ opens: 0, from: 0, to: 2, closes: 8 });
    expect(at(6.5, { card }).alone).toEqual({ opens: 0, from: 6, to: 8, closes: 8 });
    // (it has no say in a section that begins after it)
    expect(at(9, { card }).alone).toEqual(at(9).alone);
  });
});
