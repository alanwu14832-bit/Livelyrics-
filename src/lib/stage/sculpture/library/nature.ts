// 立體主角的模型庫: water, weather, growing things, things that fly.

import { TAU, curve, r3, range, tri, type LibraryEntry, type P } from "./kit";

const paperBoat: LibraryEntry = {
  id: "paper-boat",
  name: "紙船",
  note: "一艘折出來的紙船掛著小燈，在水上輕輕搖；遠處跟著一隊小船。",
  imagery: ["sea", "river", "harbor"],
  set: "sea",
  model: (() => {
    // the folded hull: two sides leaning out, pinched at both ends, the peak in the middle
    const hull = (z: number) => [
      [[-0.78, 0, 0.02 * z], [0, -0.02, 0.32 * z], [0.78, 0, 0.02 * z]],
      [[-1.5, 0.62, 0], [0, 0.44, 0.52 * z], [1.5, 0.62, 0]],
    ];
    const sail = (z: number) => [[[-0.74 * z, 0.3, 0.13 * z], [0.74 * z, 0.3, 0.13 * z]], [[-0.01 * z, 1.62, 0.015 * z], [0.01 * z, 1.62, 0.015 * z]]];
    return {
      materials: {
        paper: { color: "ink", tip: "pri", kind: "paper", tone: 0.7, tipTone: 0.62 },
        sail: { color: "pri", tip: "ink", kind: "paper", tone: 0.5, tipTone: 0.82 },
        fold: { color: "pri", kind: "paper", tone: 0.24 },
        lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.3 },
        wire: { color: "acc", kind: "metal", tone: 0.5 },
      },
      groups: [{ id: "boat", at: [0, 0.02, 0], move: [{ kind: "sway", axis: [1, 0, 0], amount: 5, period: 7 }, { kind: "sway", axis: [0, 0, 1], amount: 3.2, period: 9 }, { kind: "bob", at: [0, 0.05, 0], period: 7 }] }],
      parts: [
        { shape: "sheet", mat: "paper", group: "boat", rows: hull(1) },
        { shape: "sheet", mat: "paper", group: "boat", rows: hull(-1) },
        { shape: "sheet", mat: "fold", group: "boat", rows: [[[-1.1, 0.36, 0], [0, 0.2, 0.42], [1.1, 0.36, 0]], [[-1.1, 0.36, 0], [0, 0.2, -0.42], [1.1, 0.36, 0]]] },
        { shape: "sheet", mat: "sail", group: "boat", rows: sail(1) },
        { shape: "sheet", mat: "sail", group: "boat", rows: sail(-1) },
        tri("fold", "boat", [0, 0.3, 0.2], [0, 1.6, 0.022], [0.74, 0.31, 0.137]),
        { shape: "tube", mat: "wire", group: "boat", r: 0.014, path: [[-1.36, 0.56, 0], [-1.42, 0.86, 0], [-1.6, 1.0, 0], [-1.74, 0.93, 0]] },
        { shape: "lathe", mat: "lamp", group: "boat", at: [-1.74, 0.72, 0], profile: [[0, 0], [0.05, 0.01], [0.085, 0.08], [0.06, 0.17], [0, 0.19]] },
        ...([[-1.0, -2.6, 0.42], [0.9, -3.3, 0.38], [-0.2, -4.3, 0.36], [1.7, -4.9, 0.36], [-1.7, -5.4, 0.36]] as P[]).flatMap(([x, z, s], i) =>
          [hull(1), hull(-1), sail(1)].map((rows, k) => ({ shape: "sheet", mat: k === 2 ? "sail" : "paper", at: [x, 0.02, z], rot: [0, i % 2 ? 16 : -14, 0], scale: s, aside: true, rows, move: { kind: "sway", axis: [0, 0, 1], amount: 4, period: 6 + i } })),
        ),
      ],
      lights: [{ at: [-1.12, 0.98, 0.04], color: "acc", power: 2.2, group: "boat" }],
      camera: { yaw: 24, pitch: 14, focal: 2.4 },
      floor: "water",
    };
  })(),
};

