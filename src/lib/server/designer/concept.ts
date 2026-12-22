// The offline designer's words: the key-visual concept, its title, motifs and keywords. A concept is
// built from one of nine skeletons chosen by what the findings say (mood quadrant × genre family ×
// has-lyrics × energy shape × the chorus / hook) — a chant, a ballad, a story, a groove, two peaks, a
// slow build, a steady drive, an instrumental, a fragment — and every sentence slot is filled from
// the findings (imagery families, the emotion, the sing-along phrase, the public facts, the palette's
// colour names). No fixed coda; the BPM / arc sentence only when the analysis is confident. Titles
// come from imagery and emotion and are kept unique across the band's library.

import { formatTimeShort } from "@/lib/timeline";
import { artistKindLabel } from "@/lib/server/research/musicbrainz";
import type { PaletteEntry } from "./palette";
import { paletteWords } from "./palette-targets";
import type { Findings } from "./findings";
import { MOOD_VOCABULARY } from "./lexicon/moods";
import type { SongStructure } from "./structure";
import { hasDarkWord } from "@/lib/type/sensitive";
import { FORMS, type FormId as PieceId } from "@/lib/stage/monument/forms";
import { MATERIAL_LABEL, type MaterialId } from "@/lib/stage/monument/light";
import { libraryModel } from "@/lib/stage/sculpture/library";
import type { ImageryHit } from "./imagery";
import { artistWhere } from "./free-research";
import { isBallad } from "./scene-program";

export type SkeletonId = "fragment" | "instrumental" | "chant" | "ballad" | "story" | "groove" | "two-peaks" | "slow-build" | "steady";

/** Below this the audio analysis is not trusted: one minimal section, a warning instead of a plan. */
export const SHORT_SONG_SECONDS = 20;
/** The BPM / arc sentence needs a confident tempo and a song long enough to have an arc. */
export const CONFIDENT_BPM = 0.5;
export const ARC_MIN_DURATION = 60;

export interface ConceptContext {
  title: string;
  songTitle: string;
  artist: string;
  findings: Findings;
  structure: SongStructure;
  imagery: ImageryHit[];
  palette: PaletteEntry[];
  bpm: number;
  bpmConfidence: number;
  seed: number;
  hasLyrics: boolean;
}

const CHANT_GENRES = new Set(["punk", "metal", "hip-hop", "emo"]);
const STORY_GENRES = new Set(["folk", "jazz"]);
const GROOVE_GENRES = new Set(["city-pop", "rnb", "electronic", "indie-pop"]);
const CALM_EMOTIONS = new Set(["平靜內斂", "憂傷低迴"]);
const BRIGHT_EMOTIONS = new Set(["明亮激昂", "溫柔明亮"]);

const EMOTION_ADJ: Record<string, string> = {
  明亮激昂: "明亮而激昂",
  溫柔明亮: "溫柔而明亮",
  痛苦掙扎: "掙扎而熾烈",
  憂傷低迴: "憂傷而低迴",
  矛盾拉扯: "充滿拉扯",
  平靜內斂: "平靜而內斂",
};

function hookInfo(st: SongStructure): { text: string; repeats: number; units: number } | null {
  if (st.hookCluster == null) return null;
  const line = st.lines.find((l) => l.cluster === st.hookCluster);
  if (!line) return null;
  return { text: line.text, repeats: line.repeats, units: Array.from(line.text.replace(/\s+/g, "")).length };
}

