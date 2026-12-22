// 立體主角的模型庫 (round 41). Each one is an object a lyric can name, modelled by hand in the format of
// spec.ts and lit by the stage. They wear only the song's colours: a material names a role (the
// primary, the accent, the ink, the background) and how light it is. What opens in a chorus — petals,
// a door, a string of birds — is the model's own `open` move.

import type { SetId } from "../sets";

export interface LibraryEntry {
  id: string;
  /** 繁中 */
  name: string;
  /** one sentence for the operator: what it does over the song */
  note: string;
  /** imagery families (imagery.ts) it answers, the most typical first */
  imagery: readonly string[];
  /** the backdrop it stands in */
  set: SetId;
  model: Record<string, unknown>;
}

type P = readonly number[];
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** Points on a curve y = f(t), t 0–1. */
const curve = (n: number, f: (t: number) => P): number[][] => Array.from({ length: n + 1 }, (_, i) => f(i / n).map(r3));
const TAU = Math.PI * 2;

const lantern: LibraryEntry = {
  id: "lantern",
  name: "紙燈籠",
  note: "一盞掛著的紙燈籠，裡面的火光在副歌變亮，流蘇隨著風晃。",
  imagery: ["candle", "light", "home", "night"],
  set: "night",
  model: {
    materials: {
      paper: { color: "acc", tip: "acc", kind: "paper", tone: 0.5, glow: 0.04 },
      rib: { color: "acc", kind: "satin", tone: 0.12 },
      wood: { color: "pri", kind: "gloss", tone: 0.14 },
      brass: { color: "acc", kind: "metal", tone: 0.7 },
      silk: { color: "acc", tip: "pri", kind: "cloth", tone: 0.6, tipTone: 0.5 },
    },
    groups: [{ id: "lamp", at: [0, 3.2, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 3, period: 11 }, { kind: "sway", axis: [1, 0, 0], amount: 1.6, period: 7 }] }],
    parts: [
      // the paper swells between its hoops
      {
        shape: "lathe", mat: "paper", group: "lamp", at: [0, -2.2, 0], smooth: true,
        profile: curve(30, (t) => {
          const a = Math.PI * (0.16 + 0.68 * t);
          return [Math.sin(a) * 0.98 + 0.018 * Math.abs(Math.sin(t * Math.PI * 10)), -Math.cos(a) * 0.86 + 0.76];
        }),
      },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => {
        const a = Math.PI * (0.16 + (0.68 * i) / 10);
        return { shape: "torus", mat: "rib", group: "lamp", at: [0, r3(-Math.cos(a) * 0.86 + 0.76 - 2.2), 0], r: r3(Math.sin(a) * 0.98 + 0.004), tube: 0.009 };
      }),
      { shape: "lathe", mat: "wood", group: "lamp", at: [0, -2.33, 0], profile: [[0, 0], [0.4, 0], [0.5, 0.03], [0.52, 0.1], [0.47, 0.17], [0, 0.17]] },
      { shape: "lathe", mat: "wood", group: "lamp", at: [0, -0.76, 0], profile: [[0, 0], [0.47, 0], [0.52, 0.06], [0.5, 0.13], [0.4, 0.17], [0.12, 0.2], [0, 0.2]] },
      { shape: "torus", mat: "brass", group: "lamp", at: [0, -2.25, 0], r: 0.525, tube: 0.014, repeat: { kind: "line", n: 2, step: [0, 1.57, 0] } },
      { shape: "torus", mat: "brass", group: "lamp", at: [0, -0.46, 0], rot: [90, 0, 0], r: 0.09, tube: 0.018 },
      { shape: "tube", mat: "rib", group: "lamp", r: 0.012, path: [[0, -0.37, 0], [0, 0, 0]] },
      { shape: "sphere", mat: "brass", group: "lamp", at: [0, -2.41, 0], r: 0.08 },
      { shape: "cylinder", mat: "wood", group: "lamp", at: [0, -2.56, 0], r: 0.055, top: 0.04, h: 0.1 },
      { shape: "tube", mat: "silk", group: "lamp", at: [0, -2.55, 0], r: 0.011, end: 0.006, path: [[0, 0, 0], [0, -0.2, 0.02], [0, -0.42, 0.028], [0, -0.62, 0.022]], repeat: { kind: "ring", n: 20, r: 0.034 }, move: { kind: "sway", axis: [1, 0, 0], amount: 2.5, period: 5, stagger: 0.8 } },
    ],
    lights: [{ at: [0, -1.5, 0], color: "acc", power: 1.5, group: "lamp" }],
    camera: { yaw: 18, pitch: 3, focal: 2.8 },
    floor: "mirror",
  },
};

