// 音樂祭看板 (round 43): the poster layouts, held to what a wall needs — every sung word there once, inside
// the safe area, rows apart, letters in the shape they were drawn with, words whole — for every style, every
// line of the audit songs, three canvases and three safe areas.

import { beforeAll, describe, expect, it } from "vitest";
import { posterRoom, splitOf } from "../poster/frame";
import { contrast, INK_SET_IDS, INK_SETS, luminance } from "../poster/inks";
import { POSTER_STYLES, type Poster, type PosterStyle } from "../poster/spec";
import { posterTable, type PosterLook } from "../poster/state";
import { AUDIT_SONGS, auditLyrics, EMO_LRC } from "../server/designer/testing/audit-songs";
import { createDemoLines, createDemoPlan, DEMO_DURATION } from "../stage/demo";
import type { LyricLine, LyricSafeArea } from "../types";
import { makeFrame, type Frame } from "./frame";
import { glyphBox, type CanvasSpec, type Composition, type GlyphBox, type Piece, type ResolvedHint, type ResolvedTypeSystem } from "./model";
import { boardPitch, composePosterLine, coveredRows, holdSheet, partAt, partsUp, posterEdges, posterFaces, posterKey, sheetTimes, waveAt, type PosterInput, type PosterMark, type SheetClock } from "./poster";
import { hanOf, itemsOf, rowW } from "./poster-items";
import { SHAPE } from "./poster-layouts";
import { prepareLineText } from "./prepare";
import { approxMeasure, splitsWord, type LineText } from "./text";
import { TITLE_CARD_LINE_ID } from "./title-card";
import { VOICES } from "./vocab";

const PLAN = createDemoPlan();
const PARAMS = { ...VOICES["title-sequence"].params, texture: 0, ornament: 0 };
const safe = (top: number, right: number, bottom: number, left: number): LyricSafeArea => ({ top, right, bottom, left });
const EVEN = safe(0.05, 0.05, 0.05, 0.05);
/** what a venue sets: the default, a wall used to its edges, a wall partly behind the set */
const SAFES = [EVEN, safe(0, 0, 0, 0), safe(0.1, 0.2, 0.15, 0.02)];
/** the widest margins the setting allows (output.ts SAFE_MAX) */
const WIDEST = safe(0.3, 0.3, 0.3, 0.3);
const SIZES = [
  [1920, 1080],
  [1080, 1920],
  [3840, 1080],
] as const;

const timed = (texts: readonly string[]): LyricLine[] => texts.map((text, i) => ({ id: `l${i}`, text, start: 4 + i * 5, end: null }));
const emoLines = (): LyricLine[] => EMO_LRC.split("\n").map((l, i) => ({ id: `l${i}`, text: l.slice(10), start: Number(l.slice(4, 9)), end: null }));
const SONGS: { key: string; lines: LyricLine[] }[] = [...AUDIT_SONGS.map((s) => ({ key: s.key, lines: auditLyrics(s).lines })), { key: "emo", lines: emoLines() }];

function hint(over: Partial<ResolvedHint> = {}): ResolvedHint {
  return { recipe: "poster", emphasis: [], orientation: "h", energy: 0.5, motionWord: "", seed: 1, dx: 0, dy: 0, scale: 1, rotate: 0, enter: "auto", exit: "auto", color: "auto", escalate: false, motion: null, ...over };
}
function systemOf(style: PosterStyle): ResolvedTypeSystem {
  const f = posterFaces(style, 0.85);
  return { voice: "title-sequence", params: PARAMS, color: "solid", fonts: { cjk: f.cjk, latin: f.latin }, weight: f.weight, ornaments: [], seal: "" };
}
/** (every other arrangement has something printed beside its words) */
const posterOf = (style: PosterStyle, vary = 0, inks: Poster["inks"] = "ember"): Poster => ({ on: true, style, inks, subject: vary % 2 ? "none" : "umbrella", glyph: "", vary });

interface Made {
  style: PosterStyle;
  line: LyricLine;
  look: PosterLook;
  lt: LineText;
  canvas: CanvasSpec;
  frame: Frame;
  comp: Composition;
  /** a long line is two sheets, one after the other: which one this is */
  part: 1 | 2;
  /** for a failure message */
  at: string;
}

function inputOf(style: PosterStyle, lines: readonly LyricLine[], index: number, look: PosterLook, canvas: CanvasSpec, over: Partial<ResolvedHint> = {}, emphasis: string[] = []): PosterInput {
  const lt = prepareLineText(lines, index, emphasis, DEMO_DURATION)!;
  return { lt, lineId: lines[index].id, hint: hint(over), system: systemOf(style), canvas, ctx: { lineIndex: index, lineCount: lines.length, sectionIndex: 0, sectionKind: "verse", sectionLabel: "", songTitle: "", first: false }, measure: approxMeasure, look };
}

function make(style: PosterStyle, lines: readonly LyricLine[], index: number, look: PosterLook, size: readonly [number, number], area: LyricSafeArea, over: Partial<ResolvedHint> = {}, emphasis: string[] = []): Made {
  const canvas = { width: size[0], height: size[1], safe: area };
  const inp = inputOf(style, lines, index, look, canvas, over, emphasis);
  const comp = composePosterLine(inp);
  const up = hanOf(posterFaces(style, 0.85).cjk).up;
  for (const c of [comp, comp.poster!.then?.comp]) for (const p of c?.pieces ?? []) UP.set(p, c!.recipe === "vertical-column" ? 0 : up);
  return { style, line: lines[index], look, lt: inp.lt, canvas, frame: makeFrame(canvas, PARAMS), comp, part: 1, at: `${style}/${look.layout} side ${look.side} seed ${look.seed} ${size.join("x")} safe ${area.top} 「${lines[index].text}」` };
}

/** A line as the sheets it is shown on: one, or two. */
const split = (m: Made): Made[] => (m.comp.poster!.then ? [m, { ...m, comp: m.comp.poster!.then.comp, part: 2, at: `${m.at} (second sheet)` }] : [m]);

/** Every line of `songs` as its sheet sets it. The first phrase is emphasized: that is what the accent marks. */
function sheets(songs: readonly { lines: LyricLine[] }[], safes: readonly LyricSafeArea[], styles: readonly PosterStyle[] = POSTER_STYLES, inks: readonly Poster["inks"][] = ["ember"]): Made[] {
  const out: Made[] = [];
  for (const style of styles)
    for (const ink of inks)
      for (const vary of [0, 1])
        for (const { lines } of songs) {
          const table = posterTable(PLAN, lines, DEMO_DURATION, posterOf(style, vary, ink));
          table.lines.forEach((look, i) => {
            if (look) for (const size of SIZES) for (const area of safes) out.push(...split(make(style, lines, i, look, size, area, {}, [lines[i].text.split(" ")[0].slice(0, 2)])));
          });
        }
  return out;
}

/** how far the visible middle of a piece's characters stands above their em box's */
const UP = new WeakMap<Piece, number>();
const mains = (c: Composition): Piece[] => c.pieces.filter((p) => p.readable && p.role === "main");
/**
 * The letter's visible cell. A GlyphBox is placed by its em box (that is what the painter hangs a face from),
 * and the visible letter stands a little off its middle: Latin capitals stand on the baseline (0.38 em under it).
 */
function seen(g: GlyphBox, p: Piece): GlyphBox {
  if (p.role === "translation" || (p.vertical && g.rotate)) return g;
  const up = (g.font === "latin" ? g.h / g.size / 2 - 0.38 : (UP.get(p) ?? -0.02)) * g.size;
  return { ...g, x: g.x + up * Math.sin(g.rotate), y: g.y - up * Math.cos(g.rotate) };
}
const letters = (c: Composition): GlyphBox[] => mains(c).flatMap((p) => p.glyphs.map((g) => seen(g, p))).sort((a, b) => a.order - b.order);
/** …of a whole line, both its sheets */
const wholeLine = (c: Composition): GlyphBox[] => [...letters(c), ...(c.poster!.then ? letters(c.poster!.then.comp) : [])];
/** Which of a sheet's parts a piece belongs to at height `y` (-1: it is there from the cut). */
function partOf(c: Composition, p: Piece, y: number): number {
  const rows = c.poster!.rows;
  if (!rows) return p.group ?? -1;
  let i = 0;
  while (i < rows.edges.length - 2 && y > rows.edges[i + 1]) i++;
  return i;
}
/** The light of the wall at a point once `up` of a sheet's parts are on it: the last thing painted there. */
function lightAt(c: Composition, up: number, x: number, y: number): number {
  const { colors } = c.poster!;
  let light = luminance(colors.ground);
  for (const p of c.pieces) {
    if (p.role === "translation" || partOf(c, p, y) >= up) continue;
    const of = (plate: Piece["plate"]) => luminance(p.knockout ? colors.ground : plate === "ink" ? colors.ink : plate === "accent" ? colors.accent : colors.spot);
    if (p.rect && x >= p.rect.x && x <= p.rect.x + p.rect.w && y >= p.rect.y && y <= p.rect.y + p.rect.h) light = of(p.plate);
    for (const g of p.glyphs) if (Math.abs(x - g.x) < g.w / 2 && Math.abs(y - g.y) < g.h / 2) light = of(g.plate);
  }
  return light;
}
/** How deep two leaning boxes lie in each other (px; negative = apart): the separating axes of both. */
function depth(a: Pick<GlyphBox, "x" | "y" | "w" | "h" | "rotate">, b: Pick<GlyphBox, "x" | "y" | "w" | "h" | "rotate">): number {
  let least = Infinity;
  for (const axis of [a.rotate, a.rotate + Math.PI / 2, b.rotate, b.rotate + Math.PI / 2]) {
    const half = (g: typeof a) => Math.abs((g.w / 2) * Math.cos(g.rotate - axis)) + Math.abs((g.h / 2) * Math.sin(g.rotate - axis));
    least = Math.min(least, half(a) + half(b) - Math.abs((a.x - b.x) * Math.cos(axis) + (a.y - b.y) * Math.sin(axis)));
  }
  return least;
}
/** How far a readable piece leaves the safe area (fraction of the canvas; ≤ 0 = inside). */
function outside(m: Made, pick: (p: Piece) => boolean = () => true): number {
  const { frame: f } = m;
  let worst = -1;
  for (const p of m.comp.pieces) {
    if (!p.readable || !pick(p)) continue;
    for (const g of p.glyphs) {
      const b = glyphBox(seen(g, p));
      worst = Math.max(worst, (f.safe.x - b.x) / f.W, (b.x + b.w - f.safe.x - f.safe.w) / f.W, (f.safe.y - b.y) / f.H, (b.y + b.h - f.safe.y - f.safe.h) / f.H);
    }
  }
  return worst;
}
/** The boundaries where a row (or a column, or an upright board) ends: pairs of neighbouring units on different rows. */
function rowBreaks(m: Made): [number, number][] {
  const out: [number, number][] = [];
  const gs = letters(m.comp);
  const upright = mains(m.comp).filter((p) => p.vertical).map((p) => new Set(p.glyphs.map((g) => g.unit)));
  for (let k = 1; k < gs.length; k++) {
    const [a, b] = [gs[k - 1], gs[k]];
    if (upright.some((u) => u.has(a.unit) && u.has(b.unit))) continue;
    const across = (b.y - a.y) * Math.cos(a.rotate) - (b.x - a.x) * Math.sin(a.rotate);
    const same = m.comp.orientation === "v" ? Math.abs(a.x - b.x) < a.w * 0.3 : b.x > a.x && Math.abs(across) < a.h * 0.3;
    if (!same) out.push([a.unit, b.unit]);
  }
  return out;
}
/** The worst case of a list, so that a failure names the line it happens on. */
function worst(list: readonly Made[], score: (m: Made) => number): { score: number; at: string } {
  let best = { score: -Infinity, at: "" };
  for (const m of list) {
    const s = score(m);
    if (s > best.score) best = { score: s, at: m.at };
  }
  return best;
}

let ALL: Made[] = [];
beforeAll(() => {
  ALL = sheets(SONGS, SAFES);
}, 120_000);

const labels = () => ALL.filter((m) => m.look.layout === "labels");
const strips = () => ALL.filter((m) => m.look.layout === "strip");
const others = () => ALL.filter((m) => m.look.layout !== "labels" && m.look.layout !== "strip");