/** Which skeleton a song gets: the first rule that fits, from the clearest evidence down. */
export function chooseSkeleton(c: ConceptContext): SkeletonId {
  const f = c.findings;
  const g = f.genre;
  const st = c.structure;
  if (st.duration < SHORT_SONG_SECONDS || st.silent) return "fragment";
  if (!c.hasLyrics) return "instrumental";
  const hook = hookInfo(st);
  // round 20: the one reconciled mood (a calm lyric on a track that explodes reads as the explosion)
  const emotion = f.mood.label;
  const chorusCount = st.sections.filter((s) => s.kind === "chorus").length;
  if ((g && CHANT_GENRES.has(g.id) && (hook?.repeats ?? 0) >= 3) || (hook && hook.repeats >= 4 && hook.units <= 6)) return "chant";
  const quiet = f.audio.quadrant === "dark-slow" || f.audio.quadrant === "gentle-float";
  if (quiet || (CALM_EMOTIONS.has(emotion) && (!g || g.motion === "soft" || g.id === "pop" || g.id === "rnb"))) return "ballad";
  // a power ballad: the genre and the words say ballad, the track builds to a loud chorus
  if (isBallad(f) && CALM_EMOTIONS.has(f.lyrics.emotion.label)) return "ballad";
  if ((g && STORY_GENRES.has(g.id)) || f.lyrics.pov.voice === "they" || (f.lyrics.pov.voice === "i-you" && f.lyrics.lineCount >= 10)) return "story";
  if ((g && GROOVE_GENRES.has(g.id)) || f.audio.quadrant === "warm-groove" || c.imagery[0]?.imagery.family.id === "dance") return "groove";
  // round 19: two climaxes or a build need a level that actually rises
  if (chorusCount >= 2 && BRIGHT_EMOTIONS.has(emotion) && f.audio.contrast >= 0.4 && !st.flat) return "two-peaks";
  if ((f.audio.quadrant === "release" || f.audio.shape === "rising") && !st.flat) return "slow-build";
  return "steady";
}

/** A Latin name inside Chinese text gets a space on its Latin side(s): 「說 Livelyrics Band 是」. */
export function latinPad(name: string): string {
  const head = /^[A-Za-z0-9]/.test(name) ? ` ${name}` : name;
  return /[A-Za-z0-9.]$/.test(name) ? `${head} ` : head;
}

const quote = (s: string) => `「${s}」`;

/** What the public facts say about the artist and the genre, in one of three phrasings. */
function factSentence(c: ConceptContext, variant: number): string {
  const f = c.findings;
  const g = f.genre;
  if (!g) return "";
  const a = f.info?.musicbrainz?.artist;
  const who = latinPad(c.artist || "這個樂團");
  const kind = artistKindLabel(a?.type);
  const where = a ? artistWhere(a) : "";
  // round 28 (N2/m2): what the palette really is — colour words derived from the built OKLCH values, never a
  // promised template — and no claim that the band's own visual grammar was found: the genre's convention is the genre's
  const built = paletteWords(c.palette);
  const colours = built ? `配色用${built}` : "";
  switch (variant % 3) {
    case 0:
      return `公開資料說${who}是${where}${g.label}${kind}，所以配色從${g.label}出發${colours ? `：${built}` : ""}。`;
    case 1:
      return `${who}是${where}${g.label}${kind}（${f.genres[0]?.evidence[0] ?? "公開資料"}）：${g.why}${colours ? `${colours}。` : ""}`;
    default:
      return `曲風是${g.label}，${colours || "配色"}取這個曲風的慣例，不是${who}自己的視覺語法。`;
  }
}

/** The palette in words, in one of five phrasings; the names never collide (palette.ts). */
function paletteSentence(c: ConceptContext, skeleton: SkeletonId, variant: number): string {
  void variant; // (round 29: the phrasing follows its own bits of the seed)
  const [bg, p1, p2] = [c.palette[0]?.name, c.palette[1]?.name, c.palette[2]?.name];
  if (!bg || !p1 || !p2) return "";
  // round 20: the background is usually the primary's darkest shade (深夜洋紅 under 洋紅): call it the
  // near-black ground then, never 「大片的深夜洋紅，洋紅很省地用」
  const shade = bg.includes(p1) || p1.includes(bg);
  const ground = shade ? `近乎全黑的底` : bg;
  if (skeleton === "ballad") return `大片${shade ? ground : `的${bg}`}，${p1}很省地用，${p2}只留給最亮的那一句。`;
  if (skeleton === "slow-build" || skeleton === "instrumental") return `${shade ? "從近乎全黑起手" : `${bg}打底`}，${p1}是慢慢累積的光，${p2}只在爆開的那一刻出現。`;
  if (skeleton === "chant") return shade ? `配色只有三個角色：黑、${p1}、${p2}，像一張影印的傳單。` : `配色只有三個角色：${bg}、${p1}、${p2}，像一張影印的傳單。`;
  // round 29: five phrasings picked by the seed (a set of songs in similar colours must not repeat one sentence)
  const ground2 = shade ? ground : `${bg}的底`;
  switch ((c.seed >>> 11) % 5) {
    case 0:
      return `以${p1}與${p2}為主色，在${shade ? ground : `${bg}的背景`}上發光。`;
    case 1:
      return `${ground2}、${p1}的光、${p2}的點綴，整首歌只有這三種顏色在說話。`;
    case 2:
      return `${p1}是站在畫面裡的那一個，${p2}是會動的那一個，${ground2}留給安靜的時候。`;
    case 3:
      return `${p1}撐起整張畫面，${p2}只出現在需要眼睛停下來的地方，其餘都留給${shade ? ground : bg}。`;
    default:
      return `色彩很克制：${p1}為主、${p2}為輔，${ground2}不搶戲。`;
  }
}

