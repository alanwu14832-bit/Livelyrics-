// 音樂祭看板: a lyric line as things to set — each character or Latin word with the size it really has in
// its face — and where the line may be broken into rows. Shared by the layouts (poster-layouts.ts). Pure.

import type { FontId } from "../types";
import type { FontRole, Measure, ResolvedTypeSystem } from "./model";
import { cutsMeasureFromHead, endsOnFunctionWord, latinBreakCost, splitsNumeral, splitsWord, startsOnLeaner, type LineText } from "./text";

// ---------------------------------------------------------------- the letters' real size

/** A Han character in ems: how far it advances, the height it covers and that height's middle above the em box's (measured in the browser). */
const HANS: Partial<Record<FontId, { adv: number; vis: number; up: number }>> = {
  "wdxl-lubrifont-tc": { adv: 0.79, vis: 0.92, up: -0.025 },
  "lxgw-marker-gothic": { adv: 0.97, vis: 0.905, up: 0 },
};
export const hanOf = (id: FontId) => HANS[id] ?? { adv: 1, vis: 0.94, up: -0.02 };
/** The em box's centre above the baseline (the painter hangs every face from it). */
const EM_CENTRE = 0.38;
/** Cap height, and how far an accent rises over it, of the Latin faces (measured in the browser). */
const CAPS: Partial<Record<FontId, { cap: number; accent: number }>> = {
  anton: { cap: 0.859, accent: 0.25 },
  "bebas-neue": { cap: 0.703, accent: 0.172 },
  "space-grotesk": { cap: 0.703, accent: 0.187 },
  "playfair-display": { cap: 0.718, accent: 0.235 },
};
export const capsOf = (id: FontId) => CAPS[id] ?? { cap: 0.72, accent: 0.2 };

/** One character (or one Latin word) of a row. `w` is its width when the row is one unit high. */
export interface Item {
  ch: string;
  font: FontRole;
  /** unit index in the line, and the last one when a sign joined several (24/7) */
  unit: number;
  end?: number;
  t0: number;
  emph: boolean;
  w: number;
  /** its visible height in ems */
  vis: number;
  /** its visible centre above the em box's centre, in ems */
  up: number;
  /** a Latin word with an accent on a capital, which rises over the cap line */
  accent?: boolean;
  /** a shout in half a cell: some faces draw it at the cell's left */
  mid?: boolean;
  /** drawn this much narrower than its shape (一, whose stroke would otherwise touch both neighbours) */
  slim?: number;
}

const SPACE = 0.24;
/** A set line is a little tighter than its cells: neighbours nearly touch. */
const TIGHT = 1.05;

