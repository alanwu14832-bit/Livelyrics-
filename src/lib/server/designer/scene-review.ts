// 看成品 (round 31): what the designer is told when it looks at the real frames of its own program.
//
// Since round 25 Claude's program is rendered on the server's CPU and measured (critique.ts): areas,
// brightness, how many lit shapes. Numbers cannot say whether the picture reads — whether there is a
// protagonist, whether it belongs to this song, whether the words sit well in it. The browser can
// render the program exactly as the audience sees it (WebGL, the lyric of that moment composed in), so
// the design overview sends a few of those frames back and Claude looks at them once.
//
// This file holds the pure parts: the frames' labels and the prompt block. The call itself is
// `reviewSceneProgram` (index.ts); the job around it (who may ask, the lease, saving) is
// `src/lib/server/visual-review.ts`.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { formatTimeShort } from "@/lib/timeline";
import type { DesignPlan } from "@/lib/types";
import { critiqueBlock, STATE_LABEL, type CheckState, type SceneCritique } from "@/lib/stage/program/critique";

/** One rendered frame of the program: an arc state of the song at song time `t`. */
export interface SceneReviewFrame {
  state: CheckState;
  sectionId: string;
  /** song time of the frame, seconds */
  t: number;
  image: { mediaType: "image/jpeg"; data: string };
}

/** 「副歌「副歌 1」（s3，1:05）」 */
export function frameLabel(frame: Pick<SceneReviewFrame, "state" | "sectionId" | "t">, plan: Pick<DesignPlan, "sections">): string {
  const section = plan.sections.find((s) => s.id === frame.sectionId);
  return `${STATE_LABEL[frame.state]}${section?.label ? `「${section.label}」` : ""}（${frame.sectionId}，${formatTimeShort(frame.t)}）`;
}

/** The frames as content blocks, each under its label, placed before the prompt text. */
export function reviewContent(frames: readonly SceneReviewFrame[], plan: Pick<DesignPlan, "sections">): BetaContentBlockParam[] {
  return frames.flatMap((f, i): BetaContentBlockParam[] => [
    { type: "text", text: `成品畫面 ${i + 1}：${frameLabel(f, plan)}` },
    { type: "image", source: { type: "base64", media_type: f.image.mediaType, data: f.image.data } },
  ]);
}

/**
 * The prompt block of the review turn: what the attached frames are, the server's numbers for the same
 * program, what to look for, and the terms a corrected version is accepted on.
 */
export function reviewBlock(frames: readonly SceneReviewFrame[], plan: Pick<DesignPlan, "sections">, critique: SceneCritique | null, opts: { backgrounds?: boolean } = {}): string {
  const lines = [
    `附上的 ${frames.length} 張圖是「目前的專屬畫面」在瀏覽器裡實際算出來的成品（WebGL，含那一刻的歌詞與排版），就是觀眾在 LED 牆上會看到的樣子，不是示意圖：`,
    ...frames.map((f, i) => `- 成品畫面 ${i + 1}：${frameLabel(f, plan)}`),
  ];
  if (opts.backgrounds) lines.push("- 畫面暗部隱約看得到的底圖是操作員另外加的背景圖，不是你的程式畫的；不要為了它修改程式。");
  if (critique) lines.push("", critique.failed.length ? critiqueBlock(critique) : critiqueBlock(critique).replace(/\n\n沒有達標的項目：\n?$/, ""));
  lines.push(
    "",
    "請像美術指導站在台下看這面牆那樣，逐項看這幾格：",
    "1. 主角：第一眼有沒有一個清楚的主角形狀？它看得出是這首歌的東西嗎（對得上主視覺的概念與母題）？",
    "2. 構圖：主角與歌詞各據畫面的一側嗎？有沒有擠在一起、主角被切在邊緣、重心歪掉，或一大片沒有意義的空白？",
    "3. 歌詞：每一格的字是不是一眼就讀得出來？字的後面有沒有亮的形狀、細線或形狀的邊緣穿過？",
    "4. 弧線：主歌安靜、副歌打開、最後一次副歌不比第一次小——從這幾格看得出來嗎？",
    "5. 質感：形狀的邊緣、漸層與顆粒看起來是設計過的，還是像預設的雜訊或色塊？有沒有色帶、鋸齒、過曝？",
    "",
    "規則：",
    "- 成品已經成立就回 keep，不要為了改而改。只有看得出具體的問題、而且知道怎麼改，才回 revise。",
    "- revise 時交一個完整的修正版：保留這個世界、主角與配色（顏色仍然只用 uniform），只改你在畫面上看到的問題；sections 每個段落一筆。",
    "- 修正版會在伺服器上再渲染、再量一次：原本通過的檢查項目不能變少，字的後面不能變亮或變雜，也不能出現大面積接近白色。沒有通過就保留原本的畫面。",
  );
  return lines.join("\n");
}