/** 約 120 BPM、能量起伏好幾次、最高點在 0:48 — only when the tempo is confident and the song long enough. */
function arcSentence(c: ConceptContext): string {
  const f = c.findings;
  // (round 19: a near-silent file's "tempo" is the noise floor's)
  if (c.structure.silent || !(c.bpm > 0) || !(c.bpmConfidence >= CONFIDENT_BPM) || c.structure.duration < ARC_MIN_DURATION) return "";
  const peak = f.audio.peakAt != null && f.audio.contrast >= 0.2 ? `，最高點在 ${formatTimeShort(f.audio.peakAt)}` : "";
  return `約 ${c.bpm} BPM，能量${f.audio.shapeLabel}${peak}。`;
}

/** The imagery names of the song, 「夜色」「遠方」 (two at most for a sentence). */
function images(c: ConceptContext): [string | null, string | null] {
  const names = c.imagery.map((h) => h.imagery.name);
  return [names[0] ?? null, names[1] ?? null];
}

/** The phrase the crowd sings back, when the research found one that is not a bare chant. */
function singalong(c: ConceptContext): string | null {
  const p = c.findings.hints.singalong.find((x) => !x.chant) ?? c.findings.hints.singalong[0];
  return p ? p.text : null;
}

function povClause(c: ConceptContext): string {
  switch (c.findings.lyrics.pov.voice) {
    case "we":
      return "唱的是「我們」，字要大到後排也能跟著唱";
    case "i-you":
      return "像寫給一個人的信，字一句一句親密地出現";
    case "you":
      return "一直在呼喚一個「你」，畫面留一道光給那個位置";
    case "i":
      return "是內心的獨白，字安靜地出現";
    case "they":
      return "說的是別人的故事，歌詞當旁白";
    default:
      return "字跟著意象走";
  }
}