const peony: LibraryEntry = {
  id: "peony",
  name: "綻放的花",
  note: "一朵花：主歌是收著的花苞，副歌一層一層打開，露出花心。",
  imagery: ["flower", "spring", "wither", "breath"],
  set: "bloom",
  size: 0.92,
  model: {
    materials: {
      petal: { color: "pri", tip: "pri", kind: "paper", tone: 0.24, tipTone: 0.62, glow: 0.03 },
      inner: { color: "pri", tip: "acc", kind: "paper", tone: 0.32, tipTone: 0.7, glow: 0.05 },
      stamen: { color: "acc", tip: "acc", kind: "satin", tone: 0.5, tipTone: 1.2, glow: 0.35 },
      green: { color: "pri", tip: "pri", kind: "satin", tone: 0.07, tipTone: 0.2, rough: 0.5 },
    },
    groups: [{ id: "head", at: [0, 1.75, 0], rot: [24, 0, 0], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2, period: 9 }] }],
    parts: [
      // four rings of petals, each lower, larger and wider open; hinged at the base
      { shape: "petal", mat: "inner", group: "head", length: 0.66, width: 0.5, bend: -40, cup: 0.7, point: 0.12, rot: [8, 0, 0], repeat: { kind: "ring", n: 6, r: 0.09 }, move: { kind: "open", rot: [44, 0, 0], stagger: 0.3 } },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.02, 0], length: 0.95, width: 0.76, bend: -34, cup: 0.6, point: 0.12, rot: [12, 0, 0], repeat: { kind: "ring", n: 7, r: 0.1, start: 24 }, move: { kind: "open", rot: [46, 0, 0], stagger: 0.3 } },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.05, 0], length: 1.16, width: 0.93, bend: -10, cup: 0.48, point: 0.14, rot: [17, 0, 0], repeat: { kind: "ring", n: 8, r: 0.12, start: 8 }, move: { kind: "open", rot: [52, 0, 0], stagger: 0.3 } },
      { shape: "petal", mat: "petal", group: "head", at: [0, -0.09, 0], length: 1.3, width: 1.03, bend: 28, cup: 0.34, point: 0.16, rot: [22, 0, 0], repeat: { kind: "ring", n: 9, r: 0.13, start: 30 }, move: { kind: "open", rot: [58, 0, 0], stagger: 0.3 } },
      { shape: "sphere", mat: "stamen", group: "head", r: 0.13, at: [0, 0.05, 0] },
      { shape: "tube", mat: "stamen", group: "head", r: 0.009, end: 0.024, path: [[0, 0, 0], [0, 0.18, 0.03], [0, 0.32, 0.1]], repeat: { kind: "spiral", n: 36, r: 0.13, dome: 0.06, tilt: 34 } },
      { shape: "petal", mat: "green", group: "head", at: [0, -0.12, 0], length: 0.5, width: 0.24, bend: 50, cup: 0.3, point: 0.9, rot: [70, 0, 0], repeat: { kind: "ring", n: 5, r: 0.06 } },
      { shape: "tube", mat: "green", r: 0.05, end: 0.042, path: [[0.12, 0, -0.3], [0.1, 0.6, -0.26], [0.03, 1.2, -0.14], [0, 1.68, -0.03]] },
      { shape: "petal", mat: "green", at: [0.1, 0.55, -0.26], length: 1.25, width: 0.5, bend: 78, cup: 0.35, point: 0.8, rot: [28, 70, 0], move: { kind: "sway", axis: [1, 0, 0], amount: 3, period: 8 } },
      { shape: "petal", mat: "green", at: [0.06, 0.85, -0.2], length: 1.05, width: 0.42, bend: 70, cup: 0.35, point: 0.8, rot: [30, -95, 0], move: { kind: "sway", axis: [1, 0, 0], amount: 3, period: 9.5 } },
    ],
    lights: [{ at: [0, 0.35, 0.1], color: "acc", power: 0.35, group: "head" }],
    camera: { yaw: 14, pitch: 24, focal: 2.6 },
    floor: "mirror",
  },
};

