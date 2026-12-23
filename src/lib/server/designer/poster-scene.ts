// 音樂祭看板 (round 43), Claude's two turns on a poster song. With a poster on, a GLSL picture would never be
// seen: the wall shows flat inks, letters and the song's 3D model as a halftone cut-out. So the scene step
// asks for that one thing — the model, told how it will be printed — and 看成品 looks at the printed
// sheets and may change the poster's choices once. Prompts, answer schemas and what is made of the answers;
// the calls are in index.ts.

import { z } from "zod";
import { INK_SET_IDS, INK_SETS } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO, POSTER_STYLES, type Poster } from "@/lib/poster/spec";
import { normalizeSceneProgram } from "@/lib/stage/program/model";
import { NEUTRAL_TUNE, offlineCheck, selfCheck, type SelfTune } from "@/lib/stage/program/self-check";
import { selfCheckConfig } from "@/lib/stage/program/self-check-config";
import { sculptureSections } from "@/lib/stage/sculpture/compose";
import { SCULPTURE_DOC } from "@/lib/stage/sculpture/doc";
import { setSource, SETS, type SetId } from "@/lib/stage/sculpture/sets";
import { storedSculpture, type StoredSculpture } from "@/lib/stage/sculpture/stored";
import type { DesignPlan, SceneProgram } from "@/lib/types";
import { analyzeFindings } from "./findings";
import { bibleBlock, posterGuide, SENSITIVE_LYRICS_RULE, songBlock, trimBrief } from "./prompts";
import { frameLabel, type SceneReviewFrame } from "./scene-review";
import { lyricsBySection, songSeed } from "./scene-program";
import { analyzeStructure } from "./structure";
import type { DesignRequest } from "./types";

// ---------------------------------------------------------------------------
// the scene step: the song's own model, for print
// ---------------------------------------------------------------------------

export const PosterSceneDraftSchema = z.object({
  sculpture: z.string().describe('這首歌的 3D 主角：你建的模型的 JSON 文字；真的沒有東西可以建時才用 "library:<id>"'),
  concept: z.string().describe("為什麼是這樣東西、印出來是什麼樣子（繁體中文，一到兩句）"),
  poster: z
    .object({ style: z.enum(POSTER_STYLES), inks: z.enum(INK_SET_IDS), glyph: z.string() })
    .nullable()
    .describe("配上這個主角之後，樣式、油墨或大字需要修正時填；不需要就 null"),
});

/** The model format alone: the doc's first and last paragraphs are about the GLSL picture a model stands in. */
export function modelFormat(doc = SCULPTURE_DOC): string {
  const from = doc.indexOf("JSON 格式");
  const to = doc.indexOf("\n\n用了 sculpture 之後");
  return from >= 0 && to > from ? doc.slice(from, to) : doc;
}

export const POSTER_SCENE_SYSTEM = `你是這個樂團的專職舞台視覺總監，也很會建 3D 模型。這首歌會印成一張音樂祭看板，這一次只要做一件事：替它建一個自己的 3D 主角。不用寫 GLSL。

# 它會怎麼印
- 一盞主燈把模型打成黑白明暗，再過一層粗網點，印成兩種油墨：亮的地方是紙，暗的地方是墨。你選的顏色不會出現。
- 印得很大，畫面邊緣會切掉它的一部分；字排在它的旁邊，不會疊在它上面。每換一張紙就換一個角度（左右各轉約 30 度、上下約 8 度）。
- 觀眾在 30 公尺外看 LED 牆：看得到的只有輪廓和大塊的明暗。

# 怎麼建
1. 挑這首歌才有的一樣具體東西（歌名、hook、反覆唱到的物件）。不要抽象方塊；歌詞沒唱到就不要拿吉他、麥克風、愛心充數。
2. 輪廓要強：只看剪影、從左右 30 度看，都一眼認得出是什麼。先抓對大比例，再加三到五個只有它才有的細節，細節要做大。
3. 細長的零件（線、桿、鏈子、欄杆）越少越好，非要不可就做粗，太細會被網點吃掉。
4. 明暗靠材質的 tone 拉開：淺的 0.85 以上、深的 0.12 以下，中間調最多一種；相鄰的零件一深一淺，才不會黏成一塊。
5. 不要靠顏色、發光、玻璃或倒影：kind 用 matte、satin、gloss、metal、cloth、paper、stone，不用 glow 和 glass，不寫 lights；floor 用 "none"。
6. 動作慢而少（印刷品一秒只動 12 格）；副歌可以有一個地方「打開」。
7. ${SENSITIVE_LYRICS_RULE}

# ${modelFormat()}

${posterGuide()}

用繁體中文寫 name 與 concept。`;

