// 音樂祭看板 (round 43): what the operator's words, and a show's arc, ask of a poster when no Claude reads them.
// A poster is one style, one set of inks and one thing for the whole song, so 「副歌更熱血」 and 「主歌用直排」 move
// the whole song's. What the words say nothing about stays the operator's pick. Deterministic.

import { INK_SET_IDS, INK_SETS, type InkSetId } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { libraryModel } from "@/lib/stage/sculpture/library";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import type { DesignPlan } from "@/lib/types";
import { hexToHsl, hueDistance } from "./color";
import { parseInstruction } from "./instruction";
import { FESTIVE, givenInks, isGrave, rankStyles, SOBER, type PosterInput } from "./poster-choice";
import { sculptureWish } from "./sculpture-choice";

/** Said (and looked for by the design overview) when an instruction was understood and the wall is what it was. */
export const CINEMA_ONLY = "這個指示只改了電影感；牆上的看板沒有變，風格與墨色可以在「畫面風格」直接換。";
/** …when there was nothing to change at all, */
export const ALREADY_SO = "看板已經是這樣了：牆上的看板沒有變。";
/** …and when the words would switch the poster off, which no run does (`same`: nor did it change the wall otherwise). */
export const switchNote = (same: boolean) => `${same ? "牆上的看板沒有變" : "看板沒有關掉"}：要換回原本的設計，請在「畫面風格」選「電影感」。`;
/** One of the sentences above: they are repeated where only a run's result is read. */
export const isWallNote = (message: string): boolean => [CINEMA_ONLY, ALREADY_SO, switchNote(true), switchNote(false)].includes(message);

// ---------------------------------------------------------------------------
// names
// ---------------------------------------------------------------------------

/** What people call them besides the labels on the panel. */
const STYLE_WORDS: Partial<Record<PosterStyle, readonly string[]>> = { print: ["網點"], labels: ["標籤", "貼紙"], collage: ["撕紙", "拼貼"], matrix: ["點陣", "燈牌"], showtime: ["招牌", "秀場"], wave: ["波浪"], concrete: ["直排", "直書"], monolith: ["頂天"] };
const INK_WORDS: Partial<Record<InkSetId, readonly string[]>> = { acid: ["螢光"], blush: ["酒紅", "粉紅", "粉色"], show: ["桃金"], peach: ["蜜桃"] };

type Name = { word: string; label: boolean; style?: PosterStyle; inks?: InkSetId };
/** Longest first: 「水泥直排」 is a style, 「水泥」 an ink set; 「夜行燈牌」 are inks, 「燈牌」 a style; 「螢光棒」 is neither. */
const NAMES: readonly Name[] = [
  { word: "螢光棒", label: false },
  ...POSTER_STYLES.flatMap((style): Name[] => [{ word: POSTER_STYLE_INFO[style].label, label: true, style }, ...(STYLE_WORDS[style] ?? []).map((word) => ({ word, label: false, style }))]),
  ...INK_SET_IDS.flatMap((inks): Name[] => [{ word: INK_SETS[inks].label, label: true, inks }, ...(INK_WORDS[inks] ?? []).map((word) => ({ word, label: false, inks }))]),
].sort((a, b) => b.word.length - a.word.length);

const blank = (s: string) => "　".repeat(s.length);

/** The styles and ink sets a text names, in the order they are said; the text without the names on the panel (`rest`), and without any (`left`). */
function readNames(text: string): { named: Name[]; rest: string; left: string } {
  const hits: Array<Name & { at: number }> = [];
  let left = text;
  let rest = text;
  for (const n of NAMES)
    for (let at = left.indexOf(n.word); at >= 0; at = left.indexOf(n.word)) {
      const cut = (s: string) => s.slice(0, at) + blank(n.word) + s.slice(at + n.word.length);
      hits.push({ ...n, at });
      left = cut(left);
      if (n.label) rest = cut(rest);
    }
  return { named: hits.sort((a, b) => a.at - b.at), rest, left };
}

/** The words with the names on the panel taken out: 「網點海報」 asks for a poster, not for the design's 海報 typeface. */
export const withoutNames = (words: string): string => readNames(words).rest;