/** The opening sentence of each skeleton. */
function opening(c: ConceptContext, skeleton: SkeletonId): string {
  const f = c.findings;
  const [a, b] = images(c);
  const T = quote(c.title);
  const song = `〈${c.songTitle || "這首歌"}〉`;
  // round 20: the one reconciled mood (never 「一首安靜的歌…整首歌明亮而激昂」)
  const adj = f.mood.source === "lyrics" ? EMOTION_ADJ[f.mood.label] : f.mood.adj;
  const peak = f.audio.peakAt != null ? formatTimeShort(f.audio.peakAt) : null;
  const vocab = MOOD_VOCABULARY[f.audio.quadrant];
  switch (skeleton) {
    case "fragment":
      if (c.structure.silent)
        return `這個音檔幾乎沒有聲音：${T}只是一個安靜、單一的畫面（${a ? `${quote(a)}的` : ""}${vocab.motifs[0]}），沒有段落、也沒有高潮，等有聲音的音檔上傳後再重新設計。`;
      return `這段音檔只有 ${Math.round(c.structure.duration)} 秒，分析不可靠：${T}只是一個安靜、單一的畫面（${a ? `${quote(a)}的` : ""}${vocab.motifs[0]}），等完整的音檔上傳後再重新設計。`;
    case "instrumental":
      return `沒有歌詞的歌，畫面就是主唱。${T}把${f.genre ? `${f.genre.label}的${f.genre.motifs[0]}` : vocab.motifs[0]}做成一道會呼吸的光：安靜的段落只剩一條線${c.structure.flat ? "，整首歌的音量都差不多，光就一直維持同樣的呼吸，不硬造高潮" : peak ? `，${peak} 的最高點才撐滿整面牆` : "，最高點才撐滿整面牆"}。`;
    case "chant": {
      const phrase = singalong(c);
      return `這是一首要全場一起喊的歌。${T}不講故事，只有${phrase ? `一句話：${quote(phrase)}` : "口號"}——${a ? `${quote(a)}是它的質地，` : ""}字比畫面重要，每一次口號都用同一個構圖讓全場認得。`;
    }
    case "ballad": {
      const held = `${a && b ? `${quote(a)}與${quote(b)}` : a ? quote(a) : "很少的光"}留在很暗的底色裡`;
      // a power ballad (the track builds to a loud chorus) is not 「一首安靜的歌」
      if (!f.mood.calm) return `${T}是一首抒情歌的畫面：${held}，${povClause(c)}；副歌${peak ? `（${peak}）` : ""}才讓光漲上來。`;
      return `${T}是一首安靜的歌該有的畫面：${held}，${povClause(c)}${adj ? `，整首歌${adj}` : ""}。`;
    }
    case "story":
      return `${song}像在說一個故事：${povClause(c)}。${T}讓畫面當場景而不是特效——${a && b ? `${quote(a)}與${quote(b)}是道具` : a ? `${quote(a)}是道具` : "光是道具"}，歌詞是旁白。`;
    case "groove":
      return `${T}跟著拍子走：${a && b ? `${quote(a)}與${quote(b)}在律動裡閃爍` : a ? `${quote(a)}在律動裡閃爍` : "光在律動裡閃爍"}，畫面是舞池的燈，不是佈景${adj ? `；歌詞${adj}` : ""}。`;
    case "two-peaks":
      return `${T}把${song}做成兩次高潮：第一次副歌讓${a ? quote(a) : "光"}亮起來，第二次才把${b ? quote(b) : "整面牆"}整個打開${adj ? `——歌詞${adj}，畫面也要跟上` : ""}。`;
    case "slow-build":
      return `${song}從安靜開始${peak ? `，一路堆到 ${peak} 才真正爆開` : "，一路往上堆"}；${T}是爆開之前所有的忍耐：${a ? `${quote(a)}先只是一點` : "光先只是一點"}${b ? `，${quote(b)}慢慢填滿整面牆` : "，慢慢填滿整面牆"}。`;
    default:
      return `${T}把${song}做成一面穩定推進的牆：${a ? `${quote(a)}是底` : `${vocab.motifs[0]}是底`}${b ? `，${quote(b)}是節拍` : "，節拍是線條"}${adj ? `，歌詞${adj}` : ""}。`;
  }
}

/** How the verses and the choruses behave, per skeleton (never a singer for an instrumental). */
function roleSentence(c: ConceptContext, skeleton: SkeletonId): string {
  const st = c.structure;
  const chorusCount = st.sections.filter((s) => s.kind === "chorus").length;
  const phrase = singalong(c);
  switch (skeleton) {
    case "fragment":
      return "畫面不閃、不切，歌詞（如果有）小而安靜。";
    case "instrumental":
      return "安靜的段落讓畫面退後，能量高的段落讓光與節拍一起撐開；不需要留歌詞的位置。";
    case "chant":
      return `主歌退成小字，${chorusCount ? "副歌每一次都是巨字口號" : "能量最高的段落用巨字"}；主唱把麥克風交給觀眾時，${phrase ? quote(phrase) : "口號"}留在畫面上。`;
    case "ballad":
      return `主歌的字小而安靜、避開主唱；${chorusCount ? "副歌放大但不閃" : "最亮的一句放大但不閃"}，整首歌不閃白、不硬切。`;
    case "story":
      return "每一句歌詞是一張排好的構圖，像翻一本書；畫面不解釋歌詞，只給場景。";
    case "groove":
      return `主歌的字跟著拍子滑入，${chorusCount ? "副歌放大讓全場跟唱" : "最亮的段落放大讓全場跟唱"}${phrase ? `——${quote(phrase)}是大家會一起唱的那句` : ""}。`;
    case "two-peaks":
      return `主歌讓畫面退後、把空間留給主唱；${chorusCount >= 2 ? "兩次副歌用同一個構圖，第二次放大" : "副歌放大"}${phrase ? `，${quote(phrase)}是全場一起唱的那句` : ""}。`;
    case "slow-build":
      return `前半的歌詞都是小字，${chorusCount ? "最後一次副歌" : "最高點"}才讓字變成畫面的主角；爆開之前的每一秒都要忍住。`;
    default:
      return `主歌小而穩，${chorusCount ? "副歌一次比一次亮" : "能量最高的段落最亮"}${phrase ? `，${quote(phrase)}這句讓全場跟唱` : ""}。`;
  }
}

