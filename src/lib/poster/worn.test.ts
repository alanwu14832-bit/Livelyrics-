// What the library list knows of a song's wall.

import { describe, expect, it } from "vitest";
import { modelOnWall } from "./worn";

describe("the library model on a song's wall", () => {
  const model = { form: "model", texture: "peony" };
  it("is the one in its own picture, or the one its poster prints", () => {
    expect(modelOnWall({})).toBeNull();
    expect(modelOnWall({ look: { form: "rain", texture: "peony" } })).toBeNull();
    expect(modelOnWall({ look: model })).toBe("peony");
    expect(modelOnWall({ look: { ...model, poster: "print", printed: "umbrella", picks: "umbrella//1" } })).toBe("umbrella");
    expect(modelOnWall({ look: { ...model, poster: "print", picks: "own//1" } })).toBe("peony");
    expect(modelOnWall({ look: { ...model, poster: "print", picks: "none//1" } })).toBeNull();
    // (an entry from before `picks`: better one picture made again than an old one left)
    expect(modelOnWall({ look: { ...model, poster: "print" } })).toBe("peony");
  });
});