/** Signs that are sung or that hold a number together: they stay, set with the word or number they belong to. */
const BEFORE = /^[%°]$/; // 100%
const AHEAD = /^[$#@€£¥]$/; // $100
const INNER = /^[:.,\-/*]$/; // 3:45, No.1, hip-hop, 24/7 — between two of them, never at the end of a sentence
const ALONE = /^[&+=]$/; // Rock & Roll, 1 + 1

/** The words of a line as items: no commas and full stops, the shouts (！？) and the signs that are sung kept, Latin in capitals. */
export function itemsOf(lt: LineText, fonts: ResolvedTypeSystem["fonts"], weight: number, measure: Measure, caps = true): Item[] {
  const out: Item[] = [];
  const latin = capsOf(fonts.latin);
  const han = hanOf(fonts.cjk);
  const units = lt.units;
  const word = (i: number) => units[i]?.kind === "latin" && /[\p{L}\p{N}]/u.test(units[i].text);
  /** the next Latin run belongs to the item before it (no word space between them) */
  let glue = false;
  const latinItem = (i: number, text: string) => {
    const u = units[i];
    // (a typed apostrophe is a typewriter's)
    const ch = (caps ? text.toLocaleUpperCase() : text).replace(/'/g, "’");
    const before = out[out.length - 1];
    const whole = glue && before ? before.ch + ch : ch;
    const accent = caps && whole.normalize("NFD") !== whole;
    const w = measure(whole, "latin", weight) / latin.cap;
    if (!(w > 0)) return;
    const it: Item = { ch: whole, font: "latin", unit: i, t0: u.t0, emph: !!lt.emph[i], w, vis: latin.cap, up: latin.cap / 2 - EM_CENTRE, ...(accent ? { accent } : {}) };
    if (glue && before) out[out.length - 1] = { ...it, unit: before.unit, end: i, t0: before.t0, emph: before.emph || it.emph };
    else out.push(it);
  };
  units.forEach((u, i) => {
    if (u.kind === "space") return void (glue = false);
    if (u.kind === "punct") {
      if (/[！？]/.test(u.text)) {
        // a full-width shout stands half a cell wide
        out.push({ unit: i, t0: u.t0, emph: !!lt.emph[i], ch: u.text, font: "cjk", w: (han.adv / han.vis / TIGHT) * 0.62, vis: han.vis, up: han.up, mid: true });
        return void (glue = false);
      }
      const sign = u.text.normalize("NFKC");
      const [left, right] = [word(i - 1), word(i + 1)];
      if (sign === "!" || sign === "?") {
        latinItem(i, sign);
        glue = false;
      } else if ((BEFORE.test(sign) && left) || (INNER.test(sign) && left && right) || (ALONE.test(sign) && left)) {
        glue = true;
        latinItem(i, sign);
        glue = right;
      } else if ((AHEAD.test(sign) && right) || ALONE.test(sign)) {
        glue = false;
        latinItem(i, sign);
        glue = right;
      } else glue = false;
      return;
    }
    if (u.kind === "latin") {
      // (an emoji's variation selector is a "word" without a letter in it, and has no width)
      if (word(i)) latinItem(i, u.text);
      return void (glue = false);
    }
    glue = false;
    // (一 is one stroke: in a whole cell it leaves a hole in the row)
    const slim = u.text === "一" ? 0.84 : 1;
    out.push({ unit: i, t0: u.t0, emph: !!lt.emph[i], ch: u.text, font: "cjk", w: (han.adv / han.vis / TIGHT) * slim, vis: han.vis, up: han.up, ...(slim < 1 ? { slim } : {}) });
  });
  return out;
}

/** A row with an accent on a capital keeps room for it over every word: the words stay one size. */
export function levelled(row: Item[], fonts: ResolvedTypeSystem["fonts"]): Item[] {
  if (!row.some((it) => it.accent)) return row;
  const { cap, accent } = capsOf(fonts.latin);
  const vis = cap + accent * 0.8;
  return row.map((it) => (it.font === "latin" ? { ...it, w: (it.w * it.vis) / vis, vis, up: cap / 2 + (accent * 0.8) / 2 - EM_CENTRE } : it));
}

export const gapAfter = (a: Item, b: Item | undefined): number => (!b ? 0 : a.font === "latin" && b.font === "latin" ? SPACE / a.vis : a.font !== b.font ? 0.12 : 0);
export const rowW = (row: readonly Item[]): number => row.reduce((s, it, i) => s + it.w + gapAfter(it, row[i + 1]), 0);

const DIGIT = /[一二三四五六七八九十百千萬兩半幾零第0-9０-９]/u;
const COUNTED = /[點分秒歲年月日天號樓次個顆場座條張句首杯把雙隻盞扇頁件份種段遍趟夜世倍度位名群片朵瓶本陣道聲步口滴封輛台間家]/u;
/** Words that do begin with a character that otherwise belongs to the word before it. */
const OPENERS = new Set("地方 地球 地圖 地鐵 地上 地下 地獄 地平 地址 地板 地心 得到 得意 得分 得救 了解 了不 著迷 著火 著急 的確".split(" "));

/** Words that do count, although they begin like one of their own. */
const COUNTS = new Set("點半 點鐘 點整 分鐘 秒鐘 小時 個月 個人 個夜 公里 公分 公尺 公斤 年後 年前 年代 年級 月底 月初 天後 天前 天內 次方 號線".split(" "));

/** Never at the head of a row: they lean on what is before them (unless they begin a word of their own). */
const LEANERS = /[的了著嗎呢吧啊呀喔哦嘛們得地啦吶裡]/u;
/** …and of these the ones that lean on a word before a space too: the others begin a phrase there (Baby 地老天荒, Baby 得不到你, La la 啦啦啦). */
const PARTICLES = /[的了著嗎呢吧們裡]/u;
/** Quotes and brackets are marks round a word, no breath: 「愛」的證明 is one phrase. */
const MARKS = /^[「」『』《》〈〉【】（）()“”‘’"']$/;

/** Inside a run of three or more of one character. */
function chanted(units: LineText["units"], a: number): boolean {
  const at = (i: number) => (units[i]?.kind === "cjk" ? units[i].text : "");
  return !!at(a) && at(a) === at(a + 1) && (at(a - 1) === at(a) || at(a + 2) === at(a));
}

/**
 * Two neighbouring characters no row may part, whatever the word segmentation says of them: a number and
 * what it counts (四｜點半), a particle or a place word and what it leans on (電視機裡｜的, 高架橋｜下), a verb and
 * how it ends (倒｜進), an adverb of degree and its adjective (最｜吵). 0 = nothing holds them.
 */
function held(units: LineText["units"], a: number): number {
  const b = a + 1;
  if (units[a]?.kind !== "cjk" || units[b]?.kind !== "cjk") return 0;
  const at = (i: number) => (units[i]?.kind === "cjk" ? units[i].text : "");
  const [Z, A, B, C] = [at(a - 1), at(a), at(b), at(b + 1)];
  const lone = (i: number) => !splitsWord(units, i - 1) && !splitsWord(units, i);
  // 啦啦啦啦: a chant may be cut anywhere
  if (chanted(units, a)) return 0;
  // 了｜不起, 地｜方: a word that begins with one of the leaning characters is not cut after it
  if (OPENERS.has(A + B)) return 7;
  if (LEANERS.test(B) && !OPENERS.has(B + C)) return 8;
  if (DIGIT.test(A) && COUNTED.test(B)) return 7;
  if (B === "半" && COUNTED.test(A) && DIGIT.test(Z || (units[a - 1]?.kind === "space" ? units[a - 2] : units[a - 1])?.text.slice(-1) || "")) return 7;
  if (B === "個" && !/[人性別]/u.test(C)) return 6;
  if (B === "時" && !/[間候光代刻常髦空差機]/u.test(C)) return 5;
  if (/[很太最更不]/u.test(A) || (A === "沒" && B !== "有")) return 7;
  if (/[把被]/u.test(A) && lone(a)) return 5;
  // OK 下一首歌: at the head of a phrase it is the next one, not where something is
  if (!Z && /[上下]/u.test(A) && /[一個次首站]/u.test(B)) return 5;
  if (/[上下中內外旁前後]/u.test(B) && lone(b) && !/[著了過來去雨雪班課車樓山海午次週月回一定場手學網面邊頭方部間]/u.test(C)) return 5;
  if (/[進出到回起開住掉完滿破走過上下向往成見]/u.test(B) && lone(a) && lone(b) && !/[我你妳他她它誰人都也又就還不再才只把被讓上下裡中內外旁前後]/u.test(A)) return 4.5;
  if (A === "個" && Z) return 4;
  // 一把｜吉他: what is counted stays with its number
  if (/[顆場座條張句首杯把雙隻盞扇頁件份種段名群片朵瓶本陣道聲滴封輛台間家]/u.test(A) && /[一二三四五六七八九十兩幾半這那哪每]/u.test(Z)) return 4.5;
  // 你走以後｜我學會了: a subject goes with its verb (把我｜, 給我｜ are objects and may end a row)
  if (Z && /[我你妳他她它誰]/u.test(A) && lone(a) && !/[把被讓給對跟和與陪愛想問欠謝帶叫等看見聽是訴找懂離了著過到向為替從在恨怕像同教請求]/u.test(Z)) return 4.5;
  if (/[都也就還又才再只別未將已曾正]/u.test(A) && !/成就|剛才|天才|人才|首都|成都/u.test(Z + A)) return 4.5;
  if (Z + A === "沒有") return 3.4;
  if (/[要會能想肯敢願該可]/u.test(A) && lone(a)) return 2.8;
  return 0;
}

/**
 * The same where a number or a Latin word meets a Han character, on either side of a space: a number and what it
 * counts (99｜朵玫瑰, 凌晨 3｜點半), a word and the particle or the place word it carries (Baby｜的眼淚, IG｜上),
 * and letters written into a Chinese word (K｜歌, T｜恤, MV｜裡). A phrase of its own after the space is none of
 * these (Baby｜地老天荒, Friday｜後天見, OK｜下一首歌), nor is a letter that ends a name (Plan B｜開始了). 0 = the
 * Latin rules decide.
 */
function heldMixed(units: LineText["units"], a: number, b: number): number {
  const [A, B] = [units[a], units[b]];
  if (!A || !B || (A.kind === "cjk") === (B.kind === "cjk")) return 0;
  const tight = b === a + 1;
  const at = (i: number) => (units[i]?.kind === "cjk" ? units[i].text : "");
  // a written comma is a breath, whatever stands on either side of it (今年 18，天空很藍)
  if (units.slice(a + 1, b).some((u) => u.kind === "punct" && !MARKS.test(u.text))) return 0;
  if (A.kind === "cjk") return A.text === "第" ? 7 : 0;
  const next = at(b + 1);
  const before = units[a - 1]?.kind === "space" ? units[a - 2] : null;
  if (/[0-9０-９]$/.test(A.text)) {
    // 5 4 3 2 1 時間到: the last of a row of numbers counts nothing
    if (!tight && /^[0-9０-９]+$/.test(before?.text ?? "")) return 0;
    // Apollo 11 月球漫步, Route 66 公路: a number that ends a name (Baby 3 點半 is a time)
    if (!tight && before?.kind === "latin" && splitsWord(units, b) && !COUNTS.has(B.text + next)) return 0;
    if (LEANERS.test(B.text) && !OPENERS.has(B.text + next)) return 8;
    return COUNTED.test(B.text) || /[半時個人萬千百公小塊元歌]/u.test(B.text) ? 7 : tight ? 5 : 0;
  }
  const phrase = !tight && (splitsWord(units, b) || B.text === next);
  if (!phrase) {
    if ((tight || !next ? LEANERS : PARTICLES).test(B.text) && !OPENERS.has(B.text + next)) return 8;
    if (/[上下中內外旁前後]/u.test(B.text) && !splitsWord(units, b) && (tight || !/[一個次首站天我你妳他她它了著]/u.test(next))) return 5;
  }
  return ((tight ? /^[A-ZＡ-Ｚ]$/i : /^[A-ZＡ-Ｚ]$/).test(A.text) && before?.kind !== "latin") || (tight && /^[A-Z]{2,3}$/.test(A.text)) ? 7 : 0;
}

/** A shout that ends what is before it: it closes a row and never opens one. */
const SHOUT = /^[！？!?]+$/;

/** What breaking the line between items k and k + 1 costs (negative = a good place). */
export function breakCost(lt: LineText, items: readonly Item[], k: number): number {
  const a = items[k].end ?? items[k].unit;
  const b = items[k + 1].unit;
  const units = lt.units;
  if (SHOUT.test(items[k + 1].ch)) return 9;
  // (「走吧！」的聲音: a shout inside quotes ends nothing)
  if (SHOUT.test(items[k].ch)) return b - a > 1 && PARTICLES.test(units[b].text) && !OPENERS.has(units[b].text + (units[b + 1]?.text ?? "")) && units.slice(a + 1, b).every((u) => MARKS.test(u.text)) ? 8 : -4;
  // a pause the lyric was written with is where a singer breathes: the row ends there. (第 1 次 is one word however it
  // is spaced, and quotes are no pause)
  if (b - a > 1 && units[a].kind === "cjk") {
    if (units[a].text === "第" && /^[0-9０-９]/.test(units[b].text)) return 7;
    const next = units[b + 1]?.kind === "cjk" ? units[b + 1].text : "";
    if (units[b].kind === "cjk" && LEANERS.test(units[b].text) && !OPENERS.has(units[b].text + next) && units.slice(a + 1, b).every((u) => MARKS.test(u.text))) return 8;
    return -4;
  }
  if (chanted(units, a)) return 1.6;
  const tight = held(units, a) || heldMixed(units, a, b);
  if (tight) return tight;
  const latin = latinBreakCost(units, b);
  if (latin != null) return latin + (endsOnFunctionWord(units, a) ? 3.5 : 0);
  let cost = 1.6;
  if (splitsWord(units, a) || splitsNumeral(units, a)) cost = 7;
  // 「拆掉｜這面牆」, never 「拆掉這｜面牆」: a pointing word belongs to what it points at
  else if (startsOnLeaner(units, a) || cutsMeasureFromHead(units, a) || /[這那哪每某]/u.test(units[a]?.text ?? "")) cost = 5;
  // 「你的｜夢」: a modifier holds on to what it describes
  else if (/[的是在讓給和與跟就都還也不沒從向往對為替別未再又才只將已正像著陪]/u.test(units[a]?.text ?? "")) cost = 3.2;
  // a lyric whose words were timed says where each begins (or, timed by the character, says nothing new)
  if (lt.wordStarts.size && units[a].kind === "cjk") return lt.wordStarts.has(b) ? Math.max(0.2, cost - 1) : Math.max(6, cost);
  return cost;
}

/** Rows of a line, the words kept whole; `even` is how much rows of different length cost, `hard` how many rows end inside a word or a phrase that must not be parted, `torn` how many of those read as a mistake. */
export function splitRows(lt: LineText, items: readonly Item[], n: number, even = 2.4): { rows: Item[][]; cost: number; hard: number; torn: number } | null {
  const m = items.length;
  if (n > m) return null;
  const target = rowW(items) / n;
  const pre: number[] = [0];
  items.forEach((it, i) => pre.push(pre[i] + it.w + gapAfter(it, items[i + 1])));
  const width = (a: number, b: number) => pre[b] - pre[a] - gapAfter(items[b - 1], items[b]);
  const uneven = (a: number, b: number) => even * Math.log(width(a, b) / target) ** 2;
  // (one character left over for the last row reads as a mistake, not as an accent)
  const orphan = (a: number, b: number) => (b === m && b - a === 1 && m > 2 && items[a].font === "cjk" ? 1.1 : 0);
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const from: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(-1));
  best[0][0] = 0;
  for (let r = 1; r <= n; r++) {
    for (let e = r; e <= m; e++) {
      for (let s = r - 1; s < e; s++) {
        if (best[r - 1][s] === Infinity) continue;
        const c = best[r - 1][s] + uneven(s, e) + orphan(s, e) + (s > 0 ? breakCost(lt, items, s - 1) * 0.42 : 0);
        if (c < best[r][e]) {
          best[r][e] = c;
          from[r][e] = s;
        }
      }
    }
  }
  if (best[n][m] === Infinity) return null;
  const cuts = [m];
  for (let r = n, e = m; r > 0; r--) {
    e = from[r][e];
    cuts.unshift(e);
  }
  const rows: Item[][] = [];
  for (let r = 0; r < n; r++) rows.push(items.slice(cuts[r], cuts[r + 1]));
  const costs = cuts.slice(1, -1).map((c) => breakCost(lt, items, c - 1));
  return { rows, cost: best[n][m], hard: costs.filter((c) => c >= 5).length, torn: costs.filter((c) => c >= 7).length };
}
