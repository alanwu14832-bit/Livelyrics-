// 立體主角的模型庫: rooms, journeys, things kept.

import { draw } from "../math";
import { curve, r3, range, type LibraryEntry, type P } from "./kit";

const door: LibraryEntry = {
  id: "door",
  name: "一扇門",
  note: "一扇站在黑暗裡的門，主歌只透出一線光，副歌整個打開。",
  imagery: ["door", "window", "home", "dark"],
  set: "studio",
  model: {
    materials: {
      frame: { color: "pri", kind: "satin", tone: 0.3, rough: 0.5 },
      leaf: { color: "pri", kind: "satin", tone: 0.42, rough: 0.42 },
      panel: { color: "pri", kind: "satin", tone: 0.075, rough: 0.45 },
      brass: { color: "acc", kind: "metal", tone: 0.85, rough: 0.2 },
      light: { color: "acc", tip: "acc", kind: "glow", tone: 0.95, tipTone: 0.3, glow: 1.15 },
      stone: { color: "ink", kind: "stone", tone: 0.22 },
      someone: { color: "bg", kind: "matte", tone: 0.035 },
    },
    // hinged on the left, a hand's width ajar
    groups: [{ id: "leaf", at: [-0.65, 0.12, 0.09], rot: [0, -8, 0], move: [{ kind: "open", rot: [0, -74, 0] }] }],
    parts: [
      { shape: "box", mat: "frame", at: [-0.76, 1.42, 0], size: [0.2, 2.72, 0.3], bevel: 0.025, repeat: { kind: "mirror", axis: "x" } },
      { shape: "box", mat: "frame", at: [-0.665, 1.4, 0.06], size: [0.05, 2.66, 0.34], bevel: 0.015, repeat: { kind: "mirror", axis: "x" } },
      { shape: "box", mat: "frame", at: [0, 2.83, 0], size: [1.86, 0.2, 0.34], bevel: 0.025 },
      { shape: "box", mat: "frame", at: [0, 2.97, 0], size: [2.02, 0.09, 0.42], bevel: 0.03 },
      { shape: "box", mat: "stone", at: [0, 0.05, 0.06], size: [2.1, 0.1, 0.72], bevel: 0.025 },
      // the lit room beyond
      { shape: "box", mat: "light", at: [0, 1.41, -0.14], size: [1.34, 2.62, 0.02], bevel: 0 },
      // someone on the threshold, against the light
      { shape: "sphere", mat: "someone", at: [0.1, 1.72, -0.06], r: 0.115, scale: [0.9, 1.15, 0.9] },
      { shape: "lathe", mat: "someone", at: [0.1, 0.62, -0.06], scale: [1, 1, 0.55], profile: [[0, 0], [0.21, 0], [0.19, 0.3], [0.16, 0.55], [0.2, 0.78], [0.215, 0.88], [0.15, 0.95], [0.055, 0.98], [0.05, 1.05], [0, 1.05]] },
      { shape: "tube", mat: "someone", r: 0.045, end: 0.035, path: [[0.29, 1.46, -0.06], [0.34, 1.2, -0.05], [0.31, 0.9, -0.03]] },
      { shape: "tube", mat: "someone", r: 0.045, end: 0.035, path: [[-0.09, 1.46, -0.06], [-0.14, 1.2, -0.05], [-0.11, 0.9, -0.03]] },
      { shape: "tube", mat: "someone", r: 0.07, end: 0.05, path: [[0.02, 0.66, -0.06], [0.01, 0.4, -0.06], [0.02, 0.12, -0.05]] },
      { shape: "tube", mat: "someone", r: 0.07, end: 0.05, path: [[0.18, 0.66, -0.06], [0.2, 0.4, -0.05], [0.2, 0.12, -0.03]] },
      // the leaf: two tall panels over two square ones, mouldings round each
      { shape: "box", mat: "leaf", group: "leaf", at: [0.645, 1.31, 0], size: [1.28, 2.58, 0.075], bevel: 0.012 },
      ...([[0.34, 1.83], [0.95, 1.83]] as P[]).map(([x, y]) => ({ shape: "box", mat: "panel", group: "leaf", at: [x, y, 0.036], size: [0.44, 1.22, 0.05], bevel: 0.022 })),
      ...([[0.34, 0.62], [0.95, 0.62]] as P[]).map(([x, y]) => ({ shape: "box", mat: "panel", group: "leaf", at: [x, y, 0.036], size: [0.44, 0.78, 0.05], bevel: 0.022 })),
      { shape: "box", mat: "brass", group: "leaf", at: [1.19, 1.16, 0.045], size: [0.085, 0.3, 0.014], bevel: 0.006 },
      { shape: "sphere", mat: "brass", group: "leaf", at: [1.19, 1.2, 0.12], r: 0.055 },
      { shape: "cylinder", mat: "brass", group: "leaf", at: [1.19, 1.2, 0.04], rot: [90, 0, 0], r: 0.02, h: 0.06 },
      { shape: "cylinder", mat: "brass", at: [-0.65, 0.42, 0.07], r: 0.022, h: 0.16, repeat: { kind: "line", n: 3, step: [0, 0.88, 0] } },
    ],
    // from the lit room: it reaches the leaf only once that stands open
    lights: [{ at: [0.02, 1.35, -0.26], color: "acc", power: 1.4 }],
    light: { key: 0.75, rim: 1 },
    camera: { yaw: 22, pitch: 5, focal: 2.8, keep: true },
    floor: "mirror",
  },
};

