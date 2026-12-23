import { describe, expect, it } from "vitest";
import { pickWallThumb } from "./wall-thumb";

const YELLOW = ["#111111", "#ffd21a", "#efe9dc"];
const BLUE = ["#05070f", "#1f36ff"];
const old = "data:image/jpeg;base64,AAAA";
const fresh = "data:image/jpeg;base64,BBBB";

describe("the picture beside a song's title", () => {
  it("is the wall the server had, until a newer still is saved", () => {
    expect(pickWallThumb(undefined, { palette: YELLOW, thumb: old }, YELLOW)).toBe(old);
    expect(pickWallThumb({ palette: YELLOW, thumb: fresh }, { palette: YELLOW, thumb: old }, YELLOW)).toBe(fresh);
    expect(pickWallThumb({ palette: YELLOW, thumb: fresh }, null, YELLOW)).toBe(fresh);
  });

  it("is never a still in another look's colours", () => {
    expect(pickWallThumb(undefined, { palette: YELLOW, thumb: old }, BLUE)).toBeUndefined();
    expect(pickWallThumb({ palette: BLUE, thumb: fresh }, { palette: YELLOW, thumb: old }, YELLOW)).toBe(old);
    expect(pickWallThumb({ palette: BLUE, thumb: fresh }, { palette: YELLOW, thumb: old }, [...BLUE, "#ffffff"])).toBeUndefined();
  });

  it("compares the colours as the artwork uses them: valid ones, four at most, in any case", () => {
    const wide = ["#111111", "#FFD21A", "#efe9dc", "#1a1a1a", "#ffffff"];
    expect(pickWallThumb(undefined, { palette: wide.slice(0, 4), thumb: old }, ["nope", ...wide].map((c) => c.toLowerCase()))).toBe(old);
  });

  it("leaves the artwork to be drawn when nothing was ever rendered", () => {
    expect(pickWallThumb(undefined, null, YELLOW)).toBeUndefined();
    expect(pickWallThumb(undefined, { palette: YELLOW }, YELLOW)).toBeUndefined();
  });
});
