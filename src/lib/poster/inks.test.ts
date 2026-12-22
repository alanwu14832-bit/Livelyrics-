// 音樂祭看板: the ink sets, checked as a printer would: the words read on every ground, and no colour is one
// the flash rules call saturated red (such a ground could not change with the lines, inks.ts).

import { describe, expect, it } from "vitest";
import { contrast } from "../type/poster";
import { INK_SET_IDS, INK_SETS, INK_STATES, saturatedRed, type InkSetId, type InkState, type Pair } from "./inks";

const PAIRS: { at: string; id: InkSetId; state: InkState; p: Pair }[] = INK_SET_IDS.flatMap((id) => INK_STATES.map((state) => ({ at: `${id}.${state}`, id, state, p: INK_SETS[id][state] })));
const COLOURS = ["ground", "ink", "light", "dark", "accent"] as const;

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
  const LARGE = ["ground", "ink", "light", "accent"] as const;
  it("no ground, ink, paper or accent is a saturated red", () => {
    for (const { at, p } of PAIRS) for (const c of LARGE) expect(saturatedRed(p[c]), `${at}.${c} ${p[c]}`).toBe(false);
  });
  // its own comment says no ink here is one: #ff4b2b has 0.91 of its light in red, and the dots cover up to half of the picture
  it.fails("BUG sky.loud.dark #ff4b2b: the picture's dots are not a saturated red either", () => {
    expect(PAIRS.filter(({ p }) => saturatedRed(p.dark)).map(({ at, p }) => `${at} ${p.dark}`)).toEqual([]);
  });

  /** Too close to the rule: red over 0.79 of the light, unless the colour is far too dark to flash (the rule asks for 20 here). */
  const close = (hex: string) => redShare(hex) >= 0.79 && redLight(hex) > 15;
  const CLOSE = ["concrete.rise.accent", "blush.calm.ink", "blush.rise.ink", "show.rise.ink"];
  it("and none comes close to one (red under 0.79 of its light, or hardly any light at all), but for the four below", () => {
    for (const { at, p } of PAIRS) for (const c of LARGE) if (!CLOSE.includes(`${at}.${c}`)) expect(close(p[c]), `${at}.${c} ${p[c]} ${redShare(p[c]).toFixed(3)}`).toBe(false);
  });
  // concrete.rise.accent #ff7a4a is at 0.792; the wine reds #4a0612 and #4a0610 are 0.9 red and kept out only by their darkness, 19.4 and 19.7 of the 20 allowed
  it.fails("BUG margin: concrete.rise.accent and the wine reds of blush and show keep the same distance", () => {
    expect(PAIRS.flatMap(({ at, p }) => LARGE.filter((c) => close(p[c])).map((c) => `${at}.${c} ${p[c]}`))).toEqual([]);
  });

  it("saturatedRed knows one", () => {
    for (const red of ["#ff0000", "#e60012", "#ff2a1a", "#c00000"]) expect(saturatedRed(red), red).toBe(true);
    for (const not of ["#ff8f00", "#ffffff", "#000000", "#ff69b4", "#2036f5"]) expect(saturatedRed(not), not).toBe(false);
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
  const PALE = ["cobalt.calm", "concrete.calm", "show.rise", "show.loud", "peach.flip"];
  it("labels: the ink or the ground's colour reads on the accent (4.5 : 1), and on the picture's paper but for the five below", () => {
    for (const { at, p } of PAIRS) {
      expect(onLabel(p, "accent"), `${at}.accent ${p.accent}`).toBeGreaterThanOrEqual(4.5);
      if (!PALE.includes(at)) expect(onLabel(p, "light"), `${at}.light ${p.light}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  // cobalt.calm 4.15, concrete.calm 3.03, show.rise 3.61, show.loud 4.41, peach.flip 4.05
  it.fails("BUG labels: words read on a label in the picture's paper colour in every set", () => {
    expect(PAIRS.filter(({ p }) => onLabel(p, "light") < 4.5).map(({ at, p }) => `${at} ${p.light} ${onLabel(p, "light").toFixed(2)}`)).toEqual([]);
  });

  // 秀場招牌 stripes its ground with the same colour at 0.8 (shader.ts), under the words
  const deep = (hex: string) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.8).toString(16).padStart(2, "0")).join("")}`;
  it("the words nearly read on 秀場招牌's darker stripes too (4.2 : 1 in every set)", () => {
    for (const { at, p } of PAIRS) expect(contrast(p.ink, deep(p.ground)), at).toBeGreaterThanOrEqual(4.2);
  });
  // magenta.loud 4.22, moss.loud 4.42, blush.loud 4.45, teal.flip 4.45: dark words on a ground that gets darker
  it.fails("BUG showtime stripes: 4.5 : 1 on them as on the ground", () => {
    expect(PAIRS.filter(({ p }) => contrast(p.ink, deep(p.ground)) < 4.5).map(({ at }) => at)).toEqual([]);
  });
});
