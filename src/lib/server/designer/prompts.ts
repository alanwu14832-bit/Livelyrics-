// Prompts for the two Claude calls: research (web search, Markdown brief) and design
// (structured DesignPlan). Written in Traditional Chinese: the persona is a Taiwanese
// band's dedicated stage-visual director, and every user-facing field is 繁中.

import { formatBytes, formatDuration } from "@/lib/assets";
import {
  AUTO_LYRIC_STYLE_IDS,
  FONT_IDS,
  LYRIC_PLACEMENTS,
  MEDIA_BLENDS,
  MEDIA_TREATMENTS,
  POSTER_STYLES,
  SCENE_IDS,
  SECTION_KINDS,
  TYPE_COLOR_TREATMENTS,
  TYPE_ORNAMENT_IDS,
  TYPE_RECIPE_IDS,
  TYPE_VOICE_IDS,
} from "@/lib/schema";
import { INK_SET_IDS, INK_SETS, INK_STATES } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO } from "@/lib/poster/spec";
import { MODELS } from "@/lib/stage/sculpture/library";
import { COLOR_TREATMENTS, ORNAMENTS, PARAM_INFO, RECIPES, VOICES } from "@/lib/type/vocab";
import { textKey } from "@/lib/type/sequence";
import { LINE_MEANINGS, type LineMeaningId } from "@/lib/type/technique";
import { LYRIC_POLICY_INFO, bibleHasContent } from "@/lib/band";
import { ARC_ROLE_INFO, PALETTE_EMPHASIS_INFO } from "@/lib/show";
import type { Asset, BandBible, DesignPlan, Research, SongArcDirective, SongMeta } from "@/lib/types";
import { formatTimeShort } from "@/lib/timeline";
import { PALETTE_TEACHING } from "./palette-targets";
import { FONT_CATALOG, LYRIC_PLACEMENTS_INFO, LYRIC_STYLES, MEDIA_BLEND_INFO, MEDIA_TREATMENT_INFO, SCENES, SECTION_KIND_LABELS, TRANSITIONS } from "./catalog";
import { findImagery } from "./imagery";
import { quotableWords } from "./lyric-analysis";
import { moodboardBlock } from "./moodboard";
import { collectedBlock } from "./collected";
import { energyCurve, readingUnits, type SongStructure } from "./structure";
import type { DesignerInput, DesignRequest } from "./types";
import { asksNewDirection } from "./keep-world";

export const RESEARCH_HEADINGS = ["樂團視覺識別", "歌曲意象與情緒", "現場表演觀察", "設計方向建議", "參考來源"] as const;

const MAX_BRIEF_CHARS = 12_000;
const MAX_LYRIC_LINES = 400;
const MAX_PREVIOUS_CHARS = 40_000;

// ---------------------------------------------------------------------------
// shared context
// ---------------------------------------------------------------------------

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

export function songBlock(input: DesignerInput, duration: number): string {
  const m: Partial<SongMeta> = input.meta ?? {};
  const rows = [
    `- 歌名：${m.title?.trim() || "（未提供）"}`,
    `- 樂團／歌手：${m.artist?.trim() || "（未提供）"}`,
  ];
  if (m.album) rows.push(`- 專輯：${m.album}${m.year ? `（${m.year}）` : ""}`);
  else if (m.year) rows.push(`- 年份：${m.year}`);
  rows.push(`- 長度：${formatTimeShort(duration)}（${duration.toFixed(1)} 秒）`);
  if (input.lyrics?.language) rows.push(`- 歌詞語言：${input.lyrics.language}`);
  return rows.join("\n");
}

function kindGuess(st: SongStructure, i: number): string {
  const s = st.sections[i];
  return `${s.kind}（${SECTION_KIND_LABELS[s.kind]}）`;
}

function lineRange(st: SongStructure, ids: string[]): string {
  if (!ids.length) return "無";
  return ids.length === 1 ? ids[0] : `${ids[0]}–${ids[ids.length - 1]}（${ids.length} 行）`;
}

/** Tempo, energy arc and section guesses — the audio analysis summary both prompts share. */
export function analysisSummary(input: DesignerInput, st: SongStructure): string {
  const a = input.analysis;
  const rows: string[] = [];
  if (a && Number.isFinite(a.bpm) && a.bpm > 0) {
    const conf = Number.isFinite(a.bpmConfidence) ? `（信心 ${a.bpmConfidence.toFixed(2)}）` : "";
    rows.push(`- 速度：約 ${Math.round(a.bpm)} BPM${conf}`);
  }
  else rows.push("- 速度：未知");
  if (!a) rows.push("- 沒有音訊分析：段落是依歌詞時間" + (st.source === "even" ? "平均切分" : "間隔推測") + "的，能量是依段落種類估計的。");
  rows.push("- 段落推測（邊界來自音訊的變化點，種類是依歌詞重複與能量推測，僅供參考）：");
  st.sections.forEach((s, i) => {
    rows.push(
      `  - a${i} ${s.start.toFixed(2)}–${s.end.toFixed(2)} 秒（${formatTimeShort(s.start)}–${formatTimeShort(s.end)}）能量 ${s.energy.toFixed(2)}｜推測 ${kindGuess(st, i)}｜歌詞 ${lineRange(st, s.lineIds)}${
        s.lineIds.length ? `｜重複比例 ${s.repeatedRatio.toFixed(2)}｜密度 ${s.density.toFixed(1)} 字/秒` : ""
      }`,
    );
  });
  return rows.join("\n");
}