const hourglass: LibraryEntry = {
  id: "hourglass",
  name: "沙漏",
  note: "一只沙漏，沙子跟著整首歌往下漏，最後一句唱完剛好漏光。",
  imagery: ["memory", "desert", "wither", "ash"],
  set: "studio",
  model: (() => {
    const NECK = 1.315;
    const HALF = 1.165;
    const R = (s: number) => 0.05 + 0.5 * Math.sin(Math.PI * 0.62 * Math.pow(Math.min(1, s), 0.92));
    const glass = curve(28, (t) => [R(Math.abs(2 * t - 1)), NECK - HALF + 2 * HALF * t]);
    const plate = [[0, 0], [0.8, 0], [0.84, 0.03], [0.84, 0.07], [0.78, 0.1], [0.72, 0.15], [0, 0.15]];
    return {
      materials: {
        wood: { color: "pri", kind: "gloss", tone: 0.15 },
        brass: { color: "acc", kind: "metal", tone: 0.85, rough: 0.2 },
        glass: { color: "ink", kind: "glass", tone: 0.7 },
        sand: { color: "acc", tip: "acc", kind: "stone", tone: 0.7, tipTone: 0.9, glow: 0.16 },
        fall: { color: "acc", kind: "glow", tone: 0.9, glow: 0.7 },
      },
      parts: [
        { shape: "lathe", mat: "wood", profile: plate },
        { shape: "lathe", mat: "wood", at: [0, 2.63, 0], rot: [180, 0, 0], profile: plate },
        { shape: "torus", mat: "brass", at: [0, 0.05, 0], r: 0.835, tube: 0.018, repeat: { kind: "line", n: 2, step: [0, 2.53, 0] } },
        { shape: "lathe", mat: "brass", at: [0, 0.14, 0], profile: [[0, 0], [0.06, 0], [0.075, 0.05], [0.04, 0.11], [0.032, 0.5], [0.045, 0.9], [0.075, 1.175], [0.045, 1.45], [0.032, 1.85], [0.04, 2.24], [0.075, 2.3], [0.06, 2.35], [0, 2.35]], repeat: { kind: "ring", n: 3, r: 0.69, start: 30 } },
        { shape: "lathe", mat: "glass", profile: glass },
        { shape: "torus", mat: "brass", at: [0, NECK, 0], r: 0.075, tube: 0.022 },
        // the sand above shrinks into the neck, the heap below grows: once, over the whole song
        { shape: "lathe", mat: "sand", at: [0, NECK, 0], profile: [[0, 0.01], ...range(9).map((i) => [r3(R(((i + 1) / 9) * 0.6) * 0.93), r3(((i + 1) / 9) * 0.6 * HALF)]), [0.2, 0.62], [0, 0.55]], move: { kind: "song", from: 1, scale: 0.1 } },
        { shape: "lathe", mat: "sand", at: [0, 0.155, 0], profile: [[0, 0], [0.44, 0], [0.47, 0.07], [0.4, 0.2], [0.22, 0.42], [0.08, 0.55], [0, 0.58]], move: { kind: "song", from: 0.28, scale: 1 } },
        { shape: "tube", mat: "fall", r: 0.011, path: [[0, NECK, 0], [0, 0.3, 0]] },
      ],
      lights: [{ at: [0, 0.75, 0.1], color: "acc", power: 0.5 }],
      camera: { yaw: 16, pitch: 6, focal: 3 },
      floor: "mirror",
    };
  })(),
};

