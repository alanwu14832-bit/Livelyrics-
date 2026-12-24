// 音樂祭看板: the ink sets. A poster is printed in few colours, so each set is four grounds with the ink
// the words take on them (at least 4.5 : 1, checked in inks.test.ts), the two inks of the printed picture
// and one more colour for labels, thickness and shapes. The four are the song's arc: `calm` a verse,
// `rise` what leads somewhere (a pre-chorus, a bridge, an interlude), `loud` the chorus, `flip` the
// chorus' other side. Chosen by hand as sets; nothing here is computed from the design's palette.

import { mixRgb, parseHex, toHex } from "../stage/color";
import type { SectionKind } from "../types";

export const INK_SET_IDS = ["ember", "cobalt", "acid", "magenta", "sky", "blush", "moss", "violet", "taxi", "concrete", "teal", "mono", "lavender", "show", "night", "peach"] as const;
export type InkSetId = (typeof INK_SET_IDS)[number];

export const INK_STATES = ["calm", "rise", "loud", "flip"] as const;
export type InkState = (typeof INK_STATES)[number];

/** The state a section starts in (its chorus lines may turn it over). */
export const SECTION_INK: Record<SectionKind, InkState> = { intro: "calm", verse: "calm", "pre-chorus": "rise", chorus: "loud", bridge: "rise", solo: "flip", breakdown: "calm", outro: "calm", interlude: "rise" };

export interface Pair {
  ground: string;
  /** the words */
  ink: string;
  /** the printed picture: its paper and its dots */
  light: string;
  dark: string;
  /** labels, thickness, shapes */
  accent: string;
  /**
   * What the music throws in under the words (strips.ts): a flat colour the words stay printed on, so it
   * stands on the words' side of the ground or is as light as it (within a twentieth of the light) — never the
   * other way, where a band thrown in and a row of letters arriving would make the wall go light and dark by turns.
   */
  under: string;
  /** …and where no letter stands on it: on a board of lamps the same colour, fully lit (elsewhere `under` itself) */
  lit?: string;
}

export interface InkSet extends Record<InkState, Pair> {
  label: string;
  /** what it feels like, for the automatic choice: 0 quiet – 1 loud */
  heat: number;
}

/**
 * The flash rules (WCAG 2.3.1) call a colour saturated red when red is four fifths of its light, and count
 * its changes far more strictly than any other's: on such a ground two lines a second would already make
 * the LED safety pass blur the wall. So no ink here is one (inks.test.ts); the oranges, corals and pinks
 * stop just short of it (#ff8040).
 */
