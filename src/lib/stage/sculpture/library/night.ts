// 立體主角的模型庫: things that give light in the dark.

import { TAU, curve, r3, range, type LibraryEntry, type P } from "./kit";

const lantern: LibraryEntry = {
  id: "lantern",
  name: "紙燈籠",
  note: "一盞掛著的紙燈籠，裡面的火光在副歌變亮，流蘇隨著風晃。",
  imagery: ["light", "night", "home"],
  set: "night",
  model: {
    materials: {
      paper: { color: "acc", tip: "acc", kind: "paper", tone: 0.3, tipTone: 0.3, glow: 0 },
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
    lights: [{ at: [0, -1.5, 0], color: "acc", power: 4, group: "lamp" }],
    light: { key: 0.5, rim: 1.1 },
    camera: { yaw: 18, pitch: 3, focal: 2.8 },
    floor: "mirror",
  },
};

const armillary: LibraryEntry = {
  id: "armillary",
  name: "星象儀",
  note: "黃銅的星象儀，一圈圈的環各自慢慢轉動；副歌時整座亮起來。",
  imagery: ["universe", "stars", "world"],
  set: "night",
  model: {
    materials: {
      brass: { color: "acc", kind: "metal", tone: 0.9, rough: 0.13 },
      dark: { color: "pri", kind: "metal", tone: 0.4, rough: 0.2 },
      core: { color: "pri", tip: "acc", kind: "glow", tone: 0.7, tipTone: 0.9, glow: 1 },
      star: { color: "acc", kind: "glow", tone: 1, glow: 1.3 },
      wood: { color: "pri", kind: "gloss", tone: 0.12 },
    },
    groups: [
      { id: "all", at: [0, 1.95, 0], rot: [0, 0, 23] },
      { id: "a", parent: "all", at: [0, 0, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.5 }] },
      // (each turns about its own upright, leant from the last: no ring ever meets the axis)
      { id: "b", parent: "a", at: [0, 0, 0], rot: [0, 0, -26], move: [{ kind: "spin", axis: [0, 1, 0], amount: -0.7 }] },
      { id: "c", parent: "b", at: [0, 0, 0], rot: [34, 0, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.9 }] },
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
    lights: [{ at: [0, 1.95, 0], color: "pri", power: 1.6 }],
    light: { key: 1.3, rim: 1.5 },
    camera: { yaw: 24, pitch: 16, focal: 2.8 },
    floor: "mirror",
  },
};

const streetlamp: LibraryEntry = {
  id: "streetlamp",
  name: "街燈",
  note: "一盞老街燈和一張空長椅；副歌時燈整個亮起來。",
  imagery: ["lonely", "city", "dark", "road"],
  set: "mist",
  model: {
    materials: {
      iron: { color: "pri", kind: "satin", tone: 0.125, rough: 0.38 },
      trim: { color: "acc", kind: "metal", tone: 0.5 },
      flame: { color: "ink", tip: "acc", kind: "glow", tone: 0.8, tipTone: 0.9, glow: 1.5 },
      glass: { color: "acc", kind: "glass", tone: 0.5 },
      wood: { color: "acc", kind: "satin", tone: 0.4, rough: 0.55 },
      leaf: { color: "acc", tip: "pri", kind: "paper", tone: 0.6, tipTone: 0.4 },
      frost: { color: "acc", tip: "acc", kind: "satin", tone: 0.9, rough: 0.3 },
    },
    parts: [
      { shape: "lathe", mat: "iron", profile: [[0, 0], [0.3, 0], [0.3, 0.06], [0.25, 0.09], [0.24, 0.2], [0.17, 0.26], [0.13, 0.42], [0.15, 0.46], [0.11, 0.5], [0.075, 0.6], [0.06, 1.2], [0.075, 1.23], [0.055, 1.27], [0.045, 2.5], [0.09, 2.54], [0.06, 2.6], [0.1, 2.68], [0.17, 2.74], [0, 2.74]] },
      { shape: "tube", mat: "iron", r: 0.024, path: [[0, 2.42, 0], [0.18, 2.5, 0], [0.4, 2.46, 0], [0.42, 2.36, 0], [0.33, 2.34, 0]], repeat: { kind: "mirror", axis: "x" } },
      // the lantern: six panes, a hood, a finial
      { shape: "cylinder", mat: "iron", at: [0, 2.72, 0], r: 0.21, h: 0.05 },
      { shape: "tube", mat: "iron", r: 0.014, path: [[0, 2.76, 0.19], [0, 3.32, 0.29]], repeat: { kind: "ring", n: 6, r: 0 } },
      { shape: "lathe", mat: "glass", profile: [[0.18, 2.77], [0.28, 3.32]] },
      { shape: "lathe", mat: "flame", at: [0, 2.79, 0], profile: [[0, 0], [0.07, 0.03], [0.125, 0.13], [0.11, 0.24], [0.05, 0.36], [0, 0.46]], move: { kind: "open", from: 0.7, scale: 1.12 } },
      { shape: "lathe", mat: "iron", at: [0, 3.31, 0], profile: [[0, 0], [0.35, 0], [0.36, 0.03], [0.24, 0.13], [0.15, 0.2], [0.13, 0.27], [0.06, 0.31], [0.03, 0.36], [0, 0.37]] },
      { shape: "sphere", mat: "trim", at: [0, 3.72, 0], r: 0.045 },
      { shape: "torus", mat: "trim", at: [0, 3.33, 0], r: 0.345, tube: 0.012 },
      // the bench
      { shape: "box", mat: "wood", at: [0.98, 0.5, 0.12], size: [1.3, 0.045, 0.11], bevel: 0.012, repeat: { kind: "line", n: 4, step: [0, 0, 0.135] } },
      { shape: "box", mat: "wood", at: [0.98, 0.72, 0.03], rot: [-14, 0, 0], size: [1.3, 0.1, 0.035], bevel: 0.012, repeat: { kind: "line", n: 3, step: [0, 0.145, -0.035] } },
      { shape: "tube", mat: "iron", r: 0.022, path: [[0.42, 0, 0.6], [0.42, 0.3, 0.55], [0.42, 0.47, 0.5], [0.42, 0.47, 0.1], [0.42, 0.62, 0.04], [0.42, 1.1, -0.08]], repeat: { kind: "line", n: 2, step: [1.12, 0, 0] } },
      { shape: "tube", mat: "iron", r: 0.022, path: [[0.42, 0.45, 0.14], [0.42, 0.2, 0.08], [0.42, 0, 0]], repeat: { kind: "line", n: 2, step: [1.12, 0, 0] } },
    ],
    lights: [{ at: [0, 2.2, 0], color: "acc", power: 3 }, { at: [0.34, 1.62, 0.62], color: "acc", power: 1.6 }],
    light: { key: 1, rim: 1.25 },
    camera: { yaw: -22, pitch: 8, focal: 3 },
    floor: "mirror",
  },
};