/** A poster in one line, for the prompts. */
export function posterLine(poster: Poster): string {
  return `style ${poster.style}（${POSTER_STYLE_INFO[poster.style].label}）、inks ${poster.inks}（${INK_SETS[poster.inks].label}）、subject ${poster.subject}、glyph「${poster.glyph}」`;
}

function songParts(req: DesignRequest, plan: DesignPlan): string[] {
  const kv = plan.keyVisual;
  return ["# 歌曲", songBlock(req, analyzeStructure(req).duration), "", "# 主視覺", `- 「${kv.title}」：${kv.concept.slice(0, 260)}`, `- 母題：${kv.motifs.join("、")}`, "", "# 各段的歌詞（節錄）", lyricsBySection(req, plan)];
}

export function buildPosterScenePrompt(req: DesignRequest, plan: DesignPlan, poster: Poster, opts: { errors?: string[] } = {}): string {
  const parts = [...songParts(req, plan), "", "# 研究簡報（節錄）", trimBrief(req.research).slice(0, 2500)];
  const images = analyzeFindings(req).imagery.slice(0, 5);
  if (images.length) parts.push("", `# 歌詞裡的意象：${images.map((h) => h.family.name).join("、")}`);
  const bible = bibleBlock(req.bible, req.bandName);
  if (bible) parts.push("", "# 樂團視覺聖經（硬性限制）", bible);
  parts.push("", "# 目前的看板", posterLine(poster), "建好主角之後再看一次：樣式、油墨或大字和它不合才在 poster 修正，合就填 null。");
  const instruction = req.instruction?.trim();
  if (instruction) {
    const own = plan.sceneProgram?.sculpture as StoredSculpture | null | undefined;
    if (own?.data) parts.push("", "# 目前的 3D 主角（指示沒有要換就在它上面改）", JSON.stringify(own.data));
    parts.push("", "# 這次的指示（最優先）", instruction);
  }
  if (opts.errors?.length) parts.push("", "# 上一次的模型沒有通過檢查，修正這些問題後整份重寫", ...opts.errors.map((e) => `- ${e}`));
  parts.push("", "請輸出 JSON：sculpture、concept、poster。");
  return parts.join("\n");
}

const SET_FOR_IMAGE: Record<string, SetId> = { rain: "rain", tears: "rain", storm: "rain", sea: "sea", river: "sea", harbor: "sea", night: "night", stars: "night", universe: "night", moon: "night", snow: "mist", smoke: "mist", dream: "mist", forest: "mist", light: "rays", dawn: "rays", heaven: "rays", window: "rays", dance: "spots", mirror: "spots", flower: "bloom", heart: "bloom" };

/**
 * The song's own model as a scene program: standing on one of the stage's backdrops, tuned by the same
 * self-check as a library model, so 電影感 shows a finished picture too. The drawing it takes the place of
 * is kept in `replaced` (「拿掉立體主角」 brings it back).
 */