const paperBoat: LibraryEntry = {
  id: "paper-boat",
  name: "紙船",
  note: "一艘折出來的紙船浮在水上，輕輕搖著；副歌時身後跟上一整隊小船。",
  imagery: ["sea", "river", "harbor", "freedom"],
  set: "sea",
  model: (() => {
    // the folded hull: two sides leaning out, pinched at both ends, with the peak in the middle
    const L = 1.5;
    const side = (z: number) => ({
      shape: "sheet", mat: "paper", group: "boat",
      rows: [
        [[-0.78, 0, 0.02 * z], [0, -0.02, 0.32 * z], [0.78, 0, 0.02 * z]],
        [[-L, 0.62, 0], [0, 0.44, 0.52 * z], [L, 0.62, 0]],
      ].map((r) => r),
    });
    return {
      materials: {
        paper: { color: "ink", tip: "pri", kind: "paper", tone: 0.78, tipTone: 0.9 },
        fold: { color: "pri", kind: "paper", tone: 0.55 },
        lamp: { color: "acc", kind: "glow", tone: 0.9, glow: 1.2 },
      },
      groups: [
        { id: "boat", at: [0, 0.02, 0], move: [{ kind: "sway", axis: [1, 0, 0], amount: 5, period: 7 }, { kind: "sway", axis: [0, 0, 1], amount: 3.2, period: 9 }, { kind: "bob", at: [0, 0.05, 0], period: 7 }] },
      ],
      parts: [
        side(1),
        side(-1),
        // the floor of the boat and the inner folds
        { shape: "sheet", mat: "fold", group: "boat", rows: [[[-1.1, 0.36, 0], [0, 0.2, 0.42], [1.1, 0.36, 0]], [[-1.1, 0.36, 0], [0, 0.2, -0.42], [1.1, 0.36, 0]]] },
        // the sail: a folded triangle, front and back
        { shape: "sheet", mat: "paper", group: "boat", rows: [[[-0.74, 0.3, 0.13], [0.74, 0.3, 0.13]], [[-0.01, 1.62, 0.015], [0.01, 1.62, 0.015]]] },
        { shape: "sheet", mat: "paper", group: "boat", rows: [[[0.74, 0.3, -0.13], [-0.74, 0.3, -0.13]], [[0.01, 1.62, -0.015], [-0.01, 1.62, -0.015]]] },
        { shape: "sheet", mat: "fold", group: "boat", rows: [[[0, 0.3, 0.2], [0, 1.6, 0.02]], [[0.74, 0.31, 0.135], [0.012, 1.61, 0.02]]] },
        { shape: "sphere", mat: "lamp", group: "boat", at: [-0.95, 0.62, 0], r: 0.055 },
        // the fleet that follows in a chorus: small folded boats far behind
        ...[[-1.9, -2.4, 0.42], [1.6, -3.1, 0.36], [2.7, -1.9, 0.3], [-3.0, -3.6, 0.3], [0.3, -4.4, 0.3]].flatMap(([x, z, s], i) => [
          { shape: "sheet", mat: "paper", at: [x, 0.02, z], rot: [0, 18 * (i % 2 ? 1 : -1), 0], scale: s, rows: [[[-0.7, 0, 0], [0, 0, 0.34], [0.7, 0, 0]], [[-1.4, 0.62, 0], [0, 0.44, 0.5], [1.4, 0.62, 0]]], repeat: { kind: "mirror", axis: "z" }, aside: true, move: { kind: "sway", axis: [0, 0, 1], amount: 4, period: 6 + i } },
          { shape: "sheet", mat: "paper", at: [x, 0.02, z], rot: [0, 18 * (i % 2 ? 1 : -1), 0], scale: s, rows: [[[-0.7, 0.3, 0.05], [0.7, 0.3, 0.05]], [[-0.01, 1.5, 0], [0.01, 1.5, 0]]], aside: true, move: { kind: "sway", axis: [0, 0, 1], amount: 4, period: 6 + i } },
        ]),
      ],
      lights: [{ at: [-0.95, 0.75, 0.1], color: "acc", power: 0.5, group: "boat" }],
      camera: { yaw: 28, pitch: 6, focal: 2.4 },
      floor: "water",
    };
  })(),
};

