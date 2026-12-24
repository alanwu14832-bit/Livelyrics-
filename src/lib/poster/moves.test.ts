import { describe, expect, it } from "vitest";
import { amountOf, STILL, type Groove } from "../stage/groove";
import { INK_SETS, INK_STATES, apart, luminance, type Pair } from "./inks";
import { AT_REST, lit, movesOf, REACH, trailOf, type Moves, type MovesInput } from "./moves";
import { POSTER_STYLES } from "./spec";

const pairs: Pair[] = Object.values(INK_SETS).flatMap((set) => INK_STATES.map((state) => set[state]));
const at = (groove: Partial<Groove>, rest: Partial<MovesInput> = {}) => movesOf({ groove: { ...STILL, ...groove }, reactivity: 1, style: "print", pair: pairs[0], alone: true, seed: 7, ...rest });

describe("律動 on a sheet", () => {
  it("rests without a sound, and when the section asks for none", () => {
    expect(movesOf({ groove: null, style: "print", pair: pairs[0], alone: true, seed: 1 })).toBe(AT_REST);
    expect(at({ press: 1, knock: 1, pose: 4, swing: 1, stamp: 1, shove: 1, loud: 1, lift: 1, drive: 9 }, { reactivity: 0 })).toBe(AT_REST);
    // (halfway between the song's quiet and its loud nothing is larger or smaller than it is drawn)
    const still = (m: Moves) => JSON.parse(JSON.stringify({ ...m, trailInk: null, march: null }, (_, v) => (v === 0 ? 0 : v)));
    expect(still(at({ loud: 0.5 }))).toEqual(still(AT_REST));
  });

  it("throws prints out from behind the picture with every hit, whatever kind of hit it is", () => {
    const far = (m: Moves) => Math.hypot(...m.trail);
    const [none, half, full] = [0, 0.5, 1].map((thrown) => at({ thrown }));
    expect(far(none)).toBe(0);
    expect(far(half)).toBeCloseTo(REACH.trail.alone / 2, 6);
    expect(far(full)).toBeCloseTo(REACH.trail.alone, 6);
    expect(full.trailInk).not.toBeNull();
    // less far beside words that are being read, and further behind one character, whose strokes are wide
    expect(far(at({ thrown: 1 }, { alone: false, side: 1 }))).toBeLessThan(0.7 * far(full));
    expect(far(at({ thrown: 1 }, { letter: true }))).toBeGreaterThan(far(full));
    // the shape behind it and the stripes of a wave go with it; the picture itself stays where it is
    const shaped = at({ thrown: 1, loud: 0.5 }, { shape: pairs[0].accent });
    expect(Math.abs(shaped.disc - 1)).toBeCloseTo(REACH.disc, 6);
    expect(shaped.broad).toBeGreaterThan(0);
    expect(shaped.zoom).toBe(1);
  });

  it("…another way with every pose, and beside words along their edge and away from them", () => {
    const ways = [1, 2, 3, 4, 5, 6, 7, 8].map((pose) => at({ thrown: 1, pose }).trail);
    ways.forEach((w, i) => i && expect(w).not.toEqual(ways[i - 1]));
    expect(new Set(ways.map(String)).size).toBe(4);
    for (const side of [-1, 1])
      for (const pose of [0, 1, 2, 3]) {
        const [x, y] = at({ thrown: 1, pose }, { alone: false, side }).trail;
        expect(Math.sign(x)).toBe(-side);
        expect(Math.abs(y)).toBeGreaterThan(2 * Math.abs(x));
      }
    // (on a tall wall the words are over or under it)
    const [x, y] = at({ thrown: 1 }, { alone: false, side: -1, tall: true }).trail;
    expect(Math.abs(x)).toBeGreaterThan(2 * Math.abs(y));
    // three figures stand side by side: each in its own strip
    expect(at({ thrown: 1 }, { copies: 3 }).trail[0]).toBe(0);
  });

  it("throws out an ink that is seen on all it covers, and lighter than all of it or darker than all of it", () => {
    for (const p of pairs)
      for (const behind of [[p.ground], [p.ground, p.accent], [p.ground, p.dark], [p.ground, p.light]])
        for (const lean of [-1, 0, 1] as const) {
          const c = trailOf(p, behind, p.light, lean);
          if (!c) {
            // (only where the ground and the shape on it are the lightest and the darkest there is: then that shape answers)
            expect(Math.abs(luminance(behind[0]) - luminance(behind[1]))).toBeGreaterThan(0.55);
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
    expect(at({ thrown: 1 }, { letter: true, paper: pairs[0].light }).trailInk).toBe(trailOf(pairs[0], [pairs[0].ground], pairs[0].ink, 0, true));
  });

  it("prefers the side of the ground the words are on, so that a row that comes and a hit go one way", () => {
    let own = 0;
    let all = 0;
    for (const p of pairs) {
      const lean = lit(p.ink, p.ground);
      const c = trailOf(p, [p.ground], p.light, lean);
      if (!lean || !c || !lit(c, p.ground)) continue;
      all++;
      if (lit(c, p.ground) === lean) own++;
    }
    expect(own / all).toBeGreaterThan(0.8);
  });

  it("the hit that struck the pose brings the picture nearer; every other one only presses", () => {
    const struck = at({ stamp: 1, loud: 0.5 });
    const beat = at({ press: 1, loud: 0.5 });
    expect(struck.zoom).toBeCloseTo(1 + REACH.picture.alone, 6);
    expect(beat.zoom).toBeCloseTo(1 + REACH.press, 6);
  });

  it("leaves the picture's paper beside its ink after a high one, to the side it came from", () => {
    const right = at({ shove: 1, loud: 0.5 });
    const left = at({ shove: -1, loud: 0.5 });
    expect(right.slip[0]).toBeCloseTo(REACH.slip, 5);
    expect(left.slip[0]).toBeCloseTo(-REACH.slip, 5);
    expect(right.slip[1]).toBeLessThan(0);
    expect(left.slip[1]).toBeCloseTo(right.slip[1], 5);
    expect(right.zoom).toBe(1);
    // (one that struck no pose: only as far as its light edge changes no field by a tenth)
    for (const pair of pairs) {
      const [x] = at({ knock: 1 }, { pair, paper: pair.light }).slip;
      expect(x).toBeGreaterThan(0.004);
      expect((x * 1080 * Math.abs(luminance(pair.light) - luminance(pair.ground))) / 60).toBeLessThan(0.12);
    }
  });

  it("moves less beside words that are being read, never into them, and least for one large character", () => {
    const alone = at({ stamp: 1 });
    const beside = at({ stamp: 1 }, { alone: false });
    const letter = at({ stamp: 1, loud: 0.5 }, { letter: true });
    expect(beside.zoom).toBeLessThan(alone.zoom);
    expect(letter.zoom).toBeLessThan(1 + REACH.picture.beside);
    expect(at({ stamp: 1, loud: 1, lift: 1 }, { alone: false }).zoom).toBeLessThanOrEqual(REACH.near);
  });

  it("strikes another pose with every accent: turned to the other side, cut anew, printed anew", () => {
    const poses = [1, 2, 3, 4, 5, 6].map((pose) => at({ pose, swing: 1, since: 0.5 }));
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
    expect(at({ pose: 3, swing: 1, since: 0.5 }).pose).toEqual(poses[2].pose);
    expect(at({ pose: 3, swing: 1, since: 0.5 }, { seed: 8 }).pose).not.toEqual(poses[2].pose);
  });

  it("the first print of a pose goes a little too far, and only that one", () => {
    const [first, second, later] = [0, 1 / 12, 0.4].map((since) => at({ pose: 1, swing: 1, since }));
    expect(first.pose[0]).toBeCloseTo(second.pose[0] * REACH.fresh, 6);
    expect(first.tilt).toBeCloseTo(second.tilt * REACH.fresh, 6);
    expect(later.pose).toEqual(second.pose);
  });

  it("a lighter hit goes less far", () => {
    const [light, hard] = [0.25, 1].map((swing) => at({ pose: 1, swing, since: 1 }));
    for (const f of [(m: typeof hard) => m.pose[0], (m: typeof hard) => m.tilt, (m: typeof hard) => m.cut[0] - 1]) expect(Math.abs(f(light))).toBeCloseTo(0.25 * Math.abs(f(hard)), 6);
  });

  it("grows as the designer asks, and never past the whole of it", () => {
    const zooms = [0.05, 0.3, 0.6, 0.75, 1].map((reactivity) => at({ stamp: 1, loud: 0.5 }, { reactivity }).zoom);
    zooms.forEach((z, i) => i && expect(z).toBeGreaterThanOrEqual(zooms[i - 1]));
    expect(zooms[0]).toBeGreaterThan(1.035);
    expect(amountOf(1)).toBe(1);
    expect(amountOf(NaN)).toBe(amountOf(0.4));
    expect(amountOf(undefined)).toBe(amountOf(0.4));
    expect(at({ stamp: 5, shove: -9 }).zoom).toBeCloseTo(at({ stamp: 1 }).zoom, 5);
  });

  it("is larger where the song is, smaller where it is quiet", () => {
    const [quiet, middle, loud] = [0, 0.5, 1].map((l) => at({ loud: l }));
    expect(quiet.zoom).toBeLessThan(middle.zoom);
    expect(loud.zoom).toBeGreaterThan(middle.zoom);
    expect(loud.disc).toBeGreaterThan(quiet.disc);
  });

  it("prints heavier dots where the song is loud, a little more with a low hit, and never so much that a field of them changes", () => {
    const [quiet, middle, loud] = [0, 0.5, 1].map((l) => at({ loud: l }).dots);
    expect([Math.sign(quiet), middle, Math.sign(loud)]).toEqual([-1, 0, 1]);
    expect(at({ loud: 0.5, press: 1 }).dots).toBeCloseTo(REACH.dots.hit, 6);
    // the share of a field its dots cover (stage/poster/shader.ts dotsAt), at the lightest and the heaviest
    const covered = (dots: number) => {
      let n = 0;
      for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) if (0.5 + 0.25 * (Math.cos((i / 100) * Math.PI) + Math.cos((j / 100) * Math.PI)) > 0.6 - dots) n++;
      return n / 40000;
    };
    const swing = covered(at({ loud: 1, press: 1 }).dots) - covered(at({ loud: 0 }).dots);
    expect(swing).toBeGreaterThan(0.06);
    for (const p of pairs) expect(swing * Math.abs(luminance(p.light) - luminance(p.dark)), p.ground).toBeLessThan(0.1);
    expect(at({ loud: 1, press: 1 }, { style: "matrix" }).dots).toBe(0);
  });

  it("does it by the lamp on a board of lamps: nothing between two of them", () => {
    const m = at({ press: 1, knock: 0.9, stamp: 1, pose: 2, swing: 1 }, { style: "matrix" });
    expect(m.zoom).toBe(1);
    expect(m.hop.every(Number.isInteger)).toBe(true);
    expect(m.hop).not.toEqual(at({ press: 1, knock: 0.9, stamp: 1, pose: 3, swing: 1 }, { style: "matrix" }).hop);
    expect(at({ press: 0.1 }, { style: "matrix" }).hop).toEqual([0, 0]);
    // (what it throws out is lit in its own light)
    expect(at({ thrown: 1 }, { style: "matrix" }).trailInk).toBe(pairs[0].light);
    for (const style of POSTER_STYLES) if (style !== "matrix") expect(at({ stamp: 1 }, { style }).zoom, style).toBeGreaterThan(1);
  });

  it("comes nearer beat by beat before a louder section", () => {
    const lifts = [0, 0.25, 0.5, 0.75, 1].map((lift) => at({ lift }));
    lifts.forEach((m, i) => {
      if (!i) return;
      expect(m.zoom).toBeGreaterThan(lifts[i - 1].zoom);
    });
  });
});