export function energyCurveBlock(input: DesignerInput, st: SongStructure): string {
  const curve = energyCurve(input.analysis, st.duration, 2);
  if (!curve.length) return "（沒有音訊分析）";
  const rows: string[] = [];
  for (let i = 0; i < curve.length; i += 10) {
    rows.push(`${formatTimeShort(i * 2).padStart(5)}  ${curve.slice(i, i + 10).map((v) => v.toFixed(2)).join(" ")}`);
  }
  return rows.join("\n");
}

export function repetitionBlock(st: SongStructure): string {
  const groups = new Map<number, string[]>();
  for (const l of st.lines) {
    if (l.repeats < 2) continue;
    const g = groups.get(l.cluster) ?? [];
    g.push(l.id);
    groups.set(l.cluster, g);
  }
  if (!groups.size) return "- 沒有重複的歌詞行（可能是敘事型、沒有明顯副歌的歌）。";
  const rows = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 12)
    .map(([c, ids]) => `- ${ids.join(" = ")}${c === st.hookCluster ? "（最常重複，可能是 hook）" : ""}`);
  return rows.join("\n");
}

function fmt(t: number | null | undefined): string {
  return typeof t === "number" && Number.isFinite(t) ? t.toFixed(2) : "?";
}

function lyricsBlock(input: DesignerInput, st: SongStructure): string {
  const lines = input.lyrics?.lines ?? [];
  if (!lines.length) return "（沒有歌詞：可能是器樂曲，或歌詞尚未匯入。整首以畫面為主，歌詞樣式用 hidden。）";
  const rows = lines.slice(0, MAX_LYRIC_LINES).map((l, i) => {
    const info = st.lines[i];
    const span = info?.start != null ? `[${fmt(info.start)}–${fmt(info.end)}]` : "[未對時]";
    const tr = l.translation ? ` ／ 譯：${clip(l.translation, 80)}` : "";
    return `${l.id} ${span} ${clip(l.text, 120)}${tr}`;
  });
  if (lines.length > MAX_LYRIC_LINES) rows.push(`…（其餘 ${lines.length - MAX_LYRIC_LINES} 行省略）`);
  return rows.join("\n");
}

// ---------------------------------------------------------------------------
// band bible and show arc
// ---------------------------------------------------------------------------

/** The band's visual bible as a hard constraint (null when the band has none). */
export function bibleBlock(bible: BandBible | null | undefined, bandName?: string): string | null {
  if (!bible || !bibleHasContent(bible)) return null;
  const rows: string[] = [];
  if (bandName?.trim()) rows.push(`- 樂團：${clip(bandName, 60)}`);
  if (bible.summary.trim()) rows.push(`- 世界觀與氣質：\n${bible.summary.trim().slice(0, 3000).split("\n").map((l) => `  ${l}`).join("\n")}`);
  if (bible.palette.length) rows.push(`- 樂團色盤（配色必須從這裡取，可調整明暗但不換色相）：${bible.palette.map((c) => `${c.hex}（${c.role}，${c.name}）`).join("、")}`);
  rows.push(`- 字體：CJK ${bible.fonts.cjkFont}（${FONT_CATALOG[bible.fonts.cjkFont]?.label ?? ""}），拉丁 ${bible.fonts.latinFont}（${FONT_CATALOG[bible.fonts.latinFont]?.label ?? ""}），字重 ${bible.fonts.weight}`);
  if (bible.motifs.length) rows.push(`- 樂團母題：${bible.motifs.join("、")}`);
  if (bible.sceneAffinity.length) rows.push(`- 偏好場景：${bible.sceneAffinity.map((id) => `${id}（${SCENES[id].label}）`).join("、")}`);
  if (bible.sceneAvoid.length) rows.push(`- 避免場景（不要使用）：${bible.sceneAvoid.map((id) => `${id}（${SCENES[id].label}）`).join("、")}`);
  if (bible.treatments.length) rows.push(`- 素材偏好處理：${bible.treatments.map((id) => `${id}（${MEDIA_TREATMENT_INFO[id].label}）`).join("、")}`);
  rows.push(`- 歌詞政策：${LYRIC_POLICY_INFO[bible.lyricPolicy.mode].label}（${LYRIC_POLICY_INFO[bible.lyricPolicy.mode].description}）${bible.lyricPolicy.note ? `；補充：${clip(bible.lyricPolicy.note, 300)}` : ""}`);
  if (bible.dos.length) rows.push(`- 要：${bible.dos.join("；")}`);
  if (bible.donts.length) rows.push(`- 不要：${bible.donts.join("；")}`);
  return rows.join("\n");
}

export const BIBLE_RULE =
  "這是樂團所有歌共用的視覺聖經，是硬性規範：這首歌必須活在同一個世界裡（同一套色盤、字體、母題與禁忌）。只有在這首歌真的需要時才偏離，並且在 designerNotes 與該段 rationale 寫明偏離的理由。";

