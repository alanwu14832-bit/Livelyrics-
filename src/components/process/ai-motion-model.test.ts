// AI 背景圖's motion clips (round 33): what a card shows for its still, the copy, and reading the routes' answers.

import { describe, expect, it } from "vitest";
import type { AiMotionStatus } from "@/lib/ai-background";
import type { Asset } from "@/lib/types";
import { BackgroundRequestError } from "./ai-backgrounds-model";
import { motionCardState, motionConsent, motionCountsLine, motionLoopWord, motionVerifiedLine, readMotionResponse, waitedLine } from "./ai-motion-model";

const still: Asset = { id: "aaaaaaaaaa01", kind: "image", name: "AI 背景圖 1", mimeType: "image/png", file: "aaaaaaaaaa01.png", width: 1376, height: 768, bytes: 10, createdAt: "2026-12-01T00:00:00.000Z", origin: "ai-background" };
const clip: Asset = { id: "aaaaaaaaaa02", kind: "video", name: "AI 背景圖 1（動態）", mimeType: "video/mp4", file: "aaaaaaaaaa02.mp4", width: 1280, height: 720, bytes: 10, duration: 8, createdAt: "2026-12-01T00:00:00.000Z", origin: "ai-background", motionOf: still.id };
const status = (over: Partial<AiMotionStatus> = {}): AiMotionStatus => ({ enabled: true, provider: "gemini", supported: true, seconds: 8, resolution: "720p", calls: 1, maxCalls: 4, ...over });

describe("what a still's motion row shows", () => {
  it("offers the button only where a clip can be made, and says why it cannot be pressed", () => {
    expect(motionCardState(null, [still], still.id)).toEqual({ kind: "none" });
    expect(motionCardState(status({ supported: false, blocked: "方形畫面目前不能製作動態背景。" }), [still], still.id)).toEqual({ kind: "none" });
    expect(motionCardState(status(), [still], still.id)).toEqual({ kind: "offer" });
    expect(motionCardState(status({ blocked: "達到上限" }), [still], still.id)).toEqual({ kind: "offer", blocked: "達到上限" });
  });

  it("shows the wait on the still being made, and the offer (blocked) on the others", () => {
    const pending = status({ pending: { still: still.id, startedAt: "2026-12-14T00:00:00.000Z" }, blocked: "這首歌正在製作一段動態背景，請等它完成。" });
    expect(motionCardState(pending, [still], still.id)).toEqual({ kind: "pending", startedAt: "2026-12-14T00:00:00.000Z" });
    expect(motionCardState(pending, [still], "aaaaaaaaaa09")).toMatchObject({ kind: "offer", blocked: expect.stringContaining("正在製作") });
  });

  it("a stored clip can always be switched and deleted, also when the feature is off", () => {
    expect(motionCardState(status(), [still, clip], still.id)).toEqual({ kind: "clip", clip, on: true });
    expect(motionCardState(status({ enabled: false, supported: false }), [still, { ...clip, stageOff: true }], still.id)).toMatchObject({ kind: "clip", on: false });
    expect(motionCardState(null, [still, clip], still.id)).toMatchObject({ kind: "clip" });
    // while a new clip is being made for it, the card shows the wait
    expect(motionCardState(status({ pending: { still: still.id, startedAt: "2026-12-14T00:00:00.000Z" } }), [still, clip], still.id).kind).toBe("pending");
  });
});

describe("motion copy", () => {
  it("says what is bought, what it costs next to a still, what counts and what is sent", () => {
    const text = motionConsent(status());
    for (const part of ["Google Gemini", "8 秒", "720p", "十幾張背景圖", "帳單為準", "逾時或影片不能用也算一次", "1／4", "不含歌詞、歌名與團名"]) expect(text).toContain(part);
    expect(motionConsent(status({ resolution: "360p" }))).toContain("五、六張背景圖");
    // round 37: the still is both ends of the clip, and what happens when the model takes one frame only
    expect(text).toContain("第一格和最後一格");
    expect(text).toContain("循環點會淡回原圖");
    expect(motionLoopWord({ motionLoop: true })).toBe("無縫循環");
    expect(motionLoopWord({})).toBe("循環點淡回原圖");
    expect(motionCountsLine(status({ calls: 3 }))).toBe("動態背景：這首歌已用 3／4 次");
  });

  it("counts the wait in minutes and seconds", () => {
    const start = "2026-12-14T00:00:00.000Z";
    const at = Date.parse(start);
    expect(waitedLine(start, at + 9_400)).toBe("已等 9 秒");
    expect(waitedLine(start, at + 80_000)).toBe("已等 1 分 20 秒");
    expect(waitedLine(start, at - 5_000)).toBe("已等 0 秒");
    expect(waitedLine("not a date", at)).toBe("已等 0 秒");
  });

  it("tells what a dropped start turned out to have done", () => {
    expect(motionVerifiedLine(1, status({ calls: 2, pending: { still: still.id, startedAt: "" } }), false)).toContain("正在製作");
    expect(motionVerifiedLine(1, status({ calls: 2 }), true)).toContain("已經做好");
    expect(motionVerifiedLine(1, status({ calls: 2 }), false)).toContain("已計入");
    expect(motionVerifiedLine(1, status({ calls: 1 }), false)).toContain("不計入");
  });
});

describe("reading the motion routes' answers", () => {
  const answer = { ...status(), assets: [] };

  it("takes the route's JSON, and the route's own error message", async () => {
    expect(await readMotionResponse(Response.json(answer))).toMatchObject({ supported: true, calls: 1 });
    const refused = await readMotionResponse(Response.json({ error: "這首歌正在製作一段動態背景，請等它完成。" }, { status: 409 })).catch((e) => e);
    expect(refused).toBeInstanceOf(BackgroundRequestError);
    expect(refused).toMatchObject({ status: 409, uncertain: false, message: expect.stringContaining("正在製作") });
  });

  it("treats a platform page or a cut answer as unknown, never as a parser's message", async () => {
    for (const response of [new Response("<html>504</html>", { status: 504 }), new Response("", { status: 200 }), Response.json({ ok: true }), Response.json({ nope: 1 }, { status: 500 })]) {
      const err = await readMotionResponse(response).catch((e) => e);
      expect(err).toBeInstanceOf(BackgroundRequestError);
      expect(err.uncertain).toBe(true);
      expect(err.message).toMatch(/伺服器/);
    }
  });
});
