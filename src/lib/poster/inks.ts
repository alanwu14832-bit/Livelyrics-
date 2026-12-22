// 音樂祭看板: the ink sets. A poster is printed in few colours, so each set is four grounds with the ink
// the words take on them (at least 4.5 : 1, checked in inks.test.ts), the two inks of the printed picture
// and one more colour for labels, thickness and shapes. The four are the song's arc: `calm` a verse,
// `rise` what leads somewhere (a pre-chorus, a bridge, an interlude), `loud` the chorus, `flip` the
// chorus' other side. Chosen by hand as sets; nothing here is computed from the design's palette.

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
 * stop just short of it (#ff8f00).
 */
export function saturatedRed(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r / Math.max(r + g + b, 1e-6) >= 0.8 && (r - g - b) * 320 > 20;
}

const pair = (ground: string, ink: string, light: string, dark: string, accent: string): Pair => ({ ground, ink, light, dark, accent });

export const INK_SETS: Record<InkSetId, InkSet> = {
  ember: {
    label: "橘火", heat: 0.85,
    calm: pair("#0d0b0a", "#f4efe4", "#ff8f00", "#0d0b0a", "#ff8f00"),
    rise: pair("#f0eadc", "#0d0b0a", "#ff8f00", "#0d0b0a", "#ff8f00"),
    loud: pair("#ff8f00", "#0d0b0a", "#f4efe4", "#0d0b0a", "#f4efe4"),
    flip: pair("#0d0b0a", "#ff8f00", "#f4efe4", "#0d0b0a", "#f4efe4"),
  },
  cobalt: {
    label: "鈷藍", heat: 0.45,
    calm: pair("#0a0d1f", "#f3f0e8", "#5670ff", "#0a0d1f", "#ff8a3d"),
    rise: pair("#ece8dc", "#0a0d1f", "#2a41f5", "#0a0d1f", "#ff8a3d"),
    loud: pair("#2036f5", "#f7f4ec", "#f7f4ec", "#0a0d1f", "#0a0d1f"),
    flip: pair("#ff8a3d", "#0a0d1f", "#f7f4ec", "#0a0d1f", "#f7f4ec"),
  },
  acid: {
    label: "螢光綠", heat: 0.95,
    calm: pair("#10110c", "#f4f5ee", "#c9f01a", "#10110c", "#c9f01a"),
    rise: pair("#ecede4", "#10110c", "#ff7d52", "#10110c", "#c9f01a"),
    loud: pair("#c9f01a", "#10110c", "#ffffff", "#10110c", "#ff7d52"),
    flip: pair("#eef0e4", "#10110c", "#c9f01a", "#10110c", "#c9f01a"),
  },
  magenta: {
    label: "桃紅", heat: 0.75,
    calm: pair("#c3c7ce", "#160710", "#ffffff", "#160710", "#ff4d95"),
    rise: pair("#160710", "#ffd9e8", "#ff3d8b", "#160710", "#ff3d8b"),
    loud: pair("#ff4d95", "#160710", "#ffe21a", "#160710", "#ffe21a"),
    flip: pair("#ffe21a", "#160710", "#ff5a9d", "#160710", "#ff5a9d"),
  },
  sky: {
    label: "晴空", heat: 0.5,
    calm: pair("#1c1666", "#f6f4ec", "#62c9ff", "#1c1666", "#ffe84d"),
    rise: pair("#f1eee2", "#1c1666", "#62c9ff", "#1c1666", "#ff8a5c"),
    loud: pair("#62c9ff", "#151046", "#ffe84d", "#151046", "#ffe84d"),
    flip: pair("#ffe84d", "#151046", "#62c9ff", "#151046", "#ff7a5c"),
  },
  blush: {
    label: "粉與酒紅", heat: 0.55,
    calm: pair("#ffc6da", "#430815", "#fff3f6", "#430815", "#ff8fb4"),
    rise: pair("#fbeee8", "#430815", "#ff8fb4", "#430815", "#ffc6da"),
    loud: pair("#ff6a9c", "#2f0712", "#ffe3ec", "#2f0712", "#ffe3ec"),
    flip: pair("#ffc021", "#2f0712", "#ff8fb4", "#2f0712", "#ff9dbd"),
  },
  moss: {
    label: "青苔", heat: 0.45,
    calm: pair("#07291f", "#fff2d4", "#17b083", "#07291f", "#ff8a2a"),
    rise: pair("#f6e9cb", "#07291f", "#17b083", "#07291f", "#ff8a2a"),
    loud: pair("#14b987", "#05211a", "#fff2d4", "#05211a", "#fff2d4"),
    flip: pair("#ff8a2a", "#05211a", "#fff2d4", "#05211a", "#fff2d4"),
  },
  violet: {
    label: "紫與檸檬", heat: 0.7,
    calm: pair("#140a2a", "#efe9ff", "#8b5cff", "#140a2a", "#d6ff3f"),
    rise: pair("#cdbcff", "#140a2a", "#ffffff", "#140a2a", "#ff7a6b"),
    loud: pair("#d6ff3f", "#140a2a", "#b497ff", "#140a2a", "#b497ff"),
    flip: pair("#5c2bf0", "#ffffff", "#d6ff3f", "#140a2a", "#140a2a"),
  },
  taxi: {
    label: "計程車黃", heat: 0.85,
    calm: pair("#121212", "#f5f2ea", "#ffd21a", "#121212", "#ffd21a"),
    rise: pair("#efebe0", "#121212", "#ff7d52", "#121212", "#ffd21a"),
    loud: pair("#ffd21a", "#121212", "#ffffff", "#121212", "#ff8a5c"),
    flip: pair("#121212", "#ffd21a", "#f5f2ea", "#121212", "#f5f2ea"),
  },
  concrete: {
    label: "水泥", heat: 0.2,
    calm: pair("#5a5f62", "#fbfaf6", "#aeb2b4", "#1b1d1f", "#1b1d1f"),
    rise: pair("#c2c5c6", "#141617", "#ffffff", "#141617", "#ff8457"),
    loud: pair("#ff8f00", "#141617", "#fbfaf6", "#141617", "#fbfaf6"),
    flip: pair("#141617", "#fbfaf6", "#8a8e91", "#141617", "#ff8f00"),
  },
  teal: {
    label: "海與珊瑚", heat: 0.4,
    calm: pair("#05272c", "#eafaf6", "#16c3c3", "#05272c", "#ff7a6e"),
    rise: pair("#dcf1ec", "#05272c", "#16c3c3", "#05272c", "#ff8a7f"),
    loud: pair("#1ec8c4", "#041f23", "#ffffff", "#041f23", "#ffffff"),
    flip: pair("#ff7a6e", "#041f23", "#eafaf6", "#041f23", "#eafaf6"),
  },
  mono: {
    label: "黑白珊瑚", heat: 0.6,
    calm: pair("#0b0b0c", "#efeeea", "#a9a9a6", "#0b0b0c", "#ff7465"),
    rise: pair("#d3d3ce", "#0b0b0c", "#ff7465", "#0b0b0c", "#ffffff"),
    loud: pair("#efeeea", "#0b0b0c", "#ff7465", "#0b0b0c", "#ff7465"),
    flip: pair("#0b0b0c", "#efeeea", "#ff7465", "#0b0b0c", "#ff7465"),
  },
  lavender: {
    label: "薰衣草", heat: 0.35,
    calm: pair("#2a1140", "#f3ecff", "#b79cff", "#2a1140", "#ff8a52"),
    rise: pair("#d9ccff", "#2a1140", "#ffffff", "#2a1140", "#ff8a52"),
    loud: pair("#b79cff", "#1e0b30", "#fff1e6", "#1e0b30", "#fff1e6"),
    flip: pair("#ff8a52", "#1e0b30", "#f3ecff", "#1e0b30", "#f3ecff"),
  },
  show: {
    label: "秀場桃金", heat: 0.9,
    calm: pair("#3f0a1e", "#ffe6b0", "#ee4a82", "#3f0a1e", "#b02468"),
    rise: pair("#ffd23f", "#430815", "#ec6397", "#430815", "#fff6d6"),
    loud: pair("#a81f62", "#ffe98a", "#ffd23f", "#2c0216", "#2c0216"),
    flip: pair("#0a5f3c", "#fff3c4", "#ffd23f", "#04251a", "#04251a"),
  },
  night: {
    label: "夜行燈牌", heat: 0.6,
    calm: pair("#08090a", "#ffb31a", "#ffb31a", "#08090a", "#ff7d52"),
    rise: pair("#08090a", "#f2f4ee", "#57e08a", "#08090a", "#57e08a"),
    loud: pair("#ffb31a", "#0b0904", "#fff6dd", "#0b0904", "#fff6dd"),
    flip: pair("#08090a", "#ff7e63", "#ff7e63", "#08090a", "#ffb31a"),
  },
  peach: {
    label: "蜜桃與深綠", heat: 0.35,
    calm: pair("#123024", "#ffe1cf", "#ff9a76", "#123024", "#ffd23f"),
    rise: pair("#ffe1cf", "#123024", "#ff9a76", "#123024", "#ffa888"),
    loud: pair("#ff9a76", "#0e261c", "#fff3ea", "#0e261c", "#fff3ea"),
    flip: pair("#1a4933", "#ffe9dc", "#ff9a76", "#0e261c", "#0e261c"),
  },
};