/** The song's place in the show arc (null without one). */
export function arcBlock(arc: SongArcDirective | null | undefined): string | null {
  if (!arc) return null;
  return [
    `- 演出：「${clip(arc.showName, 60)}」，第 ${arc.position + 1} 首（共 ${arc.total} 首）`,
    `- 角色：${ARC_ROLE_INFO[arc.role].label}；目標能量 ${arc.energy.toFixed(2)}（0 到 1，相對於整場）`,
    `- 配色重心：${PALETTE_EMPHASIS_INFO[arc.emphasis].label}（${PALETTE_EMPHASIS_INFO[arc.emphasis].description}）`,
    arc.note ? `- 弧線說明：${clip(arc.note, 400)}` : "",
    arc.role === "finale" || arc.role === "encore"
      ? "- 這首歌可以用整場最大的畫面（tunnel、最高強度、最滿的素材）。"
      : "- 整場最大的畫面（tunnel、最高強度）留給壓軸，這首歌的最高點要比壓軸收斂。",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// research
// ---------------------------------------------------------------------------

export const RESEARCH_SYSTEM = `你是這個樂團的專職舞台視覺總監（stage visual director），負責音樂祭與演唱會 LED 大螢幕的主視覺、背景動畫與歌詞呈現。你的工作方式和專業團隊一樣：先把樂團與這首歌研究透徹、訂出「世界觀」，才開始想特效。你相信影像是配角——它是樂團背後的一道牆，托起表演而不搶戲。

現在的任務是演前研究：用網路搜尋研究這個樂團與這首歌，寫一份設計師可以直接拿來做決策的研究簡報。

## 研究重點
1. 樂團視覺識別：專輯與單曲封面、MV 的美學（色調、場景、材質、剪輯節奏）、logo 與字體、招牌色彩與符號、過往演唱會／音樂祭的舞台設計與 VJ 影像、樂迷文化（應援色、口號、大合唱傳統）。
2. 歌曲意象與情緒：這首歌在說什麼、歌詞裡的具體意象（物件、場景、天氣、顏色、動作）、情緒弧線與轉折、創作背景（查得到的話）。
3. 現場表演觀察：這首歌在現場怎麼被演出——大合唱段落、call & response、drop 或爆點、安靜段落、樂團常見的延長或改編、觀眾反應。
4. 設計方向建議：把研究轉成可執行的方向——一句話的世界觀、配色方向（附理由）、2–5 個視覺母題、每種段落的螢幕角色（意象／歌詞／燈光能量）、哪些段落讓歌詞成為畫面主角、哪些段落不放歌詞。

## 搜尋方式
- 最多 8 次搜尋，先廣後窄：樂團名＋歌名、樂團名＋演唱會或舞台設計、MV、專輯封面、live 影片或樂評、樂迷討論。依樂團所在的語言圈搭配中文、英文、日文等關鍵字。
- 只採用與這個樂團、這首歌有關的資料；同名的其他樂團或歌曲要排除。
- 查不到就直說：如果公開資料很少（獨立樂團、新團、冷門歌），明確寫出「公開資料有限」，再根據曲風、歌詞與提供的音訊分析合理推論，並標示為推論。

## 寫作規則
- 以繁體中文撰寫 Markdown，依序使用這五個二級標題：
${RESEARCH_HEADINGS.map((h) => `  ## ${h}`).join("\n")}
- 直接從第一個標題開始，不要開場白或結語。全文約 600–1200 字，多用條列，寫具體的東西（顏色、物件、時間點、段落），不要空泛的形容詞。
- 查證過的事實在句中附上 Markdown 來源連結；推論要寫明「推測」或「可能」。
- 版權：不要重製歌詞。提到歌詞時只用幾個字的意象短語，絕不整句或整段抄錄。
- 「參考來源」列出實際用到的網址（標題＋連結）。
- 回覆中不要包含任何內部或系統用的 XML 標籤。`;

/** The fence tag of the image list Claude appends after the brief (phase 8). */
export const VISUALS_FENCE = "visuals";

const FENCE = "```";

/**
 * Phase 8 (研究找到的素材): after the brief, a machine-readable list of the band's real visual
 * material, so the server can download it (design reference, and stage material the band authorized).
 * Appended to RESEARCH_SYSTEM for the API research only; the brief itself stays as it was.
 */
export const RESEARCH_VISUALS_RULES = [
  "",
  "",
  "## 視覺素材清單（寫在簡報之後）",
  "樂團已授權使用自己的視覺素材。研究時順便找出這首歌與樂團真實的視覺素材，讓系統下載給設計師參考、必要時放上舞台：",
  "- 種類：cover（這首歌所在的專輯或單曲的官方封面）、mv（這首歌的官方 MV，給 YouTube 連結即可）、keyvisual（官方主視覺、巡演海報）、logo（樂團標誌）、live（過去演出的現場照片）。",
  "- 可以用 web_fetch 打開官方網站、唱片公司頁面、串流平台或新聞稿，找到真的圖片網址（例如頁面的 og:image）。imageUrl 只寫你在搜尋結果或打開的頁面裡實際看到的網址，不要猜測或拼湊；找不到直接圖片時只給 pageUrl。",
  "- 只列這個樂團、這首歌的官方或可信素材，最多 8 筆，封面與 MV 優先；同名的其他樂團要排除。",
  `- 簡報寫完後，在最後另起一行輸出一個程式碼區塊，語言標記為 ${VISUALS_FENCE}，內容是 JSON（不要放進簡報的任何標題下）：`,
  `${FENCE}${VISUALS_FENCE}`,
  '{"images":[{"kind":"cover","title":"專輯名稱","pageUrl":"https://…","imageUrl":"https://…","why":"一句話：它對舞台設計有什麼用"}]}',
  FENCE,
  '- 找不到任何素材時輸出 {"images":[]}。',
].join("\n");

/** Short lyric context for research: counts, the opening and the hook (a few characters each), imagery words. */
export function lyricExcerpt(input: DesignerInput, st: SongStructure): string {
  const lines = input.lyrics?.lines ?? [];
  if (!lines.length) return "- 沒有歌詞（可能是器樂曲或尚未匯入）。";
  const rows = [`- 共 ${lines.length} 行，${input.lyrics.synced ? "已對時" : "尚未對時"}。`];
  const first = lines.find((l) => l.text.trim());
  if (first) rows.push(`- 開頭：「${clip(first.text, 8)}」`);
  const hook = st.hookCluster != null ? st.lines.find((l) => l.cluster === st.hookCluster) : undefined;
  if (hook && hook.text !== first?.text) rows.push(`- 最常重複的句子（可能是 hook）：「${clip(hook.text, 10)}」，出現 ${hook.repeats} 次`);
  const imagery = findImagery(lines.map((l) => l.text)).slice(0, 6);
  if (imagery.length) rows.push(`- 歌詞中的意象詞：${imagery.map((h) => quotableWords(h.words, h.imagery.family.name)[0]).join("、")}`);
  const units = lines.reduce((a, l) => a + readingUnits(l.text), 0);
  rows.push(`- 平均每行約 ${Math.round(units / lines.length)} 個字`);
  return rows.join("\n");
}

export function buildResearchPrompt(input: DesignerInput, st: SongStructure): string {
  const bible = bibleBlock(input.bible, input.bandName);
  return [
    "# 歌曲",
    songBlock(input, st.duration),
    "",
    "# 歌詞摘要（只供理解，簡報中不要重製歌詞）",
    lyricExcerpt(input, st),
    "",
    "# 音訊分析（瀏覽器自動分析，可能有誤差）",
    analysisSummary(input, st),
    ...(bible
      ? ["", "# 樂團視覺聖經（已確立的樂團世界觀）", BIBLE_RULE, "研究時以它為前提：「設計方向建議」要說明這首歌如何在這個世界裡找到自己的位置，而不是另起爐灶。", bible]
      : []),
    "",
    "請開始研究，然後依規定的五個標題寫出研究簡報。",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// design
// ---------------------------------------------------------------------------

export function catalogBlock(): string {
  const scenes = SCENE_IDS.map((id) => `- ${id}（${SCENES[id].label}，適合能量 ${SCENES[id].energy[0]}–${SCENES[id].energy[1]}）：${SCENES[id].description}`);
  // karaoke and subtitle stay valid for old plans but no designer chooses them (字體藝術)
  const styles = AUTO_LYRIC_STYLE_IDS.map((id) => `- ${id}（${LYRIC_STYLES[id].label}）：${LYRIC_STYLES[id].description}`);
  const placements = LYRIC_PLACEMENTS.map((id) => `- ${id}：${LYRIC_PLACEMENTS_INFO[id]}`);
  const transitions = (Object.keys(TRANSITIONS) as Array<keyof typeof TRANSITIONS>).map((id) => `- ${id}：${TRANSITIONS[id]}`);
  const fonts = FONT_IDS.map((id) => `- ${id}（${FONT_CATALOG[id].label}，${FONT_CATALOG[id].cjk ? "CJK 中文字體" : "拉丁字體"}）：${FONT_CATALOG[id].description}`);
  const kinds = SECTION_KINDS.map((k) => `${k}＝${SECTION_KIND_LABELS[k]}`).join("、");
  const treatments = MEDIA_TREATMENTS.map((id) => `- ${id}（${MEDIA_TREATMENT_INFO[id].label}）：${MEDIA_TREATMENT_INFO[id].description}`);
  const blends = MEDIA_BLENDS.map((id) => `- ${id}：${MEDIA_BLEND_INFO[id]}`);
  return [
    "# 場景 scene（背景 GLSL 動畫，會吃 colorway 三色與 sceneParams）",
    ...scenes,
    "",
    "# 歌詞樣式 lyricStyle（舊版渲染器的後備樣式；有 typeSystem 時每一句都依它的構圖排版）",
    ...styles,
    "",
    "# 歌詞位置 lyricPlacement（畫面有約 90% 的安全區）",
    ...placements,
    "",
    "# 轉場 transitionIn（進入該段時）",
    ...transitions,
    "",
    "# 字體（typography.cjkFont 必須是 CJK 中文字體；latinFont 必須是拉丁字體）",
    ...fonts,
    "",
    `# 段落種類 kind：${kinds}`,
    "",
    "# 樂團素材 media.treatment（素材放在場景之上、歌詞之下，會用該段 colorway 處理）",
    ...treatments,
    "",
    "# 素材混合 media.blend",
    ...blends,
  ].join("\n");
}

const LINE_MEANING_IDS = Object.keys(LINE_MEANINGS) as LineMeaningId[];

/** 字體藝術: the type system's vocabularies for the design prompt. */
export function typeCatalogBlock(): string {
  const voices = TYPE_VOICE_IDS.map((id) => `- ${id}（${VOICES[id].label}）：${VOICES[id].description}常用構圖：${Object.keys(VOICES[id].recipes).join("、")}。`);
  const recipes = TYPE_RECIPE_IDS.map((id) => `- ${id}（${RECIPES[id].label}，能量 ${RECIPES[id].energy[0]}–${RECIPES[id].energy[1]}${RECIPES[id].cjkOnly ? "，只用於中文" : ""}）：${RECIPES[id].description}`);
  const params = (Object.keys(PARAM_INFO) as Array<keyof typeof PARAM_INFO>).map((k) => `${k}＝${PARAM_INFO[k].label}（${PARAM_INFO[k].low}→${PARAM_INFO[k].high}）`).join("、");
  const colors = TYPE_COLOR_TREATMENTS.map((id) => `${id}＝${COLOR_TREATMENTS[id].label}（${COLOR_TREATMENTS[id].description}）`).join("、");
  const ornaments = TYPE_ORNAMENT_IDS.map((id) => `${id}＝${ORNAMENTS[id]}`).join("、");
  return [
    "# 字體語言 typeSystem.voice",
    ...voices,
    "",
    "# 構圖 recipe（每一句歌詞一個；同一個 recipe 換 seed 就是另一種構圖）",
    ...recipes,
    "",
    `# 字體參數 typeSystem.params（0–1，gridColumns 是 2–12 的整數）：${params}`,
    `# 配色處理 typeSystem.color：${colors}`,
    `# 裝飾 typeSystem.ornaments：${ornaments}`,
    "  - section 只給編輯器手動開啟，不是給現場演出用的：不要放進 ornaments（會被移除）。牆上不可出現段落名稱（主歌、副歌、Verse、Chorus）或行號；number 只會畫成一排小刻度，不會印出數字。",
    "# 依字義選構圖（先問這句在做什麼；普通的句子用字體語言的常用構圖）",
    ...LINE_MEANING_IDS.map((id) => `- ${LINE_MEANINGS[id].label}（${LINE_MEANINGS[id].cue}）→ ${LINE_MEANINGS[id].recipes.join("、")}`),
    "  - 副歌只用大構圖；主歌與安靜的句子字義再大也保持小字。",
    "# motionWord 的意象：風／吹＝飄動、雨／淚＝落下、火／燃燒＝閃爍、心跳＝隨拍脈動、海／浪＝波浪、夜＝從暗處浮起、光＝綻開、碎／破＝碎裂、奔跑／衝＝衝刺、轉＝旋轉。",
  ].join("\n");
}

/**
 * Round 14 (after chrimage/ai-lyric-video-generator, MIT: its prompts turn sensitive lyrics into
 * broadcast-safe symbolic imagery): what the wall shows when the words are dark. One sentence set,
 * shared by the design, directions and 專屬畫面 rules and the claude.ai prompt.
 */
export const SENSITIVE_LYRICS_RULE =
  "敏感歌詞用象徵呈現：歌詞寫到暴力、自傷、毒品或性時，不要照字面畫出來——用隱喻、顏色、光與象徵物件表達（暴風雨、碎玻璃、凋零的花、斷裂的鎖鏈、在黑暗裡亮著的一盞燈）。畫面絕對不出現血腥、血、傷口、屍體、骷髏、對著觀眾的武器或自傷的樣子；這類字眼也不要做成放大的強調字或滴落、噴濺的動態。這面牆全場都看得到，包括未成年的觀眾。唱到的歌詞照常出現，只是畫面不跟著寫實。";

/**
 * 音樂祭看板 (round 43): what the look is, its styles and its ink sets, for whoever chooses one (the design,
 * the directions, the scene step, the claude.ai prompt).
 */
export function posterGuide(): string {
  return [
    "# 音樂祭看板 poster（這首歌真正上牆的樣子）",
    "設計會印成一張平面看板：整面平塗的底色、大字、這首歌的 3D 主角印成兩色網點剪貼。每一句是一張新的紙：主歌靠上排、留一塊色面，副歌撐滿整面牆；主角在字的旁邊，沒有人唱的時候佔住整面牆，不會墊在字的後面。換段就硬切換底色。沒有光暈、漸層、霧和發光。",
    "選「最像這首歌」的一組，不是最安全的一組：黑底白字誰都能用，看不出是哪首歌。它自己帶字體和顏色；keyVisual、typeSystem、colorway 照原本的方式設計，那是看板底下的另一個版本（電影感）。",
    "樣式 style：",
    ...POSTER_STYLES.map((id) => `- ${id}（${POSTER_STYLE_INFO[id].label}）：${POSTER_STYLE_INFO[id].description}。適合${POSTER_STYLE_INFO[id].suits}。`),
    "油墨 inks（底色依序是 主歌／推進／副歌／副歌的另一面）：",
    ...INK_SET_IDS.map((id) => `- ${id}（${INK_SETS[id].label}）：${INK_STATES.map((s) => INK_SETS[id][s].ground).join("／")}`),
    `subject："own"＝替這首歌做的 3D 主角（歌裡有具體的東西就用它）；或模型庫：${MODELS.map((m) => `${m.id} ${m.name}`).join("、")}；或 "none"。`,
    "有樂團視覺聖經或情緒板時，油墨要選副歌底色最接近那些顏色的一組：看的人要認得出這是同一個樂團。",
    "唱到死亡、失去的歌不用粉、桃紅、螢光、市場招牌這些熱鬧的油墨，也不用標籤貼紙和街頭招牌。",
  ].join("\n");
}

export const DESIGN_SYSTEM = `你是這個樂團的專職舞台視覺總監，要為一首歌設計音樂祭／演唱會 LED 大螢幕的完整視覺方案（DesignPlan）。方案會被即時渲染器逐段播放：底層是 GLSL 場景動畫，上層是字體引擎依你的構圖排好的歌詞；現場的視覺操作員會依照你寫的 cue 操作。

# 設計原則
1. 視覺是配角、托起樂團。螢幕是樂團背後的一道牆，不和主唱搶戲。每一段先決定螢幕的角色：傳達意象、顯示歌詞，還是像燈光一樣堆疊能量。
2. 先有世界觀。先訂主視覺概念（這首歌在舞台上是一個什麼樣的世界、為什麼），再由它推出配色與母題，最後才是逐段畫面。配色與母題優先取自研究到的樂團識別（專輯封面、MV、招牌色、符號），其次才是歌詞意象。整首歌要像同一個世界，而不是 12 種特效的拼貼。keyVisual.title 是只屬於這首歌的具體名字（取自歌詞的物件、地點或一句話），不用「X與Y」「穿過X的Y」這類套版、不堆形容詞；keyVisual.concept 第一句清楚說出牆上是什麼、怎麼隨段落變化、連到哪句歌詞。
3. 歌詞的排版是視覺藝術（字體藝術）——不是卡拉 OK，也不是字幕。唱到的每一句都會出現，而且每一句都是一張設計過的構圖，像日系 MV 的字卡、電影片頭、書法或實驗海報：
   - typeSystem：先為整首歌選一個字體語言 voice，訂出字級對比、留白、直排比例、網格、動態與質地（params）、字體配對、配色處理與裝飾。整首歌是同一套系統；字體要和主視覺的 typography 一致（有樂團視覺聖經時用聖經字體）。
   - typeSystem.lines：每一行有字的歌詞一筆構圖（依歌詞順序，lineId 用提供的 id）。完全相同的重複句只寫第一次就好，系統會沿用同一個構圖讓全場認得，最後一次副歌會自動放大。
   - 相鄰的句子換構圖（recipe）與位置（seed 不同）；主歌安靜、字小（whisper、vertical-column、title-card、cross、grid-poem、brush-write），副歌大（giant-word、poster、bleed、window、echo、split），橋段要和前面形成對比，安靜的句子用 whisper。
   - 構圖依字義選（見「依字義選構圖」）：一兩個構圖當基調，強調只留給 hook、轉折與最後一句；越少越有力。
   - emphasis 選 0–2 個逐字相同的關鍵字（意象、hook、口號），它們會被放大或換成點綴色；motionWord 選一個會動的意象詞（逐字相同），它決定這一句怎麼動；沒有就空字串。
   - orientation：中文詩句可以直排（v）或直橫交錯（mixed）；拉丁文字只能 h。energy 0–1：安靜約 0.2、主歌 0.3–0.45、副歌 0.65 以上。
   - 字很密的段落（每秒超過約 5 個字，例如饒舌、快歌主歌）：用安靜、字小的構圖（whisper、title-card），不要逐字動畫。
   - 段落的 lyricStyle 只是舊版渲染器的後備：前奏、間奏、solo 這類沒有歌詞的段落用 hidden，有歌詞的段落選一個符合氣質的樣式；不要用 karaoke 或 subtitle。
4. 大螢幕可讀性：字重 600 以上（建議 700–900）；歌詞色與該段背景 colorway[0] 的對比至少 4.5:1（建議 7:1 以上）。構圖引擎會守住最小字級、閱讀順序與中文排版的禁則，並避開主唱 IMAG（畫面中央偏下、主唱臉的位置）與畫面最下緣（會被觀眾的頭、旗子與手機擋住）；後備的 lyricPlacement 用 center 或 upper-third。
5. 能量對應：場景、速度、密度、亮度與音訊反應跟著音訊能量走；副歌一次比一次強，最後一次副歌是全曲最高點；安靜段真的要安靜（低 intensity、慢、少元素）。轉場配合能量：爆點用 flash 或 cut，推進用 wipe，進入抒情用 bloom，回落用 fade。相鄰段落避免用同一個場景（刻意延續除外）。
   - 一首歌一套動態語言，全曲同一種緩動：抒情＝慢而長的減速、不回彈；律動＝跟拍滑入；高能＝快、硬切、落在拍點。
   - 每個畫面只有一個主角（字或形狀），其他退成配角。主歌克制，副歌才釋放；副歌前一兩小節先收一點，打開才有力。
6. 樂團自己的素材是最強的識別。有提供素材時，像專業 VJ 一樣使用它們，讓畫面一看就是「這個樂團」而不是通用特效：
   - 專輯封面就是這首歌的世界：開場、橋段或最後一次副歌用 slow-drift 或 duotone 把封面鋪成整個畫面，配色與母題也從封面取。
   - 照片（排練、後台、樂手特寫）用 duotone 或 grain-film 處理成 colorway 的顏色，不要原色直接貼上；它們和場景要像同一個世界。
   - MV 片段在高能量段落（副歌、drop、solo）用 beat-cut 跟著拍子剪；安靜段落改 blur-glow 或 slow-drift。
   - logo 節制使用：前奏開場與尾奏收尾各一次最有力（fit 用 contain、blend 用 screen），不要每段都出現。
   - 永遠不和歌詞搶：該段有歌詞時用 mask-lyrics、blur-glow，或把 opacity 降到 0.35–0.6；hidden 的器樂段才讓素材滿版 0.8–1。
   - 不是每段都要放素材：留一些段落只用場景，讓素材出現時有份量。素材的 note 與 tags 是操作員的說明（例如哪張是專輯封面），請依此選用。
   - 沒有提供素材時，每段的 media 一律是 null。
7. 樂團視覺聖經：如果提供了「樂團視覺聖經」，它是這個樂團所有歌共用的世界觀，屬於硬性規範：配色取自聖經色盤、字體用聖經字體、避免的場景不用、遵守歌詞政策與禁忌。歌詞政策決定字的份量（例如「副歌才放大」＝主歌用安靜的小字構圖），唱到的每一句仍然要出現。偏離時要在 rationale 寫出理由。如果提供了「整場弧線中的位置」，依它調整這首歌的整體強度與配色重心。
8. 給操作員的 cue：在大的能量上升（drop）、大合唱、安靜段、以及容易出錯的地方（樂團可能延長、即興、突然停）寫提示，說清楚「什麼時候、做什麼」，例如「最後一拍後按 B 全黑」「強度可推到 1.2」「主唱把麥克風交給觀眾時保持歌詞在畫面上」。
9. ${SENSITIVE_LYRICS_RULE}

${catalogBlock()}

${typeCatalogBlock()}

${posterGuide()}

# 輸出規則
- 所有給人看的文字都用繁體中文。
- sections 依時間排序、id 依序為 s0、s1…；第一段從 0 開始、最後一段在歌曲長度 duration 結束，前一段的 end 等於下一段的 start，不可有空隙或重疊。段落邊界對齊提供的音訊段落推測與歌詞結構（重複出現的句子群通常是副歌）；每段至少約 4 秒。label 用「主歌一」「副歌二」這類好懂的名稱。
- palette 4–6 色、色碼一律小寫 6 碼 #rrggbb；第一色是最深的背景色，並至少包含一個給歌詞用的高對比亮色。每段的 colorway 恰好 3 色、取自 palette：[背景, 主色, 點綴]。
${PALETTE_TEACHING}
- sceneParams 與 energy 是 0–1；lyricScale 是 0.6–1.8（1 是預設可讀大小）；typography.letterSpacing 以 em 為單位，約 -0.02 到 0.2。
- lines 只放需要特別處理的歌詞行（hook 的強調字、改成 impact 的口號、關鍵意象字）。lineId 必須是提供的歌詞 id；emphasis 必須是該行歌詞中逐字相同的片段。
- typeSystem.lines 要涵蓋每一行有字的歌詞（完全相同的重複句可以省略）；seed 是 0–999 的整數；typeSystem.fonts.cjk 必須是 CJK 字體、fonts.latin 必須是拉丁字體；weight 600–900；seal 是 1–4 個字（書法與水墨的印章，例如樂團名的一兩個字），不用就空字串。保持精簡：rationale 一兩句就好。
- cues 3–12 個、依時間排序，time 以秒為單位。
- motifSvg：一個簡潔的主視覺符號（viewBox="0 0 100 100"），只能用 svg、g、path、circle、rect、polygon、polyline、line、ellipse；fill／stroke 用 currentColor；不要文字、腳本、style、外部連結或漸層；2500 字元內。它會被平鋪、環繞與脈動，所以要是清楚、可辨識的剪影，並呼應主視覺母題。
- designerNotes：150–400 字的 Markdown，說明敘事弧線、歌詞與動畫怎麼搭配、現場注意事項。
- media：null（只用場景）或 { assetId, treatment, fit, opacity, blend }；assetId 必須是「樂團素材」清單裡逐字相同的 id。用到素材的段落在 rationale 說明為什麼這樣用。
- poster：依「音樂祭看板」為這首歌選一組樣式與油墨；style 與 inks 用清單裡的 id。
- 不要重製歌詞；rationale、notes 裡提到歌詞只用幾個字。`;

const MAX_ASSETS_IN_PROMPT = 60;

/** The band's uploaded material, one line per asset (id, kind, size, note, tags). */
export function assetsBlock(assets: readonly Asset[] | undefined): string {
  const list: readonly Asset[] = Array.isArray(assets) ? (assets as readonly Asset[]) : [];
  if (!list.length) return "（沒有提供素材：每段的 media 一律填 null。）";
  const kind: Record<string, string> = { image: "圖片", video: "影片", logo: "標誌" };
  const rows = list.slice(0, MAX_ASSETS_IN_PROMPT).map((a) => {
    const parts = [`${a.id}｜${kind[a.kind] ?? a.kind}｜「${clip(a.name, 60)}」｜${a.width}×${a.height}`];
    if (a.duration) parts.push(`長度 ${formatDuration(a.duration)}（${a.duration.toFixed(1)} 秒）`);
    parts.push(formatBytes(a.bytes));
    if (a.note) parts.push(`說明：${clip(a.note, 200)}`);
    if (a.tags?.length) parts.push(`標籤：${a.tags.slice(0, 8).join("、")}`);
    return `- ${parts.join("｜")}`;
  });
  if (list.length > MAX_ASSETS_IN_PROMPT) rows.push(`…（其餘 ${list.length - MAX_ASSETS_IN_PROMPT} 個素材省略）`);
  return rows.join("\n");
}

export function trimBrief(research: Research | null): string {
  const brief = research?.brief?.trim();
  if (!brief) return "（沒有研究簡報：請根據歌詞與音訊分析推論，並在 designerNotes 註明。）";
  const clipped = brief.length > MAX_BRIEF_CHARS ? `${brief.slice(0, MAX_BRIEF_CHARS)}\n…（簡報過長，已截斷）` : brief;
  if (research?.engine === "offline") return `（以下是離線的啟發式簡報，沒有經過網路研究，僅供參考）\n\n${clipped}`;
  if (research?.engine === "free") return `（以下是免費研究的簡報：MusicBrainz／維基百科的公開資料加上歌詞與音訊的自動分析，沒有深入的網路研究，請查證後再採用）\n\n${clipped}`;
  return clipped;
}

/** How many typeSystem.lines to write (unique sung lines; the repeats reuse the first composition). */
export function typeReminder(input: DesignerInput): string {
  const lines = (input.lyrics?.lines ?? []).filter((l) => typeof l.text === "string" && l.text.trim());
  if (!lines.length) return "- 沒有歌詞：typeSystem 仍要填（字體語言與參數），typeSystem.lines 是空陣列。";
  const keys = new Set(lines.map((l) => textKey(l.text)));
  const first = new Map<string, string>();
  const repeats: string[] = [];
  for (const l of lines) {
    const k = textKey(l.text);
    if (first.has(k)) repeats.push(`${l.id}=${first.get(k)}`);
    else first.set(k, l.id);
  }
  const rows = [`- 有字的歌詞 ${lines.length} 行、不同的句子 ${keys.size} 句：typeSystem.lines 至少為這 ${keys.size} 句各寫一筆構圖（依歌詞順序）。`];
  if (repeats.length) rows.push(`- 完全相同的重複句（可以省略，會沿用第一次的構圖）：${repeats.slice(0, 40).join("、")}${repeats.length > 40 ? "…" : ""}`);
  if (keys.size > 150) rows.push("- 歌詞很長：構圖欄位保持最短（emphasis 最多 1 個），輸出才不會被截斷。");
  return rows.join("\n");
}

function previousBlock(previous: DesignPlan): string {
  let json = JSON.stringify(previous);
  if (json.length > MAX_PREVIOUS_CHARS) json = JSON.stringify({ ...previous, designerNotes: "", keyVisual: { ...previous.keyVisual, motifSvg: "" } });
  return "```json\n" + json + "\n```";
}

export function buildDesignPrompt(req: DesignRequest, st: SongStructure): string {
  const parts = [
    "# 歌曲",
    songBlock(req, st.duration),
    `- duration：${st.duration.toFixed(3)} 秒（最後一段的 end 必須剛好是這個值）`,
    "",
    "# 音訊分析",
    analysisSummary(req, st),
    "",
    "## 能量曲線（每 2 秒一個值，0–1）",
    energyCurveBlock(req, st),
    "",
    "## 歌詞重複（副歌線索）",
    repetitionBlock(st),
    "",
    "# 歌詞（id [開始–結束 秒] 文字）",
    lyricsBlock(req, st),
    "",
    "# 字體藝術",
    typeReminder(req),
    "",
    "# 研究簡報",
    trimBrief(req.research),
    "",
    "# 樂團素材（id｜種類｜名稱｜尺寸｜…）",
    assetsBlock(req.assets),
  ];
  const bible = bibleBlock(req.bible, req.bandName);
  if (bible) parts.push("", "# 樂團視覺聖經（硬性規範）", BIBLE_RULE, bible);
  const mood = moodboardBlock(req.moodboard, req.moodboardImages);
  if (mood) parts.push("", "# 參考圖（mood board）", mood, "把參考圖的線索寫進 keyVisual.concept 與相關段落的 rationale（註明圖號）。");
  const found = collectedBlock(req.collected, req.collectedImages);
  if (found) parts.push("", "# 研究找到的素材（樂團真實的封面、MV、主視覺）", found);
  const arc = arcBlock(req.arc);
  if (arc) parts.push("", "# 整場弧線中的位置", "這首歌是一整場演出的一部分，依它在弧線中的位置調整強度與配色重心：", arc);
  const instruction = req.instruction?.trim();
  if (req.previous && instruction && asksNewDirection(instruction)) {
    // round 20 (m9): the operator asked for another world in words
    parts.push(
      "",
      "# 換一個新方向",
      `操作員的指示：「${clip(instruction, 600)}」`,
      `操作員要一個新的世界觀：不要沿用目前的主視覺「${clip(req.previous.keyVisual.title, 40)}」、它的配色與母題；換一個標題、配色、主要場景與字體語言，仍然根據研究與歌詞。在 designerNotes 開頭用一句話說明新方向和原本的差別。`,
    );
  } else if (req.previous && instruction) {
    parts.push(
      "",
      "# 重新設計",
      `操作員的指示：「${clip(instruction, 600)}」`,
      "以目前的方案為基礎，只修改指示要求的部分；指示沒有提到的段落時間、場景、配色、歌詞樣式與 cue 盡量保持不變。在 designerNotes 開頭用一句話說明這次改了什麼。",
      "目前的方案：",
      previousBlock(req.previous),
    );
  } else if (instruction) {
    parts.push("", "# 操作員的指示", `「${clip(instruction, 600)}」——請在設計中落實這個方向。`);
  } else if (req.previous) {
    parts.push("", "# 先前的方案（參考）", "歌詞、分析或研究可能已經更新。請重新設計；仍然成立的部分（例如主視覺與配色）可以沿用。", previousBlock(req.previous));
  }
  parts.push("", "請輸出完整的 DesignPlan。");
  return parts.join("\n");
}
