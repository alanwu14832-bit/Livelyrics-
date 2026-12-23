import { describe, expect, it, vi } from "vitest";
import type { AiBackgroundResponse } from "@/lib/ai-background";
import {
  BackgroundRequestError,
  consentLine,
  countsLine,
  foldedJobLine,
  generateStills,
  pickable,
  progressLine,
  readBackgroundResponse,
  verifiedLine,
  referenceNote,
  referenceOutcome,
  sentLine,
} from "./ai-backgrounds-model";

function answer(extra: Partial<AiBackgroundResponse> = {}): AiBackgroundResponse {
  return { enabled: true, provider: "gemini", kept: 0, maxKept: 3, calls: 0, maxCalls: 9, running: false, assets: [], ...extra };
}

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function failure(response: Response): Promise<BackgroundRequestError> {
  try {
    await readBackgroundResponse(response);
  } catch (err) {
    expect(err).toBeInstanceOf(BackgroundRequestError);
    return err as BackgroundRequestError;
  }
  throw new Error("expected a failure");
}

describe("AI 背景圖 panel: reading the route", () => {
  it("returns a well-formed answer", async () => {
    await expect(readBackgroundResponse(jsonResponse(answer({ kept: 1, calls: 2 })))).resolves.toMatchObject({ kept: 1, calls: 2 });
  });

  it("passes the server's own Traditional Chinese error through, as a certain failure", async () => {
    const err = await failure(jsonResponse({ error: "生成次數已經更新（可能在另一個分頁按過，或重複送出了），請重新整理後再試。" }, 409));
    expect(err).toMatchObject({ status: 409, uncertain: false });
    expect(err.message).toMatch(/生成次數已經更新/);
    // a JSON provider timeout says itself whether the call counted: still certain
    expect(await failure(jsonResponse({ error: "生圖服務逾時。這次已計入生成次數。" }, 504))).toMatchObject({ status: 504, uncertain: false });
  });

  it("never shows a parser message: platform HTML / text pages and odd bodies are uncertain", async () => {
    const html = await failure(new Response("<!DOCTYPE html><html><body>504 Gateway Timeout</body></html>", { status: 504, headers: { "content-type": "text/html" } }));
    expect(html).toMatchObject({ status: 504, uncertain: true, message: "伺服器等待逾時。" });
    const text = await failure(new Response("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT", { status: 502 }));
    expect(text.message).toBe("伺服器的回應無法讀取（狀態 502）。");
    expect(text.uncertain).toBe(true);
    for (const res of [new Response("", { status: 200 }), jsonResponse({ ok: true }), jsonResponse([1, 2]), jsonResponse({ error: "" }, 500)]) {
      const err = await failure(res);
      expect(err.uncertain).toBe(true);
      expect(err.message).not.toMatch(/JSON|Unexpected|token/i);
    }
  });
});

describe("AI 背景圖 panel: limits and copy", () => {
  it("a press may ask for the free places and the calls left, whichever is fewer", () => {
    expect(pickable({ maxKept: 3, calls: 0, maxCalls: 9 }, 0)).toBe(3);
    expect(pickable({ maxKept: 3, calls: 2, maxCalls: 9 }, 2)).toBe(1);
    expect(pickable({ maxKept: 3, calls: 8, maxCalls: 9 }, 0)).toBe(1);
    expect(pickable({ maxKept: 3, calls: 9, maxCalls: 9 }, 0)).toBe(0);
    expect(pickable({ maxKept: 3, calls: 3, maxCalls: 9 }, 3)).toBe(0);
  });

  it("names the paid service and the counts", () => {
    expect(consentLine("gemini")).toBe("每按一次生成會向 Google Gemini 付費一次；逾時或圖片不能用也算一次。");
    expect(consentLine("openai")).toBe("每按一次生成會向 OpenAI 付費一次；逾時或圖片不能用也算一次。");
    expect(consentLine(undefined)).toBe("每按一次生成會向生圖服務付費一次；逾時或圖片不能用也算一次。");
    expect(countsLine({ maxKept: 3, calls: 4, maxCalls: 9 }, 1)).toBe("目前保留 1／3 張・這首歌已用 4／9 次");
    expect(progressLine(2, 3)).toBe("正在生成第 2／3 張…");
    expect(progressLine(1, 1)).toBe("正在生成背景圖…");
  });

  it("tells what a dropped request did once the server is idle", () => {
    const before = { calls: 2, kept: 1 };
    expect(verifiedLine(before, { calls: 3, kept: 2 })).toMatch(/已經生成/);
    expect(verifiedLine(before, { calls: 3, kept: 1 })).toMatch(/已計入生成次數/);
    expect(verifiedLine(before, { calls: 2, kept: 1 })).toMatch(/不計入生成次數/);
  });
});

