// 街頭招牌 with the music (round 46): the line that runs round every sign and the chevrons that count the bar. Judged on
// the shader's own code (run on the CPU) and by the LED flash limiter's own detector.

import { describe, expect, it } from "vitest";
import type { Accent } from "../stage/groove";
import { SIGNS_GLSL } from "../stage/poster/signs";
import { compileForCpu, type CompiledProgram, type Uniforms } from "../stage/program/glsl-eval";
import { FLASH, gridSize } from "../stage/safety";
import { drum, mostChanges } from "../stage/testing/wall";
import { sheetsOf, timed, type Sheet } from "../type/testing/sheets";
import { beatsOf, broadOf, CHEVRON, marched, MOST_BOARDS, RIM, rowOf, runOf, signsOf, type Beats, type SignsDraw } from "./signs";

const LINES = timed(["我們還醒著", "就算整個世界都睡著了 我們還醒著 在這條路上 一直開一直開", "跑", "風起了 雨下了"]);
const WALLS = [[1920, 1080], [1080, 1920], [3840, 1080]] as const;
const NONE: Beats = [0, 0, 0, 0];
const sheets = (walls: readonly (readonly [number, number])[] = WALLS): Sheet[] => sheetsOf("showtime", LINES, { sizes: walls });
const drawn = (s: Sheet, drive = 0, beats: Beats = NONE): SignsDraw => signsOf(s.comp.poster!.signs!, s.canvas, drive, beats);
const aspectOf = (s: Sheet) => s.canvas.width / s.canvas.height;

/** The shader's two functions, at a point from the middle of the wall (heights, y up); `uPulse`: how far the dashes have come. */
const UNIFORMS = {
  uRes: [1, 1], uTime: 0, uClock: 0, uSongTime: 0, uSongProgress: 0, uSeed: 0, uBeat: 0, uBeatN: 0, uBar: 0, uTempo: 2, uPulse: 0, uEnergy: 0, uLevel: 0, uBass: 0, uOnset: 0, uIntensity: 1, uMaster: 1, uReact: 0,
  uSection: 0, uSectionKind: 0, uSectionEnergy: 0, uSectionProgress: 0, uMode: 0, uParams: [0, 0, 0, 0], uBg: [0, 0, 0], uPri: [1, 1, 1], uAcc: [1, 1, 1], uInk: [1, 1, 1], uPal: [[0, 0, 0]], uZone: [0, 0, 1, 1], uTypeBox: [0, 0, 1, 1],
} as unknown as Uniforms;
const num = (x: number) => (Number.isInteger(x) ? `${x}.0` : x.toFixed(9));
const vec = (xs: readonly number[]) => `vec${xs.length}(${xs.map(num).join(", ")})`;
const run = (body: string): CompiledProgram => compileForCpu(`${SIGNS_GLSL}\nvec3 scene(vec2 p) { return ${body}; }`, UNIFORMS);
const rim = (d: SignsDraw, i: number, e = 1 / 1080): CompiledProgram => {
  const [x, y, w, h] = d.boards[i].at;
  return run(`vec3(rimAt(p - ${vec([x, y])}, ${vec([w, h])}, vec4(${d.march.slice(0, 3).map(num).join(", ")}, uPulse), 1.0, ${num(e)}), 0.0)`);
};

describe("street signs", () => {
  it("have boards with a line inside, no more than the shader draws, and a row of chevrons on the one without words", () => {
    let rows = 0;
    for (const s of sheets()) {
      const signs = s.comp.poster!.signs!;
      expect(signs.boards.length, s.at).toBeGreaterThan(0);
      expect(signs.boards.length, s.at).toBeLessThanOrEqual(MOST_BOARDS);
      const d = drawn(s);
      const half = aspectOf(s) / 2;
      for (const b of d.boards) {
        const [x, y, w, h] = b.at;
        expect(Math.abs(x) + w, s.at).toBeLessThan(half);
        expect(Math.abs(y) + h, s.at).toBeLessThan(0.5);
      }
      if (!d.row) continue;
      rows++;
      // in fours, one for each beat, and all of them on the wall
      expect(d.row.n % 4, s.at).toBe(0);
      const last = d.row.at[0] + d.row.way * (d.row.n - 1) * d.row.at[3];
      for (const x of [d.row.at[0], last]) expect(Math.abs(x) + d.row.at[2] / 2, s.at).toBeLessThan(half);
      expect(Math.abs(d.row.at[1]) + d.row.at[2], s.at).toBeLessThan(0.5);
    }
    expect(rows).toBeGreaterThan(0);
  });

  it("send their dashes on with every hit, and let them stand between", () => {
    expect(marched(0)).toBe(0);
    expect(marched(1)).toBeCloseTo(RIM.step, 9);
    expect(marched(2 / RIM.step + 0.25 / RIM.step)).toBeCloseTo(0.25, 9);
    expect(marched(Number.NaN)).toBe(0);
    const s = sheets([WALLS[0]])[0];
    expect(drawn(s, 0.4).march[3]).toBeGreaterThan(drawn(s, 0.1).march[3]);
  });
});

