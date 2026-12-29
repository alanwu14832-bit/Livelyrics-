// 立體主角的模型庫: the band's own things, and the dance floor's.

import { TAU, curve, r3, range, type LibraryEntry, type P } from "./kit";

const microphone: LibraryEntry = {
  id: "microphone",
  name: "老式麥克風",
  note: "一支老式麥克風站在燈下，等著有人唱；副歌時光從後面打亮。",
  imagery: ["voice", "breath"],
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
      ...[-0.36, -0.19, 0, 0.19, 0.36].map((x) => {
        const k = Math.sqrt(1 - (x / 0.47) ** 2) * 1.02;
        return { shape: "tube", mat: "chrome", group: "head", r: x ? 0.03 : 0.045, closed: true, path: range(24).map((i) => [x, r3(Math.cos((i / 24) * TAU) * 0.67 * k), r3(Math.sin((i / 24) * TAU) * 0.36 * k)]) };
      }),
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

const guitar: LibraryEntry = {
  id: "guitar",
  name: "電吉他",
  note: "一把立著的電吉他，琴身的亮面映著舞台的光。",
  imagery: ["youth", "freedom", "metal"],
  set: "rays",
  model: {
    materials: {
      body: { color: "pri", kind: "gloss", tone: 0.42, rough: 0.12 },
      guard: { color: "ink", kind: "satin", tone: 0.62 },
      maple: { color: "acc", kind: "satin", tone: 0.42, rough: 0.35 },
      board: { color: "acc", kind: "satin", tone: 0.09 },
      chrome: { color: "ink", kind: "metal", tone: 0.85, rough: 0.16 },
      dark: { color: "bg", kind: "satin", tone: 0.08 },
      dot: { color: "ink", kind: "glow", tone: 0.9, glow: 0.35 },
    },
    groups: [{ id: "g", at: [-0.42, 1.06, 0], rot: [-4, 0, -38], move: [{ kind: "sway", axis: [0, 0, 1], amount: 1.6, period: 11 }, { kind: "bob", at: [0, 0.03, 0], period: 8 }] }],
    parts: [
      { shape: "extrude", mat: "body", group: "g", smooth: true, depth: 0.17, bevel: 0.05, outline: [[0, -0.66], [0.3, -0.64], [0.47, -0.46], [0.48, -0.22], [0.36, 0], [0.35, 0.16], [0.46, 0.36], [0.5, 0.56], [0.42, 0.66], [0.3, 0.58], [0.17, 0.42], [0.09, 0.37], [-0.09, 0.37], [-0.16, 0.46], [-0.26, 0.68], [-0.4, 0.82], [-0.5, 0.74], [-0.5, 0.5], [-0.4, 0.22], [-0.37, 0.02], [-0.44, -0.2], [-0.47, -0.42], [-0.32, -0.63]] },
      { shape: "extrude", mat: "guard", group: "g", at: [0, 0, 0.09], smooth: true, depth: 0.014, bevel: 0.004, outline: [[-0.32, 0.42], [-0.22, 0.44], [-0.1, 0.34], [0.1, 0.34], [0.24, 0.44], [0.36, 0.5], [0.33, 0.26], [0.27, 0.05], [0.34, -0.2], [0.36, -0.4], [0.22, -0.46], [0.13, -0.3], [-0.02, -0.26], [-0.2, -0.16], [-0.3, 0.1]] },
      ...([[0.2, 0], [0.02, 0], [-0.17, 14]] as P[]).flatMap(([y, a]) => [
        { shape: "box", mat: "dark", group: "g", at: [0, y, 0.108], rot: [0, 0, a], size: [0.27, 0.075, 0.03], bevel: 0.012 },
        { shape: "cylinder", mat: "chrome", group: "g", at: [r3(-0.1), y, 0.115], rot: [90, 0, 0], r: 0.011, h: 0.012, repeat: { kind: "line", n: 6, step: [0.04, 0, 0] } },
      ]),
      { shape: "box", mat: "chrome", group: "g", at: [0, -0.37, 0.105], size: [0.27, 0.13, 0.03], bevel: 0.01 },
      { shape: "box", mat: "chrome", group: "g", at: [-0.1, -0.36, 0.13], size: [0.03, 0.08, 0.03], bevel: 0.006, repeat: { kind: "line", n: 6, step: [0.04, 0, 0] } },
      { shape: "tube", mat: "chrome", group: "g", r: 0.011, path: [[0.14, -0.4, 0.13], [0.24, -0.36, 0.2], [0.3, -0.16, 0.22], [0.33, 0.06, 0.21]] },
      { shape: "cylinder", mat: "guard", group: "g", at: [0.27, -0.22, 0.095], rot: [90, 0, 0], r: 0.036, top: 0.03, h: 0.045, repeat: { kind: "line", n: 3, step: [0.026, 0, 0.13] } },
      // the neck, the fingerboard, its frets and dots
      { shape: "box", mat: "maple", group: "g", at: [0, 1.2, 0.075], size: [0.165, 1.72, 0.07], bevel: 0.028 },
      { shape: "box", mat: "board", group: "g", at: [0, 1.2, 0.116], size: [0.16, 1.71, 0.016], bevel: 0.005 },
      ...range(20).map((i) => ({ shape: "box", mat: "chrome", group: "g", at: [0, r3(2.04 - 2.4 * (1 - Math.pow(2, -(i + 1) / 12)) * 0.985), 0.125], size: [0.158, 0.007, 0.008], bevel: 0 })),
      ...([3, 5, 7, 9, 12] as number[]).map((i) => ({ shape: "cylinder", mat: "dot", group: "g", at: [0, r3(2.04 - 1.2 * (2 - Math.pow(2, -i / 12) - Math.pow(2, -(i - 1) / 12)) * 0.985), 0.122], rot: [90, 0, 0], r: 0.014, h: 0.004, bevel: 0 })),
      { shape: "tube", mat: "chrome", group: "g", r: 0.0045, path: [[-0.1, -0.35, 0.152], [-0.066, 2.06, 0.138]] },
      ...range(5).map((i) => ({ shape: "tube", mat: "chrome", group: "g", r: r3(0.0042 - 0.0003 * i), path: [[r3(-0.06 + 0.04 * i), -0.35, 0.152], [r3(-0.0396 + 0.0264 * i), 2.06, 0.138]] })),
      { shape: "extrude", mat: "maple", group: "g", at: [0, 2.05, 0.06], smooth: true, depth: 0.05, bevel: 0.014, outline: [[-0.08, 0], [0.08, 0], [0.12, 0.1], [0.17, 0.16], [0.16, 0.3], [0.06, 0.42], [-0.08, 0.5], [-0.16, 0.44], [-0.13, 0.3], [-0.12, 0.14]] },
      { shape: "cylinder", mat: "chrome", group: "g", at: [-0.075, 2.13, 0.08], rot: [90, 0, 0], r: 0.014, h: 0.04, repeat: { kind: "line", n: 6, step: [0.004, 0.06, 0] } },
      { shape: "box", mat: "chrome", group: "g", at: [-0.19, 2.13, 0.05], size: [0.05, 0.036, 0.016], bevel: 0.007, repeat: { kind: "line", n: 6, step: [0.002, 0.06, 0] } },
    ],
    camera: { yaw: 10, pitch: 3, focal: 3 },
    floor: "mirror",
  },
};

const turntable: LibraryEntry = {
  id: "turntable",
  name: "黑膠唱盤",
  note: "一台轉著的黑膠唱盤，溝槽上的光跟著轉；唱臂隨整首歌往內走。",
  imagery: ["memory", "dance", "summer"],
  set: "studio",
  model: {
    materials: {
      wood: { color: "acc", kind: "satin", tone: 0.2, rough: 0.4 },
      deck: { color: "pri", kind: "satin", tone: 0.12, rough: 0.35 },
      vinyl: { color: "pri", kind: "metal", tone: 0.1, rough: 0.22 },
      gap: { color: "pri", kind: "metal", tone: 0.13, rough: 0.12 },
      rubber: { color: "pri", kind: "matte", tone: 0.05, rough: 0.8 },
      steel: { color: "pri", kind: "metal", tone: 0.35, rough: 0.28 },
      label: { color: "acc", kind: "satin", tone: 0.75 },
      ink: { color: "pri", kind: "satin", tone: 0.12 },
      chrome: { color: "ink", kind: "metal", tone: 0.85, rough: 0.15 },
      lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.3 },
    },
    groups: [
      { id: "disc", at: [-0.26, 0.4, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: -9 }] },
      // (the needle, 1.4 from the pivot, goes from the first groove to the last)
      { id: "arm", at: [0.96, 0.44, -0.62], rot: [0, -16.5, 0], move: [{ kind: "song", rot: [0, -17, 0] }] },
    ],
    parts: [
      { shape: "box", mat: "wood", at: [0, 0.19, 0], size: [2.6, 0.22, 2.02], bevel: 0.05 },
      { shape: "box", mat: "deck", at: [0, 0.305, 0], size: [2.48, 0.03, 1.9], bevel: 0.012 },
      { shape: "cylinder", mat: "chrome", at: [1.08, 0, 0.8], r: 0.1, top: 0.12, h: 0.09, repeat: [{ kind: "mirror", axis: "x" }, { kind: "mirror", axis: "z" }] },
      { shape: "cylinder", mat: "chrome", at: [-0.26, 0.315, 0], r: 0.93, top: 0.91, h: 0.07, bevel: 0.012 },
      // the record: every ring of grooves is a small ripple, so the lamps draw a spinning highlight across it
      { shape: "lathe", mat: "vinyl", group: "disc", smooth: false, profile: [[0, 0], [0.88, 0], [0.888, 0.008], [0.88, 0.016], ...range(50).map((i) => [r3(0.87 - i * 0.0112), r3(0.016 + (i % 2 ? 0.0035 : 0) - (i % 12 === 11 ? 0.003 : 0))]), [0.3, 0.016], [0, 0.016]] },
      { shape: "cylinder", mat: "label", group: "disc", at: [0, 0.014, 0], r: 0.3, h: 0.007, bevel: 0.002 },
      { shape: "torus", mat: "ink", group: "disc", at: [0, 0.021, 0], r: 0.24, tube: 0.006 },
      { shape: "box", mat: "ink", group: "disc", at: [0, 0.022, 0.15], size: [0.2, 0.004, 0.03], bevel: 0, repeat: { kind: "line", n: 2, step: [0, 0, -0.29], grow: 0.8 } },
      { shape: "cylinder", mat: "chrome", group: "disc", r: 0.014, h: 0.07 },
      // the arm: a counterweight, a bent tube, the head
      { shape: "cylinder", mat: "chrome", at: [0.96, 0.31, -0.62], r: 0.15, top: 0.13, h: 0.07 },
      { shape: "cylinder", mat: "chrome", group: "arm", at: [0, -0.08, 0], r: 0.055, h: 0.14 },
      { shape: "tube", mat: "chrome", group: "arm", r: 0.019, path: [[0, 0.05, -0.22], [0, 0.05, 0.3], [-0.02, 0.05, 0.75], [-0.13, 0.045, 1.02], [-0.22, 0.035, 1.14]] },
      { shape: "cylinder", mat: "deck", group: "arm", at: [0, 0.05, -0.36], rot: [90, 0, 0], r: 0.075, h: 0.15 },
      { shape: "box", mat: "deck", group: "arm", at: [-0.27, 0.025, 1.2], rot: [0, -38, 0], size: [0.075, 0.03, 0.17], bevel: 0.01 },
      { shape: "cylinder", mat: "chrome", at: [1.0, 0.31, 0.66], r: 0.075, h: 0.045, repeat: { kind: "line", n: 2, step: [-0.22, 0, 0.06], grow: 0.75 } },
      { shape: "sphere", mat: "lamp", at: [1.13, 0.33, 0.4], r: 0.022 },
    ],
    light: { key: 1.1, rim: 1.2 },
    camera: { yaw: 24, pitch: 34, focal: 2.8 },
    floor: "mirror",
  },
};