const candles: LibraryEntry = {
  id: "candles",
  name: "燭火",
  note: "幾支燒了一半的蠟燭；副歌時旁邊的蠟燭一支支長出來、點亮。",
  imagery: ["candle", "fire", "ash", "smoke"],
  set: "studio",
  model: (() => {
    // [x, z, height, radius]; the first three always stand, the others rise with the chorus
    const all: P[] = [[0, 0, 1.35, 0.2], [0.5, 0.2, 0.86, 0.17], [-0.42, 0.3, 0.6, 0.19], [0.75, -0.2, 1.12, 0.15], [-0.74, -0.12, 1.02, 0.15], [0.28, -0.5, 1.62, 0.16], [-0.5, -0.45, 1.36, 0.14]];
    const one = ([, , h, r]: P, i: number) => [
      { shape: "lathe", mat: "wax", group: `k${i}`, profile: [[0, 0], [r * 1.02, 0], [r, 0.05], [r * 0.985, h * 0.6], [r, h - 0.03], [r * 0.9, h + 0.012], [r * 0.7, h - 0.02], [r * 0.3, h - 0.05], [0, h - 0.055]].map((q) => q.map(r3)) },
      ...[20 + 70 * i, 150 + 50 * i, 265 + 40 * i].map((a, k) => {
        const len = [0.42, 0.24, 0.6][k] * h * 0.8;
        return { shape: "tube", mat: "wax", group: `k${i}`, r: r3(0.021 + 0.004 * k), end: r3(0.034 + 0.004 * k), rot: [0, a, 0], path: [[0, h - 0.015, r * 0.92], [0, h - 0.07, r * 1.02], [0, h - len, r * 1.03]].map((q) => q.map(r3)) };
      }),
      { shape: "tube", mat: "wick", group: `k${i}`, r: 0.009, path: [[0, h - 0.06, 0], [0.004, h + 0.02, 0], [0.012, h + 0.075, 0]].map((q) => q.map(r3)) },
      { shape: "lathe", mat: "flame", group: `k${i}`, at: [0.012, r3(h + 0.045), 0], profile: [[0, 0], [0.028, 0.02], [0.05, 0.085], [0.042, 0.16], [0.018, 0.25], [0, 0.33]], move: [{ kind: "sway", axis: [0.4, 0, 1], amount: 5, period: 2.6 + i * 0.37 }, { kind: "open", from: 0.8, scale: 1.2 }] },
    ];
    return {
      materials: {
        wax: { color: "ink", tip: "acc", kind: "paper", tone: 0.34, tipTone: 0.72, glow: 0.02 },
        wick: { color: "bg", kind: "matte", tone: 0.05 },
        flame: { color: "ink", tip: "acc", kind: "glow", tone: 0.8, tipTone: 0.9, glow: 1.7 },
        brass: { color: "acc", kind: "metal", tone: 0.6 },
      },
      groups: all.map(([x, z], i) => ({ id: `k${i}`, at: [x, 0.07, z], ...(i > 2 ? { move: { kind: "open", from: 0, scale: 1 } } : {}) })),
      parts: [
        { shape: "lathe", mat: "brass", profile: [[0, 0], [0.84, 0], [0.92, 0.02], [1.02, 0.09], [1.06, 0.13], [1.02, 0.13], [0.9, 0.07], [0, 0.065]] },
        ...all.flatMap(one),
      ],
      lights: [{ at: [0.02, 1.62, 0.05], color: "acc", power: 1.7 }, { at: [0.5, 1.12, 0.28], color: "acc", power: 1.1 }],
      light: { key: 0.42, rim: 0.8 },
      camera: { yaw: 18, pitch: 9, focal: 2.8 },
      floor: "mirror",
    };
  })(),
};

