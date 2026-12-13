// 看成品 (round 31): the page's pure helpers — the frame size, the lines it shows, the program's key.

import { describe, expect, it } from "vitest";
import type { Project, SceneProgram } from "./types";
import { REVIEW_FRAME_LONG_EDGE, reviewFrameSize, reviewKey, reviewLine, reviewPhaseLine } from "./visual-review";

describe("the review frame size", () => {
  it("keeps the output's aspect with 1280 px on the long side, even numbers", () => {
    expect(reviewFrameSize({ width: 1920, height: 1080 } as Project["output"])).toEqual({ width: 1280, height: 720 });
    expect(reviewFrameSize({ width: 1080, height: 1920 } as Project["output"])).toEqual({ width: 720, height: 1280 });
    expect(reviewFrameSize({ width: 1080, height: 1080 } as Project["output"])).toEqual({ width: 1280, height: 1280 });
    expect(reviewFrameSize({ width: 3840, height: 1080 } as Project["output"])).toEqual({ width: 1280, height: 360 });
    expect(reviewFrameSize(null)).toEqual({ width: REVIEW_FRAME_LONG_EDGE, height: 720 });
    const odd = reviewFrameSize({ width: 1000, height: 333 } as Project["output"]);
    expect(odd.height % 2).toBe(0);
  });
});

describe("the lines the page shows", () => {
  const review = (verdict: NonNullable<SceneProgram["review"]>["verdict"], notes: string) => ({ verdict, notes, frames: 3, at: "2026-12-13T08:00:00Z" });
  it("says what the look at the frames came to", () => {
    expect(reviewLine(null)).toBeNull();
    expect(reviewLine(review("keep", "成立。"))).toBe("看成品：設計師看過 3 張實際畫面，沒有修改。成立。");
    expect(reviewLine(review("revised", "縮小了主角。"))).toBe("看成品：設計師看過 3 張實際畫面後修正了一次。縮小了主角。");
    expect(reviewLine(review("rejected", "設計師想修改（x），但修正版通過的檢查變少了，保留原本的畫面。"))).toBe("看成品：設計師想修改（x），但修正版通過的檢查變少了，保留原本的畫面。");
    expect(reviewLine(review("failed", "看成品沒有完成：逾時"))).toBe("看成品沒有完成：逾時");
    expect(reviewLine(review("failed", "逾時"))).toBe("看成品沒有完成：逾時");
  });
  it("says what it is doing while it works", () => {
    expect(reviewPhaseLine({ phase: "idle" })).toBeNull();
    expect(reviewPhaseLine({ phase: "rendering", done: 1, total: 3 })).toBe("正在算出 3 張實際畫面給設計師看（1／3）…");
    expect(reviewPhaseLine({ phase: "sending", frames: 3 })).toContain("設計師正在看 3 張實際畫面");
    expect(reviewPhaseLine({ phase: "waiting" })).toBe("設計師正在看這首歌的成品…");
    expect(reviewPhaseLine({ phase: "error", message: "這個畫面已經看過成品了。" })).toBe("看成品沒有完成：這個畫面已經看過成品了。");
  });
});

describe("the program's key on the page", () => {
  const program = { engine: "claude", enabled: true, source: "vec3 scene(vec2 fc) { return uBg; }", createdAt: "a" } as SceneProgram;
  const project = (p: SceneProgram | undefined) => ({ id: "song", plan: { sceneProgram: p } }) as Pick<Project, "id" | "plan">;
  it("changes with the code, the switch and the review; is empty without a program", () => {
    const base = reviewKey(project(program));
    expect(reviewKey(project(undefined))).toBe("");
    expect(reviewKey(project({ ...program }))).toBe(base);
    expect(reviewKey(project({ ...program, source: program.source + " " }))).not.toBe(base);
    expect(reviewKey(project({ ...program, enabled: false }))).not.toBe(base);
    expect(reviewKey(project({ ...program, review: { verdict: "keep", notes: "", frames: 3, at: "t" } }))).not.toBe(base);
  });
});
