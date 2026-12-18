// 「請設計師挑一張」 on the page: whether the stored answer still applies, what each card says, why the
// button is off, and what 「只用推薦的這張」 switches.

import { describe, expect, it } from "vitest";
import type { AiBackgroundPick, AiBackgroundPickStatus } from "@/lib/ai-background";
import type { Asset } from "@/lib/types";
import { askBlocked, cardVerdict, onlyBestChanges, onlyBestDone, PICK_SKIPPED_NOTE, pickView, summaryLine } from "./designer-pick-model";

const still = (id: string, n: number, over: Partial<Asset> = {}) => ({ id, file: `${id}.png`, name: `AI 背景圖 ${n}`, origin: "ai-background", mimeType: "image/png", ...over }) as Asset;
const A = still("aaaaaaaaaaaa", 1);
const B = still("bbbbbbbbbbbb", 2);
const C = still("cccccccccccc", 3);
const upload = { id: "eeeeeeeeeeee", file: "eeeeeeeeeeee.png", name: "封面", mimeType: "image/png" } as Asset;
const pick: AiBackgroundPick = {
  at: "2026-12-18T08:00:00.000Z",
  best: B.id,
  verdicts: [
    { id: A.id, keep: true, note: "可以，但光壓到字。" },
    { id: B.id, keep: true, note: "暗部乾淨。" },
    { id: C.id, keep: false, note: "細節太碎。" },
  ],
  summary: "第二張最安靜，歌詞站得住。",
  stills: [A, B, C].map((a) => ({ id: a.id, file: a.file })),
};
const status = (over: Partial<AiBackgroundPickStatus> = {}): AiBackgroundPickStatus => ({ enabled: true, running: false, result: pick, ...over });

describe("the stored answer against the page's stills", () => {
  it("is current for exactly the stills it was made for, whatever else the page holds", () => {
    const view = pickView(status(), [upload, A, { ...B, stageOff: true }, C]);
    expect(view.kind).toBe("current");
    expect(summaryLine(view)).toBe("設計師推薦「AI 背景圖 2」。第二張最安靜，歌詞站得住。");
  });

  it("is stale once a still was deleted, generated or replaced, and says nothing on the cards", () => {
    for (const assets of [[A, B], [A, B, C, still("dddddddddddd", 4)], [A, B, { ...C, file: "cccccccccccc.webp" }], [A, C], []]) {
      const view = pickView(status(), assets);
      expect(view.kind).toBe("stale");
      expect(summaryLine(view)).toBe("");
      expect(cardVerdict(view, B.id)).toBeNull();
      expect(onlyBestChanges(view, assets)).toEqual([]);
    }
    expect(pickView(status({ result: undefined }), [A, B, C]).kind).toBe("none");
    expect(pickView(undefined, [A, B, C]).kind).toBe("none");
  });

  it("each card: the recommended one, one worth keeping, one to switch off, one that was not shown", () => {
    const view = pickView(status(), [A, B, C]);
    expect(cardVerdict(view, B.id)).toEqual({ kind: "best", note: "暗部乾淨。" });
    expect(cardVerdict(view, A.id)).toEqual({ kind: "keep", note: "可以，但光壓到字。" });
    expect(cardVerdict(view, C.id)).toEqual({ kind: "drop", note: "細節太碎。" });
    expect(cardVerdict(view, upload.id)).toBeNull();
    const partial = { ...pick, verdicts: pick.verdicts.slice(0, 2), skipped: [C.id] };
    expect(cardVerdict(pickView(status({ result: partial }), [A, B, C]), C.id)).toEqual({ kind: "skipped", note: PICK_SKIPPED_NOTE });
  });
});

describe("why the button is off", () => {
  it("explains itself: too few stills, a generation, the server's reason; nothing while it can be pressed or is running", () => {
    expect(askBlocked(status(), 3, false)).toBeNull();
    expect(askBlocked(status(), 2, false)).toBeNull();
    expect(askBlocked(status(), 1, false)).toContain("至少要保留 2 張");
    expect(askBlocked(status(), 3, true)).toContain("生成完成後");
    expect(askBlocked(status({ blocked: "這首歌正在處理中，完成後才能請設計師挑背景圖。" }), 3, false)).toContain("正在處理中");
    expect(askBlocked(status({ running: true, blocked: "設計師正在挑這首歌的背景圖，請等它完成。" }), 3, false)).toBeNull();
    // the page's own count wins over a server reason that is about to be re-read
    expect(askBlocked(status({ blocked: "這首歌正在處理中" }), 1, false)).toContain("至少要保留 2 張");
    expect(askBlocked(status({ enabled: false, blocked: "沒有連接 Claude，無法請設計師挑背景圖。" }), 3, false)).toContain("沒有連接 Claude");
  });
});

describe("「只用推薦的這張」", () => {
  it("switches every other still that is on off, and the recommended one on when it was off", () => {
    const view = pickView(status(), [A, B, C]);
    expect(onlyBestChanges(view, [A, B, C])).toEqual([
      { id: A.id, on: false },
      { id: C.id, on: false },
    ]);
    const offBest = [A, { ...B, stageOff: true }, { ...C, stageOff: true }];
    expect(onlyBestChanges(pickView(status(), offBest), offBest)).toEqual([
      { id: B.id, on: true },
      { id: A.id, on: false },
    ]);
    expect(onlyBestDone(view, 2)).toBe("舞台現在只用「AI 背景圖 2」，其他 2 張已關閉「用在舞台」（圖還留著，隨時可以再打開）。");
  });

  it("has nothing to do when no other still is on (the button is hidden), and never touches other assets", () => {
    const done = [{ ...A, stageOff: true }, B, { ...C, stageOff: true }, upload];
    expect(onlyBestChanges(pickView(status(), done), done)).toEqual([]);
    const allOffButBestOff = [{ ...A, stageOff: true }, { ...B, stageOff: true }, { ...C, stageOff: true }];
    expect(onlyBestChanges(pickView(status(), allOffButBestOff), allOffButBestOff)).toEqual([]);
  });
});