const peony: LibraryEntry = {
  id: "peony",
  name: "綻放的花",
  note: "一朵花：主歌是收著的花苞，副歌一層一層打開。",
  imagery: ["flower", "spring", "wither", "heart"],
  set: "bloom",
  model: {
    materials: {
      petal: { color: "pri", tip: "pri", kind: "paper", tone: 0.3, tipTone: 0.72, glow: 0.03 },
      inner: { color: "pri", tip: "acc", kind: "paper", tone: 0.4, tipTone: 0.8, glow: 0.06 },
      stamen: { color: "acc", tip: "acc", kind: "satin", tone: 0.6, tipTone: 1.2, glow: 0.25 },
      green: { color: "pri", tip: "pri", kind: "satin", tone: 0.1, tipTone: 0.24, rough: 0.5 },
    },
    groups: [{ id: "head", at: [0, 1.75, 0], rot: [22, 0, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2, period: 9 }] }],
    parts: [
      // four rings of petals, each lower, larger and wider open; hinged at the base
      { shape: "petal", mat: "inner", group: "head", length: 0.72, width: 0.56, bend: -46, cup: 0.75, point: 0.1, rot: [6, 0, 0], repeat: { kind: "ring", n: 6, r: 0.07 }, move: [{ kind: "open", rot: [16, 0, 0], stagger: 0.3 }] },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.02, 0], length: 0.95, width: 0.78, bend: -34, cup: 0.62, point: 0.12, rot: [12, 0, 0], repeat: { kind: "ring", n: 7, r: 0.1, start: 24 }, move: [{ kind: "open", rot: [30, 0, 0], stagger: 0.3 }] },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.05, 0], length: 1.16, width: 0.95, bend: -14, cup: 0.5, point: 0.14, rot: [17, 0, 0], repeat: { kind: "ring", n: 8, r: 0.12, start: 8 }, move: [{ kind: "open", rot: [44, 0, 0], stagger: 0.3 }] },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.09, 0], length: 1.3, width: 1.05, bend: 26, cup: 0.36, point: 0.16, rot: [22, 0, 0], repeat: { kind: "ring", n: 9, r: 0.13, start: 30 }, move: [{ kind: "open", rot: [54, 0, 0], stagger: 0.3 }] },
      { shape: "sphere", mat: "stamen", group: "head", r: 0.12, at: [0, 0.05, 0] },
      { shape: "tube", mat: "stamen", group: "head", r: 0.009, end: 0.022, path: [[0, 0, 0], [0, 0.2, 0.03], [0, 0.36, 0.1]], repeat: { kind: "spiral", n: 34, r: 0.12, dome: 0.06, tilt: 30 } },
      { shape: "petal", mat: "green", group: "head", at: [0, -0.12, 0], length: 0.5, width: 0.24, bend: 50, cup: 0.3, point: 0.9, rot: [70, 0, 0], repeat: { kind: "ring", n: 5, r: 0.06 } },
      { shape: "tube", mat: "green", r: 0.05, end: 0.042, path: [[0.12, 0, -0.3], [0.1, 0.6, -0.26], [0.03, 1.2, -0.14], [0, 1.68, -0.03]] },
      { shape: "petal", mat: "green", at: [0.1, 0.55, -0.26], length: 1.25, width: 0.5, bend: 78, cup: 0.35, point: 0.8, rot: [28, 70, 0], move: { kind: "sway", axis: [1, 0, 0], amount: 3, period: 8 } },
      { shape: "petal", mat: "green", at: [0.06, 0.85, -0.2], length: 1.05, width: 0.42, bend: 70, cup: 0.35, point: 0.8, rot: [30, -95, 0], move: { kind: "sway", axis: [1, 0, 0], amount: 3, period: 9.5 } },
    ],
    camera: { yaw: 14, pitch: 24, focal: 2.6 },
    floor: "mirror",
  },
};