const umbrella: LibraryEntry = {
  id: "umbrella",
  name: "雨傘",
  note: "一把撐開的傘立在雨裡，看得見傘骨；副歌時雨變密，傘慢慢轉。",
  imagery: ["rain", "tears", "storm"],
  set: "rain",
  model: {
    materials: {
      cloth: { color: "pri", tip: "pri", kind: "satin", tone: 0.2, tipTone: 0.62, rough: 0.6 },
      hem: { color: "acc", kind: "satin", tone: 0.6 },
      steel: { color: "ink", kind: "metal", tone: 0.75 },
      wood: { color: "acc", kind: "gloss", tone: 0.17 },
      brass: { color: "acc", kind: "metal", tone: 0.6 },
    },
    groups: [
      { id: "u", at: [0, 0.54, 0], rot: [-26, 0, -17], move: [{ kind: "sway", axis: [0, 0, 1], amount: 2.4, period: 10 }] },
      { id: "top", parent: "u", at: [0, 0, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.7 }] },
    ],
    parts: [
      // eight gores, each sagging between its two ribs
      ...range(8).map((k) => ({
        shape: "sheet", mat: "cloth", group: "top",
        rows: range(8).map((j) => {
          const t = j / 7;
          return range(7).map((i) => {
            const a = ((k + i / 6) / 8) * TAU;
            const sag = Math.sin((i / 6) * Math.PI);
            const r = 1.65 * Math.sin(t * 1.32) - 0.1 * sag * t * t;
            return [Math.sin(a) * r, 1.02 + 0.98 * Math.cos(t * 1.32) + 0.07 * sag * t * t, Math.cos(a) * r].map(r3);
          });
        }),
      })),
      // the hem: a fine bright line along each gore's edge
      ...range(8).map((k) => ({
        shape: "tube", mat: "hem", group: "top", r: 0.011,
        path: range(7).map((i) => {
          const a = ((k + i / 6) / 8) * TAU;
          const sag = Math.sin((i / 6) * Math.PI);
          const r = 1.65 * Math.sin(1.32) - 0.1 * sag;
          return [Math.sin(a) * r, 1.02 + 0.98 * Math.cos(1.32) + 0.07 * sag, Math.cos(a) * r].map(r3);
        }),
      })),
      { shape: "tube", mat: "steel", group: "top", r: 0.013, path: curve(8, (t) => [0, 0.99 + 0.98 * Math.cos(t * 1.32), 1.64 * Math.sin(t * 1.32)]), repeat: { kind: "ring", n: 8, r: 0 } },
      { shape: "tube", mat: "steel", group: "top", r: 0.011, path: [[0, 1.2, 0.03], [0, 1.7, 0.92]], repeat: { kind: "ring", n: 8, r: 0 } },
      { shape: "sphere", mat: "hem", group: "top", r: 0.03, at: [0, 1.262, 0.02], repeat: { kind: "ring", n: 8, r: 1.6 } },
      { shape: "cylinder", mat: "steel", group: "u", r: 0.024, h: 2.1, at: [0, -0.1, 0] },
      { shape: "cylinder", mat: "hem", group: "u", r: 0.055, h: 0.1, at: [0, 1.15, 0] },
      { shape: "cylinder", mat: "steel", group: "u", r: 0.05, top: 0.006, h: 0.3, at: [0, 1.98, 0] },
      { shape: "tube", mat: "wood", group: "u", r: 0.055, end: 0.048, path: [[0, 0.32, 0], [0, 0, 0], [0, -0.34, 0], [0.05, -0.5, 0], [0.18, -0.56, 0], [0.3, -0.48, 0], [0.33, -0.34, 0]] },
    ],
    camera: { yaw: 16, pitch: 4, focal: 2.8 },
    light: { key: 1.25, rim: 1.4, fill: 1 },
    floor: "water",
  },
};

