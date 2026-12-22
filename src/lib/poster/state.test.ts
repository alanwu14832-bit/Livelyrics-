// 音樂祭看板: which sheet every line gets, and which one is on the wall between lines.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AUDIT_SONGS, auditLyrics, EMO_LRC } from "../server/designer/testing/audit-songs";
import { createDemoPlan, DEMO_DURATION } from "../stage/demo";
import { lineIndexAt, lineSpan, sectionIndexAt } from "../timeline";
import { hasDarkWord } from "../type/sensitive";
import type { DesignPlan, LyricLine, SectionKind } from "../types";
import { INK_SETS } from "./inks";
import { POSTER_STYLES, type Poster, type PosterStyle } from "./spec";
import { PICTURE_STYLES, posterLookAt, posterTable, roughEms, type PosterLook } from "./state";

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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function usable(l: PosterLook, p: Poster, at: string) {
  expect(l.style, at).toBe(p.style);
  expect(l.pair, at).toEqual(INK_SETS[p.inks][l.state]);
  expect([-1, 0, 1], at).toContain(l.side);
  for (const x of [l.tall, l.beat, l.coarse]) {
    expect(x, at).toBeGreaterThanOrEqual(0);
    expect(x, at).toBeLessThanOrEqual(1);
  }
  expect(l.tall, at).toBeGreaterThan(0.2);
  expect(l.shape, at).toBeGreaterThanOrEqual(0);
  expect(l.shape, at).toBeLessThan(5);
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
      for (const kind of ["verse", "chorus", "pre-chorus", "bridge"] as const) {
        const table = posterTable(allOf(kind), [0, 1, 2, 3, 4, 5].map((i) => line(i, long, 4 + i * 5)), T, poster(style));
        // (水泥直排 stands its columns beside the picture, 一字頂天 fits its giant character in a chorus)
        if (style !== "concrete" && !(style === "monolith" && kind === "chorus")) expect(table.lines.every((l) => l!.side === 0), `${style} ${kind}`).toBe(true);
      }
    // and in the styles with a picture, short verse lines do
    for (const style of PICTURE_STYLES) expect(posterTable(allOf("verse"), [line(0, "把燈調暗", 10)], T, poster(style)).lines[0]!.side, style).not.toBe(0);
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

describe("posterLookAt", () => {
  // the verse of the demo plan runs from 8 to 24 s; the lines end on their own
  const lines = [line(0, "把燈調暗", 10, 12), line(1, "夜太長", 13, 15), line(2, "想念卻太短", 21, 23)];
  const table = posterTable(PLAN, lines, T, poster("print"));
  const at = (t: number) => posterLookAt(table, lines, T, sectionIndexAt(PLAN, t), lineIndexAt({ source: "user", synced: true, lines }, t, T), t);

  it("a line that is sung has its own sheet", () => {
    for (const [t, i] of [[10, 0], [11.9, 0], [13, 1], [22, 2]] as const) expect(at(t)).toEqual({ look: table.lines[i], line: i });
  });
  it("between two close lines the sheet just sung stays, without its words", () => {
    for (const t of [12, 12.5, 12.99]) {
      expect(at(t).look, String(t)).toBe(table.lines[0]);
      expect(at(t).line).toBeNull();
    }
  });
  it("in a long gap the section's own picture takes the wall", () => {
    for (const t of [17.5, 19, 20.99]) expect(at(t), String(t)).toEqual({ look: table.sections[1], line: null });
  });
  it("before the first line the section shows, and in a section nobody sings in", () => {
    for (const t of [0, 4]) expect(at(t)).toEqual({ look: table.sections[0], line: null });
    for (const t of [8, 9.9]) expect(at(t)).toEqual({ look: table.sections[1], line: null });
    expect(at(43)).toEqual({ look: table.sections[3], line: null });
  });
  it("a sheet does not stay into the next section", () => {
    expect(at(24.01)).toEqual({ look: table.sections[2], line: null });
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