export function ownModelProgram(req: DesignRequest, plan: DesignPlan, sculpture: StoredSculpture, meta: { model: string; concept?: string; now: Date }): SceneProgram | null {
  const name = storedSculpture(sculpture)?.name;
  if (!name) return null;
  const before = plan.sceneProgram ?? null;
  const worn = /^model\/[a-z-]+\/([a-z]+)/.exec(before?.recipe ?? "")?.[1];
  const set = (SETS as readonly string[]).includes(worn ?? "") ? (worn as SetId) : (analyzeFindings(req).imagery.map((h) => SET_FOR_IMAGE[h.family.id]).find(Boolean) ?? "studio");
  const lyrics = (req.lyrics?.lines ?? []).some((l) => typeof l?.text === "string" && l.text.trim());
  const replaced = before?.sculpture ? before.replaced : before ? { ...before, replaced: undefined } : undefined;
  const make = (t: SelfTune): SceneProgram =>
    normalizeSceneProgram(
      {
        version: 1,
        engine: "claude",
        model: meta.model,
        title: name,
        concept: meta.concept?.trim() || `${name}站在字的旁邊。`,
        source: setSource(set, { verse: t.verse, chorus: t.chorus }),
        sections: sculptureSections({ sections: plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy })), seed: songSeed(req), lyrics, reroll: t.reroll }, name),
        keyMoment: null,
        sculpture,
        ...(replaced ? { replaced } : {}),
        enabled: before?.enabled !== false,
        createdAt: meta.now.toISOString(),
        ...(req.instruction?.trim() ? { instruction: req.instruction.trim() } : {}),
      },
      { sections: plan.sections },
    )!;
  if (!selfCheckConfig.enabled) return make(NEUTRAL_TUNE);
  const checked = selfCheck(make, plan);
  const check = offlineCheck(checked);
  return check ? { ...checked.program, check } : checked.program;
}

// ---------------------------------------------------------------------------
// 看成品 of a poster
// ---------------------------------------------------------------------------

export const PosterReviewDraftSchema = z.object({
  seen: z.string().describe("你在附上的成品裡實際看到什麼（繁體中文，一到兩句）"),
  verdict: z.enum(["keep", "revise"]).describe("keep = 成立，不改；revise = 看得出具體問題，換掉下面的選擇"),
  notes: z.string().describe("給操作員看的一句話（繁體中文，60 字以內）：成立的理由，或改了什麼、為什麼"),
  poster: z
    .object({
      style: z.enum(POSTER_STYLES),
      inks: z.enum(INK_SET_IDS),
      subject: z.string().describe('"own"（這首歌自己的模型）、模型庫的 id，或 "none"'),
      vary: z.number().describe("排法的編號，0–999 的整數：同樣的樣式與油墨換一個排法就換一個數字"),
    })
    .nullable()
    .describe("verdict 是 revise 時：修正後的四個選擇（不改的照原樣填）；keep 時填 null"),
});
export type PosterReviewDraft = z.infer<typeof PosterReviewDraftSchema>;

export const POSTER_REVIEW_SYSTEM = `你是這個樂團的專職舞台視覺總監。這首歌已經印成一張音樂祭看板，你要像站在台下 30 公尺那樣看幾格真正的成品，決定留著，還是換掉它的選擇一次。

逐格看：
1. 讀不讀得到：歌詞一眼讀得完嗎？字有沒有和印出來的圖黏在一起、被切掉到認不出來？（超出畫面的裝飾大字是刻意的。）
2. 空不空：有沒有哪一格像沒做完，只剩一塊底色？
3. 笨不笨：圖和字擠在一起、比例尷尬、網點糊成一團、看不出印的是什麼？
4. 對不對：樣式、油墨和印的東西像這首歌嗎？悲傷的歌穿得太熱鬧、吵的歌印得太斯文，都算不對。

規則：
- 平塗、粗網點、硬切的邊、撐滿的大字就是這個風格，不是缺點；沒有光影和漸層也不是缺點。
- 成立就回 keep。有說得出口的問題才回 revise，而且只能換 style、inks、subject、vary 這四樣，沒有別的可以改。
- 只有排法不好就只換 vary；印的東西認不出來就換 subject。

${posterGuide()}`;

export function buildPosterReviewPrompt(req: DesignRequest, plan: DesignPlan, poster: Poster, frames: readonly SceneReviewFrame[]): string {
  const own = storedSculpture(plan.sceneProgram?.sculpture);
  return [
    ...songParts(req, plan),
    "",
    "# 目前的看板",
    `${posterLine(poster)}、vary ${poster.vary}`,
    own ? `- own 是「${own.name}」` : '- 這首歌沒有自己的模型，subject 不能填 "own"',
    "",
    "# 成品（附在最前面的圖）",
    ...frames.map((f, i) => `- 成品畫面 ${i + 1}：${frameLabel(f, plan)}`),
    "",
    "請輸出 JSON：seen、verdict、notes、poster。",
  ].join("\n");
}
