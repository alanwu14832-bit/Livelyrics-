// 音樂祭看板 (round 43): the flat, printed look as data. A song's poster is a handful of choices — a
// style, a set of inks, what is printed, which way it leans — kept beside the design it is laid over
// (plan.poster). The design underneath is never changed: view.ts derives what the stage shows from both,
// so switching the look off gives the first design back untouched. Pure (server and browser).

import { POSTER_STYLES } from "../schema";
import { LIBRARY_IDS } from "../stage/sculpture/library";
import { INK_SET_IDS, type InkSetId } from "./inks";

export { POSTER_STYLES };
export type PosterStyle = (typeof POSTER_STYLES)[number];

/** What the wall shows: 音樂祭看板, or the design underneath (電影感). */
export type Look = "poster" | "cinema";

/** What is printed beside the words: the design's own 3D model, one of the library's, the song's AI 背景圖, or nothing. */
export type PosterSubject = "own" | "none" | "still" | (string & {});

export interface Poster {
  /** false: the design underneath shows (電影感) */
  on: boolean;
  style: PosterStyle;
  inks: InkSetId;
  subject: PosterSubject;
  /** one character of the song set as tall as the wall when nothing is sung ("" = none) */
  glyph: string;
  /** which arrangement of the style this song gets (換一個排法) */
  vary: number;
}

export interface PosterStyleInfo {
  label: string;
  /** one line for the panel and for Claude */
  description: string;
  /** songs it suits, for Claude's choice */
  suits: string;
}

/** No picture comes up for less than this (s): what is on the wall waits for the next line or section. */
export const BREATH = 1.2;

export const POSTER_STYLE_INFO: Record<PosterStyle, PosterStyleInfo> = {
  print: { label: "網點海報", description: "平塗的底色上，把歌裡的東西印成兩色網點剪貼，旁邊是大字；慢歌用粗明體，其他用粗黑體", suits: "搖滾、獨立、民謠、流行，歌詞裡有具體的東西" },
  billboard: { label: "滿版大字", description: "只有字和色塊：副歌撐滿整面牆、一列反白，或把一個詞放到最大", suits: "龐克、嘻哈、口號式的副歌" },
  labels: { label: "標籤貼紙", description: "每一句拆成幾張標籤：一張大的斜貼，其餘小小的，旁邊是主角做成的貼紙", suits: "車庫、另類、俏皮或嗆的歌" },
  collage: { label: "撕紙拼貼", description: "撕開的色紙、白色紙邊、麥克筆字，主角像從雜誌剪下來貼上去", suits: "低傳真、獨立、情緒粗糙的歌" },
  matrix: { label: "點陣燈牌", description: "整面牆是一塊黑底燈牌，字和圖由一顆顆燈點組成；主歌是這首歌的顏色，副歌是白光", suits: "城市流行、電子、夜晚、公路" },
  showtime: { label: "街頭招牌", description: "幾塊平面招牌拼滿整面牆，每一小句一塊，常有一塊直掛", suits: "台語、放克、舞曲、自嘲或歡樂的歌" },
  wave: { label: "波浪字", description: "瘦長的圓角字沿著波浪上下咬合，把整個畫面填滿，字會慢慢流動", suits: "迷幻、夢幻流行、律動感強的歌" },
  concrete: { label: "水泥直排", description: "平塗的底色上直排大字，留白很多，安靜", suits: "抒情、後搖、敘事的歌" },
  monolith: { label: "一字頂天", description: "一個字比螢幕還高，被畫面邊緣切掉；整句歌詞小小地放在旁邊", suits: "金屬、硬蕊、沉重或極簡的歌" },
};

export function isPosterStyle(x: unknown): x is PosterStyle {
  return typeof x === "string" && (POSTER_STYLES as readonly string[]).includes(x);
}

/** A usable poster from any stored or received value; null when there is none (an unknown style). */
export function normalizePoster(raw: unknown): Poster | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isPosterStyle(r.style)) return null;
  const inks = typeof r.inks === "string" && (INK_SET_IDS as readonly string[]).includes(r.inks) ? (r.inks as InkSetId) : INK_SET_IDS[0];
  const subject = r.subject === "own" || r.subject === "none" || r.subject === "still" || (typeof r.subject === "string" && LIBRARY_IDS.includes(r.subject)) ? (r.subject as PosterSubject) : "own";
  const glyph = typeof r.glyph === "string" ? ([...r.glyph.trim()].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? "") : "";
  const vary = typeof r.vary === "number" && Number.isFinite(r.vary) ? Math.abs(Math.round(r.vary)) % 1000 : 0;
  return { on: r.on !== false, style: r.style, inks, subject, glyph, vary };
}