/** The key-visual concept for the plan (繁中, several sentences, no fixed coda). */
export function buildConcept(c: ConceptContext, skeleton = chooseSkeleton(c)): string {
  const variant = (c.seed >>> 5) % 3;
  const parts = [opening(c, skeleton), skeleton === "fragment" ? "" : factSentence(c, variant), paletteSentence(c, skeleton, variant), roleSentence(c, skeleton), arcSentence(c)];
  // a Latin name at the start of a sentence needs no leading space
  return parts.map((p) => p.replace(/^\s+/, "")).filter(Boolean).join("");
}

// ---------------------------------------------------------------------------
// round 24 (N9 + N4): one clear sentence — what is on the wall, how it changes, which words it serves
// ---------------------------------------------------------------------------

/** The offline composer's forms as a thing on the wall. */
const FORM_THING: Record<string, string> = {
  horizon: "地平線上的一個圓",
  pillars: "一排佇立的碑",
  orbits: "幾道繞著一顆星的軌道",
  strata: "一層層的山脈",
  bars: "一組印刷的斜線",
  brush: "一筆墨畫成的圓",
  ribbons: "幾條交錯的光帶",
  threads: "一片落下的光絲",
  beams: "幾道交叉的探照燈光束",
  crowd: "一排排舉起手的人群剪影",
  skyline: "一排亮著窗的城市天際線",
  dust: "一團漂浮的微塵",
  burst: "一個點放射出去的光芒",
  hall: "一條燈管一路退進深處的長廊",
  gate: "一座立在反光地面上的光之門",
  spheres: "幾顆被側光照亮的懸浮球體",
  blocks: "一片斜光下高低起伏的方塊",
};

export interface WallFacts {
  /** the scene program's title and recipe (offline: form/texture/motion#salt) */
  title: string;
  recipe?: string;
  chorusCount: number;
  /** the song has a section that leads into a chorus (a build) */
  builds: boolean;
  /** round 28 (m5): nothing repeats; its one 「chorus」 is the song's most intense line (a climax, not a hook) */
  climaxOnly?: boolean;
}

/** The thing the wall shows, in words. */
export function wallThing(w: Pick<WallFacts, "title" | "recipe">): string {
  const form = /^([a-z]+)\//.exec(w.recipe ?? "")?.[1];
  // round 41: a model is the thing itself — its note opens with it (「一盞掛著的紙燈籠」)
  const model = form === "model" ? libraryModel(/^model\/([a-z-]+)/.exec(w.recipe ?? "")?.[1] ?? "") : null;
  if (model) return model.note.split(/[，：；。]/)[0];
  // round 42: a piece is named by its material and form (「一件液態銀的緞帶」)
  const piece = form === "piece" ? /^piece\/([a-z]+)\/([a-z]+)/.exec(w.recipe ?? "") : null;
  if (piece && piece[1] in FORMS && piece[2] in MATERIAL_LABEL) return `一件巨大的${MATERIAL_LABEL[piece[2] as MaterialId]}${FORMS[piece[1] as PieceId].name}`;
  return (form && FORM_THING[form]) || `「${w.title}」`;
}

/**
 * The key visual's lead sentence: 「title」：the thing on the wall, what it does in the verses and how
 * the chorus opens it, tied to the phrase the crowd sings (or the song's last plain line).
 */