const mirrorBall: LibraryEntry = {
  id: "mirror-ball",
  name: "鏡球",
  note: "一顆掛著的鏡球慢慢轉，每一小片鏡子輪流亮。",
  imagery: ["dance", "mirror", "glass", "neon"],
  set: "spots",
  model: {
    materials: {
      tile: { color: "ink", kind: "metal", tone: 0.9, rough: 0.07 },
      tint: { color: "acc", kind: "metal", tone: 0.9, rough: 0.09 },
      smoke: { color: "ink", kind: "gloss", tone: 0.02, rough: 0.07 },
      flash: { color: "ink", kind: "glow", tone: 1, rough: 0.1, glow: 1.4 },
      core: { color: "bg", kind: "matte", tone: 0.06 },
      chrome: { color: "ink", kind: "metal", tone: 0.7, rough: 0.2 },
    },
    groups: [{ id: "ball", at: [0, 1.75, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 1.4 }] }],
    parts: [
      { shape: "sphere", mat: "core", group: "ball", r: 1.075 },
      ...range(13).map((i) => {
        const phi = -78 + 13 * i;
        const c = Math.cos((phi * Math.PI) / 180);
        const n = Math.max(6, Math.round((TAU * c * 1.1) / 0.25));
        return { shape: "box", mat: i % 4 === 2 ? "tint" : "tile", group: "ball", at: [0, r3(Math.sin((phi * Math.PI) / 180) * 1.1), 0], rot: [-phi, 0, 0], size: [r3(((TAU * c * 1.1) / n) * 0.93), 0.234, 0.03], bevel: 0, repeat: { kind: "ring", n, r: r3(c * 1.1), start: (i % 2) * (180 / n) } };
      }),
      { shape: "cylinder", mat: "chrome", group: "ball", at: [0, 1.07, 0], r: 0.22, top: 0.16, h: 0.12 },
      { shape: "torus", mat: "chrome", group: "ball", at: [0, 1.27, 0], rot: [90, 0, 0], r: 0.08, tube: 0.018 },
      { shape: "tube", mat: "chrome", r: 0.014, path: [[-0.115, 3.08, 0], [-0.115, 3.7, 0]] },
    ],
    light: { key: 1.6, rim: 1.8, fill: 0.5 },
    camera: { yaw: 0, pitch: -7, focal: 3 },
    floor: "mirror",
  },
};