const END = "，,。；;！!？?\\n";
/** What is turned down, to the end of the clause or to what is wanted instead: 「不要黑白」「先別換成拼貼」「把看板關掉」. */
const TURNED_DOWN = new RegExp(`(?:(?<!要)不要|不用|不想|(?<!是)不是|(?<![特分告離區個級永訣送臨惜])別(?![人的處緻])|拿掉|取消|去掉|關掉|移除)(?:再|太|更|那麼|這麼|要|用|換成?|改成?|變成?|做成?)*[^${END}]*?(?=[改換變]|而是|$|[${END}])|[^把${END}]*(?:拿掉|取消|去掉|關掉|移除|不要)了?(?=$|[${END}])`, "g");
/** 「別太炸」「不要那麼安靜」 ask for less of it; 「不要更熱血」 only for no more. */
const TOO = /^(?:不要|不想要?|別)再?(?:太|那麼|這麼)/;

/** What the words ask for, without what they turn down (`refused`); `push`: how much louder (above 0) or calmer the latter asks for. */
function asksFor(words: string): { text: string; refused: string[]; push: number } {
  let push = 0;
  const refused: string[] = [];
  const text = words.replace(TURNED_DOWN, (part) => {
    refused.push(part);
    if (TOO.test(part)) push += /[吵花亂滿擠]|大聲/.test(part) ? -1 : -parseInstruction(part.replace(TOO, "")).reduce((sum, i) => sum + Math.sign(i.energy), 0);
    return blank(part);
  });
  return { text, refused, push };
}

/** 「看板不要動」: whatever else the words say is about the design. */
export const leavesPoster = (words: string): boolean => /看板[^，,。；;！!？?\n]{0,4}(?:(?:不要?|別)[動變改換](?!成)|保持|維持|照舊)|(?:不要?|別)[動改換]到?看板/.test(words);

/** 「不要看板」「把看板關掉」「換回電影感」: the poster itself, not something about it. */
export const refusesPoster = (words: string): boolean =>
  /(?:不要|不用|別用|拿掉|取消|去掉|關掉|移除)(?:用|放|這[個張])?(?:音樂祭)?看板(?=了|$|[，,。；;！!？?\n])|看板(?:拿掉|取消|去掉|關掉|移除|不要)了?(?=$|[，,。；;！!？?\n])|(?:換回|改回|變回|回到|恢復|換成|改成|改用)[^，,。；;！!？?\n]{0,3}電影感/.test(words);

/** The words ask for a 音樂祭看板, by name or by one of its styles' (so a song without one gets it). */
export function namesPoster(words: string): boolean {
  if (leavesPoster(words)) return false;
  const { text } = asksFor(words);
  return /(?<!廣告|電子)看板/.test(text) || readNames(text).named.some((n) => n.label && n.style);
}

// ---------------------------------------------------------------------------
// what is printed: 主角 is the operator's, and a model of its own is paid for
// ---------------------------------------------------------------------------

/** Named without being asked for: an instrument that plays, a line that is sung, a likeness, a mood. */
const IN_PASSING = /(?:電?吉他|鋼琴|琴鍵|唱盤|麥克風|guitar|piano)的?\s?(?:獨奏|前奏|間奏|尾奏|伴奏|solo|段落|部分|聲|音)|[^，。；,.;]{1,8}(?:[那這](?:一?句|幾句|段|行|個字)|的時候)|像[^，。；,.;]{1,8}(?:一樣|那樣|似的)|[^，。；,.;]{1,6}(?:感(?![情動])|的(?:感覺|質感|氣氛|色調|顏色|光|[紅橙橘黃綠青藍紫金銀]色))/giu;
/** A thing is counted, 「一個」 may be anything: 「做一座燈塔」「主角改成鯨魚」, not 「做一個安靜的版本」 nor 「換一張看板」. */
const ONE_OF = /(?:做|建|畫|印|放|加|擺|換成|改成|變成|想要|來)上?一?(?:個(?![^，。；,.;]{0,8}(?:版本|感覺|風格|樣子|方向|氣氛|效果|排法|畫面|轉場|字|色|背景|場景|結尾|開場|節奏|構圖))|[隻把顆朵盞艘扇封棵座台支輛件條張尊匹頭])(?!　|[^，。；,.;]{0,4}(?:看板|海報))|主角[^，。；,.;]{0,2}(?:[換改變]成|[換改]為|[換改]用)(?!　)/u;
const VERB = /換|改|變成|用|放(?![大慢])|加(?![快強大])|做|建|印|畫(?!面)|擺|要(?![更再])|來(?=[一個隻把顆朵盞艘扇封棵座台支輛件條張尊匹頭])|主角|模型|立體|\b(?:to|into|put|add|print|use|want)\b/i;