export function wallSentence(c: ConceptContext, skeleton: SkeletonId, w: WallFacts): string {
  const thing = wallThing(w);
  const T = quote(c.title);
  const f = c.findings;
  const phrase = singalong(c);
  // the title is often the hook itself: then the chorus says 「這一句」, not the title a second time
  const hook = phrase && !hasDarkWord(phrase) ? (normalizeTitle(phrase) === normalizeTitle(c.title) ? "這一句" : quote(phrase)) : null;
  if (skeleton === "fragment") {
    // round 28 (m7): a silent or very short file has no energy to reason about; name the form that is on the wall
    const lead = c.structure.silent ? "這個音檔幾乎沒有聲音" : `這段音檔只有 ${Math.round(c.structure.duration)} 秒，分析不可靠`;
    return `${lead}：${T}牆上只有${thing}，安靜、單一，沒有段落、也沒有高潮；等${c.structure.silent ? "有聲音" : "完整"}的音檔上傳後再重新設計。`;
  }
  if (skeleton === "instrumental") {
    const peak = f.audio.peakAt != null && !c.structure.flat ? `，到 ${formatTimeShort(f.audio.peakAt)} 撐滿整面牆` : "，一直加到最滿";
    return `${T}：牆上只有${thing}，沒有字，它隨著歌一層一層加上去${peak}。`;
  }
  const short = `「${w.title}」`;
  const v = (c.seed >>> 9) % 3;
  const small = ["小小地、安靜地站著", "退得很小，只佔畫面的一小塊", "安靜地待在畫面的一角"][v];
  const verse = w.builds ? `主歌時它${small}，進${w.climaxOnly ? "最強烈的那一句" : "副歌"}前慢慢長大` : `主歌時它${small}`;
  let chorus: string;
  if (/^model\//.test(w.recipe ?? "") && w.chorusCount && !w.climaxOnly) {
    const at = hook ? `唱到${hook}` : "";
    chorus = [`副歌${at}時光整個打開，${short}站到最前面`, `${at ? `${at}，` : "副歌一到，"}${short}整個亮起來，過了副歌再換到畫面的另一邊`, `副歌${at}時${short}長到最高、最亮，一次比一次靠近`][v];
  } else if (!w.chorusCount) chorus = `唱到最亮的那一段才長到最大${hook ? `，${hook}留在畫面上` : ""}`;
  else if (w.climaxOnly) chorus = `整首沒有重複的副歌，唱到最強烈的那一句時${short}才長到最大，不閃白、不硬切`;
  else if (skeleton === "chant") chorus = `每喊一次${hook ?? "口號"}${short}就放大一次，最後一次越出整面牆`;
  else if (skeleton === "ballad") chorus = `${hook ? `唱到${hook}` : "副歌"}${short}才慢慢漲滿畫面，整首不閃白、不硬切`;
  else if (w.chorusCount >= 2) {
    const at = hook ? `唱到${hook}` : "";
    chorus = [`副歌${at}時${short}放大到越出畫面，一次比一次大`, `副歌每回來一次，${short}就再長一圈，最後一次撐出畫面的邊`, `${at ? `${at}，` : ""}第一次副歌${short}打開，第二次再往外多開一層`][v];
  } else chorus = `副歌${hook ? `唱到${hook}` : ""}時${short}打開整面牆`;
  return `${T}：牆上只有${thing}，${verse}；${chorus}。`;
}

/** The concept with the wall sentence first; the palette and (confident) arc sentences follow. */
export function wallConcept(c: ConceptContext, skeleton: SkeletonId, w: WallFacts): string {
  const variant = (c.seed >>> 5) % 3;
  // the colours come from the song's own image when it sings one in plain words
  const image = c.imagery.find((h) => h.words.some((x) => !hasDarkWord(x)))?.imagery.name;
  const palette = skeleton === "fragment" ? "" : paletteSentence(c, skeleton, variant);
  const fact = skeleton === "fragment" ? "" : factSentence(c, variant);
  // one claim about where the colours come from: the genre's (the fact sentence says so) or the song's image
  const parts = [wallSentence(c, skeleton, w), fact, image && palette && !fact.includes("配色") ? `顏色從歌裡的「${image}」來：${palette}` : palette, arcSentence(c)];
  return parts.map((p) => p.replace(/^\s+/, "")).filter(Boolean).join("");
}