const crane: LibraryEntry = {
  id: "crane",
  name: "紙鶴",
  note: "一隻折紙鶴懸在光裡拍著翅膀；身後還有一群。",
  imagery: ["wings", "wind", "freedom", "heaven"],
  set: "rays",
  model: (() => {
    // flat facets with hard folds: each wing is two of them, the neck and the tail are long narrow kites
    const wing = (g: string | null, s: number, mats: [string, string], more: Record<string, unknown> = {}) => [
      tri(mats[0], g, [0.36, 0.14, 0.04 * s], [0.2, 0.62, 0.5 * s], [-0.36, 0.14, 0.04 * s], more),
      tri(mats[1], g, [0.2, 0.62, 0.5 * s], [-0.34, 1.42, 1.02 * s], [-0.36, 0.14, 0.04 * s], more),
    ];
    const body = (mat: string, dark: string, g: string | null, more: Record<string, unknown> = {}) =>
      [1, -1].flatMap((s) => [
        tri(mat, g, [0.44, 0.12, 0], [0, -0.32, 0], [0, 0.12, 0.2 * s], more),
        tri(dark, g, [-0.44, 0.12, 0], [0, 0.12, 0.2 * s], [0, -0.32, 0], more),
        tri(mat, g, [0.22, -0.08, 0.03 * s], [0.56, 0.42, 0.075 * s], [1.2, 1.24, 0], more),
        tri(dark, g, [0.2, 0.14, 0.05 * s], [0.56, 0.42, 0.075 * s], [0.22, -0.08, 0.03 * s], more),
        tri(dark, g, [1.2, 1.24, 0], [1.06, 1.0, 0.045 * s], [1.6, 0.94, 0], more),
        tri(dark, g, [-0.22, -0.08, 0.03 * s], [-1.5, 1.2, 0], [-0.52, 0.42, 0.07 * s], more),
        tri(mat, g, [-0.2, 0.14, 0.05 * s], [-0.22, -0.08, 0.03 * s], [-0.52, 0.42, 0.07 * s], more),
      ]);
    return {
      materials: {
        paper: { color: "ink", tip: "pri", kind: "paper", tone: 0.72, tipTone: 0.6 },
        shade: { color: "pri", kind: "paper", tone: 0.42 },
        flock: { color: "acc", tip: "acc", kind: "paper", tone: 0.45, tipTone: 0.75 },
      },
      groups: [
        { id: "bird", at: [0, 1.55, 0], rot: [13, 0, -4], move: [{ kind: "bob", at: [0, 0.09, 0], period: 4 }, { kind: "sway", axis: [0, 0, 1], amount: 3, period: 9 }] },
        { id: "left", parent: "bird", at: [0, 0.17, 0], move: [{ kind: "sway", axis: [1, 0, 0], amount: 13, period: 4 }] },
        { id: "right", parent: "bird", at: [0, 0.17, 0], move: [{ kind: "sway", axis: [1, 0, 0], amount: -13, period: 4 }] },
      ],
      parts: [
        ...body("paper", "shade", "bird"),
        ...wing("left", 1, ["paper", "shade"], { at: [0, -0.17, 0] }),
        ...wing("right", -1, ["shade", "paper"], { at: [0, -0.17, 0] }),
        // the flock behind
        ...([[-0.4, 3.1, -3.6, 0.42], [1.3, 2.6, -4.6, 0.42], [2.3, 1.2, -5.4, 0.4]] as P[]).flatMap(([x, y, z, k], i) => {
          const m = { at: [x, y, z], rot: [0, 14 * i - 16, 8], scale: k, aside: true };
          const flap = (s: number) => ({ ...m, move: { kind: "sway", axis: [1, 0, 0], amount: 12 * s, period: 3 + 0.4 * i } });
          return [
            ...wing(null, 1, ["flock", "flock"], flap(1)),
            ...wing(null, -1, ["flock", "flock"], flap(-1)),
            tri("flock", null, [0.22, -0.08, 0], [0.56, 0.42, 0], [1.2, 1.24, 0], m),
            tri("flock", null, [-0.22, -0.08, 0], [-0.52, 0.42, 0], [-1.5, 1.2, 0], m),
            tri("flock", null, [0.44, 0.12, 0], [-0.44, 0.12, 0], [0, -0.32, 0], m),
          ];
        }),
      ],
      camera: { yaw: -40, pitch: 17, focal: 2.6 },
      floor: "mirror",
    };
  })(),
};