describe("the line round a sign", () => {
  it("is as thick as it is drawn, and dashed evenly all the way round", () => {
    const s = sheets([WALLS[0]])[0];
    const d = drawn(s);
    const p = rim(d, 0);
    const [x, y, w, h] = d.boards[0].at;
    const [thick, period, dash] = d.march;
    // across the line, in the middle of its upper side
    const on = (dy: number) => p.scene([x, y + h - dy]).color[0];
    expect(on(thick / 2)).toBeCloseTo(1, 2);
    expect(on(thick * 1.6)).toBeCloseTo(0, 2);
    expect(on(-thick * 0.6)).toBeCloseTo(0, 2);
    // along it
    const along = (t: number): [number, number] => {
      const l = t * 4 * (w + h);
      const i = thick / 2;
      if (l < 2 * w) return [x - w + l, y + h - i];
      if (l < 2 * w + 2 * h) return [x + w - i, y + h - (l - 2 * w)];
      if (l < 4 * w + 2 * h) return [x + w - (l - 2 * w - 2 * h), y - h + i];
      return [x - w + i, y - h + (l - 4 * w - 2 * h)];
    };
    const n = 6000;
    const marks = Array.from({ length: n }, (_, i) => (p.scene(along((i + 0.5) / n)).color[1] > 0.5 ? 1 : 0));
    expect(marks.reduce<number>((a, b) => a + b, 0) / n).toBeCloseTo(dash, 1);
    const starts = marks.filter((m, i) => m && !marks[(i + n - 1) % n]).length;
    // (one that goes round a corner may be cut there)
    expect(starts - Math.round((4 * (w + h)) / period)).toBeGreaterThanOrEqual(0);
    expect(starts - Math.round((4 * (w + h)) / period)).toBeLessThanOrEqual(4);
  });

  it("may run as fast as it likes: every field of the wall holds as much of it as before", () => {
    for (const s of WALLS.map((wall) => sheets([wall])[1])) {
      const aspect = aspectOf(s);
      const { cols, rows } = gridSize(aspect);
      const [cw, ch] = [aspect / cols, 1 / rows];
      // from one dash to the next is one field
      expect(runOf(aspect).period).toBeCloseTo(cw, 9);
      const d = drawn(s);
      const phases = [0, 0.3, 0.6, 0.85];
      const held = new Map<number, number[]>();
      d.boards.forEach((b, i) => {
        const p = rim(d, i);
        const [x, y, w, h] = b.at;
        const thick = d.march[0];
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < cols; c++) {
            const [x0, y1] = [c * cw - aspect / 2, 0.5 - r * ch];
            // (only where the line passes)
            const [dx0, dx1] = [Math.abs(x0 - x), Math.abs(x0 + cw - x)];
            const [dy0, dy1] = [Math.abs(y1 - y), Math.abs(y1 - ch - y)];
            const [far, near] = [[Math.max(dx0, dx1), Math.max(dy0, dy1)], [x0 < x && x0 + cw > x ? 0 : Math.min(dx0, dx1), y1 > y && y1 - ch < y ? 0 : Math.min(dy0, dy1)]];
            if (near[0] > w || near[1] > h || (far[0] < w - thick && far[1] < h - thick)) continue;
            const of = held.get(r * cols + c) ?? phases.map(() => 0);
            held.set(r * cols + c, of);
            phases.forEach((phase, j) => {
              p.setUniforms({ ...UNIFORMS, uPulse: phase });
              for (let k = 0; k < 196; k++) {
                const [on, dash] = p.scene([x0 + (((k % 14) + 0.5) / 14) * cw, y1 - ((Math.floor(k / 14) + 0.5) / 14) * ch]).color;
                of[j] += (on * dash) / 196;
              }
            });
          }
      });
      expect(held.size).toBeGreaterThan(20);
      // (less than a tenth of all the light there is does not count as a change: only fields at a board's corners have
      // more, and in no part of the wall do they come near the quarter that would be one)
      const [w, h] = [Math.round(cols * FLASH.FIELD), Math.round(rows * FLASH.FIELD)];
      const moved = [...held].filter(([, of]) => Math.max(...of) - Math.min(...of) >= 0.1).map(([k]) => [k % cols, Math.floor(k / cols)]);
      const most = Math.max(0, ...moved.map(([x]) => x).flatMap((x0) => moved.map(([, y]) => y).map((y0) => moved.filter(([x, y]) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h).length)));
      expect(most, s.at).toBeLessThanOrEqual(0.5 * FLASH.AREA * w * h);
    }
  });
});

