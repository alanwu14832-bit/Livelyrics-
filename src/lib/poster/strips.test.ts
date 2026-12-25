// 律動 under the words (round 46): which part of a sheet answers a hit, how, and that however hard and fast they come the
// wall never flickers — judged by the LED flash limiter's own detector.

import { describe, expect, it } from "vitest";
import { ACCENT_GAP, RECENT, STRONG, type Accent } from "../stage/groove";
import { gridSize } from "../stage/safety";
import { covered, drum, mostChanges } from "../stage/testing/wall";
import type { LyricLine } from "../types";
import { posterEdges, type SheetClock } from "../type/poster";
import { sheetsOf, SIZES, timed, type Sheet } from "../type/testing/sheets";
import { fieldFoot } from "./frame";
import { contrast, INK_SET_IDS } from "./inks";
import { POSTER_STYLES, type PosterStyle } from "./spec";
import { lanesOf, MOST_STRIPS, stripColor, stripsOf, UP, type Lane, type Strip } from "./strips";

const LINES = timed(["我們還醒著", "就算整個世界都睡著了 我們還醒著 在這條路上 一直開一直開", "跑", "So the wind wouldn't take me when you left", "風起了 雨下了"]);
/** Lines of the demo song's chorus (24–40 s) with times for every word: the second half of each comes two seconds after the first. */
const PHRASES: LyricLine[] = [["跟著我唱", "跟著我唱"], ["把心跳", "交給這個晚上"], ["就算世界", "再大再遠"], ["我們一起", "唱到最後"]].map((halves, i) => ({
  id: `p${i}`,
  text: halves.join(" "),
  start: 24 + i * 4,
  end: null,
  words: halves.flatMap((half, k) => [...half].map((text, j) => ({ text, start: 24 + i * 4 + k * 2 + j * 0.3, end: 24 + i * 4 + k * 2 + j * 0.3 + 0.28 }))),
}));
/** The same chorus without. */
const CHORUS: LyricLine[] = ["跟著我唱 跟著我唱", "把心跳交給這個晚上 就算世界再大再遠", "我們還醒著 在這條路上", "一直開一直開 不要停下來"].map((text, i) => ({ id: `c${i}`, text, start: 24 + i * 4, end: null }));
/** A sheet that stands whole, `t` seconds after it came up. */
const clock = (t: number): SheetClock => ({ since: t, t: 10 + t, whole: true });
const aspectOf = (s: Sheet) => s.canvas.width / s.canvas.height;
const lanesAt = (s: Sheet, t: number, c = clock(t)): Lane[] => lanesOf(s.comp, posterEdges(s.comp, c), c, s.canvas, fieldFoot(aspectOf(s)));
const heard = (hits: readonly Accent[], t: number) => hits.filter((a) => a.t <= t && a.t > t - RECENT);
const stripsAt = (s: Sheet, hits: readonly Accent[], t: number, amount = 1, lift = 0): Strip[] => stripsOf({ lanes: lanesAt(s, t), recent: heard(hits, t), now: t, start: 0, amount, lift });
const HIT = drum({ bpm: 120 })[0];
const low = (t: number, over: Partial<Accent> = {}): Accent => ({ ...HIT, t, weight: 1, low: 1, high: 0, ...over });
const high = (t: number, over: Partial<Accent> = {}): Accent => ({ ...HIT, t, weight: 1, low: 0, high: 1, ...over });
const all = (style: PosterStyle, vary: number, sizes?: readonly (readonly [number, number])[]) => sheetsOf(style, LINES, { vary, sizes: sizes ?? SIZES });
/** A sheet whose hits go to these lanes. */
function find(style: PosterStyle, by: Lane["by"], least = 1, sizes: readonly (readonly [number, number])[] = [[1920, 1080]]): Sheet {
  for (const vary of [0, 1, 2, 3]) for (const s of all(style, vary, sizes)) if (lanesAt(s, 1)[0]?.by === by && lanesAt(s, 1).length >= least) return s;
  throw new Error(`no ${style} sheet with ${by}`);
}

