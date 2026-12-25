import { describe, expect, it } from "vitest";
import { TapClock } from "./tap";

describe("TapClock", () => {
  it("derives the tempo from all the taps", () => {
    const c = new TapClock();
    expect(c.tap(10)).toBeNull();
    expect(c.tap(10.5)).toBe(120);
    c.tap(11.0);
    c.tap(11.52); // a slightly late tap does not move it much
    c.tap(12.0);
    expect(c.bpm).toBeCloseTo(120, -0.5);
    expect(c.count).toBe(5);
  });

  it("keeps a tempo that is known while two or three taps say nearly the same, and takes theirs when it is another", () => {
    const c = new TapClock();
    c.setBpm(128, 0);
    c.tap(10);
    c.tap(10.49);
    c.tap(10.94);
    expect(c.bpm).toBe(128);
    expect(Math.abs((c.phase(10.94)! + 0.5) % 1 - 0.5)).toBeLessThan(0.03);
    c.tap(11.41);
    expect(c.bpm).not.toBe(128); // four of them know it better
    const other = new TapClock();
    other.setBpm(128, 0);
    other.tap(10);
    other.tap(10.7);
    expect(other.bpm).toBeCloseTo(60 / 0.7, 1);
  });

  it("anchors the phase to the last tap", () => {
    const c = new TapClock();
    c.tap(0);
    c.tap(0.5);
    expect(c.phase(0.5)).toBeCloseTo(0);
    expect(c.phase(0.75)).toBeCloseTo(0.5);
    expect(c.phase(1.0)).toBeCloseTo(0);
  });

  it("starts over after a long pause and ignores bounces", () => {
    const c = new TapClock();
    c.tap(0);
    c.tap(0.5);
    c.tap(0.55); // bounce
    expect(c.count).toBe(2);
    c.tap(5); // > resetAfter: new run
    expect(c.count).toBe(1);
    expect(c.bpm).toBe(120); // keeps the previous tempo until a new one is tapped
  });

  it("counts the bar from the first tap of a run, also over a beat that was left out", () => {
    const c = new TapClock();
    expect(c.beat(0)).toBeNull();
    c.tap(0);
    expect(c.beat(0.1)).toBeNull(); // no tempo yet
    c.tap(0.5);
    expect(c.beat(0.5)).toBe(1);
    expect([0.99, 1.01, 1.51, 2.01, 2.51].map((t) => c.beat(t))).toEqual([1, 2, 3, 0, 1]);
    c.tap(1);
    c.tap(2); // the fourth beat was not tapped
    expect(c.beat(2.1)).toBe(0);
    c.tap(2.1); // bounce: neither the phase nor the count moves
    expect(c.phase(2.1)).toBeCloseTo(0.2);
    expect(c.beat(2.1)).toBe(0);
    // one tap after a while says where the "one" is, at the tempo there was
    c.tap(9.25);
    expect(c.bpm).toBe(120);
    expect(c.beat(9.3)).toBe(0);
    expect(c.beat(9.8)).toBe(1);
    c.reset();
    expect(c.beat(10)).toBeNull();
  });

  it("counts on for as long as nobody taps", () => {
    const c = new TapClock();
    for (let i = 0; i < 12; i++) c.tap(i * 0.5);
    expect(c.count).toBe(12);
    expect(c.beat(5.5)).toBe(3);
    expect(c.beat(5.5 + 0.5 * 401)).toBe(0);
  });

  it("hands what it has counted to somebody else who keeps the beat", () => {
    const c = new TapClock();
    expect(c.counted).toBeNull();
    c.tap(10);
    expect(c.counted).toEqual({ period: null, anchor: 10, place: 0 });
    c.tap(10.5);
    c.tap(11);
    expect(c.counted).toMatchObject({ place: 2 });
    expect(c.counted!.period).toBeCloseTo(0.5, 9);
    expect(c.counted!.anchor).toBeCloseTo(11, 9);
    c.reset();
    expect(c.counted).toBeNull();
    c.setBpm(90, 0);
    expect(c.counted).toBeNull(); // a tempo alone is no count
  });

  it("can be seeded with a bpm", () => {
    const c = new TapClock();
    expect(c.phase(1)).toBeNull();
    c.setBpm(90, 0);
    expect(c.bpm).toBe(90);
    expect(c.phase(60 / 90 / 2)).toBeCloseTo(0.5);
    expect(c.beat(3)).toBeNull(); // a tempo alone says nothing about the bar
    c.reset();
    expect(c.bpm).toBeNull();
  });
});
