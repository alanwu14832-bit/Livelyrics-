// 「請設計師挑一張」: what the designer is told when it looks at a song's kept AI 背景圖 and says which
// one serves the stage best. The pure parts: the brief taken from the plan, the prompt, the labelled
// image blocks, the answer's schema and its strict reading. The call is `pickBackgroundStill`
// (index.ts); the job around it (who may ask, the lease, storing the answer) is
// `src/lib/server/ai-background-pick.ts`.
//
// What leaves the server: the stills themselves and a summary of the design the plan already holds —
// the key visual's concept, mood words, motifs and palette, and the canvas shape. Never the lyrics, the
// song's title, the artist, the album or the band's name: the concept is Claude's (or the offline
// designer's) own prose and may quote them (the offline designer opens with the hook in 「」), so those
// words are taken out of it before it is sent, and a mood word, motif or colour name that contains one
// is left out. The stills are named by their asset
// ids only (an asset's display name is the operator's to edit).

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { PICK_NOTE_MAX, PICK_SUMMARY_MAX, type AiBackgroundPickVerdict, type AiBackgroundShape } from "@/lib/ai-background";
import type { Project } from "@/lib/types";
import { ClaudeFailure } from "./claude";

/** One kept still as it is stored: its asset id and its bytes. */
export interface PickStill {
  id: string;
  image: { mediaType: "image/jpeg" | "image/png" | "image/webp"; data: string };
}

/** The design summary a pick is judged against. */
export interface PickBrief {
  concept: string;
  mood: string[];
  motifs: string[];
  palette: Array<{ hex: string; name: string; role: string }>;
  shape: AiBackgroundShape;
  /** round 36: the song shows its stills as the main picture (output.backdrop), not as the dim texture */
  plate?: boolean;
}

/** What the designer answered, read strictly. */
export interface PickAnswer {
  best: string;
  verdicts: AiBackgroundPickVerdict[];
  summary: string;
}

const CONCEPT_MAX = 300;
const HEX = /^#[0-9a-f]{6}$/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;
const PUNCTUATION = /[,，、。．.!！?？;；:：~～…—「」『』“”"()（）]+/;
const QUOTED = /[「『“"]([^「」『』“”"\n]{2,40})[」』”"]/g;

/** The phrases of a lyric line: split at punctuation, and at spaces next to CJK text (「Hey 跟著我唱」 → Hey, 跟著我唱). */
function lyricPhrases(line: string): string[] {
  const out: string[] = [];
  for (const part of line.split(PUNCTUATION)) {
    let latin: string[] = [];
    const flush = () => {
      if (latin.length) out.push(latin.join(" "));
      latin = [];
    };
    for (const token of part.split(/\s+/).filter(Boolean)) {
      if (CJK.test(token)) {
        flush();
        out.push(token);
      } else latin.push(token);
    }
    flush();
  }
  return out;
}

/**
 * Takes the song's own words out of a text: the title, artist, album and any further `names` (the
 * band's); whole lyric lines and their phrases; and anything the text itself puts in quotation marks
 * that the lyrics contain (a designer's concept quotes the hook that way). Names of one character and
 * unquoted phrases under four are left alone (they are ordinary words).
 */
export function privateWords(project: Pick<Project, "meta" | "lyrics">, names: readonly (string | null | undefined)[] = []): { scrub: (text: string) => string; has: (text: string) => boolean } {
  const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const replace = new Map<string, string>();
  const add = (word: string, min: number, to: string) => {
    if (Array.from(word).length >= min && !replace.has(word.toLowerCase())) replace.set(word.toLowerCase(), to);
  };
  add(clean(project.meta?.title), 2, "這首歌");
  add(clean(project.meta?.artist), 2, "樂團");
  for (const name of names) add(clean(name), 2, "樂團");
  add(clean(project.meta?.album), 2, "專輯");
  const lines = (project.lyrics?.lines ?? []).map((l) => clean(l?.text)).filter(Boolean);
  for (const line of lines) {
    add(line, 4, "（歌詞）");
    for (const phrase of lyricPhrases(line)) add(phrase, 4, "（歌詞）");
  }
  const lyrics = lines.join("\n").toLowerCase();
  const sung = (text: string) => lyrics.includes(clean(text).toLowerCase());
  // the longest first, so a line that contains the title goes as a line
  const words = [...replace.keys()].sort((a, b) => b.length - a.length);
  const pattern = words.length ? new RegExp(`[《〈]?(${words.map(escapeRe).join("|")})[》〉]?`, "giu") : null;
  const named = (text: string) => (pattern ? text.replace(pattern, (_m, word: string) => replace.get(word.toLowerCase()) ?? "") : text);
  return {
    scrub: (text) => named(text.replace(QUOTED, (quoted, inner: string) => (sung(inner) ? "（歌詞）" : quoted))),
    has: (text) => (!!pattern && text.search(pattern) >= 0) || (Array.from(clean(text)).length >= 4 && sung(text)) || [...text.matchAll(QUOTED)].some((m) => sung(m[1])),
  };
}

/** The plan's design summary for a pick, with the song's own words taken out (see the file header). */
export function pickBrief(project: Pick<Project, "meta" | "lyrics" | "plan">, opts: { shape?: AiBackgroundShape; names?: readonly (string | null | undefined)[]; plate?: boolean } = {}): PickBrief {
  const kv = project.plan?.keyVisual;
  const words = privateWords(project, opts.names);
  const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const list = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : [])
      .map(line)
      .filter((s) => s && !words.has(s))
      .slice(0, max);
  const palette = (Array.isArray(kv?.palette) ? kv.palette : [])
    .filter((p) => p && typeof p.hex === "string" && HEX.test(p.hex))
    .slice(0, 6)
    .map((p) => ({ hex: p.hex.toLowerCase(), name: words.has(line(p.name)) ? "" : line(p.name).slice(0, 24), role: words.has(line(p.role)) ? "" : line(p.role).slice(0, 16) }));
  return {
    concept: words.scrub(line(kv?.concept)).slice(0, CONCEPT_MAX),
    mood: list(kv?.moodKeywords, 6).map((s) => s.slice(0, 24)),
    motifs: list(kv?.motifs, 5).map((s) => s.slice(0, 32)),
    palette,
    shape: opts.shape ?? "landscape",
    ...(opts.plate ? { plate: true } : {}),
  };
}