const heart: LibraryEntry = {
  id: "heart",
  name: "金屬氣球的心",
  note: "一顆亮面的心形氣球，鼓鼓的，映著周圍的光，隨拍子輕輕漲。",
  imagery: ["heart", "embrace", "youth", "eyes"],
  set: "bloom",
  size: 0.92,
  model: (() => {
    const at = (t: number, s: number): number[] => {
      const a = t * TAU;
      return [((16 * Math.sin(a) ** 3) / 15) * s, ((13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2.2) / 15) * s];
    };
    const face = (z: number) => range(10).map((j) => {
      const s = Math.cos((j / 9) * Math.PI * 0.5);
      return range(41).map((i) => {
        const [x, y] = at((z > 0 ? 1 - i / 40 : i / 40), Math.max(0.012, s));
        // the foil puckers toward its seam
        const pucker = 1 + 0.028 * Math.sin(i * 2.2) * s ** 8;
        return [r3(x * pucker), r3(y * pucker), r3(z * 0.52 * Math.sqrt(1 - s * s * 0.998))];
      });
    });
    return {
      materials: {
        foil: { color: "pri", kind: "metal", tone: 0.9, rough: 0.1 },
        seam: { color: "pri", kind: "metal", tone: 0.6, rough: 0.25 },
        string: { color: "ink", kind: "satin", tone: 0.6 },
      },
      groups: [{ id: "h", at: [0, 2.0, 0], rot: [-11, 0, -7], move: [{ kind: "bob", at: [0.02, 0.09, 0], period: 8 }, { kind: "sway", axis: [0, 1, 0.2], amount: 11, period: 13 }, { kind: "beat", amount: 0.05 }] }],
      parts: [
        { shape: "sheet", mat: "foil", group: "h", rows: face(1) },
        { shape: "sheet", mat: "foil", group: "h", rows: face(-1) },
        { shape: "tube", mat: "seam", group: "h", r: 0.014, closed: true, path: range(40).map((i) => { const [x, y] = at(i / 40, 1.006); return [r3(x), r3(y), 0]; }) },
        { shape: "cylinder", mat: "seam", group: "h", at: [0, -1.12, 0], r: 0.055, top: 0.02, h: 0.1 },
        { shape: "tube", mat: "string", group: "h", r: 0.009, path: curve(12, (t) => [0.13 * Math.sin(t * 8) * t, -1.1 - t * 0.86, 0.12 * Math.sin(t * 6) * t]) },
      ],
      light: { key: 1.1, rim: 1.3, fill: 1.9 },
      camera: { yaw: 20, pitch: 2, focal: 3 },
      floor: "mirror",
    };
  })(),
};