const snowGlobe: LibraryEntry = {
  id: "snow-globe",
  name: "雪花球",
  note: "一顆雪花球，裡面有亮著燈的小屋，雪一直慢慢下。",
  imagery: ["snow", "home", "window", "memory"],
  set: "night",
  model: (() => {
    const pine = ([x, z, k]: P) => ({ shape: "cylinder", mat: "pine", at: [x, 0.98, z], r: 0.2 * k, top: 0, h: 0.3 * k, bevel: 0, repeat: { kind: "line", n: 3, step: [0, 0.17 * k, 0], grow: 0.78 } });
    return {
      materials: {
        wood: { color: "pri", kind: "gloss", tone: 0.09 },
        brass: { color: "acc", kind: "metal", tone: 0.85, rough: 0.2 },
        glass: { color: "ink", kind: "glass", tone: 0.5 },
        snow: { color: "ink", kind: "matte", tone: 0.52 },
        wall: { color: "pri", kind: "satin", tone: 0.12 },
        roof: { color: "ink", tip: "ink", kind: "matte", tone: 0.42 },
        pine: { color: "pri", tip: "pri", kind: "satin", tone: 0.05, tipTone: 0.16 },
        lamp: { color: "acc", kind: "glow", tone: 1, glow: 2 },
        flake: { color: "ink", kind: "glow", tone: 0.8, glow: 0.45 },
      },
      groups: [
        { id: "fall", at: [0, 1.6, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.9 }, { kind: "bob", at: [0, 0.09, 0], period: 11 }] },
        { id: "fall2", at: [0, 1.55, 0], rot: [0, 40, 24], move: [{ kind: "spin", axis: [0, 1, 0], amount: -0.7 }, { kind: "bob", at: [0, 0.12, 0], period: 8 }] },
      ],
      parts: [
        { shape: "lathe", mat: "wood", profile: [[0, 0], [1.02, 0], [1.06, 0.04], [1.0, 0.12], [0.93, 0.2], [0.86, 0.38], [0.84, 0.5], [0, 0.5]] },
        { shape: "torus", mat: "brass", at: [0, 0.5, 0], r: 0.835, tube: 0.035 },
        { shape: "box", mat: "brass", at: [0, 0.27, 0.9], rot: [-14, 0, 0], size: [0.5, 0.14, 0.02], bevel: 0.008 },
        { shape: "sphere", mat: "glass", at: [0, 1.5, 0], r: 1.2, from: 0.24, to: 1 },
        // the hill, the house, two pines
        { shape: "lathe", mat: "snow", at: [0, 0.5, 0], profile: [[0, 0], [0.8, 0], [0.92, 0.2], [0.8, 0.33], [0.5, 0.44], [0, 0.5]] },
        { shape: "box", mat: "wall", at: [-0.06, 1.16, 0], rot: [0, 18, 0], size: [0.6, 0.42, 0.46], bevel: 0.01 },
        { shape: "extrude", mat: "roof", at: [-0.06, 1.36, 0], rot: [0, 18, 0], outline: [[-0.4, 0], [-0.36, -0.03], [0, 0.26], [0.36, -0.03], [0.4, 0], [0, 0.35]], depth: 0.56, bevel: 0.012 },
        { shape: "extrude", mat: "wall", at: [-0.06, 1.36, 0], rot: [0, 18, 0], outline: [[-0.3, 0], [0.3, 0], [0, 0.25]], depth: 0.45, bevel: 0.002 },
        { shape: "box", mat: "wall", at: [0.12, 1.66, -0.1], rot: [0, 18, 0], size: [0.1, 0.24, 0.1], bevel: 0.008 },
        { shape: "box", mat: "lamp", at: [0.147, 1.18, 0.185], rot: [0, 18, 0], size: [0.13, 0.15, 0.012], bevel: 0.002 },
        { shape: "box", mat: "lamp", at: [-0.063, 1.14, 0.254], rot: [0, 18, 0], size: [0.13, 0.25, 0.012], bevel: 0.002 },
        pine([0.52, 0.1, 1.15]),
        pine([-0.55, -0.22, 1.35]),
        pine([0.42, -0.36, 1]),
        { shape: "sphere", mat: "flake", group: "fall", r: 0.017, repeat: { kind: "scatter", n: 60, box: [1.9, 1.5, 1.9], seed: 3, size: [0.6, 1.4] } },
        { shape: "sphere", mat: "flake", group: "fall2", r: 0.015, repeat: { kind: "scatter", n: 46, box: [1.8, 1.6, 1.8], seed: 8, size: [0.6, 1.5] } },
      ],
      lights: [{ at: [-0.16, 1.14, 0.64], color: "acc", power: 0.9 }],
      light: { key: 0.72, fill: 1.2 },
      camera: { yaw: 12, pitch: 7, focal: 3 },
      floor: "mirror",
    };
  })(),
};