/** What is seen of the bands: a block of the meter stands on a field of its own colour, and a paper hides what lies under it. */
function seen(lanes: readonly Lane[], strips: readonly Strip[]): Strip[] {
  return strips.map((q) => {
    if (lanes[0].by === "foot") {
      const [top, from] = [q.y + q.h, lanes[0].y1];
      return { ...q, y: (top + from) / 2, h: Math.max(0, top - from) / 2 };
    }
    if (lanes[0].by !== "paper") return q;
    const l = lanes.find((x) => x.turn === q.turn && Math.abs(((x.y1 - x.y0) / 2) * 0.94 - q.h) < 1e-9)!;
    const d = (q.x - (l.x0 + l.x1) / 2) * Math.cos(q.turn) + (q.y - (l.y0 + l.y1) / 2) * Math.sin(q.turn);
    const [from, to] = [Math.max((l.x1 - l.x0) / 2, Math.abs(d) - q.w), Math.abs(d) + q.w];
    const mid = (Math.sign(d) * (from + to)) / 2;
    return { ...q, x: (l.x0 + l.x1) / 2 + mid * Math.cos(q.turn), y: (l.y0 + l.y1) / 2 + mid * Math.sin(q.turn), w: Math.max(0, to - from) / 2 };
  });
}

describe("what answers a hit", () => {
  it("is the ground on every sheet that holds nothing but words, and never where something else does", () => {
    for (const style of POSTER_STYLES)
      for (const vary of [0, 1])
        for (const s of all(style, vary)) {
          const lanes = lanesAt(s, 1);
          const { side, layout } = s.look;
          // (beside a picture it is the picture; on street signs what runs on them)
          if (style === "showtime" || (side !== 0 && layout !== "giant")) expect(lanes, s.at).toEqual([]);
          else expect(lanes.length, s.at).toBeGreaterThan(0);
          for (const l of lanes) {
            expect(l.x1, s.at).toBeGreaterThan(l.x0);
            // (a block of lamps stands up from the edge of the wall)
            expect(l.y1, s.at).toBeGreaterThan(l.by === "foot" ? l.y0 - 1e-9 : l.y0);
            expect(l.speed, s.at).toBeGreaterThan(0);
          }
        }
  });

  it("is there in the first frame, stands for a moment and is drawn out again evenly", () => {
    const s = find("print", "side", 2);
    const long = (t: number) => stripsAt(s, [low(0)], t)[0]?.w ?? 0;
    const full = Math.max(...Array.from({ length: 12 }, (_, i) => long(i / 60)));
    expect(long(0)).toBeGreaterThan(0.6 * full);
    expect(long(0.05)).toBeCloseTo(full, 6);
    expect(full * 2).toBeGreaterThan(0.45);
    const speed = lanesAt(s, 1)[0].speed;
    for (const t of [0.2, 0.3, 0.4]) expect((long(t) - long(t + 0.05)) * 2, String(t)).toBeCloseTo(speed * 0.05, 5);
    expect(long(0.09 + (2 * full) / speed)).toBe(0);
  });

  it("is longer for a strong hit than for a soft one, and nothing for one that is hardly heard or in a section that wants none", () => {
    for (const [style, by] of [["print", "side"], ["concrete", "end"], ["labels", "paper"], ["billboard", "foot"]] as const) {
      const s = find(style, by);
      const size = (weight: number, amount = 1) => stripsAt(s, [low(0, { weight, low: weight })], 0.06, amount).reduce((sum, q) => sum + q.w * q.h, 0);
      expect(size(1), style).toBeGreaterThan(size(0.45));
      expect(size(0.45), style).toBeGreaterThan(0);
      expect(size(by === "foot" ? 0.1 : STRONG - 0.02), style).toBe(0);
      expect(size(1, 0), style).toBe(0);
    }
  });

  it("comes from the left or above for a low hit, from the right or below for a high one", () => {
    const rows = find("print", "side", 2);
    expect(stripsAt(rows, [low(0)], 0.06)[0].x).toBeLessThan(0);
    expect(stripsAt(rows, [high(0)], 0.06)[0].x).toBeGreaterThan(0);
    const columns = find("concrete", "end", 2);
    expect(stripsAt(columns, [low(0)], 0.06)[0].y).toBeGreaterThan(0);
    expect(stripsAt(columns, [high(0)], 0.06)[0].y).toBeLessThan(0);
  });

  it("goes from row to row, and is not always the same one's for a kick", () => {
    const s = find("monolith", "side", 4);
    const kicks = Array.from({ length: 12 }, (_, k) => low(k * 2, { n: k * 2 }));
    const at = kicks.map((a) => stripsAt(s, [a], a.t + 0.06)[0].y);
    expect(new Set(at).size).toBe(2);
    const snares = Array.from({ length: 12 }, (_, k) => high(k * 2, { n: k * 2 + 1 }));
    expect(new Set(snares.map((a) => stripsAt(s, [a], a.t + 0.06)[0].y)).size).toBe(2);
  });

  it("lies exactly under the row it belongs to, waving edge and all", () => {
    for (const s of [...all("print", 0), ...all("wave", 0)]) {
      const lanes = lanesAt(s, 1);
      if (lanes[0]?.by !== "side") continue;
      const edges = posterEdges(s.comp, clock(1))!;
      const H = s.canvas.height;
      for (const l of lanes) {
        const i = edges.shown.findIndex((y) => Math.abs(0.5 - y / H - l.y1) < 1e-9);
        expect(i, s.at).toBeGreaterThanOrEqual(0);
        expect(l.y0, s.at).toBeCloseTo(0.5 - edges.shown[i + 1] / H, 9);
        if (edges.wave[0] > 0) expect([l.top, l.bottom], s.at).toEqual([i > 0 ? i : -1, i < edges.shown.length - 2 ? i + 1 : -1]);
        else expect([l.top, l.bottom], s.at).toEqual([-1, -1]);
      }
    }
  });

  it("waits for the row to be sung, and leaves its bands behind when rows change places", () => {
    const s = find("print", "side", 2);
    const c: SheetClock = { since: 0.5, t: 10.5, whole: false };
    // (the words of a line come one after the other: only what is up may be printed on)
    const lanes = lanesAt(s, 0.5, c).map((l, i) => ({ ...l, at: i ? 3 : 0 }));
    const only = stripsOf({ lanes, recent: [low(0.5), high(0.75, { n: 1 })], now: 0.8, start: 0, amount: 1 });
    expect(new Set(only.map((q) => q.y.toFixed(3))).size).toBe(1);
    // a chorus gives one row more of the wall with every bar
    const edges = posterEdges(s.comp, clock(1.5))!;
    const moved = lanesOf(s.comp, { ...edges, moved: 1.4 }, clock(1.5), s.canvas, 0);
    expect(moved.every((l) => l.at >= 1.4)).toBe(true);
    expect(stripsOf({ lanes: moved, recent: [low(1)], now: 1.5, start: 0, amount: 1 })).toEqual([]);
    expect(stripsOf({ lanes: moved, recent: [low(1), low(1.4)], now: 1.5, start: 0, amount: 1 })).toHaveLength(1);
  });

  it("a row that has just been uncovered takes no hits from before it was there: between two hits no band leaps to another row", () => {
    let rows = 0;
    for (const style of ["print", "billboard", "collage", "wave"] as const)
      for (const vary of [0, 1])
        for (const s of sheetsOf(style, PHRASES, { vary, sizes: [[1920, 1080]] })) {
          const hits = drum({ bpm: 120, per: 1, seconds: 4 });
          // (`up`: the rows that have been all there once stay, whatever the sheet's times say after that)
          let up = 0;
          let was: Strip[] = [];
          for (let t = 0; t < 3.9; t += 1 / 60) {
            const c: SheetClock = { since: t, t: 24 + t, left: 4 - t, voice: true, up };
            const edges = posterEdges(s.comp, c)!;
            const now = stripsOf({ lanes: lanesOf(s.comp, edges, c, s.canvas, 0), recent: heard(hits, t), now: t, start: 0, amount: 1 });
            const last = heard(hits, t).at(-1)!;
            const fresh = now.filter((q) => !was.some((o) => Math.abs(o.y - q.y) < 0.02 && Math.sign(o.x) === Math.sign(q.x)));
            if (fresh.length && t - last.t > 0.03) throw new Error(`${s.at} vary ${vary}: a band out of nothing at ${t.toFixed(2)}, ${(t - last.t).toFixed(2)} s after the last hit`);
            was = now;
            const there = edges.open.filter((x) => x === 1).length;
            if (there > up && t > 1) rows++;
            up = Math.max(up, there);
          }
        }
    // (most of these sheets have such a row)
    expect(rows).toBeGreaterThan(20);
  });

  it("leaves out a row that stands on a plate of its own from wall to wall: a band behind it would never be seen", () => {
    let turned = 0;
    for (const s of [0, 1, 2, 3].flatMap((vary) => sheetsOf("billboard", CHORUS, { vary, sizes: [[1920, 1080], [1080, 1920]] }))) {
      const edges = posterEdges(s.comp, clock(1));
      const plate = s.comp.pieces.find((p) => p.rect && p.rect.w >= 0.98 * s.canvas.width)?.rect;
      if (!plate || !edges || edges.shown.length < 3) continue;
      turned++;
      const lanes = lanesAt(s, 1);
      expect(lanes.length, s.at).toBeGreaterThan(0);
      const y = 0.5 - (plate.y + plate.h / 2) / s.canvas.height;
      expect(lanes.some((l) => y > l.y0 && y < l.y1), s.at).toBe(false);
      // (the hits go to the rows that show them, every one of them)
      for (const n of [0, 1, 2, 3, 4, 5]) expect(stripsOf({ lanes, recent: [low(0.9, { n })], now: 1, start: 0, amount: 1 }).length, `${s.at} ${n}`).toBeGreaterThan(0);
    }
    expect(turned).toBeGreaterThan(0);
  });

  it("does nothing on a dark line's thin strip, on the board of lamps neither", () => {
    const dark = timed(["鮮血染紅這面牆", "我們一起走向死亡", "子彈穿過胸口"]);
    for (const style of POSTER_STYLES)
      for (const s of sheetsOf(style, dark)) {
        expect(s.look.layout, s.at).toBe("strip");
        expect(lanesAt(s, 1), s.at).toEqual([]);
      }
  });

  it("tells apart what is still to be read: no band where its letters would be lost on it", () => {
    for (const inks of INK_SET_IDS)
      for (const style of ["print", "matrix", "concrete"] as const)
        for (const s of sheetsOf(style, LINES.slice(0, 2), { vary: 1, inks, sizes: [[1920, 1080]] })) {
          const lanes = lanesAt(s, 1);
          const { colors } = s.comp.poster!;
          for (const p of s.comp.pieces) {
            if (p.role !== "main") continue;
            for (const g of p.glyphs) {
              if (contrast(colors[g.plate], colors.under) >= 4.5) continue;
              const [x, y] = [(g.x - s.canvas.width / 2) / s.canvas.height, 0.5 - g.y / s.canvas.height];
              expect(lanes.some((l) => l.by !== "foot" && x > l.x0 && x < l.x1 && y > l.y0 && y < l.y1), `${inks} ${s.at} ${g.ch}`).toBe(false);
            }
          }
        }
  });
});