// ---------------------------------------------------------------------------
// title
// ---------------------------------------------------------------------------

const EMOTION_TITLES: Record<string, (a: string) => string[]> = {
  明亮激昂: (a) => [`燒起來的${a}`, `${a}全開`, `${a}大聲一點`],
  溫柔明亮: (a) => [`微光裡的${a}`, `${a}慢慢亮`, `給${a}的信`],
  痛苦掙扎: (a) => [`撞開${a}`, `${a}的裂縫`, `${a}碎成光`],
  憂傷低迴: (a) => [`${a}未眠`, `留不住的${a}`, `${a}還在下`],
  矛盾拉扯: (a) => [`兩種${a}`, `${a}的另一面`, `${a}之間`],
  平靜內斂: (a) => [`安靜的${a}`, `${a}的留白`, `一盞${a}`],
};

function normalizeTitle(t: string): string {
  return t.replace(/[\s（）()「」]/g, "").toLowerCase();
}

/**
 * Round 24 (N9): title patterns that read as a template, not as this song (「穿過夜色的遠方」「雨之後的
 * 夜色」「把燈火留在遠方」, a numbered repeat). A title never matches one.
 */
export const TEMPLATE_TITLE_PATTERNS: readonly RegExp[] = [/^.{1,4}與.{1,4}$/, /^穿過/, /之後的/, /落在/, /^把.+留在/, /^.{1,4}裡的.{1,4}$/, /・\d+$/, /的回聲$/, /進行式$/];

const LEAD_WORDS = /^(?:我們?|你們?|他們?|她們?|就算|如果|後來|以為|因為|所以|但是|可是|還是|只是|誰|在|像|就|和|跟|再|也|都|又|才)/;
const TAIL_WORDS = /(?:了|的|嗎|呢|吧|啊|著|過)$/;
const CHANT_ONLY_TITLE = /^(?:\s*(?:hey|oh+|yeah|woah|whoa|la+|na+|ooh+)[\s!,.]*)+$/i;

function han(s: string): number {
  return Array.from(s).filter((ch) => /\p{Script=Han}/u.test(ch)).length;
}

/**
 * Round 24 (N9): a title is a concrete fragment the song sings — a phrase between its pauses, 3–8
 * characters (2–5 Latin words), never from a dark line, never the song's own title — scored by the
 * song's strongest images in plain words, the hook and the chorus, best first.
 */
