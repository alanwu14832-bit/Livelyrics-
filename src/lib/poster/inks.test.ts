// 音樂祭看板: the ink sets, checked as a printer would: the words read on every ground, and no colour is one
// the flash rules call saturated red (such a ground could not change with the lines, inks.ts).

import { describe, expect, it } from "vitest";
import { parseHex } from "../stage/color";
import { activeSafety, luminance as wallLight, transformRgb } from "../stage/safety";
import { apart, contrast, INK_SET_IDS, INK_SETS, INK_STATES, inksFor, printsOn, saturatedRed, type InkSetId, type InkState, type Pair } from "./inks";
import { POSTER_STYLES } from "./spec";

const PAIRS: { at: string; id: InkSetId; state: InkState; p: Pair }[] = INK_SET_IDS.flatMap((id) => INK_STATES.map((state) => ({ at: `${id}.${state}`, id, state, p: INK_SETS[id][state] })));
const COLOURS = ["ground", "ink", "light", "dark", "accent", "under"] as const;

const linear = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
/** The two numbers of the saturated red rule: red's share of the light, and how much more red there is than the rest. */
function redShare(hex: string): number {
  const [r, g, b] = linear(hex);
  return r / Math.max(r + g + b, 1e-6);
}
function redLight(hex: string): number {
  const [r, g, b] = linear(hex);
  return (r - g - b) * 320;
}

