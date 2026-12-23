import { describe, expect, it } from "vitest";
import { stepRun, type SectionRun } from "./run";

const play = (run: SectionRun, section: number, from: number, to: number) => {
  for (let t = from; t < to; t += 1 / 60) stepRun(run, section, t, true);
  return run.crossed;
};

describe("a section's strips", () => {
  it("are drawn when the song plays into it, and not after a jump, on a loop's next pass or while it stands still", () => {
    const run: SectionRun = { section: null, t: 0, crossed: false };
    expect(play(run, 1, 22, 24)).toBe(false);
    expect(play(run, 2, 24, 40)).toBe(true);
    // 循環段落: back to the start of the same section, as often as it goes round
    for (let pass = 0; pass < 3; pass++) expect(play(run, 2, 24.001, 40)).toBe(false);
    // a seek into another section
    expect(play(run, 4, 50, 51)).toBe(false);
    // played into the next one, then paused there
    expect(play(run, 5, 51, 51.1)).toBe(true);
    stepRun(run, 5, 51.1, false);
    expect(run.crossed).toBe(false);
  });

  it("a clock that settles by a few hundredths is no jump", () => {
    const run: SectionRun = { section: 1, t: 23.99, crossed: false };
    for (const t of [24.02, 24.0, 24.03, 24.05]) stepRun(run, 2, t, true);
    expect(run.crossed).toBe(true);
  });
});