export function lyricTitleCandidates(c: ConceptContext): string[] {
  const plain = c.imagery.filter((h) => h.words.some((w) => !hasDarkWord(w)));
  const imageWords = plain.flatMap((h, i) => h.words.filter((w) => !hasDarkWord(w)).map((w) => [w, i] as const));
  const song = normalizeTitle(c.songTitle);
  const hook = c.structure.hookCluster;
  const scored = new Map<string, number>();
  c.structure.lines.forEach((l, order) => {
    if (!l.text || hasDarkWord(l.text) || CHANT_ONLY_TITLE.test(l.text)) return;
    for (const raw of l.text.split(/[，,、。！？!?；;：:]+|\s{1,}(?=\p{Script=Han})|(?<=\p{Script=Han})\s+/u)) {
      const chunk = raw.trim().replace(/^["'「『]|["'」』]$/g, "");
      if (!chunk) continue;
      const cjk = han(chunk);
      const words = chunk.split(/\s+/).filter(Boolean).length;
      const ok = cjk ? cjk >= 3 && cjk <= 8 && cjk === Array.from(chunk.replace(/\s/g, "")).length : words >= 2 && words <= 5 && chunk.length <= 28;
      if (!ok || normalizeTitle(chunk) === song || song.includes(normalizeTitle(chunk))) continue;
      let score = 0;
      for (const [w, rank] of imageWords) if (chunk.toLowerCase().includes(w.toLowerCase())) score = Math.max(score, 4 - Math.min(3, rank));
      if (l.cluster === hook && hook != null) score += 2;
      if (l.repeats >= 2) score += 1;
      if (cjk >= 4 && cjk <= 6) score += 1;
      if (cjk && LEAD_WORDS.test(chunk)) score -= 3;
      if (cjk && TAIL_WORDS.test(chunk)) score -= 1;
      if (!cjk && /^(?:i|you|we|and|so|the|oh|where|when)\b/i.test(chunk)) score -= 1;
      score -= order * 0.01;
      const prev = scored.get(chunk);
      if (prev == null || score > prev) scored.set(chunk, score);
    }
  });
  return [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).filter((t) => !TEMPLATE_TITLE_PATTERNS.some((re) => re.test(t)));
}

/** Title candidates, most fitting first: the song's own phrases, then (no usable lyric) its imagery and mood. */
export function titleCandidates(c: ConceptContext, skeleton: SkeletonId): string[] {
  // round 22 (N8): a title never names an image the song only reached through dark words (凋零 for
  // 血滴, 碎片 for 刀片: 「把凋零留在碎片」) — only images it also sings in plain words
  const plain = c.imagery.filter((h) => h.words.some((w) => !hasDarkWord(w))).map((h) => h.imagery.name);
  const [a, b] = [plain[0] ?? null, plain[1] ?? null];
  const f = c.findings;
  const out: string[] = [];
  const add = (t: string) => {
    const n = Array.from(t).length;
    if (n >= 2 && n <= 12 && !out.includes(t)) out.push(t);
  };
  const phrase = singalong(c);
  if (skeleton === "chant" && phrase && Array.from(phrase).length <= 8 && !/\s/.test(phrase) && normalizeTitle(phrase) !== normalizeTitle(c.songTitle)) add(phrase);
  for (const t of lyricTitleCandidates(c)) add(t);
  // no usable lyric (every line dark, an instrumental): the song's own title when it is a plain image
  if (c.songTitle && !hasDarkWord(c.songTitle) && Array.from(c.songTitle).length <= 12) add(c.songTitle);
  const emotion = EMOTION_TITLES[f.lyrics.emotion.label];
  if (a && emotion) for (const t of emotion(a)) add(t);
  if (b && emotion) for (const t of emotion(b)) add(t);
  for (const t of MOOD_VOCABULARY[f.audio.quadrant].titles) add(t);
  return out.filter((t) => !TEMPLATE_TITLE_PATTERNS.some((re) => re.test(t)));
}

/** The first candidate not already used in the library; the last resort numbers the first one. */
export function makeTitle(c: ConceptContext, skeleton: SkeletonId, taken: readonly string[] = []): string {
  const used = new Set(taken.map(normalizeTitle));
  const cands = titleCandidates(c, skeleton);
  const free = cands.find((t) => !used.has(normalizeTitle(t)));
  if (free) return free;
  const base = cands[0] ?? MOOD_VOCABULARY[c.findings.audio.quadrant].titles[0];
  const nums = ["二", "三", "四", "五", "六", "七", "八", "九"];
  for (let n = 2; n < 50; n++) {
    const t = `${base}（${nums[n - 2] ?? n}）`;
    if (!used.has(normalizeTitle(t))) return t;
  }
  return base;
}

// ---------------------------------------------------------------------------
// motifs, keywords
// ---------------------------------------------------------------------------

/** The song's motifs: its imagery families and its genre (findings), then the mood lexicon; never a fixed filler. */
export function conceptMotifs(f: Findings, max = 4): string[] {
  const out = [...f.hints.motifs];
  for (const m of MOOD_VOCABULARY[f.audio.quadrant].motifs) {
    if (out.length >= Math.max(2, max)) break;
    if (!out.includes(m)) out.push(m);
  }
  return out.slice(0, max);
}

/**
 * Mood keywords (the 「情緒」 row): the one reconciled mood, then the sound's own mood words — never the
 * images or the genre (round 20: 「平靜內斂、爆發釋放、雨、夜色、流行」 was five things, two of them at odds).
 */
export function conceptKeywords(f: Findings, max = 4): string[] {
  const out: string[] = [];
  for (const k of [...f.hints.keywords, ...MOOD_VOCABULARY[f.audio.quadrant].keywords]) {
    // 「爆發」 after 「爆發釋放」 says nothing new
    if (k && !out.some((o) => o.includes(k) || k.includes(o))) out.push(k);
  }
  return out.slice(0, max);
}