export function saturatedRed(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r / Math.max(r + g + b, 1e-6) >= 0.8 && (r - g - b) * 320 > 20;
}

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
/** How light a colour is on the wall (relative luminance, 0–1). */
export const luminance = (hex: string): number => lum(hex);
/** WCAG contrast of two hex colours. */
export function contrast(a: string, b: string): number {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** How far two colours are apart to the eye, whatever their lightness (0–1): a yellow paper on sky blue is another paper. */
export function apart(a: string, b: string): number {
  const c = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const [p, q] = [c(a), c(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / Math.sqrt(3);
}
/** A picture's dark ink is seen on this ground: on its own shadow colour an umbrella loses half of itself. */
export const printsOn = (p: Pair): boolean => contrast(p.dark, p.ground) >= 2.4;

const pair = (ground: string, ink: string, light: string, dark: string, accent: string, under: string): Pair => ({ ground, ink, light, dark, accent, under });

export const INK_SETS: Record<InkSetId, InkSet> = {
  ember: {
    label: "橘火", heat: 0.85,
    calm: pair("#0d0b0a", "#f4efe4", "#ff8040", "#0d0b0a", "#ff8040", "#9c1f63"),
    rise: pair("#f0eadc", "#0d0b0a", "#ff8040", "#0d0b0a", "#ff8040", "#ff8040"),
    loud: pair("#ff8040", "#0d0b0a", "#f4efe4", "#0d0b0a", "#f4efe4", "#ff6a9c"),
    flip: pair("#0d0b0a", "#ff8040", "#f4efe4", "#0d0b0a", "#f4efe4", "#6a1238"),
  },
  cobalt: {
    label: "鈷藍", heat: 0.45,
    calm: pair("#0a0d1f", "#f3f0e8", "#5670ff", "#0a0d1f", "#ff8a3d", "#2a41f5"),
    rise: pair("#ece8dc", "#0a0d1f", "#2a41f5", "#0a0d1f", "#ff8a3d", "#ff8a3d"),
    loud: pair("#2036f5", "#f7f4ec", "#f7f4ec", "#0a0d1f", "#0a0d1f", "#7d34ee"),
    flip: pair("#ff8a3d", "#0a0d1f", "#f7f4ec", "#0a0d1f", "#f7f4ec", "#5670ff"),
  },
  acid: {
    label: "螢光綠", heat: 0.95,
    calm: pair("#10110c", "#f4f5ee", "#c9f01a", "#10110c", "#c9f01a", "#3d7a12"),
    rise: pair("#ecede4", "#10110c", "#ff7d52", "#10110c", "#c9f01a", "#c9f01a"),
    loud: pair("#c9f01a", "#10110c", "#ffffff", "#10110c", "#ff7d52", "#ff7d52"),
    flip: pair("#eef0e4", "#10110c", "#c9f01a", "#10110c", "#c9f01a", "#c9f01a"),
  },
  magenta: {
    label: "桃紅", heat: 0.75,
    calm: pair("#160710", "#ffd9e8", "#ff3d8b", "#160710", "#ff3d8b", "#a8185e"),
    rise: pair("#c3c7ce", "#160710", "#ffffff", "#160710", "#ff4d95", "#ff4d95"),
    loud: pair("#ff4d95", "#160710", "#ffe21a", "#160710", "#ffe21a", "#e8743c"),
    flip: pair("#ffe21a", "#160710", "#ff5a9d", "#160710", "#ff5a9d", "#ff5a9d"),
  },
  sky: {
    label: "晴空", heat: 0.5,
    calm: pair("#1c1666", "#f6f4ec", "#62c9ff", "#1c1666", "#ffe84d", "#2f62e0"),
    rise: pair("#f1eee2", "#1c1666", "#62c9ff", "#1c1666", "#ff8a5c", "#62c9ff"),
    loud: pair("#62c9ff", "#151046", "#ffe84d", "#151046", "#ffe84d", "#ff8a5c"),
    flip: pair("#ffe84d", "#151046", "#62c9ff", "#151046", "#ff7a5c", "#62c9ff"),
  },
  blush: {
    label: "粉與酒紅", heat: 0.55,
    calm: pair("#430815", "#ffc6da", "#ff8fb4", "#430815", "#ff8fb4", "#9c2455"),
    rise: pair("#ffc6da", "#430815", "#fff3f6", "#430815", "#ff8fb4", "#ff6a9c"),
    loud: pair("#ff6a9c", "#2f0712", "#ffe3ec", "#2f0712", "#ffe3ec", "#f5803a"),
    flip: pair("#ffc021", "#2f0712", "#ff8fb4", "#2f0712", "#ff9dbd", "#ff6a9c"),
  },
  moss: {
    label: "青苔", heat: 0.45,
    calm: pair("#07291f", "#fff2d4", "#17b083", "#07291f", "#ff8a2a", "#0f7a58"),
    rise: pair("#f6e9cb", "#07291f", "#17b083", "#07291f", "#ff8a2a", "#ff8a2a"),
    loud: pair("#14b987", "#05211a", "#fff2d4", "#05211a", "#fff2d4", "#35b6d6"),
    flip: pair("#ff8a2a", "#05211a", "#fff2d4", "#05211a", "#fff2d4", "#14b987"),
  },
  violet: {
    label: "紫與檸檬", heat: 0.7,
    calm: pair("#140a2a", "#efe9ff", "#9468ff", "#140a2a", "#d6ff3f", "#5c2bf0"),
    rise: pair("#cdbcff", "#140a2a", "#ffffff", "#140a2a", "#ff7a6b", "#9468ff"),
    loud: pair("#d6ff3f", "#140a2a", "#b497ff", "#140a2a", "#b497ff", "#b497ff"),
    flip: pair("#5c2bf0", "#ffffff", "#d6ff3f", "#140a2a", "#140a2a", "#bd25bd"),
  },
  taxi: {
    label: "計程車黃", heat: 0.85,
    calm: pair("#121212", "#f5f2ea", "#ffd21a", "#121212", "#ffd21a", "#55554f"),
    rise: pair("#efebe0", "#121212", "#ff7d52", "#121212", "#ffd21a", "#ffd21a"),
    loud: pair("#ffd21a", "#121212", "#ffffff", "#121212", "#ff8a5c", "#ff8a5c"),
    flip: pair("#121212", "#ffd21a", "#f5f2ea", "#121212", "#f5f2ea", "#4a4944"),
  },
  concrete: {
    label: "水泥", heat: 0.2,
    calm: pair("#141617", "#fbfaf6", "#c2c5c6", "#141617", "#ff8040", "#5e6466"),
    rise: pair("#c2c5c6", "#141617", "#fbfaf6", "#141617", "#ff8457", "#ff8457"),
    loud: pair("#ff8040", "#141617", "#fbfaf6", "#141617", "#fbfaf6", "#9a9ea0"),
    flip: pair("#eceae3", "#141617", "#ff8457", "#141617", "#ff8457", "#ff8457"),
  },
  teal: {
    label: "海與珊瑚", heat: 0.4,
    calm: pair("#05272c", "#eafaf6", "#16c3c3", "#05272c", "#ff7a6e", "#0c7676"),
    rise: pair("#dcf1ec", "#05272c", "#16c3c3", "#05272c", "#ff8a7f", "#ff8a7f"),
    loud: pair("#1ec8c4", "#041f23", "#ffffff", "#041f23", "#ffffff", "#ff7a6e"),
    flip: pair("#ff7a6e", "#041f23", "#eafaf6", "#041f23", "#eafaf6", "#16b5b5"),
  },
  mono: {
    label: "黑白珊瑚", heat: 0.6,
    calm: pair("#0b0b0c", "#efeeea", "#a9a9a6", "#0b0b0c", "#ff7465", "#55555a"),
    rise: pair("#d3d3ce", "#0b0b0c", "#ff7465", "#0b0b0c", "#ffffff", "#ff7465"),
    loud: pair("#efeeea", "#0b0b0c", "#ff7465", "#0b0b0c", "#ff7465", "#ff7465"),
    flip: pair("#0b0b0c", "#efeeea", "#ff7465", "#0b0b0c", "#ff7465", "#b03a52"),
  },
  lavender: {
    label: "薰衣草", heat: 0.35,
    calm: pair("#2a1140", "#f3ecff", "#b79cff", "#2a1140", "#ff8a52", "#6b3fb5"),
    rise: pair("#d9ccff", "#2a1140", "#ffffff", "#2a1140", "#ff8a52", "#a07cff"),
    loud: pair("#b79cff", "#1e0b30", "#fff1e6", "#1e0b30", "#fff1e6", "#ff8a52"),
    flip: pair("#ff8a52", "#1e0b30", "#f3ecff", "#1e0b30", "#f3ecff", "#b79cff"),
  },
  show: {
    label: "市場招牌", heat: 0.9,
    calm: pair("#0a5f3c", "#fff6d6", "#ffd23f", "#04251a", "#ffd23f", "#b02a5e"),
    rise: pair("#fffdf4", "#17130a", "#ec6397", "#17130a", "#ffd23f", "#ffd23f"),
    loud: pair("#ffd23f", "#17130a", "#fffdf4", "#17130a", "#ec6397", "#ec6397"),
    flip: pair("#ec6397", "#17130a", "#fffdf4", "#17130a", "#ffd23f", "#2fa86a"),
  },
  night: {
    label: "夜行燈牌", heat: 0.6,
    calm: pair("#08090a", "#c4e4ff", "#c4e4ff", "#08090a", "#ffb547", "#2f5f85"),
    rise: pair("#e6eef2", "#08090a", "#ffb547", "#08090a", "#ffb547", "#ffb547"),
    loud: pair("#c4e4ff", "#08090a", "#ffffff", "#08090a", "#ffb547", "#ffb547"),
    flip: pair("#08090a", "#ffb547", "#ffb547", "#08090a", "#c4e4ff", "#1f4a70"),
  },
  peach: {
    label: "蜜桃與深綠", heat: 0.35,
    calm: pair("#123024", "#ffe1cf", "#ff9a76", "#123024", "#ffd23f", "#2a6f52"),
    rise: pair("#ffe1cf", "#123024", "#ff9a76", "#123024", "#ffa888", "#ff9a76"),
    loud: pair("#ff9a76", "#0e261c", "#fff3ea", "#0e261c", "#fff3ea", "#3bb083"),
    flip: pair("#1a4933", "#ffe9dc", "#ff9a76", "#0e261c", "#0e261c", "#a03a62"),
  },
};

/** What a lamp board is wherever no lamp is lit. */
const UNLIT = "#08090a";
const LAMP_WHITE = "#f5f7fa";

/**
 * 點陣燈牌 on any set: the board is black on every sheet and the inks are its lamps — the set's clearest
 * colour in the verses, its second before the chorus, white in the chorus (a whole field of lit lamps
 * with brown letters on it was graph paper, not a lamp board).
 */
function lampPairs(set: InkSet): InkSet {
  const all = [set.loud.ground, set.flip.ground, set.flip.ink, set.calm.light, set.calm.accent, set.rise.light, set.loud.light, LAMP_WHITE].filter((c) => contrast(c, UNLIT) >= 6);
  const a = all[0];
  const b = all.find((c) => apart(c, a) > 0.25) ?? LAMP_WHITE;
  // (what the music lights behind the letters: the other colour's lamps, turned down until the letters are read on
  // them. Turned down that far a yellow or a white is only dirt, a blue or a pink is still one: then the set's own)
  const behind = (first: string, ink: string): Pick<Pair, "under" | "lit"> => {
    const some = [first, set.calm.under, set.rise.under, set.loud.under, set.flip.under, a].map((c) => ({ under: turnedDown(c, ink), lit: turnedUp(c) }));
    const seen = (c: { under: string }) => apart(c.under, UNLIT);
    return seen(some[0]) >= 0.26 ? some[0] : some.reduce((x, y) => (seen(y) > seen(x) + 0.01 ? y : x));
  };
  const board = (ink: string, light: string, accent: string, first: string): Pair => ({ ground: UNLIT, ink, light, dark: UNLIT, accent, ...behind(first, ink) });
  return { ...set, calm: board(a, a, b, b), rise: board(b, b, a, a), loud: board(LAMP_WHITE, a, b, a === LAMP_WHITE ? b : a), flip: board(a, LAMP_WHITE, b, b) };
}
/** Lamps of colour `c`, as bright as letters of `ink` allow (4.6 : 1). */
function turnedDown(c: string, ink: string): string {
  let out = c;
  for (let k = 1; k > 0.1 && contrast(out, ink) < 4.6; k -= 0.02) out = toHex(mixRgb(parseHex(UNLIT), parseHex(c), k));
  return out;
}
/** Lamps of colour `c` as bright as they are elsewhere on the board: a dark blue or a wine red is one of a print. */
function turnedUp(c: string): string {
  const rgb = parseHex(c);
  const k = Math.max(1, 0.82 / Math.max(...rgb, 0.01));
  return toHex(rgb.map((v) => v * k) as typeof rgb);
}
const LAMPS = new Map<InkSetId, InkSet>();

/** The four sheets' inks as a style prints them. */
export function inksFor(style: string, id: InkSetId): InkSet {
  if (style !== "matrix") return INK_SETS[id];
  let made = LAMPS.get(id);
  if (!made) LAMPS.set(id, (made = lampPairs(INK_SETS[id])));
  return made;
}

/** The colour a sheet is known by, for a swatch: its ground, or (every ground of a lamp board is black) its lamps'. */
export const swatch = (style: string, p: Pair): string => (style === "matrix" ? p.ink : p.ground);