describe("composePosterLine: every line of the audit songs on every style", () => {
  it("meets every layout, on both sides", () => {
    const seenLayouts = new Set(ALL.map((m) => `${m.look.layout}|${m.look.side}`));
    for (const want of ["fill|0", "fill|-1", "fill|1", "ragged|0", "ragged|-1", "ragged|1", "hero|0", "strip|0", "labels|0", "labels|-1", "labels|1", "columns|0", "columns|-1", "columns|1", "giant|-1", "giant|1", "boards|0", "lamps|0"]) expect([...seenLayouts]).toContain(want);
    expect(ALL.some((m) => m.comp.recipe === "giant-word")).toBe(true);
    expect(ALL.some((m) => m.comp.poster!.look.block && m.comp.pieces.some((p) => p.knockout))).toBe(true);
    expect(ALL.filter((m) => m.part === 2).length).toBeGreaterThan(100);
  });

  it("shows every sung word exactly once, in reading order; commas and full stops are dropped, shouts are kept", () => {
    const wrong = ALL.filter((m) => m.part === 1).filter((m) => {
      const want = m.lt.units.flatMap((u, i) => (u.kind === "cjk" || u.kind === "latin" || /[！？!?]/.test(u.text) ? [i] : []));
      return JSON.stringify(wholeLine(m.comp).map((g) => g.unit)) !== JSON.stringify(want);
    });
    expect(wrong.map((m) => m.at)).toEqual([]);
    const shout = make("print", timed(["快走！你聽，見了嗎？"]), 0, sheetOf("print"), SIZES[0], EVEN);
    expect(letters(shout.comp).map((g) => g.ch).join("")).toBe("快走！你聽見了嗎？");
  });

  it("draws the letters themselves: the unit's own characters, in one of the sheet's inks", () => {
    const wrong = ALL.filter((m) => letters(m.comp).some((g) => g.ch.toLocaleLowerCase() !== m.lt.units[g.unit].text.toLocaleLowerCase().replace(/'/g, "’") || !(g.size > 0) || !Number.isFinite(g.x + g.y + g.w + g.h)));
    expect(wrong.map((m) => m.at)).toEqual([]);
  });

  it("stays inside the lyric safe area (labels lean out by 1.5 % at most)", () => {
    const flat = worst(others(), (m) => outside(m));
    expect(flat.score, flat.at).toBeLessThanOrEqual(0.0005);
    const lean = worst(labels(), (m) => outside(m));
    expect(lean.score, lean.at).toBeLessThanOrEqual(0.015);
  });

  it("strip: a line of two or three rows stays inside the safe area", () => {
    const w = worst(strips(), (m) => outside(m));
    expect(w.score, w.at).toBeLessThanOrEqual(0.0005);
  });
  it("strip: … with even margins too (「So the wind wouldn't take me when you left」 was cut by the top edge)", () => {
    const w = worst(
      strips().filter((m) => m.canvas.safe === EVEN && m.canvas.width === 1920),
      (m) => outside(m) - 0.05,
    );
    expect(w.score, w.at).toBeLessThanOrEqual(0);
  });
  it("a strip that fits in one row stays inside", () => {
    const w = worst(
      strips().filter((m) => rowBreaks(m).length === 0),
      (m) => outside(m),
    );
    expect(w.score, w.at).toBeLessThanOrEqual(0.0005);
  });

  it("no two letters lie in each other, in a row or across rows (labels have their own test)", () => {
    const w = worst([...others(), ...strips()], (m) => {
      const gs = letters(m.comp);
      let d = -Infinity;
      for (let a = 0; a < gs.length; a++) for (let b = a + 1; b < gs.length; b++) d = Math.max(d, depth(gs[a], gs[b]) / Math.min(gs[a].h, gs[b].h));
      return d;
    });
    expect(w.score, w.at).toBeLessThanOrEqual(0.001);
  });

  it("labels: a later label never covers the letters of an earlier one (a tenth of their height at most)", () => {
    const w = worst(labels(), covered);
    expect(w.score, w.at).toBeLessThanOrEqual(0.1);
  });

  it("letters keep the shape they were drawn with: a character between 0.82 and 1.2 of its width, a Latin word between 0.87 and 1.14", () => {
    // (一 is one stroke, drawn shorter so that it does not touch its neighbours)
    const slim = (g: GlyphBox) => (g.ch === "一" ? 0.84 : 1);
    for (const font of ["cjk", "latin"] as const) {
      const [lo, hi] = SHAPE[font];
      const of = (m: Made) => letters(m.comp).filter((g) => g.font === font).map((g) => (g.sx ?? 1) / slim(g));
      const narrow = worst(ALL, (m) => Math.max(-Infinity, ...of(m).map((k) => 1 / k)));
      expect(1 / narrow.score, narrow.at).toBeGreaterThanOrEqual(lo - 1e-6);
      const broad = worst(ALL, (m) => Math.max(-Infinity, ...of(m)));
      expect(broad.score, broad.at).toBeLessThanOrEqual(hi + 1e-6);
    }
  });

  it("lines up to 24 characters are set at 4 % of the short side or more, and minReadable says so", () => {
    const short = ALL.filter((m) => [...m.line.text].length <= 24);
    const w = worst(short, (m) => -Math.min(...letters(m.comp).map((g) => g.h)) / m.frame.short);
    expect(-w.score, w.at).toBeGreaterThanOrEqual(0.04);
    for (const m of short) expect(m.comp.minReadable).toBeCloseTo(Math.min(...letters(m.comp).map((g) => g.h)), 5);
  });
  it("giant: with the widest margins allowed (0.3) the line is still 2 % of the short side", () => {
    const giants = sheets(SONGS, [WIDEST], ["monolith"]).filter((m) => m.comp.recipe === "giant-word" && [...m.line.text].length <= 24);
    const w = worst(giants, (m) => -Math.min(...letters(m.comp).map((g) => g.h)) / m.frame.short);
    expect(-w.score, w.at).toBeGreaterThanOrEqual(0.02);
  });

  it("a row never breaks inside a word", () => {
    const wrong = ALL.flatMap((m) => rowBreaks(m).flatMap(([a, b]) => (b === a + 1 && splitsWord(m.lt.units, a) ? [`${m.at} ${m.lt.units[a].text}｜${m.lt.units[b].text}`] : [])));
    expect(wrong).toEqual([]);
  });
  const leaning = (list: Made[]) => [...new Set(list.flatMap((m) => rowBreaks(m).flatMap(([a, b]) => (b === a + 1 && /[的了著]/.test(m.lt.units[b].text) ? [`${m.look.layout} 「${m.line.text}」 ${m.lt.units[a].text}｜${m.lt.units[b].text}`] : []))))];
  it("a row never starts with 的, 了 or 著 (rows that fill, columns, the giant character)", () => {
    expect(leaning(others())).toEqual([]);
  });
  it("… nor in labels and strips (「夜色慢慢落在城市｜的邊緣」)", () => {
    expect(leaning([...labels(), ...strips()])).toEqual([]);
  });
  it("… nor when the line is short (「你聽見｜了嗎？」), on every layout", () => {
    const lines = timed(["你聽見了嗎？"]);
    const list = POSTER_STYLES.flatMap((style) => posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines.map((look) => make(style, lines, 0, look!, SIZES[0], EVEN)));
    expect(leaning(list)).toEqual([]);
  });

  /** Every line on every style's sheets, on the three walls, a verse's and a chorus's among them. */
  const everywhere = (texts: readonly string[], more: Partial<LyricLine> = {}) => {
    const lines = Array.from({ length: 4 }, () => texts).flat().map((text, i): LyricLine => ({ id: `l${i}`, text, start: 4 + i * 5, end: null, ...more }));
    return POSTER_STYLES.flatMap((style) =>
      posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines.flatMap((look, i) => (look ? SIZES.flatMap((size) => split(make(style, lines, i, look, size, EVEN))) : [])),
    );
  };

  it("a number stays with what it counts, a word with the particle it carries, letters with the word they are written into", () => {
    const texts = [
      ...["99朵玫瑰", "1999年的夏天", "凌晨3點半的便利商店", "K歌之王", "Baby 的眼淚", "穿著T恤 走過第1個路口", "我在 IG 上看見你", "搭上 10 點的末班車", "California 的海邊"],
      ...["第 1 次說我愛你", "K 歌之王", "我的 T 恤還留著你的味道", "９９朵玫瑰", "走了 3 年半的路", "10 年後的我們", "KTV 裡唱著歌", "「愛」的證明", "你說的「永遠」的意義", "這首叫《孤單》的歌", "Oh 了不起的你"],
      // (a particle with nothing after it leans over a space; a shout inside quotes ends nothing; k歌 as people type it)
      ...["OK 啦", "Sorry 啦 我先走了", "k歌之王", "「走吧！」的聲音", "你說「愛我嗎？」的那天", "他說「再見」了嗎"],
    ];
    const wrong = everywhere(texts).flatMap((m) =>
      rowBreaks(m).flatMap(([a, b]) => {
        const [x, y] = [m.lt.units[a].text, m.lt.units[b].text];
        const bad =
          (/[的了著嗎]/.test(y) && x !== "Oh") || (x === "了" && y === "不") || (/[0-9０-９]$/.test(x) && /[朵年點個次]/.test(y)) || (x === "年" && /[半後]/.test(y)) || /^[KTk]$/.test(x) || y === "啦" || x === "第" || (x === "IG" && y === "上") || (x === "KTV" && y === "裡");
        return bad ? [`${m.at} ${x}｜${y}`] : [];
      }),
    );
    expect(wrong).toEqual([]);
    // …and the large phrase of a chorus is never what was cut off from it
    const heroes = everywhere(texts).filter((m) => m.look.layout === "hero" && m.comp.recipe === "split");
    expect(heroes.length).toBeGreaterThan(0);
    for (const m of heroes) {
      const large = mains(m.comp).reduce((a, b) => (b.glyphs[0].h > a.glyphs[0].h ? b : a));
      expect(large.glyphs.map((g) => g.ch).join(""), m.at).not.toMatch(/^(?:了(?!不)|[的著嗎年朵點])/);
    }
  }, 60_000);

  it("a phrase of its own after a foreign word, or after a count, starts its row whole", () => {
    // [the line, what must not be parted, what may share a row only when the whole line does]
    const lines: Array<[string, string, string]> = [
      ["Baby 地老天荒", "地老", "Baby地"],
      ["Baby 得不到你", "得不", "Baby得"],
      ["OK 下一首歌", "下一", "OK下"],
      ["Friday 後天見", "後天", "Friday後"],
      ["Hey你聽見了嗎", "", "Hey你"],
      ["Baby 啦啦啦", "", "Baby啦"],
      ["Plan B 開始了", "", "B開"],
      ["5 4 3 2 1 時間到", "時間", "1時"],
      ["3 2 1 天亮了", "天亮", "1天"],
      ["Apollo 11 月球漫步", "月球", "11月"],
      ["Plan B 我們走", "", "B我"],
      ["Vitamin C 給我勇氣", "", "C給"],
      // a written comma is a breath
      ["今年 18，天空很藍", "天空", "18天"],
      ["3、2、1、天亮了", "天亮", "1天"],
    ];
    const wrong = everywhere(lines.map(([text]) => text)).flatMap((m) => {
      const rule = lines.find(([text]) => text === m.line.text)!;
      const cuts = rowBreaks(m).map(([a, b]) => m.lt.units[a].text + m.lt.units[b].text);
      return cuts.includes(rule[1]) || (cuts.length > 0 && !cuts.includes(rule[2])) ? [`${m.at}: ${cuts.join(" ")}`] : [];
    });
    expect(wrong).toEqual([]);
  }, 60_000);

  it("a row never starts with a shout: it closes the row it ends", () => {
    const texts = ["愛我嗎？還是不愛？", "加油！不要放棄！", "Are you ready? Let's go!", "你說什麼？！再說一次", "Hey! Hey! 一起唱"];
    const wrong = everywhere(texts).flatMap((m) => {
      const starts = [letters(m.comp)[0]?.ch, ...rowBreaks(m).map(([, b]) => m.lt.units[b].text)];
      return starts.some((ch) => /^[！？!?]/.test(ch ?? "")) ? [m.at] : [];
    });
    expect(wrong).toEqual([]);
  }, 60_000);

  // words timed one by one (as an aligner cuts them) or by the character: a word start is no licence to break a phrase
  it("… nor on a line whose words are timed", () => {
    const cut = (text: string, by: "word" | "char") => (by === "char" ? [...text] : [...new Intl.Segmenter("zh-Hant", { granularity: "word" }).segment(text)].map((x) => x.segment)).filter((w) => w.trim());
    const wrong: string[] = [];
    for (const by of ["word", "char"] as const)
      for (const { lines: plain } of SONGS) {
        const lines = plain.map((l) => {
          const words = cut(l.text, by);
          const [t0, t1] = [l.start ?? 0, l.end ?? (l.start ?? 0) + 4];
          return { ...l, words: words.map((text, k) => ({ text, start: t0 + ((t1 - t0) * k) / words.length, end: t0 + ((t1 - t0) * (k + 1)) / words.length })) };
        });
        for (const style of ["print", "labels", "monolith", "concrete"] as const)
          posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines.forEach((look, i) => {
            if (!look) return;
            const m = make(style, lines, i, look, SIZES[0], EVEN);
            for (const [a, b] of rowBreaks(m)) if (b === a + 1 && (/[的了著]/.test(m.lt.units[b].text) || splitsWord(m.lt.units, a))) wrong.push(`${by} ${style} 「${m.line.text}」 ${m.lt.units[a].text}｜${m.lt.units[b].text}`);
          });
      }
    expect([...new Set(wrong)]).toEqual([]);
  }, 60_000);

  it("the same input gives the same key and the same pieces; another canvas, sheet or edit another key", () => {
    const lines = SONGS[0].lines;
    for (const style of POSTER_STYLES) {
      const look = posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines[2]!;
      const canvas = { width: 1920, height: 1080, safe: EVEN };
      const a = composePosterLine(inputOf(style, lines, 2, look, canvas));
      const b = composePosterLine(inputOf(style, lines, 2, structuredClone(look), canvas));
      expect(b).toEqual(a);
      const base = posterKey(inputOf(style, lines, 2, look, canvas));
      for (const other of [
        inputOf(style, lines, 3, look, canvas),
        inputOf(style, lines, 2, { ...look, seed: look.seed + 1 }, canvas),
        inputOf(style, lines, 2, look, { ...canvas, safe: SAFES[2] }),
        inputOf(style, lines, 2, look, { ...canvas, width: 1280 }),
        inputOf(style, lines, 2, look, canvas, { dx: 0.1 }),
        inputOf(style, lines, 2, look, canvas, { scale: 1.1 }),
        inputOf(style, lines, 2, look, canvas, { rotate: 3 }),
      ])
        expect(posterKey(other)).not.toBe(base);
    }
  });

  it("whatever changes the pieces changes the key: every field of the sheet, the edit, the faces, the wall and the words", () => {
    const words = (text: string, at: number): LyricLine["words"] => [...text].map((c, k) => ({ text: c, start: at + k * 0.2, end: at + k * 0.2 + 0.2 }));
    const line = (over: Partial<LyricLine> = {}): LyricLine[] => [{ id: "a", text: "我把昨天的雨留在你的窗邊", start: 10, end: 14, ...over }];
    const canvas = { width: 1920, height: 1080, safe: EVEN };
    // (the sheet a composition was made for rides along; only what is drawn counts)
    const drawn = (inp: PosterInput) => {
      const c = composePosterLine(inp);
      return JSON.stringify({ ...c, poster: { ...c.poster!, look: null } });
    };
    const stale: string[] = [];
    let changed = 0;
    for (const style of POSTER_STYLES)
      for (const layout of ["fill", "ragged", "hero", "strip", "labels", "boards", "lamps", "columns", "giant"] as const) {
        const look: PosterLook = { ...posterTable(PLAN, line(), DEMO_DURATION, posterOf(style)).lines[0]!, layout, side: -1, beat: 0.5 };
        const base = inputOf(style, line(), 0, look, canvas);
        const [key, was] = [posterKey(base), drawn(base)];
        const looks: Partial<PosterLook>[] = [{ side: 0 }, { side: 1 }, { tall: 0.5 }, { block: !look.block }, { beat: 0 }, { seed: look.seed + 1 }, { pair: INK_SETS.sky.loud, state: "loud" }, { turn: 77 }, { shape: 3 }, { field: !look.field }, { style: style === "print" ? "wave" : "print" }];
        const hints: Partial<ResolvedHint>[] = [{ emphasis: ["昨天"] }, { motionWord: "雨" }, { scale: 1.2 }, { dx: 0.1 }, { dy: 0.1 }, { rotate: 4 }, { energy: 1 }, { seed: 9 }, { orientation: "v" }];
        const others: [string, PosterInput][] = [
          ...looks.map((o): [string, PosterInput] => [`look ${Object.keys(o)}`, inputOf(style, line(), 0, { ...look, ...o }, canvas)]),
          ...hints.map((o): [string, PosterInput] => [`hint ${Object.keys(o)}`, inputOf(style, line(), 0, look, canvas, o)]),
          ["text", inputOf(style, line({ text: "我把昨天的雨留在你的門邊" }), 0, look, canvas)],
          ["translation", inputOf(style, line({ translation: "I left the rain at your window" }), 0, look, canvas)],
          ["emphasis", inputOf(style, line(), 0, look, canvas, { emphasis: ["昨天"] }, ["昨天"])],
          ["timed words", inputOf(style, line({ words: words("我把昨天的雨留在你的窗邊", 10) }), 0, look, canvas)],
          ["width", inputOf(style, line(), 0, look, { ...canvas, width: 1440 })],
          ["height", inputOf(style, line(), 0, look, { ...canvas, height: 1200 })],
          ["safe", inputOf(style, line(), 0, look, { ...canvas, safe: SAFES[2] })],
          ["faces", { ...base, system: { ...base.system, fonts: { cjk: "chiron-hei-hk", latin: "anton" } } as ResolvedTypeSystem }],
          ["weight", { ...base, system: { ...base.system, weight: 400 } }],
        ];
        for (const [what, inp] of others) {
          if (drawn(inp) === was) continue;
          changed++;
          if (posterKey(inp) === key) stale.push(`${style}/${layout}: ${what}`);
        }
      }
    expect(stale).toEqual([]);
    expect(changed).toBeGreaterThan(300);
  }, 60_000);

  it("words that stand on a side keep to it, and leave the other half to the picture", () => {
    const over: string[] = [];
    let n = 0;
    for (const m of ALL) {
      if (!m.look.side) continue;
      n++;
      const { free } = posterRoom(m.look.side, m.frame.W / m.frame.H, splitOf(m.canvas.safe!));
      // (uv runs up, the canvas down)
      const box = { x0: free[0] * m.frame.W, x1: free[2] * m.frame.W, y0: (1 - free[3]) * m.frame.H, y1: (1 - free[1]) * m.frame.H };
      for (const p of m.comp.pieces) {
        if (!p.readable || p.role !== "main" || m.look.layout === "giant") continue;
        for (const g of p.glyphs) {
          const b = glyphBox(seen(g, p));
          const w = Math.min(b.x + b.w, box.x1) - Math.max(b.x, box.x0);
          const h = Math.min(b.y + b.h, box.y1) - Math.max(b.y, box.y0);
          if (w > b.w * 0.25 && h > b.h * 0.25) over.push(m.at);
        }
      }
    }
    expect(n).toBeGreaterThan(500);
    expect([...new Set(over)].slice(0, 5)).toEqual([]);
  });

  it("the words read on what is under them, whichever paper, board or band that is: 4.5 : 1", () => {
    for (const m of [...ALL.filter((x) => x.canvas.safe === EVEN), ...sheets(SONGS.slice(0, 3), [EVEN], ["print", "billboard", "collage", "labels", "showtime"], ["blush", "show", "cobalt", "violet"])]) {
      const c = m.comp.poster!.colors;
      const colorOf = { ink: c.ink, accent: c.accent, spot: c.spot };
      m.comp.pieces.forEach((p, i) => {
        if (p.role !== "main") return;
        for (const g of p.glyphs) {
          // the last rectangle painted before it that holds its middle
          const under = m.comp.pieces.slice(0, i).filter((q) => q.rect && Math.abs(g.x - q.rect.x - q.rect.w / 2) <= q.rect.w / 2 && Math.abs(g.y - q.rect.y - q.rect.h / 2) <= q.rect.h / 2 && Math.min(q.rect.w, q.rect.h) > g.h * 0.3).pop();
          const paper = !under || under.knockout ? c.ground : colorOf[under.plate];
          expect(contrast(p.knockout ? c.ground : colorOf[g.plate], paper), m.at).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  });
});

/** How much of a letter's height a later label lies over. */
function covered(m: Made): number {
  const list = m.comp.pieces;
  let most = 0;
  list.forEach((p, i) => {
    if (p.role !== "main") return;
    for (const q of list.slice(i + 1)) {
      if (!q.rect || q.tilt == null) continue;
      const r = { x: q.rect.x + q.rect.w / 2, y: q.rect.y + q.rect.h / 2, w: q.rect.w, h: q.rect.h, rotate: q.tilt };
      for (const g of p.glyphs) most = Math.max(most, depth(seen(g, p), r) / g.h);
    }
  });
  return most;
}

function sheetOf(style: PosterStyle, over: Partial<PosterLook> = {}): PosterLook {
  return { ...posterTable(PLAN, SONGS[0].lines, DEMO_DURATION, posterOf(style)).lines[0]!, ...over };
}

describe("composePosterLine: accent, translation, mixed scripts", () => {
  it("an accent block covers the Han characters it marks", () => {
    const marked = sheets(SONGS, [EVEN], ["print", "billboard", "collage"], ["blush"]).filter((m) => m.comp.pieces.some((p) => p.rect && p.plate === "accent"));
    expect(marked.length).toBeGreaterThan(10);
    for (const m of marked) expect(misfit(m, "cjk"), m.at).toBeLessThanOrEqual(0.005);
  });
  it("and a Latin word's capitals, which stand higher", () => {
    const marked = sheets(SONGS, [EVEN], ["print", "billboard", "collage"], ["blush"]);
    const w = worst(marked, (m) => misfit(m, "latin"));
    expect(w.score, w.at).toBeLessThanOrEqual(0.005);
  });

  const second = () => sheets([{ lines: createDemoLines() }], [EVEN]).filter((m) => m.lt.translation);
  it("the second language is there, small, and not on the words", () => {
    const list = second();
    expect(list.length).toBeGreaterThan(50);
    for (const m of list) {
      const t = m.comp.pieces.filter((p) => p.role === "translation");
      expect(t, m.at).toHaveLength(1);
      expect(t[0].glyphs.map((g) => g.ch).join(" ").replace(/\s+/g, ""), m.at).toBe(m.lt.translation!.replace(/\s+/g, ""));
      for (const g of t[0].glyphs) {
        expect(g.size / m.frame.short, m.at).toBeGreaterThanOrEqual(0.025);
        for (const l of letters(m.comp)) expect(depth(l, g), m.at).toBeLessThanOrEqual(1);
        // …nor in the towering character, nor on a leaning label
        for (const p of m.comp.pieces) if (p.role === "giant") for (const big of p.glyphs) expect(depth({ ...big, w: big.w * 0.94 }, g), m.at).toBeLessThanOrEqual(1);
        for (const p of m.comp.pieces) if (p.rect && p.tilt) expect(depth({ x: p.rect.x + p.rect.w / 2, y: p.rect.y + p.rect.h / 2, w: p.rect.w, h: p.rect.h, rotate: p.tilt }, g), m.at).toBeLessThanOrEqual(1);
      }
    }
  });
  it("it stays inside the safe area under words that start at its left edge", () => {
    const w = worst(
      second().filter((m) => m.look.side !== 1),
      (m) => outside(m, (p) => p.role === "translation"),
    );
    expect(w.score, w.at).toBeLessThanOrEqual(0.0005);
  });
  it("… and under words on the right half, however long it is", () => {
    const w = worst(second(), (m) => outside(m, (p) => p.role === "translation"));
    expect(w.score, w.at).toBeLessThanOrEqual(0.0005);
  });

  it("a long second language is broken into rows instead of being left out, also on a tall wall", () => {
    const lines: LyricLine[] = [{ id: "a", text: "你留下的傘 在門邊慢慢風乾", translation: "The umbrella that you left behind is drying slowly by the door, one drop and then another", start: 10, end: 16 }];
    for (const style of POSTER_STYLES)
      for (const size of SIZES)
        for (const area of SAFES)
          for (const m of split(make(style, lines, 0, posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines[0]!, size, area))) {
            const t = m.comp.pieces.find((p) => p.role === "translation")!;
            expect(t, m.at).toBeDefined();
            expect(t.glyphs.map((g) => g.ch).join(" "), m.at).toBe(lines[0].translation);
            expect(outside(m), m.at).toBeLessThanOrEqual(m.look.layout === "labels" ? 0.015 : 0.0005);
          }
  });

  it("… and where wide margins leave the words small", () => {
    const lines = timed(["安靜一下 聽見了嗎", "你留下的傘 在門邊慢慢風乾", "走"]).map((l) => ({ ...l, translation: "Let me lie down where the water is slow, and never let me leave again" }));
    for (const style of POSTER_STYLES)
      for (const vary of [0, 1])
        posterTable(PLAN, lines, DEMO_DURATION, posterOf(style, vary)).lines.forEach((look, i) => {
          for (const size of [SIZES[0], SIZES[1]])
            for (const area of [safe(0.25, 0.25, 0.25, 0.25), WIDEST])
              for (const m of split(make(style, lines, i, look!, size, area))) {
                const t = m.comp.pieces.filter((p) => p.role === "translation");
                expect(t, m.at).toHaveLength(1);
                expect(t[0].glyphs.map((g) => g.ch).join(" "), m.at).toBe(lines[i].translation);
              }
        });
  });

  it("a Latin word in the second language is never cut", () => {
    const lines: LyricLine[] = ["讓我躺在水流緩慢的地方 sunshine 永遠不要讓我離開", "今晚抱緊我 Midnight City 直到天亮（oh baby）再說"].map((translation, i) => ({ id: `l${i}`, text: "Lay me down, hold on to me", translation, start: 10 + i * 6, end: 15 + i * 6 }));
    for (const style of POSTER_STYLES)
      posterTable(PLAN, lines, DEMO_DURATION, posterOf(style)).lines.forEach((look, i) => {
        for (const size of SIZES)
          for (const m of split(make(style, lines, i, look!, size, EVEN))) {
            const rows = m.comp.pieces.filter((p) => p.role === "translation").flatMap((p) => p.glyphs.map((g) => g.ch));
            expect(rows.length, m.at).toBeGreaterThan(0);
            expect(rows.join("").replace(/ /g, ""), m.at).toBe(lines[i].translation!.replace(/ /g, ""));
            for (const w of lines[i].translation!.match(/[A-Za-z]+/g)!) expect(rows.some((r) => r.includes(w)), `${m.at} ${w}: ${rows.join(" / ")}`).toBe(true);
            expect(rows.filter((r) => /^[）)]|[（(]$/.test(r)), m.at).toEqual([]);
          }
      });
  });

  it("a Latin word in an upright line lies along its column (「在 California 的海邊等你回來」)", () => {
    const m = make("concrete", timed(["在 California 的海邊等你回來"]), 0, sheetOf("concrete", { layout: "columns", side: 0 }), SIZES[0], EVEN);
    expect(m.comp.orientation).toBe("v");
    const gs = letters(m.comp).map((g) => (g.font === "latin" ? { ...g, w: Math.max(g.w, approxMeasure(g.ch, "latin", 900) * g.size * (g.sx ?? 1)) } : g));
    for (let a = 0; a < gs.length; a++) for (let b = a + 1; b < gs.length; b++) expect(depth(gs[a], gs[b])).toBeLessThanOrEqual(1);
  });
  it("a mostly Latin line on 水泥直排 is set in rows as it is written", () => {
    const m = make("concrete", timed(["Midnight avenida, llévame contigo"]), 0, sheetOf("concrete", { layout: "columns" }), SIZES[0], EVEN);
    expect(m.comp.orientation).toBe("h");
    expect(letters(m.comp).map((g) => g.ch)).toEqual(["Midnight", "avenida", "llévame", "contigo"]);
  });

  it("odd lines do not break it: one character, only shouts, digits, a very long word", () => {
    for (const text of ["走", "OK", "1999 年的夏天", "É tarde", "Supercalifragilisticexpialidocious", "！？", "ありがとう さようなら", "一二三四五 ❤️", "3:45 的 R&B", "啦啦啦啦啦啦啦啦"]) {
      const lines = timed([text]);
      for (const style of POSTER_STYLES)
        for (const layout of ["fill", "ragged", "hero", "strip", "labels", "boards", "lamps", "columns", "giant"] as const)
          for (const size of SIZES) {
            const lt = prepareLineText(lines, 0, [], DEMO_DURATION);
            if (!lt) continue; // (nothing sung in it)
            const m = make(style, lines, 0, sheetOf(style, { layout, side: 1 }), size, EVEN);
            for (const g of m.comp.pieces.flatMap((p) => p.glyphs)) expect(Number.isFinite(g.x + g.y + g.w + g.h + g.size) && g.size > 0, m.at).toBe(true);
            expect(letters(m.comp).length, m.at).toBeGreaterThan(0);
          }
    }
  });
});

/** How far letters marked by an accent block stick out of it, up or down (fraction of their height). */
function misfit(m: Made, font: "cjk" | "latin"): number {
  let most = -Infinity;
  m.comp.pieces.forEach((p, i) => {
    if (!p.rect || p.plate !== "accent" || p.tilt != null) return;
    const text = m.comp.pieces[i + 1];
    for (const g0 of text.glyphs) {
      const g = seen(g0, text);
      if (g.font !== font || !m.lt.emph[g.unit]) continue;
      most = Math.max(most, (p.rect.y - (g.y - g.h / 2)) / g.h, (g.y + g.h / 2 - p.rect.y - p.rect.h) / g.h);
    }
  });
  return most;
}

describe("composePosterLine: the 排版 editor", () => {
  const lines = timed(["把名字寫進風裡"]);
  const middle = (c: Composition) => ({ x: c.readBounds.x + c.readBounds.w / 2, y: c.readBounds.y + c.readBounds.h / 2 });

  it("a nudge, a size and a turn move the words, the papers behind them and the rows' edges", () => {
    for (const style of POSTER_STYLES) {
      const look = sheetOf(style, style === "billboard" ? { layout: "fill", block: true, tall: 1, field: false } : {});
      const at = (over: Partial<ResolvedHint> = {}) => make(style, lines, 0, look, SIZES[0], EVEN, over).comp;
      const plain = at();
      const nudged = at({ dx: -0.02, dy: 0.01 });
      expect(middle(nudged).x - middle(plain).x, style).toBeCloseTo(-38.4, 3);
      expect(middle(nudged).y - middle(plain).y, style).toBeCloseTo(10.8, 3);
      const smaller = at({ scale: 0.8 });
      expect(smaller.minReadable / plain.minReadable, style).toBeCloseTo(0.8, 5);
      expect(middle(smaller).x, style).toBeCloseTo(middle(plain).x, 3);
      const turnedBy = at({ rotate: 10 });
      const before = letters(plain);
      letters(turnedBy).forEach((g, i) => expect(g.rotate - before[i].rotate, style).toBeCloseTo((10 * Math.PI) / 180, 6));
      plain.pieces.forEach((p, i) => {
        if (!p.rect) return;
        // (a band from edge to edge of the wall keeps its ends)
        const across = p.rect.x <= 0 && p.rect.w >= 1920;
        const q = nudged.pieces[i].rect!;
        if (across) expect([q.x, q.w]).toEqual([0, 1920]);
        else {
          expect(q.x - p.rect.x).toBeCloseTo(-38.4, 3);
          expect(q.y - p.rect.y).toBeCloseTo(10.8, 3);
          expect(smaller.pieces[i].rect!.w / p.rect.w).toBeCloseTo(0.8, 5);
        }
        expect((turnedBy.pieces[i].tilt ?? 0) - (p.tilt ?? 0)).toBeCloseTo((10 * Math.PI) / 180, 6);
      });
      if (plain.poster!.rows) {
        nudged.poster!.rows!.edges.forEach((e, i) => expect(e - plain.poster!.rows!.edges[i]).toBeCloseTo(10.8, 3));
        // (a turned block has no level edges to move)
        expect(turnedBy.poster!.rows).toBeNull();
      }
    }
  });

  it("whatever is asked for, the words stay on the wall", () => {
    const asked: Partial<ResolvedHint>[] = [{ scale: 2 }, { scale: 1.3, dx: 0.2 }, { dx: 0.5 }, { dx: -0.5, dy: 0.5 }, { dy: -0.5 }, { rotate: 30 }, { rotate: -30, scale: 2, dx: 0.5, dy: 0.5 }];
    for (const style of POSTER_STYLES)
      for (const size of SIZES)
        for (const text of ["走", "把名字寫進風裡", "我們把昨天的雨留在你的窗邊 就算世界再大再遠", "Hold me closer tonight"])
          for (const over of asked)
            for (const m of split(make(style, timed([text]), 0, posterTable(PLAN, timed([text]), DEMO_DURATION, posterOf(style)).lines[0]!, size, EVEN, over))) {
              const b = m.comp.readBounds;
              expect([b.x >= -1, b.y >= -1, b.x + b.w <= size[0] + 1, b.y + b.h <= size[1] + 1], `${m.at} ${JSON.stringify(over)}`).toEqual([true, true, true, true]);
            }
  });
});

describe("the layouts", () => {
  const on = (style: PosterStyle, layout: PosterLook["layout"], text: string, over: Partial<PosterLook> = {}, size: readonly [number, number] = SIZES[0], emphasis: string[] = []) =>
    make(style, timed([text]), 0, sheetOf(style, { layout, side: 0, tall: 1, field: false, block: false, ...over }), size, EVEN, {}, emphasis);

  it("hero: one phrase is far larger than the rest, the rest is one small size, all start at one edge", () => {
    for (const text of ["把你的名字放回心裡來", "拆掉這面牆", "Hold me closer tonight"]) {
      const m = on("print", "hero", text);
      const sizes = [...new Set(letters(m.comp).map((g) => Math.round(g.h)))].sort((a, b) => b - a);
      expect(sizes.length, text).toBeGreaterThanOrEqual(2);
      expect(sizes[0] / 1080, text).toBeGreaterThanOrEqual(0.3);
      expect(sizes[1] / 1080, text).toBeLessThanOrEqual(0.16);
      const starts = m.comp.pieces.filter((p) => p.role === "main").map((p) => Math.min(...p.glyphs.map((g) => g.x - g.w / 2)));
      for (const x of starts) expect(x).toBeCloseTo(96, 0);
    }
    // what the operator emphasized is the phrase
    const m = on("print", "hero", "把你的名字放回心裡來", {}, SIZES[0], ["名字"]);
    const big = Math.max(...letters(m.comp).map((g) => g.h));
    expect(letters(m.comp).filter((g) => g.h > big * 0.99).map((g) => g.ch).join("")).toContain("名字");
  });
  it("hero: a phrase sung again and again is as large every time", () => {
    for (const text of ["我不要 我不要", "Hey Hey Hey", "拆掉它 拆掉它 拆掉它"]) {
      const h = letters(on("print", "hero", text).comp).map((g) => g.h);
      expect(Math.max(...h) / Math.min(...h), text).toBeLessThan(1.25);
    }
  });

  it("bands: they tile the wall, one is turned over, and every row stands in the middle of its own", () => {
    for (const size of SIZES)
      for (const text of ["我不要 我不要", "把名字寫進風裡", "Hold me closer tonight"]) {
        const m = on("billboard", "fill", text, { block: true }, size);
        const { edges } = m.comp.poster!.rows!;
        if (edges.length === 2) continue; // (one row has no bands)
        expect([edges[0], edges.at(-1)], m.at).toEqual([0, size[1]]);
        const band = m.comp.pieces.filter((p) => p.rect);
        expect(band, m.at).toHaveLength(1);
        expect([band[0].rect!.x, band[0].rect!.w]).toEqual([0, size[0]]);
        const rows = m.comp.pieces.filter((p) => p.role === "main");
        rows.forEach((p, i) => {
          const g = seen(p.glyphs[0], p);
          const [above, below] = [g.y - g.h / 2 - edges[i], edges[i + 1] - g.y - g.h / 2];
          // (the first and the last keep to the safe area)
          expect(Math.min(above, below), m.at).toBeGreaterThan(size[1] * 0.012);
          if (i > 0 && i < rows.length - 1) expect(above, m.at).toBeCloseTo(below, 0);
        });
        expect(rows.filter((p) => p.knockout), m.at).toHaveLength(1);
      }
  });

  it("street signs: the boards fill the wall without a gap, neighbours differ, and each holds its own phrase", () => {
    for (const size of SIZES)
      for (const seed of [1, 2, 3, 4, 5])
        for (const text of ["把你的名字 一字一字放回心裡來", "拆掉這面牆", "Midnight avenida, llévame contigo", "走"]) {
          const m = on("showtime", "boards", text, { seed }, size);
          const thin = (r: { w: number; h: number }) => Math.min(r.w, r.h) < size[1] * 0.02;
          // (what has a lean, if only of nothing, is the arrow on a board without words)
          const flat = m.comp.pieces.filter((p) => p.rect && p.tilt == null);
          const boards = flat.filter((p) => !thin(p.rect!));
          // (a board in the ground's own colour is not painted: its inner line says where it is)
          const lines = flat.filter((p) => thin(p.rect!));
          expect(lines.length % 4, m.at).toBe(0);
          expect(lines.length / 4, m.at).toBeGreaterThanOrEqual(Math.max(1, boards.length));
          const c = m.comp.poster!.colors;
          const sampled = (x: number, y: number) => boards.filter((p) => x >= p.rect!.x && x < p.rect!.x + p.rect!.w && y >= p.rect!.y && y < p.rect!.y + p.rect!.h).map((p) => c[p.plate])[0] ?? c.ground;
          for (const p of boards) {
            const r = p.rect!;
            // just over its edges the wall has another colour
            for (const [x, y] of [[r.x + r.w / 2, r.y - 3], [r.x + r.w / 2, r.y + r.h + 3], [r.x - 3, r.y + r.h / 2], [r.x + r.w + 3, r.y + r.h / 2]] as const) if (x > 0 && y > 0 && x < size[0] && y < size[1]) expect(sampled(x, y), m.at).not.toBe(c[p.plate]);
          }
          for (const p of m.comp.pieces.filter((q) => q.role === "main"))
            for (const g of p.glyphs) for (const l of lines) expect(depth(seen(g, p), { x: l.rect!.x + l.rect!.w / 2, y: l.rect!.y + l.rect!.h / 2, w: l.rect!.w, h: l.rect!.h, rotate: 0 }), m.at).toBeLessThanOrEqual(0);
        }
  });

  it("street signs: all of them hang there from the cut, blank until their phrase is sung; one that never gets any points along the street", () => {
    let spare = 0;
    for (const size of SIZES)
      for (const tall of [0.8, 1])
        for (const seed of [1, 2, 3, 4, 5, 6])
          for (const [text, translation] of [["把你的名字 一字一字放回心裡來", undefined], ["拆掉這面牆", undefined], ["Midnight avenida, llévame contigo", undefined], ["把你的名字 一字一字放回心裡來", "I put your name back"]] as const) {
            const m = make("showtime", timed([text]).map((l) => ({ ...l, translation })), 0, sheetOf("showtime", { layout: "boards", seed, tall }), size, EVEN);
            const c = m.comp;
            for (const p of c.pieces) if (p.rect) expect(p.group, m.at).toBeUndefined();
            const words = c.pieces.filter((p) => p.role === "main");
            expect(words.map((p) => p.group), m.at).toEqual(words.map((_, i) => i));
            const boards = c.pieces.filter((p) => p.rect && p.tilt == null && Math.min(p.rect.w, p.rect.h) < size[1] * 0.02).length / 4;
            const arrow = c.pieces.filter((p) => p.tilt != null);
            // (a board that carries the second language has something to say)
            expect(arrow.length, m.at).toBe(boards > words.length && !translation ? 3 : 0);
            if (!arrow.length) continue;
            spare++;
            const [shaft, ...strokes] = arrow.map((p) => p.rect!);
            // along the board, inside the wall, in another colour than the board, clear of every word
            expect(shaft.w, m.at).toBeGreaterThan(size[0] * 0.5);
            for (const r of [shaft, ...strokes]) {
              expect(r.x, m.at).toBeGreaterThan(0);
              expect(r.x + r.w, m.at).toBeLessThan(size[0]);
              expect(r.y + r.h, m.at).toBeLessThan(size[1]);
              for (const g of letters(c)) expect(depth(g, { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h, rotate: 0 }), m.at).toBeLessThan(0);
            }
            const mid = [shaft.x + shaft.w / 2, shaft.y + shaft.h / 2] as const;
            const [on, by] = [lightAt(c, 0, ...mid), lightAt(c, 0, mid[0], mid[1] - shaft.h)];
            expect((Math.max(on, by) + 0.05) / (Math.min(on, by) + 0.05), m.at).toBeGreaterThanOrEqual(3);
            // both strokes end in the tip, one above and one below the shaft
            const tips = strokes.map((r) => [r.x + r.w / 2, r.y + r.h / 2 - mid[1]]);
            expect(tips[0][0], m.at).toBeCloseTo(tips[1][0], 4);
            expect(tips[0][1], m.at).toBeCloseTo(-tips[1][1], 4);
          }
    expect(spare).toBeGreaterThan(30);
  });

  it("street signs: the line inside a board never runs through the second language, also on a wall that is used to its edges", () => {
    const long = "Let me lie down where the water is slow, and never let me leave again, until the morning finds us both";
    const lines = timed(["把你的名字 一字一字放回心裡來", "Midnight avenida, llévame contigo", "拆掉這面牆"]).map((l, i) => ({ ...l, translation: i ? long : "Let me lie down where the water is slow" }));
    const table = posterTable(PLAN, lines, DEMO_DURATION, posterOf("showtime"));
    let met = 0;
    for (const size of SIZES)
      for (const area of [safe(0, 0, 0, 0), safe(0.01, 0.01, 0.01, 0.01), safe(0.03, 0.03, 0.03, 0.03), safe(0, 0, 0.02, 0), EVEN])
        for (const tall of [0.7, 1])
          for (const seed of [1, 2, 3])
            lines.forEach((_, i) => {
              const m = make("showtime", lines, i, { ...table.lines[i]!, layout: "boards", side: 0, tall, seed }, size, area);
              const drawn = m.comp.pieces.filter((p) => p.rect && Math.min(p.rect.w, p.rect.h) < size[1] * 0.02).map((p) => p.rect!);
              for (const g of m.comp.pieces.filter((p) => p.role === "translation").flatMap((p) => p.glyphs)) {
                met++;
                for (const r of drawn) expect(depth({ ...g, h: g.size }, { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h, rotate: 0 }), m.at).toBeLessThanOrEqual(0);
              }
            });
    expect(met).toBeGreaterThan(100);
  });

  it("street signs: every phrase stays large enough to read, also with a second language and a wall partly behind the set", () => {
    const texts = ["Oh, lay me down where the water's slow", "Midnight avenida, llévame contigo", "如果思念是一場雨 我願淋成一片海", "拆掉這面牆 拆掉這面牆 不要再回頭"];
    for (const translation of [undefined, "讓我躺在水流緩慢的地方，永遠不要讓我離開"])
      for (const area of [EVEN, safe(0.15, 0.05, 0.15, 0.05), safe(0.05, 0.05, 0.2, 0.05), safe(0.25, 0.05, 0.25, 0.05), WIDEST])
        for (const size of SIZES)
          for (const seed of [1, 2, 3]) {
            const lines = timed(texts).map((l) => ({ ...l, translation }));
            const table = posterTable(PLAN, lines, DEMO_DURATION, posterOf("showtime"));
            lines.forEach((_, i) => {
              for (const tall of [0.7, 1]) {
                const m = make("showtime", lines, i, { ...table.lines[i]!, layout: "boards", side: 0, tall, seed }, size, area);
                const least = Math.min(...mains(m.comp).flatMap((p) => p.glyphs.map((g) => g.h)));
                const second = m.comp.pieces.find((p) => p.role === "translation")?.glyphs[0].h ?? 0;
                // (of what is left between the margins)
                expect(least, m.at).toBeGreaterThan(Math.min(m.frame.safe.w, m.frame.safe.h) * 0.05);
                expect(least, m.at).toBeGreaterThan(second * 0.98);
              }
            });
          }
  });

  it("the lamp board: letters stand on its grid, whole lamps high, a character at least 15 of them", () => {
    for (const size of SIZES) {
      const pitch = boardPitch(size[0], size[1]);
      for (const text of ["把燈調暗", "拆掉這面牆", "Midnight avenida", "你靠著車窗 數著經過的霓虹"]) {
        const whole = on("matrix", "lamps", text, { tall: 1 }, size);
        for (const m of split(whole)) {
          // (a word too long for its lamps is printed on the board instead)
          if (size[0] < size[1] && m.comp.poster!.dots === 0) continue;
          expect(m.comp.poster!.dots, m.at).toBe(pitch);
          for (const g of letters(m.comp)) {
            const [top, tall] = [(g.y - g.h / 2) / pitch, g.h / pitch];
            expect(Math.abs(top - Math.round(top)), m.at).toBeLessThan(0.02);
            expect(Math.abs(tall - Math.round(tall)), m.at).toBeLessThan(0.02);
            if (g.font === "cjk") {
              expect(tall, m.at).toBeGreaterThanOrEqual(15);
              const left = (g.x - g.w / 2) / pitch;
              expect(Math.abs(left - Math.round(left)), m.at).toBeLessThan(0.02);
            }
          }
        }
      }
    }
  });

  it("一字頂天: the character the operator emphasized, else one that is a picture, never a function word; without one the words take the wall", () => {
    const tower = (text: string, emphasis: string[] = []) => on("monolith", "giant", text, { side: -1 }, SIZES[0], emphasis).comp.pieces.find((p) => p.role === "giant")?.glyphs[0].ch ?? null;
    expect(tower("我愛這片海")).toBe("海");
    expect(tower("我愛這片海", ["愛"])).toBe("愛");
    expect(tower("把你的夢塞進抽屜鎖上")).toBe("鎖");
    expect(tower("把你的夢塞進抽屜鎖上", ["你的夢"])).toBe("夢");
    for (const text of ["我不要 我不要", "Hold me closer tonight"]) {
      expect(tower(text), text).toBeNull();
      const m = on("monolith", "giant", text, { side: -1 });
      expect(m.comp.readBounds.w / 1920, text).toBeGreaterThan(0.7);
    }
    // on a tall wall it is as wide as the wall, and the line keeps clear of it
    const tall = on("monolith", "giant", "拆掉這面牆", { side: -1 }, SIZES[1]);
    const big = tall.comp.pieces.find((p) => p.role === "giant")!.glyphs[0];
    expect(big.ch).toBe("牆");
    expect(big.w).toBeGreaterThan(1080);
    for (const g of letters(tall.comp)) expect(g.y + g.h / 2).toBeLessThanOrEqual(big.y - big.h * 0.47);
  });

  it("a quiet sheet's words hang from the top and end above the band's heads", () => {
    const quiet = ALL.filter((m) => m.look.field && m.canvas.safe === EVEN);
    expect(quiet.length).toBeGreaterThan(100);
    for (const m of quiet) {
      const floor = m.frame.H * (m.frame.aspect < 0.8 ? 0.52 : 0.66);
      const boxes = letters(m.comp).map(glyphBox);
      expect(Math.max(...boxes.map((b) => b.y + b.h)), m.at).toBeLessThanOrEqual(floor + 1);
      expect(Math.min(...boxes.map((b) => b.y)), m.at).toBeLessThan(m.frame.H * 0.2);
    }
  });
});

describe("a long line of a chorus is two sheets", () => {
  const LONG = "如果思念是一場雨 我願淋成一片海";
  const loud = (style: PosterStyle, layout: PosterLook["layout"], text = LONG, end = 10, over: Partial<PosterLook> = {}) => {
    const lines: LyricLine[] = [{ id: "a", text, start: 4, end }];
    return make(style, lines, 0, sheetOf(style, { layout, side: 0, tall: 1, field: false, ...over }), SIZES[0], EVEN);
  };

  it("cut where the singer reaches the second phrase, each long enough to be read", () => {
    for (const [style, layout] of [["print", "fill"], ["billboard", "hero"], ["matrix", "lamps"], ["wave", "fill"]] as const) {
      const m = loud(style, layout);
      const then = m.comp.poster!.then!;
      expect(then, style).not.toBeNull();
      expect(letters(m.comp).map((g) => g.ch).join(""), style).toBe("如果思念是一場雨");
      expect(letters(then.comp).map((g) => g.ch).join(""), style).toBe("我願淋成一片海");
      expect(then.at).toBeGreaterThanOrEqual(1.25);
      // it comes up a moment before its first word is sung
      const first = Math.min(...letters(then.comp).map((g) => g.t0));
      expect(first - then.at).toBeGreaterThan(0);
      expect(first - then.at).toBeLessThan(0.5);
      expect(then.comp.key).not.toBe(m.comp.key);
      expect(then.comp.poster!.look.pair).toEqual(m.comp.poster!.look.pair);
    }
  });
  it("not when either would be up for less than that, when the line is short, quiet, or beside a picture", () => {
    expect(loud("print", "fill", LONG, 6).comp.poster!.then).toBeNull();
    expect(loud("print", "fill", "拆掉這面牆").comp.poster!.then).toBeNull();
    expect(loud("print", "ragged", LONG, 10, { tall: 0.8 }).comp.poster!.then).toBeNull();
    expect(loud("print", "fill", LONG, 10, { side: -1, tall: 0.95 }).comp.poster!.then).toBeNull();
  });
  it("partAt: the first sheet until the cut, then the second on its own clock", () => {
    const { comp } = loud("print", "fill");
    const { at, comp: second } = comp.poster!.then!;
    expect(partAt(comp, 0.5)).toEqual({ comp, since: 0.5, left: at - 0.5 });
    expect(partAt(comp, at - 1e-6).comp).toBe(comp);
    expect(partAt(comp, at)).toEqual({ comp: second, since: 0, left: Infinity });
    expect(partAt(comp, at + 2).since).toBeCloseTo(2, 9);
    const short = loud("print", "fill", "拆掉這面牆").comp;
    expect(partAt(short, 3)).toEqual({ comp: short, since: 3, left: Infinity });
  });
});

describe("itemsOf: a line as things to set", () => {
  const items = (text: string) => itemsOf(prepareLineText(timed([text]), 0, [], DEMO_DURATION)!, { cjk: "noto-sans-tc", latin: "anton" }, 900, (t, f, w) => (/^[\ufe0f\u200d]+$/.test(t) ? 0 : approxMeasure(t, f, w)));
  const said = (text: string) => items(text).map((it) => it.ch).join("|");

  it("signs that are sung, or that hold a number together, stay with their word", () => {
    expect(said("3:45 的 R&B")).toBe("3:45|的|R&B");
    expect(said("100% 的愛")).toBe("100%|的|愛");
    expect(said("$100, No.1, 24/7, 3.5")).toBe("$100|NO.1|24/7|3.5");
    expect(said("Rock & Roll hip-hop")).toBe("ROCK|&|ROLL|HIP-HOP");
  });
  it("commas, full stops, brackets and quotes go; the shouts stay", () => {
    expect(said("「你聽，」他說。")).toBe("你|聽|他|說");
    expect(said("快走！Wait, what?")).toBe("快|走|！|WAIT|WHAT|?");
  });
  it("an emoji, with or without its invisible companions, takes no room and breaks nothing", () => {
    for (const text of ["一二三四五 ❤️", "晴天 ☀️ 出發", "👨‍👩‍👧 回家"]) {
      const got = items(text);
      expect(got.every((it) => it.w > 0 && Number.isFinite(it.w)), text).toBe(true);
      expect(got.map((it) => it.ch).join(""), text).toBe(text.replace(/[^\p{Script=Han}]/gu, ""));
    }
  });
  it("a chant may be cut anywhere: the line the crowd sings is not the smallest on the wall", () => {
    for (const c of ["啦", "喔", "啊"]) {
      const chant = make("print", timed([c.repeat(12)]), 0, sheetOf("print", { layout: "fill", side: 0, tall: 1, field: false }), SIZES[0], EVEN);
      const plain = make("print", timed(["拆掉這面牆讓光走進來吧天亮"]), 0, sheetOf("print", { layout: "fill", side: 0, tall: 1, field: false }), SIZES[0], EVEN);
      const least = (m: Made) => Math.min(...wholeLine(m.comp).map((g) => g.h));
      expect(least(chant), c).toBeGreaterThan(least(plain) * 0.6);
    }
  });
  it("a character is as wide as the face draws it", () => {
    const w = (cjk: "noto-sans-tc" | "wdxl-lubrifont-tc") => rowW(itemsOf(prepareLineText(timed(["拆掉這面牆"]), 0, [], DEMO_DURATION)!, { cjk, latin: "anton" }, 900, approxMeasure));
    expect(w("wdxl-lubrifont-tc")).toBeLessThan(w("noto-sans-tc") * 0.9);
  });
});

describe("posterEdges: how the rows move", () => {
  const rows = (style: PosterStyle, beat: number, text = "我們把名字寫進風裡面"): Composition => make(style, timed([text]), 0, sheetOf(style, { layout: "fill", side: 0, tall: 1, field: false, block: false, beat }), SIZES[0], EVEN).comp;
  /** The grid of a song at `bpm`, whose beats may drift (`wobble`: of a beat). */
  const gridOf = (bpm: number, wobble = 0) => {
    const beat = 60 / bpm;
    const start = (k: number) => beat * (k + wobble * Math.sin(k * 1.7));
    return { start, at: (t: number): SheetClock["grid"] => {
      let index = Math.floor(t / beat) + 2;
      while (start(index) > t) index--;
      return { index, start };
    } };
  };
  /** A sheet of `span` seconds that starts `offset` beats into the song, seen 100 times a second. */
  function* played(comp: Composition, bpm: number, offset: number, span: number, wobble = 0) {
    const g = gridOf(bpm, wobble);
    const start = ((20 + offset) * 60) / bpm;
    for (let k = 0; k <= span * 100; k++) {
      const since = k / 100;
      yield { since, left: span - since, t: start + since, g, w: posterEdges(comp, { since, t: start + since, grid: g.at(start + since), left: span - since })! };
    }
  }

  it("the block never moves, no row ever turns over, and rows are uncovered once, from the left", () => {
    for (const [style, beat] of [["print", 1], ["billboard", 0.6], ["wave", 0], ["collage", 1]] as const) {
      const comp = rows(style, beat);
      const base = comp.poster!.rows!.edges;
      expect(base.length, style).toBeGreaterThan(2);
      let open = base.slice(1).map(() => 0);
      for (const { w } of played(comp, 128, 0.3, 9)) {
        expect(w.base).toEqual(base);
        expect(w.shown[0]).toBeCloseTo(base[0], 6);
        expect(w.shown.at(-1)!).toBeCloseTo(base.at(-1)!, 4);
        for (let i = 1; i < w.shown.length; i++) expect(w.shown[i]).toBeGreaterThan(w.shown[i - 1]);
        w.open.forEach((o, i) => {
          expect(o).toBeGreaterThanOrEqual(open[i]);
          expect(o).toBeLessThanOrEqual(1);
        });
        open = w.open;
      }
      expect(open.every((o) => o === 1)).toBe(true);
      expect(posterEdges(comp, { since: 0, t: 0 })!.open.every((o) => o === 0)).toBe(true);
    }
  });

  it("the letters keep their shape while the rows trade", () => {
    let traded = 0;
    for (const text of ["我們把名字寫進風裡面", "拆掉這面牆讓光進來", "我不要 我不要", "Hold me closer tonight"]) {
      const comp = rows("print", 1, text);
      const [lo, hi] = /[a-z]/.test(text) ? SHAPE.latin : SHAPE.cjk;
      const of = comp.pieces.filter((p) => p.role === "main").map((p) => p.glyphs.find((g) => g.ch !== "一")!.sx ?? 1);
      for (const { w } of played(comp, 120, 0.3, 9)) {
        const now = w.shown.slice(1).map((y, i) => of[i] / ((y - w.shown[i]) / (w.base[i + 1] - w.base[i])));
        if (w.shown.some((y, i) => Math.abs(y - w.base[i]) > 1)) traded++;
        // (a row's edges lie half a gap outside its letters: the shape may miss by the share of that gap)
        for (const k of now) {
          expect(k, text).toBeGreaterThanOrEqual(lo - 0.02);
          expect(k, text).toBeLessThanOrEqual(hi + 0.02);
        }
      }
    }
    expect(traded).toBeGreaterThan(0);
  });

  it("the rows take new shares at most once a second, never within a second of the sheet's coming or going, at any tempo", () => {
    const comp = rows("print", 1);
    let changes = 0;
    for (let bpm = 60; bpm <= 200; bpm += 5) {
      for (const offset of [0, 0.4, 1.7, 3.9]) {
        const at: number[] = [];
        let before: number[] | null = null;
        for (const { since, left, w } of played(comp, bpm, offset, 8.5)) {
          if (before && w.shown.some((y, i) => Math.abs(y - before![i]) > 0.01)) {
            const where = `${bpm} bpm, offset ${offset}, ${since.toFixed(2)} s`;
            expect(since, where).toBeGreaterThanOrEqual(1);
            expect(left, where).toBeGreaterThanOrEqual(1);
            at.push(since);
          }
          before = w.shown;
        }
        for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1], `${bpm} bpm, offset ${offset}`).toBeGreaterThanOrEqual(1);
        changes += at.length;
      }
    }
    // (they do move)
    expect(changes).toBeGreaterThan(100);
  });

  it("they do it on the first beat of a bar, also where the grid drifts", () => {
    const comp = rows("print", 1);
    let before: number[] | null = null;
    let n = 0;
    for (const { t, g, w } of played(comp, 96, 0.4, 30, 0.12)) {
      if (before && w.shown.some((y, i) => Math.abs(y - before![i]) > 0.01)) {
        n++;
        const { index } = g.at(t)!;
        expect(index % 4).toBe(0);
        expect(t - g.start(index)).toBeLessThan(0.011);
      }
      before = w.shown;
    }
    expect(n).toBeGreaterThan(5);
  });

  it("a row that takes its turn grows by a tenth to a quarter, the bar's own first beat moves it, and every row that can has its turn", () => {
    for (const [style, text] of [["print", "我們把名字寫進風裡面"], ["billboard", "拆掉這面牆讓光進來"], ["collage", "Hold me closer tonight"], ["concrete", "我們把名字寫進風裡面 等待有人把它點燃"]] as const) {
      const comp = rows(style, 1, text);
      const n = comp.poster!.rows!.edges.length - 1;
      expect(comp.poster!.move, style).toBe("beat");
      for (const one of [0, 1, 2, 3]) {
        const g = gridOf(110);
        const loud = new Set<number>();
        let before: number[] | null = null;
        for (let k = 0; k <= 2600; k++) {
          const since = k / 100;
          const t = 40 + since;
          const w = posterEdges(comp, { since, t, left: 26 - since, grid: { ...g.at(t)!, one: one + 72 } })!;
          const grown = w.shown.slice(1).map((y, i) => (y - w.shown[i]) / (w.base[i + 1] - w.base[i]));
          const most = Math.max(...grown);
          if (most > 1.001) {
            expect(most, `${style} ${since}`).toBeGreaterThanOrEqual(1.1);
            expect(most, `${style} ${since}`).toBeLessThanOrEqual(1.25 + 1e-6);
            loud.add(grown.indexOf(most));
          }
          if (before && w.shown.some((y, i) => Math.abs(y - before![i]) > 0.01)) expect(((g.at(t)!.index % 4) + 4) % 4, `${style} ${since}`).toBe(one);
          before = w.shown;
        }
        expect(loud.size, style).toBeGreaterThanOrEqual(1);
        expect(loud.size, style).toBeLessThanOrEqual(n);
      }
    }
  });

  it("a short line, a quiet sheet or one row alone: nothing moves", () => {
    const g = gridOf(120);
    const still = (comp: Composition, known = true, span = 8) => {
      for (let since = 0; since <= span; since += 0.05) {
        const w = posterEdges(comp, { since, t: since, grid: known ? g.at(since) : null, left: span - since })!;
        w.shown.forEach((y, i) => expect(y).toBeCloseTo(w.base[i], 4));
      }
    };
    still(rows("print", 1), true, 2);
    still(rows("print", 0));
    still(rows("print", 1, "走"));
    still(rows("print", 1, "走"), false);
    // sheets without rows have nothing to warp
    const label = make("labels", timed(["我們把名字寫進風裡面"]), 0, sheetOf("labels"), SIZES[0], EVEN).comp;
    expect(posterEdges(label, { since: 1, t: 1 })).toBeNull();
  });

  it("a song without a beat grid moves too, on a plain clock of its own", () => {
    const comp = rows("print", 1);
    const at = (since: number) => posterEdges(comp, { since, t: 40 + since, left: 20 })!.shown.join();
    const seenAt = Array.from({ length: 80 }, (_, k) => at(k / 10));
    expect(seenAt[5]).toBe(at(0));
    expect(new Set(seenAt).size).toBeGreaterThanOrEqual(3);
    // never twice within a second
    const cuts = seenAt.flatMap((v, k) => (k && v !== seenAt[k - 1] ? [k / 10] : []));
    cuts.forEach((c, k) => expect(k ? c - cuts[k - 1] : c).toBeGreaterThanOrEqual(1));
  });

  it("the wave runs along the inner edges only, never lets two rows touch, and keeps the letters of a row alike", () => {
    const comp = rows("wave", 0);
    for (const { w } of played(comp, 100, 0, 6)) {
      const n = w.base.length - 1;
      const high = w.base.slice(1).map((): number[] => []);
      for (let x = 0; x <= 1; x += 0.05) {
        expect(waveAt(w, 0, x)).toBe(0);
        expect(waveAt(w, n, x)).toBe(0);
        for (let i = 1; i <= n; i++) high[i - 1].push(w.shown[i] + waveAt(w, i, x) - w.shown[i - 1] - waveAt(w, i - 1, x));
      }
      for (const row of high) {
        expect(Math.min(...row)).toBeGreaterThan(0);
        expect(Math.max(...row) / Math.min(...row)).toBeLessThanOrEqual(1.9);
      }
    }
    expect(rows("print", 1).poster!.move).toBe("beat");
    expect(comp.poster!.move).toBe("wave");
  });

  it("the same moment gives the same edges (live and in the export)", () => {
    const comp = rows("collage", 0.8);
    const g = gridOf(130);
    const c = { since: 3.21, t: 33.21, grid: g.at(33.21), left: 4 };
    expect(posterEdges(comp, c)).toEqual(posterEdges(structuredClone(comp), { ...c, grid: { ...c.grid! } }));
  });
});

describe("with the voice: the parts of a sheet come up one after the other", () => {
  const LINE = "我們把名字寫進風裡面 等待有人把它點燃";
  const comp = (style: PosterStyle, look: Partial<PosterLook>, text = LINE, lines?: LyricLine[], over: Partial<ResolvedHint> = {}): Composition => make(style, lines ?? [{ id: "l0", text, start: 4, end: 10 }], 0, sheetOf(style, { side: 0, tall: 1, field: false, block: false, beat: 0, ...look }), SIZES[0], EVEN, over).comp;
  /** a plain grid at `bpm` from the song's start */
  const grid = (bpm: number, t: number): NonNullable<SheetClock["grid"]> => ({ index: Math.floor((t * bpm) / 60 + 1e-9), start: (i) => (i * 60) / bpm });
  /** the sheet came up at song time `t0`; `life`: how long it stays */
  const clock = (since: number, life = 6, t0 = 4, bpm = 120): SheetClock => ({ since, left: life - since, t: t0 + since, grid: grid(bpm, t0 + since), voice: true });
  const mark = (c: Composition, arrive: PosterMark["arrive"]): PosterMark => ({ ...c.poster!, arrive });
  const groups = (c: Composition) => new Set(c.pieces.map((p) => p.group).filter((g) => g != null));

  it("a sheet knows when each of its parts is sung: its rows, or its labels, boards, lamp rows and columns", () => {
    const cases: [PosterStyle, Partial<PosterLook>][] = [["print", { layout: "fill" }], ["print", { layout: "ragged", tall: 0.8 }], ["labels", { layout: "labels" }], ["showtime", { layout: "boards" }], ["matrix", { layout: "lamps" }], ["concrete", { layout: "columns" }], ["monolith", { layout: "giant", side: -1 }]];
    for (const [style, look] of cases) {
      const c = comp(style, look);
      const a = c.poster!.arrive!;
      const at = `${style} ${look.layout}`;
      expect(a, at).not.toBeNull();
      expect(a.sung.length, at).toBeGreaterThanOrEqual(2);
      expect(a.sung[0], at).toBe(0);
      for (let i = 1; i < a.sung.length; i++) expect(a.sung[i], at).toBeGreaterThan(a.sung[i - 1]);
      expect(a.timed, at).toBe(false);
      // rows are the type pass's to uncover; every other part is a group of pieces
      if (c.poster!.rows) expect(c.poster!.rows.edges.length - 1, at).toBe(a.sung.length);
      else expect([...groups(c)].sort(), at).toEqual(a.sung.map((_, i) => i));
    }
  });
  it("a label and its letters are one part, a board and the line round it, a row of lamps and its lit band", () => {
    const labels = comp("labels", { layout: "labels" });
    for (const p of labels.pieces.filter((q) => q.role !== "translation")) expect(p.group).not.toBeUndefined();
    const boards = comp("showtime", { layout: "boards", tall: 0.8 });
    // (the empty board at the foot of a quiet sheet is there from the first)
    const foot = boards.pieces.filter((p) => p.group == null);
    expect(foot.length).toBeGreaterThan(0);
    for (const p of foot) expect(p.glyphs).toHaveLength(0);
    for (const p of boards.pieces.filter((q) => q.glyphs.length)) expect(p.group).not.toBeUndefined();
    const lit = comp("matrix", { layout: "lamps", block: true }, "拆掉這面牆 讓光進來");
    for (const p of lit.pieces) expect(p.group).not.toBeUndefined();
  });
  it("what cannot come in parts comes at once: one row, six rows, a turned sheet, a quiet strip, the song's title card", () => {
    expect(comp("print", { layout: "fill" }, "拆掉").poster!.arrive).toBeNull();
    expect(comp("print", { layout: "fill" }, LINE, undefined, { rotate: 8 }).poster!.arrive).toBeNull();
    expect(comp("print", { layout: "strip", tall: 0.4 }).poster!.arrive).toBeNull();
    const card = [{ id: TITLE_CARD_LINE_ID, text: "把名字寫進風裡", translation: "示範樂團", start: 1, end: 7 }];
    const title = make("print", card, 0, sheetOf("print", { layout: "fill", side: 0, tall: 0.86, field: false, block: false, beat: 0 }), SIZES[0], EVEN).comp;
    expect(title.poster!.arrive).toBeNull();
    // (the type pass moves five rows at most)
    for (const m of sheets(SONGS, [EVEN], ["print", "concrete", "billboard"])) {
      const a = m.comp.poster!.arrive;
      if (a && m.comp.poster!.rows) expect(a.sung.length, m.at).toBeLessThanOrEqual(5);
    }
  });
  it("the second sheet of a long line counts from its own coming", () => {
    const lines = [{ id: "l0", text: "就算整個世界都睡著了 我們還醒著 在這條路上一直開一直開", start: 4, end: 12 }];
    const c = comp("billboard", { layout: "fill" }, "", lines);
    const then = c.poster!.then!;
    expect(then).not.toBeNull();
    const a = then.comp.poster!.arrive;
    if (a) {
      expect(a.sung[0]).toBeLessThan(0.5);
      for (const x of a.sung) expect(x).toBeGreaterThanOrEqual(0);
    }
  });

  /** how much of the wall each part of a sheet prints: its papers, else its letters */
  const inks = (c: Composition): number[] => {
    const out = c.poster!.arrive!.sung.map(() => 0);
    for (let k = 0; k < out.length; k++) {
      const own = c.pieces.filter((p) => p.role !== "translation");
      const papers = c.poster!.rows ? [] : own.filter((p) => p.rect && p.group === k);
      if (papers.length) for (const p of papers) out[k] += p.rect!.w * p.rect!.h;
      else for (const p of own) for (const g of p.glyphs) if (partOf(c, p, g.y) === k) out[k] += g.w * g.h;
    }
    return out;
  };
  it("the cut carries the sheet: with it comes a part at least half as large as the largest, and where the words are the whole picture a third of all of it", () => {
    let more = 0;
    for (const m of sheets(SONGS, [EVEN])) {
      const a = m.comp.poster!.arrive;
      if (!a) continue;
      const ink = inks(m.comp);
      const most = Math.max(...ink);
      const all = ink.reduce((x, y) => x + y, 0);
      const carries = (n: number) => ink.slice(0, n).some((x) => x >= most * 0.4999) && (m.look.side !== 0 || ink.slice(0, n).reduce((x, y) => x + y, 0) >= all * 0.3199);
      expect(a.lead, m.at).toBeGreaterThanOrEqual(1);
      expect(carries(a.lead), `${m.at} ${ink.map((x) => Math.round(x))} ${a.lead}`).toBe(true);
      // …and no more than it takes
      if (a.lead > 1) {
        more++;
        expect(carries(a.lead - 1), `${m.at} ${ink.map((x) => Math.round(x))} ${a.lead}`).toBe(false);
      }
      const times = sheetTimes(m.comp.poster!, clock(0.1, 9));
      if (times) for (let i = 0; i < a.lead; i++) expect(times[i], m.at).toBe(0);
      expect(partsUp(m.comp.poster!, clock(0, 9)), m.at).toBeGreaterThanOrEqual(a.lead);
    }
    expect(more).toBeGreaterThan(20);
  });
  it("the second language is there from the cut: no row's band covers it", () => {
    let met = 0;
    for (const [style, layout] of [["print", "fill"], ["print", "hero"], ["print", "ragged"], ["billboard", "fill"], ["concrete", "ragged"], ["concrete", "columns"], ["monolith", "hero"], ["wave", "fill"], ["matrix", "lamps"]] as const)
      for (const size of SIZES)
        for (const tall of [0.8, 1])
          for (const seed of [1, 2, 3, 4])
            for (const text of [LINE, "拆掉這面牆", "Let me lie down where the water is slow"]) {
              const line = { id: "l0", text, translation: "把我放在水流慢下來的地方", start: 4, end: 10 };
              const { comp: c, at } = make(style, [line], 0, sheetOf(style, { layout, side: 0, tall, seed }), size, EVEN);
              for (const sheet of [c, c.poster!.then?.comp]) {
                const rows = sheet?.poster!.rows;
                const small = sheet?.pieces.filter((p) => p.role === "translation") ?? [];
                if (!rows || !small.length) continue;
                met++;
                const top = Math.min(...small.flatMap((p) => p.glyphs.map((g) => g.y - g.size / 2)));
                expect(rows.edges.at(-1)!, at).toBeLessThanOrEqual(top + 1);
                for (let i = 1; i < rows.edges.length; i++) expect(rows.edges[i], at).toBeGreaterThan(rows.edges[i - 1]);
              }
            }
    expect(met).toBeGreaterThan(100);
  });
  it("small letters: a row's band takes in the tails under its line and leaves the next row's capitals alone", () => {
    let met = 0;
    for (const text of ["gypsy jogging Beyond", "keep my page Holy", "you say goodbye Hello again my darling"]) {
      for (const size of SIZES) {
        const { comp: c, at } = make("concrete", timed([text]), 0, sheetOf("concrete", { layout: "ragged", side: -1, tall: 0.8 }), size, EVEN);
        const { edges } = c.poster!.rows!;
        const lines = c.pieces.filter((p) => p.role === "main").map((p) => p.glyphs[0]);
        lines.forEach((g, i) => {
          // (the letters hang from their em box: the line they stand on is 0.38 em under its middle)
          const line = g.y + 0.38 * g.size;
          if (i < lines.length - 1) {
            met++;
            expect(edges[i + 1], at).toBeGreaterThanOrEqual(line + 0.2 * g.size);
            expect(edges[i + 1], at).toBeLessThanOrEqual(lines[i + 1].y + 0.38 * lines[i + 1].size - lines[i + 1].h + 1);
          }
        });
      }
    }
    expect(met).toBeGreaterThan(5);
  });
  it("more than five rows stand there at once, in order: the type pass moves no more", () => {
    // (a hero phrase between two long lead-ins)
    let met = 0;
    for (const m of sheets(SONGS, SAFES, ["print", "monolith", "billboard", "collage", "concrete"])) {
      const { rows, arrive } = m.comp.poster!;
      const lines = new Set(m.comp.pieces.filter((p) => p.role === "main").map((p) => Math.round(p.glyphs[0].y)));
      if (lines.size > 5 && !m.comp.pieces.some((p) => p.vertical)) {
        met++;
        expect(rows == null || rows.edges.length <= 6, m.at).toBe(true);
        if (!rows) expect(arrive, m.at).toBeNull();
      }
    }
    expect(met).toBeGreaterThan(0);
  });

  it("a long line turns its page on the beat before its next word where one is near, else a fifth of a second before the word", () => {
    const text = "就算整個世界都睡著了 我們還醒著 在這條路上一直開一直開";
    const line = { id: "l0", text, start: 4, end: 14 };
    const look = sheetOf("billboard", { layout: "fill", side: 0, tall: 1, field: false, block: false });
    const canvas = { width: 1920, height: 1080, safe: EVEN };
    const inp = inputOf("billboard", [line], 0, look, canvas);
    const of = (beats?: number[]) => composePosterLine({ ...inp, beats }).poster!.then!;
    const free = of();
    const first = Math.min(...free.comp.pieces.flatMap((p) => p.glyphs.map((g) => inp.lt.units[g.unit]?.t0 ?? Infinity)));
    expect(free.at).toBeCloseTo(first - 0.2, 6);
    // a beat 0.3 before the word takes it, one 0.5 before does not
    expect(of([0, first - 0.3, first + 0.2]).at).toBeCloseTo(first - 0.3, 6);
    expect(of([0, first - 0.5, first + 0.1]).at).toBeCloseTo(first - 0.2, 6);
    expect(of([0, first]).at).toBeCloseTo(first, 6);
    // the cache knows it — and a sheet that never turns is not made again for every new grid
    expect(posterKey({ ...inp, beats: [0, 0.5] })).not.toBe(posterKey({ ...inp, beats: [0, 0.6] }));
    const quiet = { ...inp, look: { ...look, tall: 0.8 } };
    expect(posterKey({ ...quiet, beats: [0, 0.5] })).toBe(posterKey({ ...quiet, beats: [0, 0.6] }));
  });

  it("holdSheet: whether a sheet's parts come with the voice is settled when it comes up, and a stop holds the frame it was stopped on", () => {
    let h = holdSheet(null, "a", 0, true);
    expect(h).toEqual({ key: "a", since: 0, voice: true, up: 0, ran: 0 });
    // the song runs on: the same sheet, no matter whether the player says it plays
    h = holdSheet(h, "a", 1.2, true);
    h.up = 2;
    const paused = holdSheet(h, "a", 1.2, false);
    expect(paused).toBe(h);
    expect(holdSheet(h, "a", 1.25, false)).toMatchObject({ voice: true, up: 2 });
    // a hair of a step back is the clock's, a real one brings it up anew
    expect(holdSheet(h, "a", 1.15, true)).toMatchObject({ voice: true, up: 2 });
    expect(holdSheet(h, "a", 0.4, true)).toEqual({ key: "a", since: 0.4, voice: true, up: 0, ran: 0.4 });
    // gone to while the song stands still: there whole, and it stays so when the song starts
    const still = holdSheet(h, "b", 0.6, false);
    expect(still).toEqual({ key: "b", since: 0.6, voice: false, up: 0, ran: null });
    expect(holdSheet(still, "b", 0.9, true).voice).toBe(false);
    // the next sheet is asked again
    expect(holdSheet(still, "c", 0, true).voice).toBe(true);
  });

  it("holdSheet: a stop and a jump in one message leave a whole sheet, once the stop has lasted — another line, further on in this one, or back in it", () => {
    const song = holdSheet(holdSheet(null, "a", 0, true), "a", 0.8, true);
    // the player says for a moment that it stands still, as it does when it seeks: nothing is decided yet
    for (const [key, since] of [["b", 1.8], ["a", 1.8], ["a", 0.3]] as const) {
      const first = holdSheet(song, key, since, false, false);
      expect(first.voice, `${key} ${since}`).toBe(true);
      // it stays stopped: what stands there is the whole line, and does not come apart when the song goes on
      const later = holdSheet(first, key, since, false, true);
      expect(later.voice, `${key} ${since}`).toBe(false);
      expect(holdSheet(later, key, since, false, true)).toBe(later);
      expect(holdSheet(later, key, since + 0.1, true, false).voice).toBe(false);
      // it was a seek: the voice goes on bringing the words
      expect(holdSheet(first, key, since + 0.1, true, false).voice, `${key} ${since}`).toBe(true);
    }
    // (stopped where it was, give or take what the sound is late: the frame is held)
    for (const since of [0.8, 0.75, 1.05]) expect(holdSheet(holdSheet(song, "a", since, false, false), "a", since, false, true).voice, String(since)).toBe(true);
  });

  it("only where the song brings the line by itself: a cue, a song that stands still and a still picture show all of it", () => {
    const m = mark(comp("print", { layout: "fill" }), { sung: [0, 1.3, 2.6], timed: false, mixed: false, lead: 1 });
    expect(sheetTimes(m, { ...clock(0.5), voice: false })).toBeNull();
    expect(sheetTimes(m, { since: 0.5, t: 4.5 })).toBeNull();
    expect(sheetTimes(m, { ...clock(0.5), whole: true })).toBeNull();
    expect(sheetTimes(m, clock(0.5))).not.toBeNull();
    expect(partsUp(m, { ...clock(0.1), voice: false })).toBe(3);
    expect(partsUp(m, { ...clock(0.1), whole: true })).toBe(3);
  });
  it("words without times of their own: each part on the beat before six tenths of its reckoned time, early rather than late", () => {
    const m = mark(comp("print", { layout: "fill" }), { sung: [0, 1.3, 2.6, 3.9], timed: false, mixed: false, lead: 1 });
    // 0.78 → the beat at 0.5; 1.56 → 1.5; 2.34 → 2.0 (120 a minute, the sheet came up on a beat)
    expect(sheetTimes(m, clock(0.2))).toEqual([0, 0.5, 1.5, 2]);
    // …the same whenever it is asked
    for (const since of [0, 0.4, 1.7, 3, 5.5]) expect(sheetTimes(m, clock(since))).toEqual([0, 0.5, 1.5, 2]);
    // a sheet that came up between two beats: still on the song's beats
    // (it came up at 4.1: 4.88 → the beat at 4.5, 5.66 → 5.5, 6.44 → 6.0)
    const off = sheetTimes(m, clock(0.2, 6, 4.1))!;
    expect(off.map((x) => +x.toFixed(6))).toEqual([0, 0.4, 1.4, 1.9]);
    // without a grid: the share of the reckoned time itself
    expect(sheetTimes(m, { since: 0.2, left: 5.8, t: 4.2, voice: true })).toEqual([0, 0.78, 1.56, 2.34]);
  });
  it("words with times of their own: on the beat before the word where that is near, else a fifth of a second before it", () => {
    const m = mark(comp("print", { layout: "fill" }), { sung: [0, 1.1, 2.45, 3.2], timed: true, mixed: false, lead: 1 });
    // 1.1 → the beat at 1.0; 2.45 is 0.45 after its beat → 2.25; 3.2 → 3.0
    expect(sheetTimes(m, clock(0.2))!.map((x) => +x.toFixed(6))).toEqual([0, 1, 2.25, 3]);
    expect(sheetTimes(m, { since: 0.2, left: 5.8, t: 4.2, voice: true })!.map((x) => +x.toFixed(6))).toEqual([0, 0.9, 2.25, 3]);
  });
  it("a part that would come too near the change before it waits until it is clear of that one — or comes with it, where its word is sung sooner; none later than a second before the sheet goes", () => {
    const same = (sung: number[], life = 6) => sheetTimes(mark(comp("print", { layout: "fill" }), { sung, timed: true, mixed: false, lead: 1 }), { since: 0.1, left: life - 0.1, t: 4.1, voice: true });
    // (no grid: each a fifth of a second before its word, and three tenths apart)
    expect(same([0, 0.4, 0.75, 2])!.map((x) => +x.toFixed(6))).toEqual([0, 0.3, 0.6, 1.8]);
    // 「1.25」 is sung before anything could be clear of the part at 1.1: it comes with that one
    expect(same([0, 1, 1.2, 1.25, 3])!.map((x) => +x.toFixed(6))).toEqual([0, 0.8, 1.1, 1.1, 2.8]);
    expect(same([0, 0.2, 0.4])!.map((x) => +x.toFixed(6))).toEqual([0, 0, 0.3]);
    // never late: no part comes after its first word has begun
    for (const sung of [[0, 0.1, 0.25, 0.31, 0.9], [0, 0.35, 0.5, 0.7, 1.4], [0, 2, 2.05, 2.1, 2.4]]) same(sung)!.forEach((x, i) => expect(x, `${sung} ${i}`).toBeLessThanOrEqual(sung[i] + 1e-9));
    // the sheet goes after 3 s: nothing later than 1.95
    expect(same([0, 1, 2.5, 2.9], 3)!.map((x) => +x.toFixed(6))).toEqual([0, 0.8, 1.95, 1.95]);
    // too short a life for any part to come later and still be read
    expect(same([0, 0.6, 1], 1.3)).toBeNull();
    // all of it within a moment of the cut: at once, as it always did
    expect(same([0, 0.1, 0.25])).toBeNull();
  });
  it("where the parts change the wall both ways each keeps a second clear of the cut and of the others", () => {
    const mixed = (sung: number[], life = 8) => sheetTimes(mark(comp("labels", { layout: "labels" }), { sung, timed: true, mixed: true, lead: 1 }), { since: 0.1, left: life - 0.1, t: 4.1, voice: true });
    expect(mixed([0, 0.9, 1.6, 2.2, 4])!.map((x) => +x.toFixed(6))).toEqual([0, 0, 1.4, 1.4, 3.8]);
    expect(mixed([0, 1.5, 2.2, 3.5])!.map((x) => +x.toFixed(6))).toEqual([0, 1.3, 1.3, 3.3]);
    expect(mixed([0, 0.9, 1.1])!.map((x) => +x.toFixed(6))).toEqual([0, 0, 1.05]);
    expect(mixed([0, 0.5, 0.9])).toBeNull();
    // on the song's beats: a board whose own beat is too near the cut waits for the next one, as long as its phrase is not sung before
    const boards = mark(comp("showtime", { layout: "boards" }), { sung: [0, 2.4, 4.4], timed: false, mixed: true, lead: 1 });
    expect(sheetTimes(boards, clock(0.2, 8))).toEqual([0, 1.5, 3]);
    expect(sheetTimes(mark(comp("showtime", { layout: "boards" }), { sung: [0, 1.2, 4.4], timed: false, mixed: true, lead: 1 }), clock(0.2, 8))).toEqual([0, 0, 2.5]);
  });
  it("over every sheet of the audit songs, at two tempi: never more changes in a second than the flash rules allow", { timeout: 60_000 }, () => {
    let parted = 0;
    for (const m of sheets(SONGS, [EVEN]).filter((x) => x.canvas.width === 1920)) {
      const a = m.comp.poster!.arrive;
      if (!a) continue;
      for (const bpm of [96, 176])
        for (const life of [1.6, 2.4, 3.7, 6.3, 11]) {
          const t0 = 31.3;
          const times = sheetTimes(m.comp.poster!, { since: 0.3, left: life - 0.3, t: t0 + 0.3, grid: grid(bpm, t0 + 0.3), voice: true });
          if (!times) continue;
          parted++;
          const at = `${m.at} ${bpm} ${life}`;
          expect(times, at).toHaveLength(a.sung.length);
          expect(times[0], at).toBe(0);
          const events = [...new Set(times)].filter((x) => x > 0);
          for (let i = 1; i < times.length; i++) expect(times[i], at).toBeGreaterThanOrEqual(times[i - 1]);
          for (const x of events) expect(x, at).toBeLessThanOrEqual(life - 1.05 + 1e-9);
          // a cut is two changes at the worst; parts that all go one way are one between them, parts that do not are two each
          const changes: [number, number][] = [[0, 2], ...(a.mixed ? events.map((x): [number, number] => [x, 2]) : events.length ? [[events[0], 1] as [number, number]] : []), [life, 2]];
          for (const [from] of changes) {
            const sum = changes.filter(([x]) => x >= from && x < from + 1).reduce((n, [, w]) => n + w, 0);
            expect(sum, at).toBeLessThanOrEqual(3);
          }
          // …and two arrivals are never so near that one reads as a stutter of the other
          for (let i = 1; i < events.length; i++) expect(events[i] - events[i - 1], at).toBeGreaterThanOrEqual(0.3 - 1e-9);
        }
    }
    expect(parted).toBeGreaterThan(200);
  });
  it("parts are judged by the inks they are printed in: all on one side of the ground, or on both", () => {
    let both = 0;
    let one = 0;
    for (const inks of INK_SET_IDS)
      for (const style of ["print", "labels", "showtime", "billboard"] as const) {
        const table = posterTable(PLAN, SONGS[0].lines, DEMO_DURATION, posterOf(style, 0, inks));
        table.lines.forEach((look, i) => {
          if (!look) return;
          const c = make(style, SONGS[0].lines, i, look, SIZES[0], EVEN).comp;
          const a = c.poster!.arrive;
          if (!a) return;
          const signs = new Set<number>();
          for (let k = 0; k < a.sung.length; k++)
            for (const p of c.pieces) {
              if (p.role === "translation") continue;
              const spots = [...p.glyphs.map((g) => [g.x, g.y]), ...(p.rect ? [0.04, 0.96].flatMap((u) => [0.04, 0.96].map((v) => [p.rect!.x + p.rect!.w * u, p.rect!.y + p.rect!.h * v])) : [])];
              for (const [x, y] of spots) {
                if (partOf(c, p, y) !== k) continue;
                const d = lightAt(c, k + 1, x, y) - lightAt(c, k, x, y);
                if (Math.abs(d) >= 0.08) signs.add(Math.sign(d));
              }
            }
          expect(a.mixed, `${style} ${inks} ${i}`).toBe(signs.size > 1);
          if (a.mixed) both++;
          else one++;
        });
      }
    expect(both).toBeGreaterThan(5);
    expect(one).toBeGreaterThan(50);
  });

  it("partsUp: how many parts are on the wall, and none goes again once it is up", () => {
    const m = mark(comp("labels", { layout: "labels" }), { sung: [0, 1.3, 2.6, 3.9], timed: false, mixed: false, lead: 1 });
    expect([0, 0.49, 0.5, 1.49, 1.5, 1.99, 2, 5].map((since) => partsUp(m, clock(since)))).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    // (the operator let the section go on: the sheet's end moved, and with it when the last part is due)
    expect(partsUp(m, { ...clock(1, 2), up: 0 })).toBe(4);
    expect(partsUp(m, { ...clock(1, 30), up: 4 })).toBe(4);
    expect(partsUp(m, { ...clock(1, 30), up: 0 })).toBe(2);
  });
  it("rows are uncovered at their moment, from the left, those that come together one right after the other", () => {
    const c = comp("print", { layout: "fill" });
    const n = c.poster!.rows!.edges.length - 1;
    expect(n).toBeGreaterThanOrEqual(2);
    const sung = Array.from({ length: n }, (_, i) => i * 1.3);
    const m: Composition = { ...c, poster: mark(c, { sung, timed: false, mixed: false, lead: 1 }) };
    const times = sheetTimes(m.poster!, clock(0.1))!;
    for (let k = 0; k <= 400; k++) {
      const since = k / 100;
      const w = posterEdges(m, clock(since))!;
      w.open.forEach((x, i) => {
        const at = `${since} row ${i}`;
        if (since < times[i] - 1e-9) expect(x, at).toBe(0);
        if (since >= times[i] + 0.12 + 0.04 * n) expect(x, at).toBe(1);
      });
    }
    // the letters of a row that has not begun are not printed (a tall one would show in the row above it); those of
    // the others are, and so is what stands under the last row
    const edges = c.poster!.rows!.edges;
    for (const since of [0, 0.1, 1.29, 1.35, 1.3 * n + 1]) {
      const w = posterEdges(m, clock(since))!;
      const begun = w.open.filter((x) => x > 0).length;
      expect(coveredRows(w), String(since)).toEqual(begun === n ? null : [edges[begun], edges[n]]);
    }
    // a still picture, and a row that is up for good, whatever the clock says
    expect(posterEdges(m, { ...clock(0.05), whole: true })!.open.every((x) => x === 1)).toBe(true);
    expect(posterEdges(m, { ...clock(0.05), up: n })!.open.every((x) => x === 1)).toBe(true);
    // without the voice: one right after the other from the first frame, as a cue brings them
    const plain = posterEdges(m, { ...clock(0.1), voice: false })!.open;
    expect(plain[0]).toBeGreaterThan(0.5);
    expect(plain[1]).toBeGreaterThan(0);
  });
  it("the rows of a chorus trade sizes only once the last of them has been up for a second", () => {
    const c = make("print", timed(["我們把名字寫進風裡面"]), 0, sheetOf("print", { layout: "fill", side: 0, tall: 1, field: false, block: false, beat: 1 }), SIZES[0], EVEN).comp;
    const n = c.poster!.rows!.edges.length - 1;
    expect(c.poster!.move).toBe("beat");
    const m: Composition = { ...c, poster: mark(c, { sung: Array.from({ length: n }, (_, i) => i * 1.7), timed: false, mixed: false, lead: 1 }) };
    const times = sheetTimes(m.poster!, clock(0.1, 12))!;
    const last = times[n - 1];
    expect(last).toBeGreaterThan(0.9);
    let moved = 0;
    for (let k = 0; k <= 1100; k++) {
      const since = k / 100;
      const w = posterEdges(m, clock(since, 12))!;
      const still = w.shown.every((y, i) => Math.abs(y - w.base[i]) < 1e-6);
      if (since < last + 1.05 - 1e-9) expect(still, String(since)).toBe(true);
      else if (!still) moved++;
    }
    expect(moved).toBeGreaterThan(100);
  });
});