describe("ink sets", () => {
  it("each has a name of its own, a heat between 0 and 1, and four sheets of plain hex colours", () => {
    expect(Object.keys(INK_SETS).sort()).toEqual([...INK_SET_IDS].sort());
    expect(new Set(INK_SET_IDS.map((id) => INK_SETS[id].label)).size).toBe(INK_SET_IDS.length);
    for (const id of INK_SET_IDS) {
      expect(INK_SETS[id].heat).toBeGreaterThanOrEqual(0);
      expect(INK_SETS[id].heat).toBeLessThanOrEqual(1);
    }
    for (const { at, p } of PAIRS) for (const c of COLOURS) expect(p[c], `${at}.${c}`).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("the words read on their ground (4.5 : 1)", () => {
    for (const { at, p } of PAIRS) expect(contrast(p.ink, p.ground), at).toBeGreaterThanOrEqual(4.5);
  });

  /** the parts that become large areas or words; the dots of the picture (`dark`) have their own test */
  const LARGE = ["ground", "ink", "light", "accent", "under"] as const;
  it("no ground, ink, paper or accent is a saturated red", () => {
    for (const { at, p } of PAIRS) for (const c of LARGE) expect(saturatedRed(p[c]), `${at}.${c} ${p[c]}`).toBe(false);
  });
  it("nor are the picture's dots", () => {
    expect(PAIRS.filter(({ p }) => saturatedRed(p.dark)).map(({ at, p }) => `${at} ${p.dark}`)).toEqual([]);
  });

  /** Too close to the rule: red over 0.79 of the light, unless the colour is far too dark to flash (the rule asks for 20 here). */
  const close = (hex: string) => redShare(hex) >= 0.79 && redLight(hex) > 15;
  it("and none comes close to one (red under 0.79 of its light, or hardly any light at all)", () => {
    for (const { at, p } of PAIRS) for (const c of LARGE) expect(close(p[c]), `${at}.${c} ${p[c]} ${redShare(p[c]).toFixed(3)}`).toBe(false);
  });

  it("saturatedRed knows one", () => {
    for (const red of ["#ff0000", "#e60012", "#ff2a1a", "#c00000"]) expect(saturatedRed(red), red).toBe(true);
    for (const not of ["#ff8040", "#ffffff", "#000000", "#ff69b4", "#2036f5"]) expect(saturatedRed(not), not).toBe(false);
  });

  it("the chorus stands on another ground than the verse, and its other side on another again", () => {
    for (const id of INK_SET_IDS) {
      const s = INK_SETS[id];
      expect(s.loud.ground, id).not.toBe(s.calm.ground);
      expect(s.flip.ground, id).not.toBe(s.loud.ground);
    }
  });

  it("the picture's dots can be seen on its paper", () => {
    for (const { at, p } of PAIRS) expect(contrast(p.light, p.dark), at).toBeGreaterThanOrEqual(2.5);
  });

  // 標籤貼紙 prints its words on labels of the accent and of the picture's paper, in the ink or the ground's colour
  const onLabel = (p: Pair, c: "accent" | "light") => Math.max(contrast(p[c], p.ground), contrast(p[c], p.ink));
  it("labels: the ink or the ground's colour reads on the accent and on the picture's paper (4.5 : 1)", () => {
    for (const { at, p } of PAIRS) {
      expect(onLabel(p, "accent"), `${at}.accent ${p.accent}`).toBeGreaterThanOrEqual(4.5);
      expect(onLabel(p, "light"), `${at}.light ${p.light}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  /**
   * 律動: what is thrown in under the words. They are read on it, it is seen on the ground, and it changes the wall the
   * way the letters do, or hardly at all: a band the other way and a row of letters would be light and dark by turns.
   */
  const thrownUnder = (at: string, p: Pair) => {
    expect(contrast(p.under, p.ink), `${at} ${p.under} under ${p.ink}`).toBeGreaterThanOrEqual(4.5);
    expect(apart(p.under, p.ground), `${at} ${p.under} on ${p.ground}`).toBeGreaterThanOrEqual(0.15);
    // (on the wall: as the LED safety pass leaves the colours, softened as it is by default and not at all)
    for (const soften of [0, 0.25]) {
      const safe = activeSafety({ enabled: true, preset: "custom", brightness: 1, flashLimit: true, redProtect: true, soften });
      const onWall = (hex: string) => wallLight(...transformRgb(parseHex(hex), safe));
      const by = onWall(p.under) - onWall(p.ground);
      expect(Math.abs(by) <= 0.05 || by * (onWall(p.ink) - onWall(p.ground)) > 0, `${at} ${p.under}: ${by.toFixed(3)} (soften ${soften})`).toBe(true);
    }
  };
  it("the bands the music throws in: the words read on them, they are seen, and they go the letters' way", () => {
    for (const { at, p } of PAIRS) thrownUnder(at, p);
    for (const id of INK_SET_IDS) for (const state of INK_STATES) thrownUnder(`matrix ${id}.${state}`, inksFor("matrix", id)[state]);
  });

  it("every set has a sheet its picture can be printed on alone: the dark side is seen on the ground", () => {
    for (const id of INK_SET_IDS) expect(INK_STATES.some((s) => printsOn(INK_SETS[id][s])), id).toBe(true);
    expect(printsOn(INK_SETS.ember.calm)).toBe(false);
    expect(printsOn(INK_SETS.ember.rise)).toBe(true);
  });
});

describe("inksFor", () => {
  it("prints every style in the set's own colours but the lamp board", () => {
    for (const style of POSTER_STYLES) for (const id of INK_SET_IDS) if (style !== "matrix") expect(inksFor(style, id)).toBe(INK_SETS[id]);
  });

  it("the lamp board is black on every sheet, its lamps read on it (6 : 1), the chorus is white and is not the verse's colour", () => {
    for (const id of INK_SET_IDS) {
      const set = inksFor("matrix", id);
      expect(inksFor("matrix", id)).toBe(set);
      for (const state of INK_STATES) {
        const p = set[state];
        expect(p.ground, `${id}.${state}`).toBe("#08090a");
        for (const lamp of [p.ink, p.light]) {
          expect(contrast(lamp, p.ground), `${id}.${state} ${lamp}`).toBeGreaterThanOrEqual(6);
          expect(saturatedRed(lamp), `${id}.${state} ${lamp}`).toBe(false);
        }
      }
      expect(set.loud.ink, id).toBe("#f5f7fa");
      expect(set.calm.ink, id).not.toBe(set.loud.ink);
      expect(set.rise.ink, id).not.toBe(set.calm.ink);
    }
  });
});