const neon: LibraryEntry = {
  id: "neon",
  name: "霓虹招牌",
  note: "雨裡的一塊霓虹閃電招牌，副歌時一圈燈泡全亮，倒影落在濕地上。",
  imagery: ["neon", "city", "storm", "signal"],
  set: "rain",
  model: (() => {
    const bolt: P[] = [[0.2, 0.86], [-0.42, -0.06], [-0.04, -0.06], [-0.22, -0.88], [0.44, 0.16], [0.05, 0.16]];
    const run = (mat: string, k: number, z: number, r: number) => bolt.map((p, i) => ({ shape: "tube", mat, group: "sign", r, path: [p, bolt[(i + 1) % bolt.length]].map(([x, y]) => [r3(x * k), r3(y * k), z]) }));
    return {
      materials: {
        board: { color: "pri", kind: "gloss", tone: 0.07, rough: 0.2 },
        face: { color: "acc", kind: "gloss", tone: 0.16, rough: 0.3 },
        rim: { color: "ink", kind: "metal", tone: 0.5 },
        hot: { color: "acc", kind: "glow", tone: 1, glow: 1.9 },
        cool: { color: "pri", kind: "glow", tone: 1, glow: 1.6 },
        bulb: { color: "acc", kind: "glow", tone: 0.9, glow: 1.1 },
        iron: { color: "pri", kind: "satin", tone: 0.12 },
      },
      groups: [{ id: "sign", at: [0, 1.85, 0], move: [{ kind: "sway", axis: [1, 0, 0], amount: 1.4, period: 7 }] }],
      parts: [
        { shape: "lathe", mat: "board", group: "sign", rot: [90, 0, 0], profile: [[0, -0.09], [1.28, -0.09], [1.32, -0.05], [1.32, 0.03], [1.28, 0.06], [0, 0.06]] },
        { shape: "torus", mat: "rim", group: "sign", rot: [90, 0, 0], r: 1.32, tube: 0.03 },
        ...run("hot", 1, 0.17, 0.036),
        { shape: "torus", mat: "cool", group: "sign", at: [0, 0, 0.14], rot: [90, 0, 0], r: 1.06, tube: 0.026 },
        { shape: "cylinder", mat: "iron", group: "sign", at: [0, 0, 0.05], rot: [90, 0, 0], r: 0.018, h: 0.09, repeat: { kind: "ring", n: 6, r: 1.06, axis: "z", start: 30 } },
        { shape: "sphere", mat: "bulb", group: "sign", at: [0, 0, 0.09], r: 0.036, repeat: { kind: "ring", n: 26, r: 1.2, axis: "z" }, move: { kind: "open", from: 0.55, scale: 1.25, stagger: 0.6 } },
        { shape: "tube", mat: "iron", r: 0.035, path: [[-0.72, 2.9, -0.04], [-0.72, 3.5, -0.04]], repeat: { kind: "mirror", axis: "x" } },
        { shape: "tube", mat: "iron", r: 0.045, path: [[-1.7, 3.5, -0.04], [1.7, 3.5, -0.04]] },
      ],
      lights: [{ at: [0, 1.85, 0.5], color: "acc", power: 1.5 }, { at: [0, 0.75, 0.45], color: "pri", power: 0.9 }],
      light: { key: 0.45, rim: 0.9 },
      camera: { yaw: 24, pitch: 2, focal: 2.8 },
      floor: "water",
    };
  })(),
};