/** What a clause wants: from its verb on (「把雨傘換成火車」 is about a train, 「月亮要更亮」 about none), or a name and nothing else. */
function wanted(clause: string): string {
  const at = clause.search(VERB);
  if (at >= 0) return clause.slice(at);
  const bare = clause.trim();
  return bare.length <= (/^[ -~]*$/.test(bare) ? 10 : 6) && !/[更再讓太很]|一點|一些/.test(bare) ? bare : "";
}

/** The thing the words ask to have printed: a model of the library (`id`), or one that has to be made; null when they ask for none. */
export function thingAsked(words: string | null | undefined): { id?: string } | null {
  const text = readNames(asksFor(words ?? "").text).left;
  const wishes = text.replace(IN_PASSING, blank).split(/[，,。；;！!？?\n]/).map((c) => sculptureWish(wanted(c)));
  const id = wishes.findLast((w) => w.id)?.id;
  return id ? { id } : wishes.some((w) => w.kind === "any") || ONE_OF.test(text) ? {} : null;
}

/** 「不要立體主角」「把主角拿掉」: nothing is to be printed. (「別讓主角擋到字」 is about where it stands.) */
export function asksForNothing(words: string | null | undefined): boolean {
  const t = words ?? "";
  if (/(?:主角|模型)[^，。；,.;]{0,2}(?:拿掉|移除|去掉|不(?:要|用|放)(?=了|$|[，。；,.;]))/u.test(t)) return true;
  return sculptureWish(t).kind === "none" && !/[讓使][^，。；,.;]{0,3}(?:主角|模型)/u.test(t);
}

/** …and so does turning down the very thing the wall prints by its name (「不要雨傘」), when no other is asked for. */
export function refusesPrinted(words: string | null | undefined, poster: Pick<Poster, "subject">, plan: Pick<DesignPlan, "sceneProgram">): boolean {
  const model = poster.subject === "own" ? plan.sceneProgram?.sculpture : { library: poster.subject };
  const name = storedSculpture(model)?.name;
  if (!name || thingAsked(words)) return false;
  return asksFor(words ?? "").refused.some((part) => {
    const thing = part.replace(/^(?:不要|不用|不想要?|別|拿掉|取消|去掉|移除)(?:再|有|印|放|用|畫|那|這|一|[個隻把顆朵盞艘扇封棵座台支張])*|(?:拿掉|取消|去掉|移除|不要)?了?$/gu, "");
    return thing === name || (thing.length > 0 && thing.length <= 4 && !!model?.library && sculptureWish(thing).id === model.library);
  });
}

// ---------------------------------------------------------------------------
// heat and colour
// ---------------------------------------------------------------------------

const heatOf = (id: InkSetId) => INK_SETS[id].heat;
const loudOf = (id: InkSetId) => hexToHsl(INK_SETS[id].loud.ground);
const isGrey = (id: InkSetId) => loudOf(id).s < 0.15;
/** How far apart two ink sets are in colour, by their choruses (degrees; a grey one is a quarter turn from any colour). */
const apart = (a: InkSetId, b: InkSetId) => (a === b ? 0 : isGrey(a) || isGrey(b) ? 90 : hueDistance(loudOf(a).h, loudOf(b).h));
const nearest = <T>(list: readonly T[], cost: (x: T) => number): T | undefined => list.reduce<T | undefined>((best, x) => (best === undefined || cost(x) < cost(best) ? x : best), undefined);