const armillary: LibraryEntry = {
  id: "armillary",
  name: "星象儀",
  note: "黃銅的星象儀，一圈圈的環各自慢慢轉動；副歌時整座亮起來。",
  imagery: ["universe", "stars", "moon", "world", "dream"],
  set: "night",
  model: {
    materials: {
      brass: { color: "acc", kind: "metal", tone: 0.82, rough: 0.22 },
      dark: { color: "pri", kind: "metal", tone: 0.4, rough: 0.34 },
      core: { color: "pri", tip: "acc", kind: "glow", tone: 0.7, tipTone: 0.9, glow: 0.75 },
      star: { color: "acc", kind: "glow", tone: 1, glow: 1.3 },
      wood: { color: "pri", kind: "gloss", tone: 0.12 },
    },
    groups: [
      { id: "all", at: [0, 1.95, 0], rot: [0, 0, 23] },
      { id: "a", parent: "all", at: [0, 0, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.5 }] },
      { id: "b", parent: "a", at: [0, 0, 0], rot: [24, 0, 0], move: [{ kind: "spin", axis: [0, 0, 1], amount: -0.7 }] },
      { id: "c", parent: "b", at: [0, 0, 0], rot: [0, 40, 60], move: [{ kind: "spin", axis: [1, 0, 0], amount: 0.9 }] },
    ],
    parts: [
      // flat engraved rings: a rectangular section turned on the lathe
      { shape: "lathe", mat: "brass", group: "all", rot: [90, 0, 0], smooth: false, profile: [[1.36, -0.05], [1.46, -0.05], [1.46, 0.05], [1.36, 0.05], [1.36, -0.05]] },
      { shape: "box", mat: "dark", group: "all", size: [0.02, 0.06, 0.115], bevel: 0.004, repeat: { kind: "ring", n: 60, r: 1.415, axis: "z" } },
      { shape: "lathe", mat: "brass", group: "a", rot: [90, 0, 0], smooth: false, profile: [[1.22, -0.03], [1.3, -0.03], [1.3, 0.03], [1.22, 0.03], [1.22, -0.03]] },
      { shape: "lathe", mat: "brass", group: "a", smooth: false, profile: [[1.22, -0.09], [1.27, -0.09], [1.27, 0.09], [1.22, 0.09], [1.22, -0.09]] },
      { shape: "torus", mat: "dark", group: "a", at: [0, 0.62, 0], r: 1.06, tube: 0.016, repeat: { kind: "line", n: 2, step: [0, -1.24, 0] } },
      { shape: "lathe", mat: "brass", group: "b", rot: [90, 0, 0], smooth: false, profile: [[1.06, -0.024], [1.13, -0.024], [1.13, 0.024], [1.06, 0.024], [1.06, -0.024]] },
      { shape: "sphere", mat: "star", group: "b", r: 0.06, repeat: { kind: "ring", n: 3, r: 1.1, axis: "z" } },
      { shape: "torus", mat: "brass", group: "c", r: 0.86, tube: 0.02 },
      { shape: "torus", mat: "dark", group: "c", rot: [90, 0, 0], r: 0.8, tube: 0.012 },
      { shape: "sphere", mat: "brass", group: "c", at: [0.86, 0, 0], r: 0.085 },
      { shape: "sphere", mat: "dark", group: "c", at: [-0.5, 0, 0.7], r: 0.05 },
      { shape: "sphere", mat: "core", r: 0.36, group: "all" },
      { shape: "torus", mat: "brass", r: 0.37, tube: 0.012, group: "all" },
      { shape: "tube", mat: "dark", r: 0.014, group: "all", path: [[0, -1.5, 0], [0, 1.5, 0]] },
      { shape: "sphere", mat: "brass", r: 0.05, group: "all", at: [0, 1.52, 0], repeat: { kind: "line", n: 2, step: [0, -3.04, 0] } },
      // the stand: a cradle, a turned stem, a stepped foot
      { shape: "torus", mat: "brass", at: [0, 1.95, 0], rot: [90, 0, 90], r: 1.58, tube: 0.035, arc: 180 },
      { shape: "lathe", mat: "brass", profile: [[0, 0.16], [0.2, 0.17], [0.12, 0.22], [0.07, 0.3], [0.11, 0.34], [0.06, 0.38], [0.05, 0.4], [0, 0.4]] },
      { shape: "lathe", mat: "wood", profile: [[0, 0], [0.62, 0], [0.64, 0.03], [0.62, 0.07], [0.52, 0.08], [0.5, 0.12], [0.36, 0.14], [0.3, 0.17], [0, 0.17]] },
    ],
    lights: [{ at: [0, 1.95, 0], color: "pri", power: 0.7 }],
    camera: { yaw: 24, pitch: 8, focal: 2.8 },
    floor: "mirror",
  },
};