/** The letter's paper was folded in three: each panel leans its own way and curls a little toward its edges. */
const pageZ = (x: number, y: number) => {
  const panel = Math.min(2, Math.max(0, Math.floor(y / 0.44)));
  const t = y / 0.44 - panel;
  return [t, 1 - t, t][panel] * 0.06 + 0.03 * (x / 0.93) ** 2 - 0.032;
};
/** One line of handwriting on the page, from x0 to x1: a few words of loops that rise, fall and never repeat. */
const written = (y: number, x0: number, x1: number, seed: number) => {
  const hand = draw(seed);
  const words: Record<string, unknown>[] = [];
  for (let x = x0; x < x1 - 0.12; ) {
    const len = Math.min(x1 - x, 0.3 + 0.26 * hand());
    const loops = Math.max(2, Math.round(len / 0.052));
    const tall = range(loops + 1).map(() => 0.45 + 0.95 * hand() ** 2);
    const from = x;
    words.push({ shape: "tube", mat: "ink", group: "page", r: 0.0075, end: 0.0045, path: curve(loops * 4, (t) => {
      const turn = t * loops * Math.PI * 2;
      const px = from + len * t + 0.009 * Math.cos(turn);
      const py = y + 0.024 * Math.sin(turn) * tall[Math.min(loops, Math.floor(t * loops))];
      return [px, py, pageZ(px, py) + 0.009];
    }) });
    x += len + 0.06 + 0.03 * hand();
  }
  return words;
};
/** The envelope is full: its front swells between the seams. */
const pocketZ = (x: number, y: number) => 0.012 + 0.15 * Math.max(0, 1 - (x / 1.05) ** 2) ** 0.35 * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, 0.06 + y / 1.55)))) ** 0.5;
/** One fold of the front, from its seam to its point. */
const fold = (a: P, b: P, c: P, d: P, lift: number) => ({
  shape: "sheet", mat: "paper", group: "env",
  rows: range(7).map((i) => range(7).map((j) => {
    const [u, v] = [i / 6, j / 6];
    const p = [0, 1].map((k) => (a[k] * (1 - v) + b[k] * v) * (1 - u) + (c[k] * (1 - v) + d[k] * v) * u);
    return [p[0], p[1], pocketZ(p[0], p[1]) + lift + 0.012 * u].map(r3);
  })),
});

const letter: LibraryEntry = {
  id: "letter",
  name: "一封信",
  note: "一封封著蠟的信；副歌時信封打開，光從裡面透出來，信紙升起、花瓣飛出。",
  imagery: ["writing", "memory", "embrace", "tears"],
  set: "bloom",
  size: 0.95,
  model: {
    materials: {
      paper: { color: "ink", tip: "pri", kind: "paper", tone: 0.62, tipTone: 0.5 },
      flap: { color: "ink", tip: "pri", kind: "paper", tone: 0.66, tipTone: 0.58 },
      lining: { color: "acc", tip: "pri", kind: "paper", tone: 0.42, tipTone: 0.3 },
      sheet: { color: "ink", kind: "paper", tone: 0.78 },
      ink: { color: "bg", tip: "bg", kind: "matte", tone: 0.03, tipTone: 0.03 },
      wax: { color: "acc", kind: "gloss", tone: 0.3, rough: 0.28 },
      stripe: { color: "pri", kind: "paper", tone: 0.045 },
      petal: { color: "acc", tip: "ink", kind: "paper", tone: 0.8, tipTone: 0.7 },
      light: { color: "acc", kind: "glow", tone: 0.9, glow: 1.1 },
    },
    groups: [
      { id: "env", at: [0, 0.5, 0], rot: [-12, 0, 6], move: [{ kind: "bob", at: [0, 0.07, 0], period: 8 }, { kind: "sway", axis: [0, 0, 1], amount: 2, period: 11 }] },
      { id: "page", parent: "env", at: [0, 0.04, -0.004], move: [{ kind: "open", at: [0, 1.06, 0], begin: 0.25 }] },
      { id: "flap", parent: "env", at: [0, 1.4, 0.03], rot: [-16, 0, 0], move: [{ kind: "open", at: [0, 0, -0.08], rot: [-171, 0, 0], end: 0.34 }] },
      { id: "air", parent: "env", at: [0, 1.7, 0.42], move: [{ kind: "open", at: [0, 0.3, 0] }] },
    ],
    parts: [
      { shape: "box", mat: "lining", group: "env", at: [0, 0.7, -0.055], size: [2.1, 1.4, 0.016], bevel: 0.005 },
      { shape: "box", mat: "flap", group: "env", at: [0, 0.7, -0.07], size: [2.12, 1.42, 0.014], bevel: 0.005 },
      // the front: two sides and the foot fold over each other
      fold([-1.05, 0], [-1.05, 1.4], [-0.02, 0.62], [-0.02, 0.7], 0),
      fold([1.05, 1.4], [1.05, 0], [0.02, 0.7], [0.02, 0.62], 0),
      fold([1.05, 0], [-1.05, 0], [0.09, 0.8], [-0.09, 0.8], 0.012),
      // an airmail border along the foot
      ...range(11).map((i) => {
        const x = -0.93 + i * 0.176;
        return { shape: "extrude", mat: i % 2 ? "stripe" : "wax", group: "env", at: [r3(x), 0.045, r3(pocketZ(x + 0.07, 0.08) + 0.02)], outline: [[0, 0], [0.09, 0], [0.12, 0.055], [0.03, 0.055]], depth: 0.004, bevel: 0 };
      }),
      // the page, folded in three, and what is written on it
      ...range(3).map((k) => ({ shape: "sheet", mat: "sheet", group: "page", rows: range(4).map((i) => range(9).map((j) => {
        const [x, y] = [-0.93 + (1.86 * j) / 8, 0.44 * (k + i / 3) * 0.9999 + (i === 0 ? 0.0002 : 0)];
        return [x, y, pageZ(x, y)].map(r3);
      })) })),
      ...written(1.15, -0.76, -0.2, 3),
      ...range(6).flatMap((i) => written(0.98 - 0.13 * i - (i > 1 ? 0.012 : 0), -0.76, [0.74, 0.6, 0.78, 0.7, 0.76, 0.3][i], 11 + i * 5)),
      // the flap: paper outside, the lining inside, a seal at its point
      { shape: "extrude", mat: "flap", group: "flap", at: [0, 0, 0.012], outline: [[-1.05, 0], [-0.09, -0.8], [0.09, -0.8], [1.05, 0]], depth: 0.012, bevel: 0.004 },
      { shape: "extrude", mat: "lining", group: "flap", at: [0, -0.02, 0], outline: [[-0.95, 0], [-0.08, -0.72], [0.08, -0.72], [0.95, 0]], depth: 0.006, bevel: 0.002 },
      { shape: "lathe", mat: "wax", group: "flap", at: [0, -0.68, 0.03], rot: [90, 0, 0], profile: [[0, 0], [0.15, 0], [0.172, 0.018], [0.155, 0.042], [0.115, 0.038], [0.105, 0.026], [0, 0.028]] },
      { shape: "sphere", mat: "wax", group: "flap", at: [0, -0.68, 0.058], r: 0.045, scale: [1, 1, 0.35] },
      // what was pressed between the pages
      { shape: "petal", mat: "petal", group: "air", length: 0.16, width: 0.11, bend: 50, cup: 0.4, aside: true, repeat: { kind: "scatter", n: 26, box: [2.9, 1.9, 0.8], seed: 5, size: [0.5, 1.25], spin: true }, move: [{ kind: "open", from: 0, scale: 1, stagger: 0.6, begin: 0.4 }, { kind: "bob", at: [0.05, 0.1, 0], period: 7, stagger: 1 }] },
    ],
    lights: [{ at: [0, 0.86, 0.02], color: "acc", power: 1.5, group: "env" }],
    light: { key: 0.85, rim: 1.1 },
    camera: { yaw: 22, pitch: 9, focal: 2.8 },
    floor: "mirror",
  },
};

