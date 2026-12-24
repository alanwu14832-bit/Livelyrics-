import { describe, expect, it } from "vitest";
import { amountOf, standing, STILL, type Groove, type Posed, type Stand } from "../stage/groove";
import { covered, drum, mostChanges, type Flat } from "../stage/testing/wall";
import { INK_SETS, INK_STATES, apart, luminance, type Pair } from "./inks";
import { AT_REST, lit, movesOf, REACH, trailOf, type Moves, type MovesInput } from "./moves";
import { POSTER_STYLES } from "./spec";

const pairs: Pair[] = Object.values(INK_SETS).flatMap((set) => INK_STATES.map((state) => set[state]));
const REST: Stand = { n: 0, swing: 0, loud: 0.5, out: 0 };
/** What the hits do now, how the sheet stands, and what else is not as usual. */
const at = (groove: Partial<Groove>, stand: Partial<Stand> = {}, rest: Partial<MovesInput> = {}) =>
  movesOf({ groove: { ...STILL, ...groove }, stand: { ...REST, ...stand }, reactivity: 1, style: "print", pair: pairs[0], alone: true, seed: 7, ...rest });
const far = (m: Moves) => Math.hypot(...m.trail);

describe("律動 on a sheet", () => {
  it("rests without a sound, and when the section asks for none", () => {
    expect(movesOf({ groove: null, stand: REST, style: "print", pair: pairs[0], alone: true, seed: 1 })).toBe(AT_REST);
    expect(at({ press: 1, knock: 1, lift: 1, drive: 9 }, { n: 4, swing: 1, loud: 1, out: 1 }, { reactivity: 0 })).toBe(AT_REST);
    // (halfway between the song's quiet and its loud nothing is larger or smaller than it is drawn)
    const still = (m: Moves) => JSON.parse(JSON.stringify({ ...m, trail: null, trailInk: null, march: null }, (_, v) => (v === 0 ? 0 : v)));
    expect(still(at({}))).toEqual(still(AT_REST));
  });

  it("the water stands where all the hits so far have brought it, whatever share of the next one a section wants", () => {
    // (times that share it would run through half a wave when a quiet line is held over the first beat of a chorus)
    const far = (reactivity: number, level?: MovesInput["level"]) => at({ drive: 41.3 }, {}, { style: "wave", reactivity, level }).drive;
    expect(far(0.3)).toBe(far(1));
    expect(far(1, "soft")).toBe(far(1));
    expect(far(1)).toBeCloseTo(REACH.wave * 41.3, 9);
  });

  it("sets out one more print behind the picture with every beat of a pose, each a step further than the last", () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((out) => at({}, { out }));
    expect(steps.map((m) => m.out)).toEqual([0, 1, 2, 3, 4]);
    // (the steps themselves stay where they are: nothing that is out moves)
    for (const m of steps) expect(m.trail).toEqual(steps[0].trail);
    expect(far(steps[0])).toBeCloseTo(REACH.trail.alone, 6);
    expect(steps[0].trailInk).not.toBeNull();
    // less far beside words that are being read
    expect(far(at({}, { out: 1 }, { alone: false, side: 1 }))).toBeLessThan(0.7 * far(steps[4]));
    // the shape behind it and the stripes of a wave go with them; the picture itself stays where it is
    const shaped = steps.map((_, i) => at({}, { out: i / 4 }, { shape: pairs[0].accent }));
    for (const f of [(m: Moves) => Math.abs(m.disc - 1), (m: Moves) => Math.abs(m.broad)]) shaped.slice(1).forEach((m, i) => expect(f(m)).toBeGreaterThan(f(shaped[i])));
    expect(Math.abs(shaped[4].disc - 1)).toBeCloseTo(REACH.disc, 6);
    expect(new Set(shaped.map((m) => m.zoom))).toEqual(new Set([1]));
  });

  it("counts past its end before a louder section, a little more with every beat", () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((lift) => at({ lift }, { out: 1 }, { shape: pairs[0].accent }));
    steps.slice(1).forEach((m, i) => {
      expect(m.out).toBeGreaterThan(steps[i].out);
      expect(Math.abs(m.disc - 1)).toBeGreaterThan(Math.abs(steps[i].disc - 1));
      expect(m.zoom).toBe(steps[0].zoom);
    });
    expect(steps[4].out).toBe(REACH.prints.full + REACH.prints.lift);
  });

  it("…another way with every pose, and beside words along their edge and away from them", () => {
    const ways = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => at({}, { n }).trail);
    ways.forEach((w, i) => i && expect(w).not.toEqual(ways[i - 1]));
    expect(new Set(ways.map(String)).size).toBe(4);
    for (const side of [-1, 1])
      for (const n of [0, 1, 2, 3]) {
        const [x, y] = at({}, { n }, { alone: false, side }).trail;
        expect(Math.sign(x)).toBe(-side);
        expect(Math.abs(y)).toBeGreaterThan(2 * Math.abs(x));
      }
    // (on a tall wall the words are over or under it)
    const [x, y] = at({}, {}, { alone: false, side: -1, tall: true }).trail;
    expect(Math.abs(x)).toBeGreaterThan(2 * Math.abs(y));
    // three figures stand side by side: each in its own strip
    expect(at({}, {}, { copies: 3 }).trail[0]).toBe(0);
  });

  it("throws out an ink that is seen on all it covers, and lighter than all of it or darker than all of it", () => {
    for (const p of pairs)
      for (const behind of [[p.ground], [p.ground, p.accent], [p.ground, p.dark], [p.ground, p.light]])
        for (const lean of [0, lit(p.ink, p.ground)] as const) {
          const c = trailOf(p, behind, p.light, lean);
          if (!c) {
            // (only where the ground and the shape on it are the lightest and the darkest there is, or that shape as light
            // or as dark as the words: then the shape answers)
            expect(Math.abs(luminance(behind[0]) - luminance(behind[1]))).toBeGreaterThan(lean ? 0.25 : 0.55);
            continue;
          }
          const ways = new Set(behind.map((b) => lit(c, b)).filter((d) => d !== 0));
          expect(ways.size).toBeLessThanOrEqual(1);
          for (const b of behind) expect(apart(c, b)).toBeGreaterThanOrEqual(0.08);
        }
    for (const p of pairs) expect(trailOf(p, [p.ground], p.light), p.ground).not.toBeNull();
  });

  it("throws a character out in another ink than its own, wherever the sheet has one that is seen", () => {
    let own = 0;
    for (const p of pairs) {
      const c = trailOf(p, [p.ground], p.ink, 0, true)!;
      expect(c, p.ground).not.toBeNull();
      if (apart(c, p.ink) < 0.12) own++;
    }
    expect(own).toBeLessThan(pairs.length / 8);
    expect(at({}, {}, { letter: true, paper: pairs[0].light }).trailInk).toBe(trailOf(pairs[0], [pairs[0].ground], pairs[0].ink, 0, true));
  });

  it("beside words goes the way of their ink and never the other: a row that comes and a hit pull the wall one way", () => {
    let none = 0;
    for (const p of pairs)
      for (const shape of [null, p.light, p.accent]) {
        const lean = lit(p.ink, p.ground);
        const behind = shape ? [p.ground, shape] : [p.ground];
        const c = trailOf(p, behind, p.light, lean);
        if (!c) none++;
        else for (const b of behind) expect(lit(c, b), `${c} over ${b}`).not.toBe(-lean);
        // …and so does the shape behind the picture, however its own light lies: it grows or it draws in
        const m = at({}, { out: 1 }, { pair: p, alone: false, side: 1, behind, shape });
        const way = shape ? lit(shape, p.ground) : 0;
        if (way && lean) expect(Math.sign(m.disc - 1), `${shape} on ${p.ground}`).toBe(way === lean ? 1 : -1);
      }
    expect(none / (3 * pairs.length)).toBeLessThan(0.05);
  });

  it("every other pose has the picture nearer; a hit only presses it", () => {
    const zooms = [1, 2, 3, 4].map((n) => at({}, { n, swing: 1 }).zoom);
    expect(zooms[0]).toBeCloseTo(1 + REACH.near.alone, 6);
    expect(zooms).toEqual([zooms[0], 1, zooms[0], 1]);
    expect(at({ press: 1 }).zoom).toBeCloseTo(1 + REACH.press / 18, 6);
    // (what it had fallen on when it was struck is all that counts until the next one)
    for (const out of [0, 0.4, 1]) expect(at({}, { n: 1, swing: 1, out }).zoom).toBe(zooms[0]);
  });

  it("its plates lie another way out of register in every pose, and a high hit knocks them a little further", () => {
    const [one, two] = [1, 2].map((n) => at({}, { n, swing: 1 }).slip);
    expect(one[0]).toBeCloseTo(REACH.slip.pose, 6);
    expect(two[0]).toBeCloseTo(-REACH.slip.pose, 6);
    expect(one[1]).toBeLessThan(0);
    expect(two[1]).toBeCloseTo(one[1], 6);
    // (only as far as its light edge changes no field by a tenth)
    for (const pair of pairs) {
      const [right] = at({ knock: 1 }, {}, { pair, paper: pair.light }).slip;
      expect(right).toBeGreaterThan(0.004);
      expect(at({ knock: -1 }, {}, { pair, paper: pair.light }).slip[0]).toBeCloseTo(-right, 9);
      expect((right * 1080 * Math.abs(luminance(pair.light) - luminance(pair.ground))) / 60).toBeLessThan(0.1);
    }
  });

  it("moves less beside words that are being read, never into them, and least for one large character", () => {
    const struck = { n: 1, swing: 1 };
    const alone = at({}, struck);
    const beside = at({}, struck, { alone: false });
    const letter = at({}, struck, { letter: true });
    expect(beside.zoom).toBeLessThan(alone.zoom);
    expect(letter.zoom).toBeLessThan(beside.zoom);
    expect(at({ press: 1, lift: 1 }, { ...struck, loud: 1 }, { alone: false }).zoom).toBeLessThanOrEqual(REACH.most);
  });

  it("strikes another pose with every accent: turned to the other side, cut anew, printed anew", () => {
    const poses = [1, 2, 3, 4, 5, 6].map((n) => at({}, { n, swing: 1 }));
    poses.forEach((m, i) => {
      expect(Math.abs(m.pose[0])).toBeGreaterThanOrEqual(REACH.yaw[0]);
      expect(Math.abs(m.pose[0])).toBeLessThanOrEqual(REACH.yaw[1]);
      expect(Math.abs(m.pose[2])).toBeLessThanOrEqual(REACH.roll);
      expect(Math.abs(m.tilt)).toBeLessThanOrEqual(REACH.tilt[1]);
      expect(m.cut[0]).toBeGreaterThan(1.03);
      expect(Math.max(Math.abs(m.cut[1]), Math.abs(m.cut[2]))).toBeLessThanOrEqual(1);
      if (!i) return;
      const last = poses[i - 1];
      for (const [a, b] of [[m.pose[0], last.pose[0]], [m.tilt, last.tilt]]) expect(Math.sign(a)).toBe(-Math.sign(b));
      // (near and wide in turn, so that each is seen to be another)
      expect(Math.abs(m.cut[0] - last.cut[0])).toBeGreaterThan(0.06);
      expect(m.print).not.toBe(last.print);
    });
    // (the same moment always looks the same, the next sheet's differently)
    expect(at({}, { n: 3, swing: 1 }).pose).toEqual(poses[2].pose);
    expect(at({}, { n: 3, swing: 1 }, { seed: 8 }).pose).not.toEqual(poses[2].pose);
  });

  it("a lighter hit goes less far", () => {
    const [light, hard] = [0.25, 1].map((swing) => at({}, { n: 1, swing }));
    for (const f of [(m: typeof hard) => m.pose[0], (m: typeof hard) => m.tilt, (m: typeof hard) => m.cut[0] - 1]) expect(Math.abs(f(light))).toBeCloseTo(0.25 * Math.abs(f(hard)), 6);
  });

  it("grows as the designer asks, and never past the whole of it", () => {
    const some = [0.05, 0.3, 0.6, 0.75, 1].map((reactivity) => at({}, { n: 1, swing: 1, out: 1 }, { reactivity }));
    some.slice(1).forEach((m, i) => {
      expect(m.zoom).toBeGreaterThanOrEqual(some[i].zoom);
      expect(m.out).toBeGreaterThanOrEqual(some[i].out);
    });
    expect(some[0].zoom).toBeGreaterThan(1.035);
    expect(some[0].out).toBeGreaterThan(2);
    expect(amountOf(1)).toBe(1);
    expect(amountOf(NaN)).toBe(amountOf(0.4));
    expect(amountOf(undefined)).toBe(amountOf(0.4));
    expect(at({ press: 5, knock: -9 }, { out: 7 })).toEqual(at({ press: 1, knock: -1 }, { out: 1 }));
  });

  it("the operator has the last word (跟著節奏動): less than half of it, or none", () => {
    const [full, soft, off] = [undefined, "soft", "off"].map((level) => at({}, { n: 1, swing: 1, out: 1 }, { level: level as MovesInput["level"] }));
    expect(soft.zoom - 1).toBeLessThan(0.5 * (full.zoom - 1));
    expect(soft.zoom).toBeGreaterThan(1.01);
    expect(soft.out).toBeLessThan(0.5 * full.out);
    expect(soft.out).toBeGreaterThan(1);
    expect(off).toEqual(AT_REST);
    for (const r of [0, 0.4, 1]) {
      expect(amountOf(r, "soft")).toBeLessThanOrEqual(0.5 * amountOf(r));
      expect(amountOf(r, "off")).toBe(0);
    }
  });

  it("is larger where the song is, smaller where it is quiet", () => {
    const [quiet, middle, loud] = [0, 0.5, 1].map((loud) => at({}, { loud }));
    expect(quiet.zoom).toBeLessThan(middle.zoom);
    expect(loud.zoom).toBeGreaterThan(middle.zoom);
    expect(loud.disc).toBeGreaterThan(quiet.disc);
    // (as it was when the pose was struck: it does not swell and shrink with the song between two of them)
    expect(at({ loud: 1 })).toEqual(at({ loud: 0 }));
  });

  it("prints heavier dots where the song is loud, a little more with a low hit, and never so much that a field of them changes", () => {
    const [quiet, middle, loud] = [0, 0.5, 1].map((loud) => at({}, { loud }).dots);
    expect([Math.sign(quiet), middle, Math.sign(loud)]).toEqual([-1, 0, 1]);
    expect(at({ press: 1 }).dots).toBeCloseTo(REACH.dots.hit, 6);
    // the share of a field its dots cover (stage/poster/shader.ts dotsAt), at the lightest and the heaviest
    const share = (dots: number) => {
      let n = 0;
      for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) if (0.5 + 0.25 * (Math.cos((i / 100) * Math.PI) + Math.cos((j / 100) * Math.PI)) > 0.6 - dots) n++;
      return n / 40000;
    };
    const swing = share(at({ press: 1 }, { loud: 1 }).dots) - share(at({}, { loud: 0 }).dots);
    expect(swing).toBeGreaterThan(0.06);
    for (const p of pairs) expect(swing * Math.abs(luminance(p.light) - luminance(p.dark)), p.ground).toBeLessThan(0.1);
    expect(at({ press: 1 }, { loud: 1 }, { style: "matrix" }).dots).toBe(0);
  });

  it("does it by the lamp on a board of lamps: nothing between two of them", () => {
    const m = at({ press: 1, knock: 0.9 }, { n: 2, swing: 1, out: 1 }, { style: "matrix" });
    expect(m.zoom).toBe(1);
    expect(m.slip).toEqual([0, 0]);
    expect(m.hop.every(Number.isInteger)).toBe(true);
    expect(m.hop).not.toEqual(at({ press: 1, knock: 0.9 }, { n: 3, swing: 1 }, { style: "matrix" }).hop);
    expect(at({ press: 0.1 }, {}, { style: "matrix" }).hop).toEqual([0, 0]);
    // (what it throws out is lit in its own light)
    expect(m.trailInk).toBe(pairs[0].light);
    for (const style of POSTER_STYLES) if (style !== "matrix") expect(at({}, { n: 1, swing: 1 }, { style }).zoom, style).toBeGreaterThan(1);
  });
});