const umbrella: LibraryEntry = {
  id: "umbrella",
  name: "雨傘",
  note: "一把撐開的傘立在雨裡，雨珠沿著傘緣落下；副歌時傘慢慢轉。",
  imagery: ["rain", "tears", "storm"],
  set: "rain",
  model: {
    materials: {
      cloth: { color: "pri", tip: "pri", kind: "paper", tone: 0.34, tipTone: 0.62 },
      edge: { color: "acc", kind: "satin", tone: 0.7 },
      steel: { color: "ink", kind: "metal", tone: 0.7 },
      wood: { color: "acc", kind: "gloss", tone: 0.34 },
      drop: { color: "acc", kind: "glow", tone: 0.8, glow: 0.7 },
    },
    groups: [{ id: "u", at: [0, 0.62, 0], rot: [16, 0, -13], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2, period: 10 }, { kind: "spin", axis: [0, 1, 0], amount: 0.5 }] }],
    parts: [
      // eight gores, each sagging between its two ribs
      ...Array.from({ length: 8 }, (_, k) => ({
        shape: "sheet", mat: "cloth", group: "u",
        rows: Array.from({ length: 8 }, (_, j) => {
          const t = j / 7;
          return Array.from({ length: 7 }, (_, i) => {
            const a = ((k + i / 6) / 8) * TAU;
            const sag = Math.sin((i / 6) * Math.PI);
            const r = 1.62 * Math.sin(t * 1.32) * 1.02 - 0.09 * sag * t * t;
            return [Math.sin(a) * r, 1.02 + 0.98 * Math.cos(t * 1.32) + 0.05 * sag * t * t, Math.cos(a) * r].map(r3);
          });
        }),
      })),
      { shape: "tube", mat: "steel", group: "u", r: 0.012, path: curve(8, (t) => [0, 1.0 + 0.98 * Math.cos(t * 1.32), 1.63 * Math.sin(t * 1.32)]), repeat: { kind: "ring", n: 8, r: 0 } },
      { shape: "tube", mat: "steel", group: "u", r: 0.009, path: [[0, 1.2, 0.03], [0, 1.72, 0.92]], repeat: { kind: "ring", n: 8, r: 0 } },
      { shape: "sphere", mat: "edge", group: "u", r: 0.028, at: [0, 1.245, 0.02], repeat: { kind: "ring", n: 8, r: 1.58 } },
      { shape: "cylinder", mat: "steel", group: "u", r: 0.022, h: 2.1, at: [0, -0.1, 0] },
      { shape: "cylinder", mat: "edge", group: "u", r: 0.05, h: 0.1, at: [0, 1.15, 0] },
      { shape: "cylinder", mat: "steel", group: "u", r: 0.05, top: 0.006, h: 0.3, at: [0, 1.98, 0] },
      { shape: "tube", mat: "wood", group: "u", r: 0.05, end: 0.045, path: [[0, 0.32, 0], [0, 0, 0], [0, -0.34, 0], [0.05, -0.5, 0], [0.18, -0.56, 0], [0.3, -0.48, 0], [0.33, -0.34, 0]] },
      { shape: "sphere", mat: "drop", r: 0.022, scale: [1, 1.7, 1], at: [0, 1.35, 0], aside: true, repeat: { kind: "ring", n: 14, r: 1.55 }, move: { kind: "bob", at: [0, 0.5, 0], period: 3.4, stagger: 3 } },
    ],
    camera: { yaw: 20, pitch: 7, focal: 2.8 },
    floor: "water",
  },
};