/** The rules of the job: the same for every song (cached). */
export const PICK_SYSTEM = [
  "你是這個樂團專屬的舞台視覺設計師。現在的工作：看同一首歌的幾張 AI 生成背景圖，說哪一張最適合上台，並且逐張說值不值得留在舞台上。",
  "你只看得到附上的圖和這首歌的設計摘要；不要猜測歌名、歌詞或樂團，也不要提到它們。",
  "只輸出 JSON，不要任何其他文字。note 與 summary 用繁體中文，具體說你在圖上看到什麼（明暗、構圖、留給歌詞的空間），不要客套。",
].join("\n");

const SHAPE_LINE: Record<AiBackgroundShape, string> = { landscape: "16:9 橫式", portrait: "9:16 直式", square: "接近正方形" };

/** 「背景圖 1（id a1b2c3d4e5f6）」 */
export function pickLabel(id: string, index: number): string {
  return `背景圖 ${index + 1}（id ${id}）`;
}

/** The stills as content blocks, each under its label, placed before the prompt text. */
export function pickContent(stills: readonly PickStill[]): BetaContentBlockParam[] {
  return stills.flatMap((s, i): BetaContentBlockParam[] => [
    { type: "text", text: pickLabel(s.id, i) },
    { type: "image", source: { type: "base64", media_type: s.image.mediaType, data: s.image.data } },
  ]);
}