const tram: LibraryEntry = {
  id: "tram",
  name: "夜車",
  note: "一節亮著燈的電車停在夜裡，車窗的光落在濕地上。",
  imagery: ["train", "road", "city", "harbor"],
  set: "mist",
  model: {
    materials: {
      body: { color: "pri", kind: "gloss", tone: 0.32, rough: 0.22 },
      band: { color: "ink", kind: "satin", tone: 0.62 },
      dark: { color: "pri", kind: "satin", tone: 0.06 },
      window: { color: "acc", tip: "acc", kind: "glow", tone: 0.7, tipTone: 0.95, glow: 0.95 },
      lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.9 },
      steel: { color: "ink", kind: "metal", tone: 0.6 },
      person: { color: "bg", kind: "matte", tone: 0.14 },
      // only the car made in Blender has these: its lit saloon, its fittings, its doors and benches
      cabin: { color: "acc", tip: "ink", kind: "matte", tone: 0.62, tipTone: 0.8, glow: 0.6 },
      brass: { color: "acc", kind: "metal", tone: 0.75, rough: 0.24 },
      wood: { color: "acc", kind: "satin", tone: 0.16 },
    },
    groups: [{ id: "car", at: [0, 0.2, 0], move: [{ kind: "bob", at: [0, 0.012, 0], period: 2.6 }] }],
    parts: [
      { shape: "box", mat: "body", group: "car", at: [0, 0.62, 0], size: [3.5, 0.62, 1.02], bevel: 0.09 },
      { shape: "box", mat: "body", group: "car", at: [0, 1.4, 0], size: [3.42, 0.2, 0.98], bevel: 0.09 },
      { shape: "box", mat: "dark", group: "car", at: [0, 1.52, 0], size: [2.9, 0.1, 0.66], bevel: 0.04 },
      { shape: "box", mat: "window", group: "car", at: [0, 1.12, 0], size: [3.34, 0.46, 0.9], bevel: 0.05 },
      { shape: "box", mat: "band", group: "car", at: [0, 0.86, 0], size: [3.53, 0.055, 1.045], bevel: 0.02 },
      // the posts between the windows, and who is still aboard
      { shape: "box", mat: "body", group: "car", at: [-1.68, 1.12, 0.45], size: [0.07, 0.5, 0.07], bevel: 0.015, repeat: [{ kind: "line", n: 9, step: [0.42, 0, 0] }, { kind: "mirror", axis: "z" }] },
      { shape: "box", mat: "body", group: "car", at: [1.665, 1.12, -0.2], size: [0.07, 0.5, 0.05], bevel: 0.015, repeat: [{ kind: "line", n: 2, step: [0, 0, 0.4] }, { kind: "mirror", axis: "x" }] },
      ...([[-1.05, 0.93, 0.2], [0.62, 0.93, 0.18], [1.03, 0.93, 0.22]] as P[]).flatMap(([x, y, z]) => [
        { shape: "sphere", mat: "person", group: "car", at: [x, y + 0.17, z + 0.255], r: 0.075, scale: [1, 1.15, 0.3] },
        { shape: "sphere", mat: "person", group: "car", at: [x, y - 0.03, z + 0.255], r: 0.13, scale: [1, 1, 0.2] },
      ]),
      { shape: "box", mat: "dark", group: "car", at: [0, 0.22, 0], size: [3.0, 0.3, 0.98], bevel: 0.05 },
      { shape: "cylinder", mat: "steel", group: "car", at: [-1.16, 0.02, 0.4], rot: [90, 0, 0], r: 0.17, h: 0.09, repeat: [{ kind: "line", n: 2, step: [0.46, 0, 0] }, { kind: "line", n: 2, step: [1.86, 0, 0] }, { kind: "mirror", axis: "z" }] },
      { shape: "lathe", mat: "lamp", group: "car", at: [1.74, 0.62, 0], rot: [0, 0, -90], profile: [[0, 0], [0.11, 0], [0.11, 0.03], [0.06, 0.06], [0, 0.07]], repeat: { kind: "mirror", axis: "x" } },
      { shape: "torus", mat: "steel", group: "car", at: [1.755, 0.62, 0], rot: [0, 0, 90], r: 0.115, tube: 0.018, repeat: { kind: "mirror", axis: "x" } },
      { shape: "box", mat: "lamp", group: "car", at: [1.7, 1.41, 0], size: [0.05, 0.1, 0.5], bevel: 0.015, repeat: { kind: "mirror", axis: "x" } },
      { shape: "tube", mat: "steel", group: "car", r: 0.018, path: [[-0.3, 1.56, 0], [0.12, 1.86, 0], [-0.3, 2.12, 0]] },
      { shape: "tube", mat: "steel", group: "car", r: 0.016, path: [[-0.3, 2.12, -0.32], [-0.3, 2.12, 0.32]] },
      // the track and the wire run on, out of the picture from every side a poster turns it to
      { shape: "box", mat: "steel", aside: true, at: [-12, 0.025, 0.4], size: [12, 0.05, 0.06], bevel: 0.01, repeat: [{ kind: "line", n: 3, step: [12, 0, 0] }, { kind: "mirror", axis: "z" }] },
      { shape: "box", mat: "dark", aside: true, at: [0.25, 0.008, 0], size: [0.16, 0.016, 1.3], bevel: 0, repeat: [{ kind: "line", n: 36, step: [0.5, 0, 0] }, { kind: "mirror", axis: "x" }] },
      { shape: "tube", mat: "dark", aside: true, r: 0.009, path: [[-12, 2.18, 0], [-6, 2.15, 0], [0, 2.13, 0], [6, 2.15, 0], [12, 2.18, 0]] },
    ],
    lights: [{ at: [0, 1.12, 0.46], color: "acc", power: 0.8 }, { at: [-2.3, 0.5, 0], color: "acc", power: 0.9 }],
    light: { key: 0.85, rim: 1.2, fill: 1.35 },
    camera: { yaw: -33, pitch: 7, focal: 2.6, bleed: 1.12 },
    floor: "water",
  },
};