const streetlamp: LibraryEntry = {
  id: "streetlamp",
  name: "街燈",
  note: "一盞老街燈和一張空長椅；副歌時燈整個亮起來。",
  imagery: ["lonely", "city", "road", "night", "dark"],
  set: "mist",
  model: {
    materials: {
      iron: { color: "pri", kind: "satin", tone: 0.1, rough: 0.38 },
      trim: { color: "acc", kind: "metal", tone: 0.5 },
      flame: { color: "acc", kind: "glow", tone: 1, glow: 1.5 },
      glass: { color: "acc", kind: "glass", tone: 0.5 },
      wood: { color: "acc", kind: "satin", tone: 0.2, rough: 0.55 },
    },
    parts: [
      { shape: "lathe", mat: "iron", profile: [[0, 0], [0.3, 0], [0.3, 0.06], [0.25, 0.09], [0.24, 0.2], [0.17, 0.26], [0.13, 0.42], [0.15, 0.46], [0.11, 0.5], [0.075, 0.6], [0.06, 1.2], [0.075, 1.23], [0.055, 1.27], [0.045, 2.5], [0.09, 2.54], [0.06, 2.6], [0.1, 2.68], [0.17, 2.74], [0, 2.74]] },
      { shape: "tube", mat: "iron", r: 0.024, path: [[0, 2.42, 0], [0.18, 2.5, 0], [0.4, 2.46, 0], [0.42, 2.36, 0], [0.33, 2.34, 0]], repeat: { kind: "mirror", axis: "x" } },
      // the lantern: six panes, a hood, a finial
      { shape: "cylinder", mat: "iron", at: [0, 2.72, 0], r: 0.21, h: 0.05 },
      { shape: "tube", mat: "iron", r: 0.014, path: [[0, 2.76, 0.19], [0, 3.32, 0.29]], repeat: { kind: "ring", n: 6, r: 0 } },
      { shape: "lathe", mat: "glass", profile: [[0.18, 2.77], [0.28, 3.32]] },
      { shape: "lathe", mat: "flame", at: [0, 2.8, 0], profile: [[0, 0], [0.05, 0.03], [0.09, 0.12], [0.08, 0.22], [0.035, 0.33], [0, 0.42]] },
      { shape: "lathe", mat: "iron", at: [0, 3.31, 0], profile: [[0, 0], [0.35, 0], [0.36, 0.03], [0.24, 0.13], [0.15, 0.2], [0.13, 0.27], [0.06, 0.31], [0.03, 0.36], [0, 0.37]] },
      { shape: "sphere", mat: "trim", at: [0, 3.72, 0], r: 0.045 },
      { shape: "torus", mat: "trim", at: [0, 3.33, 0], r: 0.345, tube: 0.012 },
      // the bench
      { shape: "box", mat: "wood", at: [0.98, 0.5, 0.12], size: [1.3, 0.045, 0.11], bevel: 0.012, repeat: { kind: "line", n: 4, step: [0, 0, 0.135] } },
      { shape: "box", mat: "wood", at: [0.98, 0.72, 0.03], rot: [-14, 0, 0], size: [1.3, 0.1, 0.035], bevel: 0.012, repeat: { kind: "line", n: 3, step: [0, 0.145, -0.035] } },
      { shape: "tube", mat: "iron", r: 0.022, path: [[0.42, 0, 0.6], [0.42, 0.3, 0.55], [0.42, 0.47, 0.5], [0.42, 0.47, 0.1], [0.42, 0.62, 0.04], [0.42, 1.1, -0.08]], repeat: { kind: "line", n: 2, step: [1.12, 0, 0] } },
      { shape: "tube", mat: "iron", r: 0.022, path: [[0.42, 0.45, 0.14], [0.42, 0.2, 0.08], [0.42, 0, 0]], repeat: { kind: "line", n: 2, step: [1.12, 0, 0] } },
    ],
    lights: [{ at: [0, 3.02, 0], color: "acc", power: 1.6 }],
    camera: { yaw: -22, pitch: 5, focal: 3 },
    floor: "mirror",
  },
};