const crescent: LibraryEntry = {
  id: "crescent",
  name: "月亮",
  note: "一彎月亮，下面垂著星星和一座空的鞦韆，慢慢晃。",
  imagery: ["moon", "dream", "stars", "night"],
  set: "night",
  model: (() => {
    // two circles: the outside of the moon, and the bite taken out of it; the body swells between them
    const rad = (d: number) => (d * Math.PI) / 180;
    const face = (z: number) => range(11).map((j) => {
      const s = j / 10;
      return range(33).map((i) => {
        const t = z > 0 ? i / 32 : 1 - i / 32;
        const a = rad(70.3 + 259 * t);
        const b = rad(94.5 + 210.6 * t);
        const p = [Math.cos(a) * 1.25, Math.sin(a) * 1.25];
        const q = [0.5 + Math.cos(b), 0.18 + Math.sin(b)];
        const wide = Math.hypot(p[0] - q[0], p[1] - q[1]);
        return [r3(p[0] + (q[0] - p[0]) * s), r3(p[1] + (q[1] - p[1]) * s), r3(z * 0.42 * wide * Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 2)))];
      });
    });
    const star = (r: number) => range(10).map((i) => { const a = (i / 10) * TAU + Math.PI / 2; const q = i % 2 ? r * 0.45 : r; return [r3(Math.cos(a) * q), r3(Math.sin(a) * q)]; });
    const hang = ([x, y, l, s]: P, i: number) => [
      { shape: "tube", mat: "thread", group: "moon", r: 0.005, path: [[x, y, 0], [x, r3(y - l), 0]] },
      { shape: "extrude", mat: i % 2 ? "star" : "gold", group: "moon", at: [x, r3(y - l - s), 0], outline: star(s), depth: 0.06, bevel: 0.02, move: { kind: "spin", axis: [0, 1, 0], amount: 1.6 + i * 0.4 } },
    ];
    return {
      materials: {
        moon: { color: "ink", tip: "acc", kind: "stone", tone: 0.48, tipTone: 0.5, glow: 0.045 },
        star: { color: "acc", kind: "glow", tone: 1, glow: 0.34 },
        gold: { color: "acc", kind: "metal", tone: 0.85, rough: 0.2 },
        thread: { color: "ink", kind: "matte", tone: 0.5 },
        wood: { color: "pri", kind: "satin", tone: 0.5 },
      },
      groups: [
        { id: "moon", at: [0, 2.0, 0], rot: [0, 0, 14], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2.4, period: 12 }, { kind: "bob", at: [0, 0.05, 0], period: 9 }] },
        { id: "swing", parent: "moon", at: [-0.3, -1.21, 0], rot: [0, 0, -14], move: [{ kind: "sway", axis: [0, 0, 1], amount: 9, period: 5 }] },
      ],
      parts: [
        { shape: "sheet", mat: "moon", group: "moon", rows: face(1) },
        { shape: "sheet", mat: "moon", group: "moon", rows: face(-1) },
        ...([[0.42, 1.1, 0.5, 0.13], [0.2, 1.0, 1.0, 0.09], [0.86, -0.92, 0.42, 0.1], [0.58, -1.08, 0.74, 0.13]] as P[]).flatMap(hang),
        // the swing hangs from the inside of the bow
        { shape: "tube", mat: "thread", group: "swing", r: 0.007, path: [[-0.15, 0, 0], [-0.15, -0.94, 0]], repeat: { kind: "line", n: 2, step: [0.3, 0, 0] } },
        { shape: "box", mat: "wood", group: "swing", at: [0, -0.95, 0], size: [0.42, 0.035, 0.17], bevel: 0.012 },
      ],
      light: { key: 1, rim: 1.5, fill: 0.8 },
      camera: { yaw: 16, pitch: 0, focal: 3 },
      floor: "none",
    };
  })(),
};

export const NIGHT: readonly LibraryEntry[] = [lantern, armillary, streetlamp, candles, crescent];