const padlock: LibraryEntry = {
  id: "padlock",
  name: "鎖與鏈",
  note: "一把鎖扣著兩條鐵鏈；副歌時鎖彈開，鏈子鬆落。",
  imagery: ["chains", "wall", "war", "metal"],
  set: "rays",
  model: (() => {
    const link = curve(15, (t) => {
      const a = t * Math.PI * 2;
      return [Math.cos(a) * 0.135, Math.sin(a) * 0.135 + (Math.sin(a) > 0 ? 0.13 : -0.13), 0];
    }).slice(0, 15);
    return {
      materials: {
        steel: { color: "ink", kind: "metal", tone: 0.55, rough: 0.3 },
        // (dark iron: bright links flicker where they fall across the wall)
        chain: { color: "ink", kind: "metal", tone: 0.3, rough: 0.4 },
        brass: { color: "acc", kind: "metal", tone: 0.8, rough: 0.24 },
        worn: { color: "acc", kind: "metal", tone: 0.5, rough: 0.42 },
        hole: { color: "bg", kind: "matte", tone: 0.03 },
        spark: { color: "acc", kind: "glow", tone: 1, glow: 1.4 },
      },
      groups: [
        // it swings about the bend of its hoop, where the chains hold it; the hoop springs first, then everything falls
        { id: "hang", at: [0, 1.61, 0], rot: [-8, 0, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2, period: 8 }, { kind: "open", at: [0, -0.28, 0], end: 0.45 }, { kind: "open", at: [0, -0.2, 0], rot: [0, 0, 6], begin: 0.45 }] },
        { id: "lock", parent: "hang", at: [0, -0.66, 0] },
        { id: "bow", parent: "lock", at: [0.29, 0.42, 0], move: [{ kind: "open", at: [0, 0.28, 0], rot: [0, 52, 0], end: 0.45 }] },
        // the chains made in Blender hang here (each link has its own way down); l and r are those built from parts
        { id: "left", at: [0, 1.61, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 0.8, period: 9 }] },
        { id: "right", at: [0, 1.61, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 0.8, period: 7.5 }] },
        { id: "l", at: [-0.09, 2.02, 0], rot: [0, 0, 24], move: [{ kind: "open", at: [-0.3, 0.16, 0], rot: [0, 0, 8] }, { kind: "sway", axis: [0, 0, 1], amount: 1.2, period: 9 }] },
        { id: "r", at: [0.09, 2.02, 0], rot: [0, 0, -24], move: [{ kind: "open", at: [0.3, 0.16, 0], rot: [0, 0, -8] }, { kind: "sway", axis: [0, 0, 1], amount: 1.2, period: 7.5 }] },
      ],
      parts: [
        { shape: "box", mat: "brass", group: "lock", size: [0.98, 0.86, 0.36], bevel: 0.1 },
        { shape: "box", mat: "worn", group: "lock", at: [0, -0.02, 0.17], size: [0.72, 0.58, 0.04], bevel: 0.018 },
        { shape: "cylinder", mat: "brass", group: "lock", at: [-0.4, 0.33, 0.165], rot: [90, 0, 0], r: 0.028, h: 0.03, repeat: [{ kind: "mirror", axis: "x" }, { kind: "line", n: 2, step: [0, -0.68, 0] }] },
        { shape: "lathe", mat: "brass", group: "lock", at: [0, 0.04, 0.185], rot: [90, 0, 0], profile: [[0, 0], [0.15, 0], [0.155, 0.015], [0.14, 0.03], [0, 0.03]] },
        { shape: "cylinder", mat: "hole", group: "lock", at: [0, 0.065, 0.2], rot: [90, 0, 0], r: 0.045, h: 0.02, bevel: 0 },
        { shape: "extrude", mat: "hole", group: "lock", at: [0, 0, 0.21], outline: [[-0.022, 0.05], [-0.04, -0.07], [0.04, -0.07], [0.022, 0.05]], depth: 0.02, bevel: 0.001 },
        { shape: "cylinder", mat: "steel", group: "lock", at: [-0.29, 0.4, 0], r: 0.1, h: 0.05, repeat: { kind: "mirror", axis: "x" } },
        { shape: "tube", mat: "steel", group: "bow", r: 0.075, path: [[0, -0.2, 0], [0, 0.32, 0], [-0.07, 0.52, 0], [-0.29, 0.63, 0], [-0.51, 0.52, 0], [-0.58, 0.32, 0], [-0.58, 0.02, 0]] },
        // the chains: the first links belong to the lock's picture, the rest run up and out of it
        ...["l", "r"].flatMap((g) => [
          { shape: "tube", mat: "chain", group: g, r: 0.047, closed: true, path: link, repeat: { kind: "line", n: 3, step: [0, 0.42, 0], turn: [0, 90, 0] } },
          { shape: "tube", mat: "chain", group: g, at: [0, 1.26, 0], rot: [0, 270, 0], r: 0.047, closed: true, path: link, aside: true, repeat: { kind: "line", n: 16, step: [0, 0.42, 0], turn: [0, 90, 0] } },
        ]),
      ],
      light: { key: 1.3, rim: 1.2 },
      camera: { yaw: 24, pitch: 4, focal: 3 },
      floor: "mirror",
    };
  })(),
};