/** The sets words and arcs may land on: 市場招牌 and 夜行 belong to one style each, and grief wears the sober ones. */
function inkPool(poster: Poster, song: PosterInput): InkSetId[] {
  const grave = isGrave(song);
  return INK_SET_IDS.filter((id) => (id !== "show" || poster.style === "showtime") && (id !== "night" || poster.style === "matrix") && (!grave || SOBER.includes(id)));
}

/** …and of those the ones in the colours the band gave, when hotter or calmer is all that was asked for. */
function ownPool(poster: Poster, song: PosterInput): InkSetId[] {
  const own = givenInks(song);
  const pool = inkPool(poster, song);
  const kept = own ? pool.filter((id) => own.has(id)) : pool;
  return kept.length ? kept : pool;
}

/** A step hotter or calmer in a pool, as near in colour as one gets; the present set when it is the last on that side. */
function inksStep(poster: Poster, pool: readonly InkSetId[], up: boolean): InkSetId {
  const from = heatOf(poster.inks);
  const aim = up ? from + 0.3 : from - 0.25;
  const side = pool.filter((id) => (up ? heatOf(id) - from : from - heatOf(id)) > 0.09);
  return nearest(side, (id) => Math.abs(heatOf(id) - aim) / 0.25 + apart(poster.inks, id) / 120) ?? poster.inks;
}

/** The set whose chorus is nearest to a hue. */
const inksOfHue = (poster: Poster, song: PosterInput, hue: number): InkSetId => nearest(inkPool(poster, song).filter((id) => !isGrey(id)), (id) => hueDistance(loudOf(id).h, hue)) ?? poster.inks;

/** How close an arc's heat has to be met: within it the present set stays, so applying an arc twice changes nothing more. */
const ARC_REACH = 0.13;
const arcHeat = (energy: number): number => 0.2 + 0.75 * Math.min(1, Math.max(0, energy));

/**
 * A song's place in a show's arc: its inks as hot as the arc's energy (0–1) asks, as near in colour to the present
 * ones as that allows. The style, what is printed and the arrangement stay the operator's.
 */
export function posterForArc(poster: Poster, energy: number, song: PosterInput): Poster {
  const off = (id: InkSetId) => Math.abs(heatOf(id) - arcHeat(energy));
  if (off(poster.inks) <= ARC_REACH) return poster;
  const pool = ownPool(poster, song);
  const near = pool.filter((id) => off(id) <= ARC_REACH);
  // (none that hot in the band's colours: the hottest of them, unless what is on the wall comes closer)
  const inks = near.length ? nearest(near, (id) => apart(poster.inks, id)) : nearest([poster.inks, ...pool], (id) => off(id) * 1000 + apart(poster.inks, id));
  return { ...poster, inks: inks ?? poster.inks };
}

/** Whether a poster's inks are about as hot as an arc asks. */
export const suitsArc = (poster: Pick<Poster, "inks">, energy: number): boolean => Math.abs(heatOf(poster.inks) - arcHeat(energy)) <= ARC_REACH;

// ---------------------------------------------------------------------------
// styles from quiet to loud
// ---------------------------------------------------------------------------

const LOUDNESS: Record<PosterStyle, number> = { concrete: 0, wave: 1, print: 2, monolith: 2, collage: 3, matrix: 3, labels: 4, showtime: 4, billboard: 5 };

/** A quiet style gives way to the song's next louder one; one that is not quiet stays (its inks get hotter). */
function louder(poster: Poster, song: PosterInput): PosterStyle {
  if (LOUDNESS[poster.style] > 1) return poster.style;
  return rankStyles(song).find((s) => LOUDNESS[s] > 1) ?? "collage";
}

/** The song's quiet style, or upright columns (waves for a lyric without Chinese). 「留白」 is the columns' own. */
function calmer(poster: Poster, song: PosterInput, empty: boolean): PosterStyle {
  const han = (song.lyrics?.lines ?? []).some((l) => /\p{Script=Han}/u.test(l?.text ?? ""));
  const quiet = (empty && han ? undefined : rankStyles(song).find((s) => LOUDNESS[s] <= 1)) ?? (han ? "concrete" : "wave");
  return LOUDNESS[quiet] < LOUDNESS[poster.style] ? quiet : poster.style;
}