/** The prompt text of a pick: the design summary, how a still is used on stage, the ids, the answer's form. */
export function buildPickPrompt(brief: PickBrief, ids: readonly string[]): string {
  const colours = brief.palette.map((p) => `${p.hex}${p.name ? ` ${p.name}` : ""}${p.role ? `（${p.role}）` : ""}`).join("、");
  const design = [
    brief.concept ? `- 主視覺概念：${brief.concept}` : "",
    brief.mood.length ? `- 情緒：${brief.mood.join("、")}` : "",
    brief.motifs.length ? `- 母題：${brief.motifs.join("、")}` : "",
    colours ? `- 配色（依序是背景到點綴）：${colours}` : "",
    `- 畫布：${SHAPE_LINE[brief.shape]}`,
  ].filter(Boolean);
  return [
    "# 這首歌的設計（摘要）",
    ...design,
    "",
    "# 這些圖怎麼上台",
    brief.plate
      ? "- 圖會鋪在樂團後方的 LED 牆或投影幕上，是歌詞以外的主畫面：保留它自己的明暗和一半的顏色，另一半染上這首歌的配色，動畫的圖形疊在它上面。所以看的是整張圖成不成立（主體、層次、氣氛），以及顏色和這首歌的配色合不合。"
      : "- 圖會鋪在樂團後方的 LED 牆或投影幕上，在動畫的底下；舞台只取它的明暗，再染上這首歌的配色，所以看的是明暗結構和構圖，不是顏色準不準。",
    "- 歌詞會疊在圖的上面：圖上要有一塊平靜、偏暗的空間，字才站得住。",
    "- 圖上有文字、人臉、商標，或整張都是細碎的高對比細節，上台的效果都不好。",
    "",
    `# 附上的圖（${ids.length} 張，都是這首歌目前保留的背景圖）`,
    ...ids.map((id, i) => `- ${pickLabel(id, i)}`),
    "",
    "# 請回答",
    "挑出最適合上台的一張，並且逐張判斷。只輸出 JSON：best、verdicts、summary。",
    "- best：最適合的那一張的 id，逐字照抄上面的 id。",
    `- verdicts：上面的每一張各一筆，id 逐字照抄；keep 是這張值不值得留在舞台上（best 那一張是 true）；note 是一句繁體中文的理由，${PICK_NOTE_MAX} 個字以內。`,
    `- summary：一句繁體中文，說為什麼推薦那一張，${PICK_SUMMARY_MAX} 個字以內。`,
  ].join("\n");
}

/** The structured-output schema of one request: ids are a closed set, so the API holds the answer to them. */
export function pickAnswerSchema(ids: readonly string[]): z.ZodType {
  const id = z.enum(ids as [string, ...string[]]);
  return z.object({
    best: id.describe("最適合上台的那一張的 id"),
    verdicts: z.array(z.object({ id, keep: z.boolean().describe("值不值得留在舞台上"), note: z.string().describe(`一句繁體中文的理由，${PICK_NOTE_MAX} 個字以內`) })).describe("每一張圖各一筆"),
    summary: z.string().describe(`一句繁體中文的總結，${PICK_SUMMARY_MAX} 個字以內`),
  });
}

const AnswerShape = z.object({
  best: z.string(),
  verdicts: z.array(z.object({ id: z.string(), keep: z.boolean(), note: z.string() })),
  summary: z.string(),
});

/** One line, at most `max` characters (a longer sentence is cut with an ellipsis, never refused). */
function clampLine(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/**
 * Read Claude's answer for the stills `ids` (the ids that were sent, in order). Strict about what it
 * is about: `best` and every verdict must name a still that was sent, with exactly one verdict per
 * still; anything else throws ClaudeFailure in plain words and nothing is kept. The recommended still
 * is always worth keeping.
 */
export function parsePickAnswer(raw: unknown, ids: readonly string[]): PickAnswer {
  const parsed = AnswerShape.safeParse(raw);
  if (!parsed.success) throw new ClaudeFailure("設計師的回答不是約定的格式");
  const { best, verdicts, summary } = parsed.data;
  const sent = new Set(ids);
  if (!sent.has(best) || verdicts.some((v) => !sent.has(v.id))) throw new ClaudeFailure("設計師的回答提到了不在這次送出的圖片");
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  if (verdicts.length !== ids.length || byId.size !== ids.length) throw new ClaudeFailure("設計師沒有每一張圖都各給一個意見");
  const line = clampLine(summary, PICK_SUMMARY_MAX);
  const out = ids.map((id) => {
    const v = byId.get(id)!;
    return { id, keep: v.keep || id === best, note: clampLine(v.note, PICK_NOTE_MAX) };
  });
  if (!line || out.some((v) => !v.note)) throw new ClaudeFailure("設計師的回答少了理由");
  return { best, verdicts: out, summary: line };
}