const television: LibraryEntry = {
  id: "television",
  name: "老電視",
  note: "一台沒人看的老電視亮著色條，光灑在地上。",
  imagery: ["screen", "signal", "lonely", "eyes"],
  set: "mist",
  model: (() => {
    const strip = (k: number, mat: string) => ({
      shape: "sheet", mat, group: "set",
      rows: range(7).map((j) => range(3).map((i) => {
        const x = -0.62 + ((k + i / 2) / 5) * 1.24;
        const y = 0.47 - (j / 6) * 0.94;
        return [r3(x * (1 - 0.05 * (y / 0.47) ** 2)), r3(y * (1 - 0.05 * (x / 0.62) ** 2)), r3(0.62 + 0.085 * (1 - (x / 0.7) ** 2) * (1 - (y / 0.56) ** 2))];
      })),
    });
    return {
      materials: {
        wood: { color: "acc", kind: "gloss", tone: 0.17, rough: 0.3 },
        face: { color: "ink", kind: "satin", tone: 0.42 },
        dark: { color: "bg", kind: "gloss", tone: 0.05 },
        chrome: { color: "ink", kind: "metal", tone: 0.8, rough: 0.18 },
        brass: { color: "acc", kind: "metal", tone: 0.8, rough: 0.2 },
        s0: { color: "ink", kind: "glow", tone: 0.8, tipTone: 0.36, glow: 1 },
        s1: { color: "acc", kind: "glow", tone: 0.72, tipTone: 0.32, glow: 1 },
        s2: { color: "pri", kind: "glow", tone: 0.6, tipTone: 0.26, glow: 1 },
        s3: { color: "pal3", kind: "glow", tone: 0.2, tipTone: 0.09, glow: 1 },
        s4: { color: "pal2", kind: "glow", tone: 0.1, tipTone: 0.05, glow: 1 },
      },
      groups: [{ id: "set", at: [0, 1.4, 0], rot: [0, 0, 0], move: [{ kind: "sway", axis: [0, 1, 0], amount: 2, period: 13 }] }],
      parts: [
        { shape: "box", mat: "wood", group: "set", size: [2.2, 1.44, 1.1], bevel: 0.13 },
        { shape: "box", mat: "face", group: "set", at: [0, 0, 0.53], size: [2.0, 1.24, 0.08], bevel: 0.035 },
        { shape: "box", mat: "dark", group: "set", at: [-0.24, 0, 0.565], size: [1.44, 1.12, 0.08], bevel: 0.038 },
        ...["s0", "s1", "s2", "s3", "s4"].map((m, k) => strip(k, m)).map((p) => ({ ...p, at: [-0.24, 0, 0] })),
        { shape: "cylinder", mat: "chrome", group: "set", at: [0.75, 0.38, 0.565], rot: [90, 0, 0], r: 0.115, top: 0.09, h: 0.09, repeat: { kind: "line", n: 2, step: [0, -0.32, 0] } },
        { shape: "box", mat: "dark", group: "set", at: [0.75, 0.38, 0.66], rot: [0, 0, 28], size: [0.03, 0.17, 0.02], bevel: 0.005, repeat: { kind: "line", n: 2, step: [0.15, -0.283, 0] } },
        { shape: "box", mat: "dark", group: "set", at: [0.75, -0.24, 0.575], size: [0.3, 0.022, 0.02], bevel: 0.004, repeat: { kind: "line", n: 6, step: [0, -0.05, 0] } },
        { shape: "cylinder", mat: "wood", at: [0.78, 0.7, 0.32], rot: [170, 0, -10], r: 0.055, top: 0.028, h: 0.72, repeat: [{ kind: "mirror", axis: "x" }, { kind: "mirror", axis: "z" }] },
        { shape: "lathe", mat: "dark", group: "set", at: [0, 0.71, -0.1], profile: [[0, 0], [0.17, 0], [0.16, 0.06], [0.08, 0.12], [0, 0.13]] },
        { shape: "tube", mat: "chrome", group: "set", r: 0.012, end: 0.008, path: [[0.03, 0.8, -0.1], [0.62, 1.62, -0.16]], repeat: { kind: "mirror", axis: "x" } },
        { shape: "sphere", mat: "chrome", group: "set", at: [0.62, 1.63, -0.16], r: 0.026, repeat: { kind: "mirror", axis: "x" } },
      ],
      lights: [{ at: [-0.65, 1.1, 1.2], color: "acc", power: 0.85 }, { at: [0.15, 1.1, 1.2], color: "pri", power: 0.85 }],
      light: { key: 0.7, rim: 1.1 },
      camera: { yaw: 22, pitch: 6, focal: 2.8 },
      floor: "mirror",
    };
  })(),
};

export const ROOMS: readonly LibraryEntry[] = [door, hourglass, snowGlobe, letter, tram, padlock, television];