/** The song's next style on that side, whatever the present one; the present one when there is none. */
function styleStep(poster: Poster, song: PosterInput, up: boolean): PosterStyle {
  const from = LOUDNESS[poster.style];
  const grave = isGrave(song);
  return rankStyles(song).find((s) => (up ? LOUDNESS[s] > from : LOUDNESS[s] < from) && !(grave && FESTIVE.has(s))) ?? poster.style;
}

// ---------------------------------------------------------------------------
// the words
// ---------------------------------------------------------------------------

/** 「更大聲」 and 「留白」 say something about a poster and nothing about the design's scenes (instruction.ts). */
const LOUD_WORDS = /大聲|吵一點|更吵/;
const EMPTY_WORDS = /留白(?!太多|少)/;

/** The poster as the words ask for it (nothing understood, or already so: the same picks), and whether they were about it. */
export function readWords(poster: Poster, words: string, song: PosterInput): { poster: Poster; understood: boolean } {
  if (leavesPoster(words)) return { poster, understood: true };
  const next = { ...poster };
  const asked = asksFor(words);
  const { named, rest } = readNames(asked.text);
  const intents = parseInstruction(rest);
  const style = named.findLast((n) => n.style)?.style;
  if (style) next.style = style;

  // the chorus is what a song's inks are known by: what is said of it, or of the whole song, counts first, and what
  // is said of another part alone moves the inks and not the style
  const main = (i: (typeof intents)[number]) => !i.targets || i.targets.includes("chorus");
  const empty = EMPTY_WORDS.test(asked.text);
  const push = intents.reduce((sum, i) => sum + Math.sign(i.energy) * (main(i) ? 1 : 0.5), asked.push) + (LOUD_WORDS.test(asked.text) ? 1 : 0) - (empty ? 1 : 0);
  if (!style && Math.abs(push) >= 1) next.style = push > 0 ? louder(poster, song) : calmer(poster, song, empty);

  const inks = named.findLast((n) => n.inks)?.inks;
  const coloured = intents.filter((i) => i.mono || i.hue != null);
  const colour = coloured.findLast(main) ?? coloured[coloured.length - 1];
  if (inks) next.inks = inks;
  else if (colour) next.inks = colour.mono ? "mono" : inksOfHue(next, song, colour.hue!);
  else if (push) {
    const up = push > 0;
    const now = { ...next, inks: poster.inks };
    next.inks = inksStep(now, ownPool(now, song), up);
    // the band's own colours have none on that side: the style goes a step that way instead, and only then other inks
    if (next.inks === poster.inks && next.style === poster.style) {
      if (!style && Math.abs(push) >= 1) next.style = styleStep(poster, song, up);
      if (next.style === poster.style) next.inks = inksStep(now, inkPool(now, song), up);
    }
  }

  const nothing = asksForNothing(words) || refusesPrinted(words, poster, song.plan);
  const thing = thingAsked(words)?.id;
  if (nothing) next.subject = "none";
  else if (thing) next.subject = thing;
  return { poster: next, understood: !!(style || inks || colour || push || nothing || thing) };
}

export const posterByWords = (poster: Poster, words: string, song: PosterInput): Poster => readWords(poster, words, song).poster;

/** What changed, for the log (繁中). */
export function posterDifference(from: Poster, to: Poster): string[] {
  return [
    ...(from.style === to.style ? [] : [`看板換成「${POSTER_STYLE_INFO[to.style].label}」`]),
    ...(from.inks === to.inks ? [] : [`看板的墨色換成「${INK_SETS[to.inks].label}」`]),
    ...(from.subject === to.subject ? [] : [to.subject === "none" ? "看板不印主角" : `看板的主角換成「${libraryModel(to.subject)?.name ?? "這首歌自己的模型"}」`]),
  ];
}