describe("the four beats below a quiet sheet", () => {
  const s = find("billboard", "foot", 4);
  const top = (q: Strip) => q.y + q.h;

  it("stand up one after the other, each at its place in the bar", () => {
    const lanes = lanesAt(s, 1);
    for (const beat of [0, 1, 2, 3]) {
      const [q] = stripsAt(s, [low(0, { beat })], 0.06);
      expect(q.x).toBeCloseTo((lanes[beat].x0 + lanes[beat].x1) / 2, 9);
      expect(top(q)).toBeGreaterThan(fieldFoot(16 / 9) + 0.1);
      expect(top(q)).toBeLessThanOrEqual(fieldFoot(16 / 9) + UP.field + 1e-9);
      // (from the lower edge of the wall: one shape with the field it rises from)
      expect(q.y - q.h).toBeCloseTo(-0.5, 9);
    }
  });

  it("go up like stairs in the bar before a louder section, and stay", () => {
    const steps = [0.25, 0.5, 0.75, 1].map((lift) => stripsAt(s, [], 1, 1, lift).map(top));
    expect(steps.map((x) => x.length)).toEqual([1, 2, 3, 4]);
    const last = steps[3];
    for (let i = 1; i < 4; i++) expect(last[i]).toBeGreaterThan(last[i - 1] + 0.045);
    // (what is struck then still shows, on the highest of them too)
    expect(top(stripsAt(s, [low(1, { beat: 3 })], 1.06, 1, 1)[3])).toBeGreaterThan(last[3] + 0.02);
    expect(steps[1]).toEqual(last.slice(0, 2));
  });

  it("are lit fully on a board of lamps, clear of its letters", () => {
    const m = find("matrix", "foot", 4);
    expect(stripColor(m.comp.poster!, lanesAt(m, 1))).toBe(m.comp.poster!.colors.lit);
    expect(stripColor(s.comp.poster!, lanesAt(s, 1))).toBe(s.comp.poster!.colors.under);
    const H = m.canvas.height;
    const low_ = Math.max(...m.comp.pieces.flatMap((p) => (p.role === "main" ? p.glyphs.map((g) => g.y + g.h / 2) : [])));
    for (const q of stripsAt(m, [0, 1, 2, 3].map((beat) => low(0.8, { beat })), 0.86)) expect(top(q)).toBeLessThan(0.5 - low_ / H);
  });

  it("are one edge of water or torn paper from wall to wall, and blocks of whole fields where a wall is very wide", () => {
    for (const style of ["wave", "collage"] as const) {
      const [one] = lanesAt(find(style, "foot"), 1);
      expect([one.x0, one.x1]).toEqual([-8 / 9, 8 / 9]);
      const wide = lanesAt(find(style, "foot", 4, [[3840, 1080]]), 1);
      const field = 32 / 9 / gridSize(32 / 9).cols;
      expect(wide).toHaveLength(4);
      for (const l of wide) for (const x of [l.x0, l.x1]) expect(((x + 16 / 9) / field) % 1, style).toBeCloseTo(0, 6);
      expect([wide[0].x0, wide[3].x1].map((x) => Number(x.toFixed(6)))).toEqual([-1.777778, 1.777778]);
    }
  });
});