const tree: LibraryEntry = {
  id: "tree",
  name: "一棵樹",
  note: "一棵老樹，風裡輕輕晃；副歌時整個樹冠長滿、亮起來，腳邊落了一圈葉子。",
  imagery: ["forest", "autumn", "home", "wind"],
  set: "mist",
  model: {
    materials: {
      bark: { color: "pri", tip: "pri", kind: "stone", tone: 0.18, tipTone: 0.26 },
      leaf: { color: "acc", tip: "acc", kind: "paper", tone: 0.24, tipTone: 0.92 },
      shade: { color: "acc", kind: "matte", tone: 0.1 },
      pale: { color: "acc", tip: "pri", kind: "paper", tone: 0.55, tipTone: 0.6 },
    },
    groups: [{ id: "crown", at: [0.05, 1.5, 0], move: [{ kind: "open", from: 0.82, scale: 1.04 }, { kind: "sway", axis: [0, 0, 1], amount: 1.3, period: 8 }] }, ...([[-1.05, 0.45, 0.1], [1.15, 0.7, -0.12], [0, 1.25, 0.05], [-0.5, 1.0, -0.4], [0.55, 0.95, 0.4], [0.05, 0.6, 0.45]] as P[]).map((at, i) => ({ id: `c${i}`, parent: "crown", at, move: { kind: "sway", axis: [1, 0, 0.4], amount: 1.6, period: r3(5.5 + i * 0.7) } }))],
    parts: [
      { shape: "tube", mat: "bark", r: 0.19, end: 0.1, path: [[0, -0.05, 0], [0.08, 0.5, 0.02], [-0.06, 1.0, 0], [0.12, 1.5, 0.03], [0.05, 2.0, 0]] },
      { shape: "tube", mat: "bark", r: 0.085, end: 0.018, path: [[0, 0.26, 0.05], [0, 0.09, 0.2], [0, 0.0, 0.48]], repeat: { kind: "ring", n: 6, r: 0.02, start: 15 } },
      ...([
        [0.07, [[-0.05, 1.0, 0], [-0.42, 1.35, 0.1], [-0.85, 1.55, 0.05], [-1.2, 1.9, 0.1]]],
        [0.07, [[0.1, 1.35, 0], [0.5, 1.62, -0.15], [0.9, 1.8, -0.1], [1.25, 2.15, -0.15]]],
        [0.06, [[0.05, 1.95, 0], [0.12, 2.3, 0.1], [-0.08, 2.75, 0.05]]],
        [0.05, [[0.08, 1.6, 0], [-0.2, 2.0, -0.35], [-0.4, 2.4, -0.55]]],
        [0.05, [[0.09, 1.7, 0.03], [0.35, 2.05, 0.35], [0.55, 2.4, 0.5]]],
      ] as [number, number[][]][]).map(([r, path]) => ({ shape: "tube", mat: "bark", r, end: 0.016, path })),
      // six clusters of leaves, each in its own small frame at a branch's end (groups c0–c5)
      ...[1.15, 1.15, 1.35, 1.15, 1.15, 1].map((k, i) => ({
        shape: "petal", mat: i % 3 === 2 ? "pale" : "leaf", group: `c${i}`, length: 0.25, width: 0.16, bend: 40, cup: 0.3, point: 0.7,
        repeat: { kind: "scatter", n: 60, box: [1.25 * k, 0.85 * k, 1.05 * k].map(r3), seed: 11 + i * 7, size: [0.7, 1.35] },
      })),
      { shape: "petal", mat: "leaf", at: [0, 0.012, 0], rot: [88, 0, 0], length: 0.2, width: 0.13, bend: 12, cup: 0.2, point: 0.7, repeat: { kind: "scatter", n: 30, box: [3.2, 0.004, 2.4], seed: 5, size: [0.6, 1.2], spin: false } },
    ],
    light: { key: 1.25, rim: 1.3 },
    camera: { yaw: 12, pitch: 5, focal: 2.8 },
    floor: "matte",
  },
};
const balloon: LibraryEntry = {
  id: "balloon",
  name: "熱氣球",
  note: "一顆熱氣球浮在霧上，火一亮，整個球體就透出光。",
  imagery: ["sky", "dawn", "dusk", "summer", "world"],
  set: "mist",
  model: (() => {
    const gore = curve(18, (t) => {
      const a = Math.PI * (0.13 + 0.87 * t);
      return [t === 1 ? 0 : Math.sin(a) * (t < 0.42 ? 0.62 + 0.38 * Math.sin((t / 0.42) * Math.PI * 0.5) : 1) * 1.18, 1.28 - Math.cos(a) * 1.22];
    });
    return {
      materials: {
        a: { color: "pri", tip: "pri", kind: "paper", tone: 0.4, tipTone: 0.3 },
        b: { color: "acc", tip: "acc", kind: "paper", tone: 0.5, tipTone: 0.42 },
        band: { color: "ink", kind: "satin", tone: 0.6 },
        rope: { color: "ink", kind: "matte", tone: 0.4 },
        wicker: { color: "acc", kind: "cloth", tone: 0.3 },
        flame: { color: "ink", tip: "acc", kind: "glow", tone: 0.8, tipTone: 0.9, glow: 1.6 },
        // only the one made in Blender has these: its zigzag and its skirt, its tapes and its rim, its burner, who flies it
        c: { color: "ink", kind: "paper", tone: 0.62 },
        leather: { color: "pri", kind: "satin", tone: 0.07 },
        brass: { color: "acc", kind: "metal", tone: 0.75, rough: 0.26 },
        person: { color: "bg", kind: "matte", tone: 0.16 },
      },
      groups: [{ id: "all", at: [0, 0.75, 0], rot: [-10, 0, 3], move: [{ kind: "bob", at: [0.05, 0.1, 0], period: 12 }, { kind: "sway", axis: [0, 0, 1], amount: 1.8, period: 14 }] }],
      parts: [
        { shape: "lathe", mat: "a", group: "all", arc: 22.5, profile: gore, repeat: { kind: "ring", n: 8, r: 0 } },
        { shape: "lathe", mat: "b", group: "all", arc: 22.5, profile: gore, repeat: { kind: "ring", n: 8, r: 0, start: 22.5 } },
        // the seams stand a little proud: the envelope reads as sewn, not as a ball
        { shape: "tube", mat: "band", group: "all", r: 0.007, path: gore.map(([r, y]) => [0, y, r3(r + 0.004)]), repeat: { kind: "ring", n: 16, r: 0 } },
        { shape: "torus", mat: "band", group: "all", at: [0, 1.28, 0], r: 1.183, tube: 0.014, repeat: { kind: "line", n: 2, step: [0, 0.16, 0], grow: 0.994 } },
        { shape: "torus", mat: "band", group: "all", at: [0, 0.16, 0], r: 0.29, tube: 0.016 },
        { shape: "tube", mat: "rope", group: "all", r: 0.007, path: [[0, 0.16, 0.29], [0, -0.42, 0.19]], repeat: { kind: "ring", n: 8, r: 0 } },
        { shape: "lathe", mat: "wicker", group: "all", at: [0, -0.74, 0], profile: [[0, 0], [0.17, 0], [0.19, 0.03], [0.205, 0.3], [0.17, 0.3], [0.15, 0.05], [0, 0.05]] },
        { shape: "torus", mat: "band", group: "all", at: [0, -0.43, 0], r: 0.19, tube: 0.02 },
        { shape: "cylinder", mat: "rope", group: "all", at: [0, -0.2, 0], r: 0.045, h: 0.09 },
        { shape: "lathe", mat: "flame", group: "all", at: [0, -0.11, 0], profile: [[0, 0], [0.035, 0.03], [0.05, 0.1], [0.03, 0.22], [0, 0.34]], move: { kind: "open", from: 0.45, scale: 1.25 } },
      ],
      lights: [{ at: [0, 0.75, 0], color: "acc", power: 4, group: "all" }],
      light: { key: 0.62, rim: 1.1 },
      camera: { yaw: 20, pitch: -11, focal: 2.4 },
      floor: "none",
    };
  })(),
};

export const NATURE: readonly LibraryEntry[] = [paperBoat, peony, umbrella, crane, tree, balloon];