const crane: LibraryEntry = {
  id: "crane",
  name: "紙鶴",
  note: "一隻折紙鶴懸在半空拍著翅膀；副歌時身後飛起一群。",
  imagery: ["wings", "wind", "freedom", "heaven"],
  set: "rays",
  model: (() => {
    const tri = (mat: string, group: string, a: P, b: P, c: P, x: Record<string, unknown> = {}) => ({ shape: "sheet", mat, group, rows: [[a, b].map((p) => [...p]), [a, c].map((p) => [...p])], ...x });
    const wing = (g: string, s: number) => [
      tri("paper", g, [0.3, 0.1, 0], [-0.42, 0.1, 0], [0.05, 0.34, 0.78 * s]),
      tri("paper", g, [-0.42, 0.1, 0], [-0.5, 0.52, 1.5 * s], [0.05, 0.34, 0.78 * s]),
      tri("shade", g, [0.3, 0.1, 0], [0.05, 0.34, 0.78 * s], [-0.5, 0.52, 1.5 * s]),
    ];
    return {
      materials: {
        paper: { color: "ink", tip: "pri", kind: "paper", tone: 0.85, tipTone: 0.75 },
        shade: { color: "pri", kind: "paper", tone: 0.62 },
        flock: { color: "acc", kind: "paper", tone: 0.7 },
      },
      groups: [
        { id: "bird", at: [0, 1.7, 0], rot: [0, 0, 8], move: [{ kind: "bob", at: [0, 0.09, 0], period: 4 }, { kind: "sway", axis: [0, 0, 1], amount: 3, period: 9 }] },
        { id: "left", parent: "bird", at: [0, 0, 0.05], move: [{ kind: "sway", axis: [1, 0, 0], amount: 17, period: 4 }] },
        { id: "right", parent: "bird", at: [0, 0, -0.05], move: [{ kind: "sway", axis: [1, 0, 0], amount: -17, period: 4 }] },
      ],
      parts: [
        // the body: a folded wedge, the neck and beak, the tail
        ...[1, -1].flatMap((s) => [
          tri("paper", "bird", [0.45, 0.16, 0], [-0.5, 0.16, 0], [0, -0.3, 0.13 * s]),
          tri("shade", "bird", [0.45, 0.16, 0], [0, -0.3, 0.13 * s], [0, 0.18, 0.16 * s]),
          tri("shade", "bird", [-0.5, 0.16, 0], [0, 0.18, 0.16 * s], [0, -0.3, 0.13 * s]),
          tri("paper", "bird", [0.3, 0.06, 0.05 * s], [0.5, 0, 0], [1.22, 0.92, 0]),
          tri("shade", "bird", [1.22, 0.92, 0], [1.1, 0.77, 0.02 * s], [1.52, 0.66, 0]),
          tri("paper", "bird", [-0.3, 0.06, 0.05 * s], [-0.5, 0, 0], [-1.45, 0.78, 0]),
        ]),
        ...wing("left", 1),
        ...wing("right", -1),
        ...[[-1.7, 2.7, -2.2, 0.42], [1.9, 3.0, -2.8, 0.38], [0.6, 3.5, -3.6, 0.36], [-2.7, 1.9, -3.2, 0.34], [2.9, 2.2, -2.4, 0.34], [-0.9, 3.9, -4.2, 0.3]].flatMap(([x, y, z, k], i) =>
          [1, -1].map((s) => ({ shape: "sheet", mat: "flock", at: [x, y, z], rot: [0, 12 * i - 20, 10], scale: k, aside: true, rows: [[[0.45, 0, 0], [-0.5, 0, 0]], [[0.05, 0.12, 0.8 * s], [-0.6, 0.3, 1.45 * s]]], move: [{ kind: "sway", axis: [1, 0, 0], amount: 20 * -s, period: 3 + 0.4 * i }, { kind: "bob", at: [0.3, 0.12, 0], period: 9 + i }] })),
        ),
      ],
      camera: { yaw: 32, pitch: 10, focal: 2.6 },
      floor: "mirror",
    };
  })(),
};