const keys: LibraryEntry = {
  id: "keys",
  name: "琴鍵階梯",
  note: "一座用鋼琴鍵搭成的旋轉梯，琴鍵像被看不見的手彈著，一波一波往上。",
  imagery: ["writing", "dream", "heaven", "voice"],
  set: "studio",
  model: (() => {
    const TURN = 13;
    const RISE = 0.092;
    const press = (n: number, s: number) => ({ kind: "bob", at: [0, -0.035, 0], period: 6, stagger: r3((n * s) / 28) });
    return {
      materials: {
        ivory: { color: "ink", tip: "ink", kind: "gloss", tone: 0.62, tipTone: 0.72, rough: 0.2 },
        ebony: { color: "pri", kind: "gloss", tone: 0.05, rough: 0.12 },
        spine: { color: "acc", kind: "metal", tone: 0.7 },
        edge: { color: "acc", kind: "glow", tone: 0.9, glow: 0.7 },
      },
      groups: [{ id: "all", at: [0, 0.08, 0], move: [{ kind: "spin", axis: [0, 1, 0], amount: 0.45 }] }],
      parts: [
        { shape: "box", mat: "ivory", group: "all", at: [0.79, 0, 0], size: [1.2, 0.075, 0.245], bevel: 0.014, repeat: { kind: "line", n: 28, step: [0, RISE, 0], turn: [0, -TURN, 0] }, move: press(28, -2) },
        ...[0, 1, 3, 4, 5].map((k) => {
          const a = TURN * (k + 0.5);
          const w = (a * Math.PI) / 180;
          return { shape: "box", mat: "ebony", group: "all", at: [r3(0.66 * Math.cos(w)), r3((k + 0.5) * RISE + 0.055), r3(0.66 * Math.sin(w))], rot: [0, -a, 0], size: [0.66, 0.085, 0.125], bevel: 0.016, repeat: { kind: "line", n: 4, step: [0, r3(RISE * 7), 0], turn: [0, -TURN * 7, 0] } };
        }),
        { shape: "tube", mat: "edge", group: "all", r: 0.014, path: curve(60, (t) => { const a = ((t * 27.6 - 0.3) * TURN * Math.PI) / 180; return [Math.cos(a) * 1.42, t * 27.6 * RISE - 0.03, Math.sin(a) * 1.42]; }) },
        { shape: "cylinder", mat: "spine", group: "all", at: [0, -0.06, 0], r: 0.13, h: r3(28 * RISE + 0.16) },
        { shape: "sphere", mat: "spine", group: "all", at: [0, r3(28 * RISE + 0.22), 0], r: 0.17 },
      ],
      lights: [{ at: [0, 1.4, 1.5], color: "acc", power: 0.35 }],
      camera: { yaw: 20, pitch: 26, focal: 2.8 },
      floor: "mirror",
    };
  })(),
};

export const BAND: readonly LibraryEntry[] = [microphone, guitar, turntable, mirrorBall, heart, neon, keys];