describe("the chevrons", () => {
  const hit = (over: Partial<Accent>): Accent => ({ ...drum({ bpm: 120 })[0], ...over });

  it("count the bar: each hit makes those of its own beat heavy, at once, and they grow thin again", () => {
    const at = (now: number) => beatsOf({ recent: [hit({ t: 0, beat: 2 })], now, start: 0, amount: 1 });
    expect(at(0)[2]).toBeGreaterThan(0.6);
    expect(at(0.05)[2]).toBeCloseTo(1, 6);
    expect([at(0.05)[0], at(0.05)[1], at(0.05)[3]]).toEqual([0, 0, 0]);
    expect(at(0.2)[2]).toBeGreaterThan(at(0.4)[2]);
    expect(Math.max(...at(0.75))).toBe(0);
    // nothing for one that is hardly heard, from before the sheet, or in a section that wants none
    expect(beatsOf({ recent: [hit({ t: 0, weight: 0.1 })], now: 0.05, start: 0, amount: 1 })).toEqual(NONE);
    expect(beatsOf({ recent: [hit({ t: 0 })], now: 0.55, start: 0.5, amount: 1 })).toEqual(NONE);
    expect(beatsOf({ recent: [hit({ t: 0 })], now: 0.05, start: 0, amount: 0 })).toEqual(NONE);
  });

  it("stay heavy beat after beat in the bar before a louder section", () => {
    const steps = [0.25, 0.5, 0.75, 1].map((lift) => beatsOf({ recent: [], now: 1, start: 0, amount: 1, lift }).filter((k) => k > 0.5).length);
    expect(steps).toEqual([1, 2, 3, 4]);
  });

  it("are broader for a heavy beat and never touch each other", () => {
    for (const [room, height] of [[1.6, 0.2], [0.9, 0.3], [3.2, 0.25]]) {
      const r = rowOf(room, height)!;
      expect(r.n % 4).toBe(0);
      expect(r.wide + (r.n - 1) * r.step).toBeCloseTo(room, 9);
      expect(broadOf(r.broad, r.step, 0)).toBe(r.broad);
      expect(broadOf(r.broad, r.step, 1)).toBeGreaterThan(1.2 * r.broad);
      expect(broadOf(r.broad, r.step, 1)).toBeLessThanOrEqual(Math.max(r.broad, CHEVRON.room * r.step) + 1e-9);
      expect(broadOf(r.broad, r.step, 1)).toBeLessThan(r.step);
    }
    // (a board with no room for four has none)
    expect(rowOf(0.2, 0.5)).toBeNull();
  });

  it("are the same in the shader: the first is beat one, and they point where they should", () => {
    const [half, step, n] = [0.1, 0.3, 4];
    const p = run(`vec3(rowAt(p, ${vec([half, step, n])}, ${vec([0.2, 0.08, 0.08, 0.08])}, 0.001))`);
    const wide = (i: number) => Array.from({ length: 300 }, (_, k) => p.scene([i * step - 0.15 + k / 1000, half / 2]).color[0]).reduce((a, b) => a + b, 0) / 1000;
    expect(wide(0)).toBeCloseTo(0.2, 2);
    expect(wide(1)).toBeCloseTo(0.08, 2);
    // its tip is further on than its arms
    const middle = (y: number) => {
      const on = Array.from({ length: 400 }, (_, k) => -0.2 + k / 1000).filter((x) => p.scene([x, y]).color[0] > 0.5);
      return (on[0] + on[on.length - 1]) / 2;
    };
    expect(middle(0) - middle(half * 0.9)).toBeCloseTo(half * 0.9, 2);
    expect(p.scene([0, half * 1.05]).color[0]).toBe(0);
  });

  it("never make the wall flicker, however hard and fast the beat, on the largest board there is", () => {
    for (const s of WALLS.map((wall) => sheets([wall]).find((x) => x.comp.poster!.signs!.row)!)) {
      const aspect = aspectOf(s);
      const { cols, rows } = gridSize(aspect);
      const [cw, ch] = [aspect / cols, 1 / rows];
      const { at, n, way } = drawn(s).row!;
      const hits = drum({ bpm: 170, per: 1, seconds: 4 });
      // how much of a field a chevron covers: its upright bar, leant by 45 degrees, line by line
      const light = (broad: SignsDraw["row"]) => {
        const out = new Float32Array(cols * rows);
        for (let r = 0; r < rows; r++)
          for (let k = 0; k < 6; k++) {
            const q = 0.5 - (r + (k + 0.5) / 6) * ch - at[1];
            if (Math.abs(q) > at[2]) continue;
            for (let i = 0; i < n; i++) {
              const mid = at[0] + way * (i * at[3] - Math.abs(q) + at[2] / 2);
              const [a, b] = [mid - broad!.broad[i % 4] / 2, mid + broad!.broad[i % 4] / 2];
              for (let c = Math.max(0, Math.floor((a + aspect / 2) / cw)); c <= Math.min(cols - 1, Math.floor((b + aspect / 2) / cw)); c++) {
                const x0 = c * cw - aspect / 2;
                out[r * cols + c] += Math.max(0, Math.min(b, x0 + cw) - Math.max(a, x0)) / cw / 6;
              }
            }
          }
        return out;
      };
      const most = mostChanges(aspect, 0, 4, (t) => light(drawn(s, 0, beatsOf({ recent: hits.filter((a) => a.t <= t && a.t > t - 2.6), now: t, start: 0, amount: 1 })).row));
      expect(most, s.at).toBeLessThanOrEqual(2);
    }
  });
});