describe("what the LED flash rules see of it (stage/safety.ts)", () => {
  /** A picture on a wall, as a plain box: its ink is `up` lighter or darker than the wall, its prints `trail` of it. */
  const wall = (aspect: number, m: (t: number) => Moves, { up = 0.85, trail = 0.5 } = {}) => (t: number) => {
    const now = m(t);
    const tall = aspect < 0.8;
    const [w, h] = tall ? [0.34 * aspect, 0.2] : [Math.min(0.3, 0.3 * aspect), 0.36];
    const box = (x: number, y: number, grow = 1): Flat[] => [{ x, y, w: w * grow, h: h * grow, turn: (now.pose[2] * Math.PI) / 180 }];
    const light = new Float32Array(covered(box(0, 0), aspect).length).fill(0.08);
    // the furthest first, and the picture on them
    const lay = (shapes: Flat[], to: number) => covered(shapes, aspect).forEach((k, i) => (light[i] += (to - light[i]) * k));
    for (let j = Math.ceil(now.out - 0.35); j > 0; j--) {
      const o = Math.min(j, now.out);
      lay(box(o * now.trail[0], o * now.trail[1]), 0.08 + trail);
    }
    lay(box(now.slip[0], now.slip[1], now.zoom), 0.08 + up);
    return light;
  };
  const poses = (hits: ReturnType<typeof drum>, every: number): Posed[] =>
    hits.filter((_, i) => i % every === 0).map((a, i, all) => ({ t: a.t, weight: a.weight, low: 1, high: 0, side: 1, loud: 1, attack: 0, swing: 1, next: all[i + 1]?.t ?? Infinity }));

  it("counts a bar of it as three changes at most, at any tempo, however hard and quick the hits: the pose, and what is thrown out", () => {
    const kinds = [{ alone: true }, { alone: false, side: 1 }, { alone: true, letter: true }];
    [16 / 9, 9 / 16, 32 / 9, 1, 4 / 3].forEach((aspect, i) =>
      ([[96, 2, 2], [120, 4, 1], [136, 4, 2], [177, 4, 1]] as const).forEach(([bpm, beats, per], j) => {
        const hits = drum({ bpm, per, seconds: 10 });
        const all = poses(hits, beats * per);
        const kind = kinds[(i + j) % 3];
        const now = (t: number): Moves => {
          const last = hits.findLast((a) => a.t <= t);
          const ring = last ? Math.max(0, 1 - (t - last.t) / 0.22) ** 2 : 0;
          const g: Groove = { ...STILL, accents: hits, poses: all, press: last ? ring * last.low : 0, knock: last ? ring * last.high * last.side : 0, loud: 1 };
          return movesOf({ groove: g, stand: standing(g, t), reactivity: 1, style: "print", pair: pairs[0], aspect, seed: 3, ...kind });
        };
        for (const inks of [{}, { up: 0.5, trail: 0.8 }]) expect(mostChanges(aspect, 1.9, 5.4, wall(aspect, now, inks)), `${aspect.toFixed(2)} ${bpm}/${per} ${JSON.stringify(kind)}`).toBeLessThanOrEqual(3);
      }),
    );
  }, 20000);
});
