// 音樂祭看板 (round 43): the poster layouts, held to what a wall needs — every sung word there once, inside
// the safe area, rows apart, letters near their own shape, words whole — for every style, every line of the
// audit songs, three canvases and three safe areas.

import { beforeAll, describe, expect, it } from "vitest";
import { posterRoom, splitOf } from "../poster/frame";
import { INK_SETS } from "../poster/inks";
import { POSTER_STYLES, type Poster, type PosterStyle } from "../poster/spec";
import { posterTable, type PosterLook } from "../poster/state";
import { TYPE_RECIPE_IDS } from "../schema";
import { AUDIT_SONGS, auditLyrics, EMO_LRC } from "../server/designer/testing/audit-songs";
import { createDemoLines, createDemoPlan, DEMO_DURATION } from "../stage/demo";
import type { LyricLine, LyricSafeArea } from "../types";
import { makeFrame, type Frame } from "./frame";
import { glyphBox, type CanvasSpec, type Composition, type GlyphBox, type Piece, type ResolvedHint, type ResolvedTypeSystem } from "./model";
import { composePosterLine, contrast, POSTER_FONTS, posterEdges, posterKey, waveAt, type PosterInput } from "./poster";
import { prepareLineText } from "./prepare";
import { approxMeasure, splitsWord, type LineText } from "./text";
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
  const f = POSTER_FONTS[style];
  return { voice: "title-sequence", params: PARAMS, color: "solid", fonts: { cjk: f.cjk, latin: f.latin }, weight: f.weight, ornaments: [], seal: "" };
}
const posterOf = (style: PosterStyle, vary = 0, inks: Poster["inks"] = "ember"): Poster => ({ on: true, style, inks, subject: "none", glyph: "", vary });

interface Made {
  style: PosterStyle;
  line: LyricLine;
  look: PosterLook;
  lt: LineText;
  canvas: CanvasSpec;
  frame: Frame;
  comp: Composition;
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
  return { style, line: lines[index], look, lt: inp.lt, canvas, frame: makeFrame(canvas, PARAMS), comp: composePosterLine(inp), at: `${style}/${look.layout} side ${look.side} seed ${look.seed} ${size.join("x")} safe ${area.top} 「${lines[index].text}」` };
}

/** Every line of `songs` as its sheet sets it. The first phrase is emphasized: that is what the accent marks. */
function sheets(songs: readonly { lines: LyricLine[] }[], safes: readonly LyricSafeArea[], styles: readonly PosterStyle[] = POSTER_STYLES, inks: readonly Poster["inks"][] = ["ember"]): Made[] {
  const out: Made[] = [];
  for (const style of styles)
    for (const ink of inks)
      for (const vary of [0, 1])
        for (const { lines } of songs) {
          const table = posterTable(PLAN, lines, DEMO_DURATION, posterOf(style, vary, ink));
          table.lines.forEach((look, i) => {
            if (look) for (const size of SIZES) for (const area of safes) out.push(make(style, lines, i, look, size, area, {}, [lines[i].text.split(" ")[0].slice(0, 2)]));
          });
        }
  return out;
}

const mains = (c: Composition): Piece[] => c.pieces.filter((p) => p.readable && p.role === "main");
/**
 * The letter's visible cell. A GlyphBox is placed by its em box (that is what the painter hangs a face from),
 * and the visible letter stands a little off its middle: Latin capitals stand on the baseline (0.38 em under it).
 */