const microphone: LibraryEntry = {
  id: "microphone",
  name: "老式麥克風",
  note: "一支老式麥克風站在燈下，等著有人唱；副歌時光從後面打亮。",
  imagery: ["voice", "youth", "signal"],
  set: "rays",
  model: {
    materials: {
      chrome: { color: "ink", kind: "metal", tone: 0.85, rough: 0.16 },
      mesh: { color: "pri", kind: "metal", tone: 0.32, rough: 0.4 },
      body: { color: "pri", kind: "gloss", tone: 0.16 },
      gold: { color: "acc", kind: "metal", tone: 0.8 },
      lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.2 },
    },
    groups: [{ id: "head", at: [0, 2.35, 0], rot: [-14, 0, 0] }],
    parts: [
      // the pill-shaped shell with its ribs
      { shape: "sphere", mat: "mesh", group: "head", r: 0.5, scale: [0.94, 1.34, 0.72] },
      ...[-0.5, -0.25, 0, 0.25, 0.5].map((x) => ({
        shape: "tube", mat: "chrome", group: "head", r: x ? 0.03 : 0.045, closed: true,
        path: curve(23, (t) => [x * 0.88, Math.cos((t / 0.9583) * TAU * 0.9583) * 0.7 * Math.sqrt(1 - x * x * 0.95), Math.sin(t * TAU) * 0.385 * Math.sqrt(1 - x * x * 0.95)]).slice(0, 23),
      })),
      { shape: "torus", mat: "chrome", group: "head", r: 0.49, tube: 0.055, scale: [1, 1, 0.78] },
      { shape: "torus", mat: "gold", group: "head", at: [0, 0.085, 0], r: 0.488, tube: 0.014, scale: [1, 1, 0.78], repeat: { kind: "line", n: 2, step: [0, -0.17, 0] } },
      { shape: "box", mat: "gold", group: "head", at: [0, 0, 0.4], size: [0.24, 0.1, 0.03], bevel: 0.012 },
      { shape: "lathe", mat: "body", group: "head", at: [0, -1.02, 0], profile: [[0, 0], [0.13, 0], [0.16, 0.05], [0.17, 0.16], [0.26, 0.28], [0.34, 0.4], [0.3, 0.46], [0, 0.46]] },
      { shape: "sphere", mat: "lamp", group: "head", at: [0, -0.86, 0.17], r: 0.022 },
      { shape: "cylinder", mat: "chrome", at: [0, 1.22, 0.22], rot: [0, 0, 0], r: 0.075, h: 0.16 },
      { shape: "sphere", mat: "chrome", at: [0, 1.39, 0.23], r: 0.1 },
      { shape: "cylinder", mat: "chrome", at: [0, 0.14, 0.22], r: 0.035, h: 1.1 },
      { shape: "cylinder", mat: "body", at: [0, 0.78, 0.22], r: 0.06, h: 0.2 },
      { shape: "lathe", mat: "body", at: [0, 0, 0.22], profile: [[0, 0], [0.62, 0], [0.64, 0.03], [0.6, 0.07], [0.3, 0.12], [0.09, 0.17], [0.07, 0.24], [0, 0.24]] },
      { shape: "torus", mat: "chrome", at: [0, 0.045, 0.22], r: 0.63, tube: 0.014 },
    ],
    camera: { yaw: 26, pitch: 4, focal: 3 },
    floor: "mirror",
  },
};

export const MODELS: readonly LibraryEntry[] = [lantern, paperBoat, peony, armillary, umbrella, streetlamp, crane, microphone];