describe("a band and the one before it", () => {
  const s = find("print", "side", 2);
  const mine = (hits: readonly Accent[], t: number) => stripsAt(s, hits, t).map((q) => ({ y: q.y, x: q.x, w: q.w }));

  it("goes on from what is still there: a new hit never makes it shorter", () => {
    for (const gap of [ACCENT_GAP, 0.35, 0.5, 0.8]) {
      const hits = Array.from({ length: 14 }, (_, k) => (k % 2 ? high(k * gap, { n: k }) : low(k * gap, { n: k, weight: 0.4 + 0.1 * (k % 5) })));
      const span = (t: number, y: number, right: boolean) => mine(hits, t).filter((q) => Math.abs(q.y - y) < 1e-6 && q.x > 0 === right).reduce((m, q) => Math.max(m, q.w * 2), 0);
      for (const a of hits.slice(1)) {
        const was = mine(hits, a.t - 1e-4);
        for (const q of was) expect(span(a.t, q.y, q.x > 0), `gap ${gap} at ${a.t.toFixed(2)}`).toBeGreaterThan(q.w * 2 - 1e-3);
      }
    }
  });

  it("does not hang on hits that are long gone: nothing leaps when one of them is forgotten", () => {
    for (const style of ["print", "billboard", "monolith", "concrete", "labels", "matrix"] as const)
      for (const s of all(style, 1, [[1920, 1080]])) {
        const hits = drum({ bpm: 126, per: 2, seconds: 8, weight: 0.8 });
        for (let t = 4; t < 7; t += 0.05) {
          const [short, long] = [heard(hits, t), hits.filter((a) => a.t <= t)].map((recent) => stripsOf({ lanes: lanesAt(s, t), recent, now: t, start: 0, amount: 1 }));
          expect(short.length, `${s.at} ${t.toFixed(2)}`).toBe(long.length);
          short.forEach((q, i) => expect(Math.abs(q.w - long[i].w) + Math.abs(q.h - long[i].h), `${s.at} ${t.toFixed(2)}`).toBeLessThan(0.02));
        }
      }
  });

  it("is never more than the shader draws", () => {
    for (const style of POSTER_STYLES) for (const s of all(style, 0)) for (const t of [1, 2, 3.3]) expect(stripsAt(s, drum({ bpm: 200, per: 2 }), t).length, s.at).toBeLessThanOrEqual(MOST_STRIPS);
  });
});

describe("the LED flash rules", () => {
  // the hardest there is: every hit a full one, on a colour as far from its ground as white from black. The limiter
  // steps in at four changes within a second
  it.each(POSTER_STYLES)("%s: however fast and hard the hits, no part of the wall flickers", (style) => {
    const songs = [drum({ bpm: 90, per: 2, seconds: 5 }), drum({ bpm: 125, per: 2, seconds: 5 }), drum({ bpm: 200, per: 1, seconds: 5 })];
    for (const vary of [0, 1])
      for (const s of all(style, vary, [...SIZES, [1920, 960], [1080, 1350]])) {
        if (!lanesAt(s, 1).length) continue;
        const aspect = aspectOf(s);
        const hits = songs[(s.look.seed + vary) % songs.length];
        const most = mostChanges(aspect, 0, 5, (t) => {
          const lanes = lanesAt(s, t);
          return covered(seen(lanes, stripsOf({ lanes, recent: heard(hits, t), now: t, start: 0, amount: 1 })), aspect);
        });
        expect(most, s.at).toBeLessThanOrEqual(3);
      }
  });
});