describe("AI 背景圖 panel: one still per request", () => {
  it("posts each still with the calls of the answer before it and reports each one at once", async () => {
    let calls = 4;
    const post = vi.fn(async (expectCalls: number) => {
      expect(expectCalls).toBe(calls);
      calls += 1;
      return answer({ calls, kept: calls - 4 });
    });
    const images: number[] = [];
    const started: number[] = [];
    const outcome = await generateStills({ total: 3, expectCalls: 4, post, onStart: (i) => started.push(i), onImage: (_a, i) => images.push(i), stopped: () => false });
    expect(post.mock.calls.map(([n]) => n)).toEqual([4, 5, 6]);
    expect(started).toEqual([1, 2, 3]);
    expect(images).toEqual([1, 2, 3]);
    expect(outcome).toEqual({ done: 3, stopped: false, calls: 7 });
  });

  it("停止 lets the current still finish and asks for no further one", async () => {
    let stop = false;
    const post = vi.fn(async (expectCalls: number) => {
      stop = true; // pressed while the first still is generated
      return answer({ calls: expectCalls + 1, kept: 1 });
    });
    const outcome = await generateStills({ total: 3, expectCalls: 0, post, onImage: () => {}, stopped: () => stop });
    expect(post).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ done: 1, stopped: true, calls: 1 });
  });

  it("stops at the first failure and keeps the stills already made", async () => {
    const fail = new BackgroundRequestError("伺服器等待逾時。", 504, true);
    const post = vi.fn(async (expectCalls: number) => {
      if (expectCalls === 1) throw fail;
      return answer({ calls: expectCalls + 1, kept: 1 });
    });
    const outcome = await generateStills({ total: 3, expectCalls: 0, post, onImage: () => {}, stopped: () => false });
    expect(post).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({ done: 1, stopped: false, error: fail, calls: 1 });
  });

  it("stops when the server says the next still cannot be bought", async () => {
    const post = vi.fn(async (expectCalls: number) => answer({ calls: expectCalls + 1, kept: 3, blocked: "這首歌已保留 3 張 AI 背景圖，請先刪除一張再生成。" }));
    const outcome = await generateStills({ total: 2, expectCalls: 2, post, onImage: () => {}, stopped: () => false });
    expect(post).toHaveBeenCalledTimes(1);
    expect(outcome.blocked).toMatch(/已保留 3 張/);
    // the last still of a press may leave the song blocked without that being a stop
    const last = await generateStills({ total: 1, expectCalls: 2, post, onImage: () => {}, stopped: () => false });
    expect(last).toEqual({ done: 1, stopped: false, calls: 3 });
  });
});

describe("reference pictures (round 32): what the panel says", () => {
  it("names what leaves the server: text only, or text and the pictures shown", () => {
    expect(sentLine(0)).toBe("只送出曲風、意象與配色的文字描述，不含歌詞、歌名與團名。");
    expect(sentLine(2)).toBe("送出曲風、意象與配色的文字描述，以及下面 2 張參考圖；文字不含歌詞、歌名與團名。");
  });
  it("explains the switch in both positions, naming the service and the printed-name caveat", () => {
    const on = referenceNote(true, 3, "gemini");
    expect(on).toContain("這 3 張圖會連同文字描述送到 Google Gemini");
    expect(on).toContain("只當風格參考");
    expect(on).toContain("圖上如果印有團名或專輯名，也會一起送出");
    const off = referenceNote(false, 1, "gemini");
    expect(off).toMatch(/^關閉中：只送文字描述。/);
    expect(off).toContain("Google Gemini");
    expect(referenceNote(true, 1, undefined)).toContain("生圖服務");
  });
  it("says afterwards whether the new stills really had the pictures", () => {
    expect(referenceOutcome(0, 0)).toBe("");
    expect(referenceOutcome(2, 2)).toBe("已參考樂團的圖片。");
    expect(referenceOutcome(2, 0)).toBe("參考圖讀不到，這次只用了文字描述。");
    expect(referenceOutcome(3, 1)).toBe("其中 1 張參考了樂團的圖片，其餘只用了文字描述。");
  });
});

describe("「電影感的設定」 folded away (round 43)", () => {
  it("names the paid job inside it, or that the last one failed", () => {
    const idle = { run: null, material: false, clip: false, failed: false };
    expect(foldedJobLine(idle)).toBeNull();
    expect(foldedJobLine({ ...idle, run: { index: 2, total: 3 } })).toBe("正在生成第 2／3 張…");
    expect(foldedJobLine({ ...idle, material: true })).toBe("正在替字卡上質感…");
    expect(foldedJobLine({ ...idle, clip: true })).toBe("正在製作動態背景…");
    expect(foldedJobLine({ ...idle, failed: true })).toBe("剛才的生成沒有完成，展開看原因");
    // what is being made now says more than what failed before
    expect(foldedJobLine({ ...idle, clip: true, failed: true })).toBe("正在製作動態背景…");
  });
});