function seen(g: GlyphBox, p: Piece): GlyphBox {
  if (p.vertical || p.role === "translation") return g;
  const up = (g.font === "latin" ? g.h / g.size / 2 - 0.38 : -0.02) * g.size;
  return { ...g, x: g.x + up * Math.sin(g.rotate), y: g.y - up * Math.cos(g.rotate) };
}
const letters = (c: Composition): GlyphBox[] => mains(c).flatMap((p) => p.glyphs.map((g) => seen(g, p))).sort((a, b) => a.order - b.order);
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
/** The boundaries where a row (or a column) ends: pairs of neighbouring units on different rows. */
function rowBreaks(m: Made): [number, number][] {
  const out: [number, number][] = [];
  const gs = letters(m.comp);
  for (let k = 1; k < gs.length; k++) {
    const [a, b] = [gs[k - 1], gs[k]];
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
    for (const want of ["fill|0", "fill|-1", "fill|1", "strip|0", "labels|0", "labels|-1", "labels|1", "columns|0", "columns|-1", "columns|1", "giant|-1", "giant|1"]) expect([...seenLayouts]).toContain(want);
    expect(ALL.some((m) => m.comp.recipe === "giant-word")).toBe(true);
    expect(ALL.some((m) => m.comp.poster!.look.block && m.comp.pieces.some((p) => p.knockout))).toBe(true);
  });

  it("shows every sung word exactly once, in reading order; commas and full stops are dropped, shouts are kept", () => {
    const wrong = ALL.filter((m) => {
      const want = m.lt.units.flatMap((u, i) => (u.kind === "cjk" || u.kind === "latin" || /[！？!?]/.test(u.text) ? [i] : []));
      return JSON.stringify(letters(m.comp).map((g) => g.unit)) !== JSON.stringify(want);
    });
    expect(wrong.map((m) => m.at)).toEqual([]);
    const shout = make("print", timed(["快走！你聽，見了嗎？"]), 0, sheetOf("print"), SIZES[0], EVEN);
    expect(letters(shout.comp).map((g) => g.ch).join("")).toBe("快走！你聽見了嗎？");
  });

  it("draws the letters themselves: the unit's own characters, in one of the sheet's inks", () => {
    const wrong = ALL.filter((m) => letters(m.comp).some((g) => g.ch.toLocaleLowerCase() !== m.lt.units[g.unit].text.toLocaleLowerCase() || !(g.size > 0) || !Number.isFinite(g.x + g.y + g.w + g.h)));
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

  it("no letter is pulled further from its shape than 1.85 taller or 0.62 flatter, except in labels", () => {
    const pulls = worst([...others(), ...strips()], (m) => Math.max(...letters(m.comp).map((g) => 1 / (g.sx ?? 1))));
    expect(pulls.score, pulls.at).toBeLessThanOrEqual(1.85 + 1e-6);
    const flat = worst([...others(), ...strips()], (m) => Math.max(...letters(m.comp).map((g) => g.sx ?? 1)));
    expect(flat.score, flat.at).toBeLessThanOrEqual(1 / 0.62 + 1e-6);
  });
  it("labels keep to it on a 16:9 wall", () => {
    const w = worst(
      labels().filter((m) => m.canvas.width === 1920),
      (m) => Math.max(...letters(m.comp).map((g) => Math.max((g.sx ?? 1) * 0.62, 1 / (g.sx ?? 1) / 1.85))),
    );
    expect(w.score, w.at).toBeLessThanOrEqual(1 + 1e-6);
  });
  it("labels: on a portrait wall letters are squeezed no further than rows are", () => {
    const w = worst(
      labels().filter((m) => m.canvas.height > m.canvas.width),
      (m) => Math.max(...letters(m.comp).map((g) => 1 / (g.sx ?? 1))),
    );
    expect(w.score, w.at).toBeLessThanOrEqual(1.85 + 1e-6);
  });
  it("labels: on a 32:9 wall a short label is pulled no wider than rows are", () => {
    const w = worst(
      labels().filter((m) => m.canvas.width === 3840),
      (m) => Math.max(...letters(m.comp).map((g) => g.sx ?? 1)),
    );
    expect(w.score, w.at).toBeLessThanOrEqual(1 / 0.62 + 1e-6);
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
      for (const layout of ["fill", "strip", "labels", "columns", "giant"] as const) {
        const look: PosterLook = { ...posterTable(PLAN, line(), DEMO_DURATION, posterOf(style)).lines[0]!, layout, side: -1, beat: 0.5 };
        const base = inputOf(style, line(), 0, look, canvas);
        const [key, was] = [posterKey(base), drawn(base)];
        const looks: Partial<PosterLook>[] = [{ side: 0 }, { side: 1 }, { tall: 0.5 }, { block: !look.block }, { beat: 0 }, { seed: look.seed + 1 }, { pair: INK_SETS.sky.loud, state: "loud" }, { turn: 77 }, { shape: 3 }, { coarse: 1 }, { style: style === "print" ? "wave" : "print" }];
        const hints: Partial<ResolvedHint>[] = [{ recipe: "cross", recipeFixed: true } as Partial<ResolvedHint>, { emphasis: ["昨天"] }, { motionWord: "雨" }, { scale: 1.2 }, { dx: 0.1 }, { dy: 0.1 }, { rotate: 4 }, { energy: 1 }, { seed: 9 }, { orientation: "v" }];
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

  // (labels in five of the ink sets do not: inks.test.ts)
  it("the words read on what is under them: ink on the ground, the ground's colour on a block, 4.5 : 1", () => {
    for (const m of [...ALL.filter((x) => x.canvas.safe === EVEN), ...sheets(SONGS.slice(0, 3), [EVEN], ["print", "billboard", "collage"], ["blush", "show", "cobalt"]), ...sheets(SONGS.slice(0, 3), [EVEN], ["labels"], ["blush", "acid", "night"])]) {
      const c = m.comp.poster!.colors;
      const colorOf = { ink: c.ink, accent: c.accent, spot: c.spot };
      m.comp.pieces.forEach((p, i) => {
        if (p.role !== "main") return;
        const before = m.comp.pieces[i - 1];
        // a label or a cut row lies on the block painted just before it
        const paper = before?.rect && (p.knockout || before.tilt != null) ? colorOf[before.plate] : null;
        for (const g of p.glyphs) expect(contrast(p.knockout ? c.ground : colorOf[g.plate], paper ?? c.ground), m.at).toBeGreaterThanOrEqual(4.5);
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
      const g = t[0].glyphs[0];
      expect(g.ch).toBe(m.lt.translation);
      expect(g.size / m.frame.short, m.at).toBeGreaterThanOrEqual(0.025);
      if (m.look.layout === "labels") continue; // (a leaning label's corner may touch it)
      for (const l of letters(m.comp)) expect(depth(l, g), m.at).toBeLessThanOrEqual(1);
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
    for (const text of ["走", "OK", "1999 年的夏天", "É tarde", "Supercalifragilisticexpialidocious", "！？", "ありがとう さようなら"]) {
      const lines = timed([text]);
      for (const style of POSTER_STYLES)
        for (const layout of ["fill", "strip", "labels", "columns", "giant"] as const)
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
  const lines = timed(["我們把名字寫進風裡面"]);
  const middle = (c: Composition) => ({ x: c.readBounds.x + c.readBounds.w / 2, y: c.readBounds.y + c.readBounds.h / 2 });

  it("a nudge, a size and a turn move the words, the blocks behind them and the rows' edges", () => {
    for (const style of POSTER_STYLES) {
      const look = sheetOf(style, style === "billboard" ? { layout: "fill", block: true } : {});
      const plain = make(style, lines, 0, look, SIZES[0], EVEN).comp;
      const moved = make(style, lines, 0, look, SIZES[0], EVEN, { dx: 0.1, dy: -0.05 }).comp;
      expect(middle(moved).x - middle(plain).x, style).toBeCloseTo(192, 3);
      expect(middle(moved).y - middle(plain).y, style).toBeCloseTo(-54, 3);
      const larger = make(style, lines, 0, look, SIZES[0], EVEN, { scale: 1.25 }).comp;
      expect(larger.minReadable / plain.minReadable, style).toBeCloseTo(1.25, 5);
      expect(middle(larger).x, style).toBeCloseTo(middle(plain).x, 3);
      const turnedBy = make(style, lines, 0, look, SIZES[0], EVEN, { rotate: 10 }).comp;
      const before = letters(plain);
      letters(turnedBy).forEach((g, i) => expect(g.rotate - before[i].rotate, style).toBeCloseTo((10 * Math.PI) / 180, 6));
      plain.pieces.forEach((p, i) => {
        if (!p.rect) return;
        expect(moved.pieces[i].rect!.x - p.rect.x).toBeCloseTo(192, 3);
        expect(moved.pieces[i].rect!.y - p.rect.y).toBeCloseTo(-54, 3);
        expect(larger.pieces[i].rect!.w / p.rect.w).toBeCloseTo(1.25, 5);
        expect((turnedBy.pieces[i].tilt ?? 0) - (p.tilt ?? 0)).toBeCloseTo((10 * Math.PI) / 180, 6);
      });
      if (plain.poster!.rows) {
        moved.poster!.rows!.edges.forEach((e, i) => expect(e - plain.poster!.rows!.edges[i]).toBeCloseTo(-54, 3));
        // (a turned block has no level edges to move)
        expect(turnedBy.poster!.rows).toBeNull();
      }
    }
  });

  it("a recipe chosen by hand still means something, and keeps every word", () => {
    const at = (recipe: ResolvedHint["recipe"]) => make("print", lines, 0, sheetOf("print", { side: -1 }), SIZES[0], EVEN, { recipe, recipeFixed: true });
    expect(at("whisper").comp.recipe).toBe("whisper");
    expect(at("vertical-column").comp.orientation).toBe("v");
    expect(at("giant-word").comp.pieces.some((p) => p.role === "giant")).toBe(true);
    expect(at("scatter").comp.pieces.some((p) => p.tilt)).toBe(true);
    for (const recipe of TYPE_RECIPE_IDS) expect(letters(at(recipe).comp).map((g) => g.ch).join(""), recipe).toBe(lines[0].text);
    // the generated hint's recipe is not a choice
    expect(make("print", lines, 0, sheetOf("print"), SIZES[0], EVEN, { recipe: "whisper" }).comp.recipe).toBe("poster");
  });
});

describe("posterEdges: how the rows move", () => {
  const rows = (style: PosterStyle, beat: number, text = "我們把名字寫進風裡面 就算世界再大再遠"): Composition => make(style, timed([text]), 0, sheetOf(style, { layout: "fill", side: 0, tall: 1, beat, block: false }), SIZES[0], EVEN).comp;
  /** A line of `span` seconds that starts `offset` beats into the song, seen 100 times a second. */
  function* played(comp: Composition, bpm: number, offset: number, span: number) {
    const beat = 60 / bpm;
    const start = 20 * beat + offset * beat;
    for (let k = 0; k <= span * 100; k++) {
      const since = k / 100;
      const t = start + since;
      const n = t / beat;
      yield { since, left: span - since, w: posterEdges(comp, { since, t, beat: { phase: n - Math.floor(n), index: Math.floor(n), known: true }, beatSeconds: beat, left: span - since })! };
    }
  }

  it("the block never moves, no row ever turns over, and rows are uncovered once, from the left", () => {
    for (const [style, beat] of [["print", 1], ["billboard", 0.6], ["wave", 0], ["matrix", 1]] as const) {
      const comp = rows(style, beat);
      const base = comp.poster!.rows!.edges;
      expect(base.length).toBeGreaterThan(2);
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
      expect(posterEdges(comp, { since: 0, t: 0, beat: { phase: 0, index: 0, known: true } })!.open.every((o) => o === 0)).toBe(true);
    }
  });

  it("the rows take new shares at most once a second, never within a second of the line's coming or going, at any tempo", () => {
    const comp = rows("print", 1);
    let changes = 0;
    for (let bpm = 60; bpm <= 200; bpm += 5) {
      for (const offset of [0, 0.4, 1.7, 3.9]) {
        const starts: number[] = [];
        let before: number[] | null = null;
        let moving = false;
        for (const { since, left, w } of played(comp, bpm, offset, 8.5)) {
          const now = !!before && w.shown.some((y, i) => Math.abs(y - before![i]) > 0.01);
          if (now) {
            const where = `${bpm} bpm, offset ${offset}, ${since.toFixed(2)} s`;
            expect(since, where).toBeGreaterThanOrEqual(1);
            expect(left, where).toBeGreaterThanOrEqual(0.75); // (it begins a second before the next line at the latest and takes a quarter of one)
            if (!moving) {
              expect(left, where).toBeGreaterThanOrEqual(1);
              starts.push(since);
            }
          }
          moving = now;
          before = w.shown;
        }
        for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1], `${bpm} bpm, offset ${offset}`).toBeGreaterThanOrEqual(1);
        changes += starts.length;
      }
    }
    // (they do move)
    expect(changes).toBeGreaterThan(100);
  });

  it("a short line, a quiet sheet or one row alone: nothing moves", () => {
    const still = (comp: Composition, known = true, span = 8) => {
      for (let since = 0; since <= span; since += 0.05) {
        const n = since / 0.5;
        const w = posterEdges(comp, { since, t: since, beat: { phase: n % 1, index: Math.floor(n), known }, beatSeconds: 0.5, left: span - since })!;
        w.shown.forEach((y, i) => expect(y).toBeCloseTo(w.base[i], 4));
      }
    };
    still(rows("print", 1), true, 2);
    still(rows("print", 0));
    still(rows("print", 1, "走"));
    still(rows("print", 1, "走"), false);
    // sheets without rows have nothing to warp
    const label = make("labels", timed(["我們把名字寫進風裡面"]), 0, sheetOf("labels"), SIZES[0], EVEN).comp;
    expect(posterEdges(label, { since: 1, t: 1, beat: { phase: 0, index: 2, known: true } })).toBeNull();
  });

  it("a song without a beat grid moves too, on a plain clock of its own", () => {
    const comp = rows("print", 1);
    const at = (since: number) => posterEdges(comp, { since, t: 40 + since, beat: { phase: 0, index: 0, known: false }, left: 20 })!.shown.join();
    const seen = Array.from({ length: 80 }, (_, k) => at(k / 10));
    expect(seen[5]).toBe(at(0));
    expect(new Set(seen).size).toBeGreaterThanOrEqual(3);
    // never twice within a second
    const cuts = seen.flatMap((v, k) => (k && v !== seen[k - 1] ? [k / 10] : []));
    cuts.forEach((c, k) => expect(k ? c - cuts[k - 1] : c).toBeGreaterThanOrEqual(1));
  });

  it("the wave runs along the inner edges only, and never lets two rows touch", () => {
    const comp = rows("wave", 0);
    for (const { w } of played(comp, 100, 0, 6)) {
      const n = w.base.length - 1;
      for (let x = 0; x <= 1; x += 0.05) {
        expect(waveAt(w, 0, x)).toBe(0);
        expect(waveAt(w, n, x)).toBe(0);
        for (let i = 1; i <= n; i++) expect(w.shown[i] + waveAt(w, i, x)).toBeGreaterThan(w.shown[i - 1] + waveAt(w, i - 1, x));
      }
    }
    expect(rows("print", 1).poster!.move).toBe("beat");
    expect(comp.poster!.move).toBe("wave");
  });

  it("the same moment gives the same edges (live and in the export)", () => {
    const comp = rows("showtime", 0.8);
    const c = { since: 3.21, t: 33.21, beat: { phase: 0.1, index: 72, known: true }, beatSeconds: 0.46, left: 4 };
    expect(posterEdges(comp, c)).toEqual(posterEdges(structuredClone(comp), { ...c, beat: { ...c.beat } }));
  });
});
