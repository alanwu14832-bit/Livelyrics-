// 立體主角 (round 41): which model of the library stands in a song's picture — or none, and the wall
// keeps a drawn form. The lyric's images decide (a song that says 「燈火」 gets the lantern), then the
// genre, then what the library's other songs already wear. Deterministic.

import { LIBRARY_IDS, MODELS } from "@/lib/stage/sculpture/library";
import { hashString } from "@/lib/stage/motif";
import type { RecentLook } from "@/lib/types";
import type { Findings } from "./findings";

/** On in production; the unit tests switch it off in their setup (they check the drawn forms) and ask for it where they test it. */
export const sculptureConfig = { enabled: true };

/** What people call the models (an instruction that names one gets it). The names themselves are matched too. */
const WORDS: Record<string, readonly string[]> = {
  "paper-boat": ["紙船", "小船", "船", "boat"],
  peony: ["花", "牡丹", "玫瑰", "花苞", "flower", "rose"],
  umbrella: ["雨傘", "傘", "umbrella"],
  crane: ["紙鶴", "鶴", "鳥", "crane", "bird"],
  tree: ["樹", "大樹", "tree"],
  balloon: ["熱氣球", "hot air balloon"],
  lantern: ["燈籠", "天燈", "lantern"],
  armillary: ["星象儀", "渾天儀", "天球儀", "armillary"],
  streetlamp: ["街燈", "路燈", "長椅", "streetlamp", "street lamp"],
  candles: ["蠟燭", "燭火", "燭光", "candle"],
  crescent: ["月亮", "彎月", "鞦韆", "moon"],
  door: ["門", "door"],
  hourglass: ["沙漏", "hourglass"],
  "snow-globe": ["雪花球", "水晶球", "雪球", "snow globe"],
  letter: ["信", "信封", "情書", "letter", "envelope"],
  tram: ["電車", "火車", "列車", "夜車", "tram", "train"],
  padlock: ["鎖", "鎖鏈", "鐵鏈", "枷鎖", "chain", "padlock"],
  television: ["電視", "電視機", "television", "tv"],
  microphone: ["麥克風", "microphone", "mic"],
  guitar: ["吉他", "電吉他", "guitar"],
  turntable: ["黑膠", "唱盤", "唱片", "唱機", "turntable", "vinyl"],
  "mirror-ball": ["鏡球", "迪斯可球", "disco ball", "mirror ball"],
  heart: ["愛心", "心形", "氣球心", "heart"],
  neon: ["霓虹", "招牌", "閃電", "neon"],
  keys: ["鋼琴", "琴鍵", "piano"],
};

const NONE_RE = /(?:不要|不用|別|拿掉|移除|去掉|沒有)[^，。；,.;]{0,6}(?:立體主角|模型|物件|主角)/;
const MODEL_RE = /立體主角|立體物件|[3３]\s*[dDｄＤ]\s*(?:模型|物件|主角)|模型/;

/** What an instruction asks about the model: none, some model, or one by name. */
export function sculptureWish(instruction: string | null | undefined): { kind: "none" | "any" | "named" | null; id?: string } {
  const t = (instruction ?? "").toLowerCase();
  if (!t.trim()) return { kind: null };
  if (NONE_RE.test(t)) return { kind: "none" };
  const asks = MODEL_RE.test(t);
  // the longest word wins (「熱氣球」 before 「球」); a one-character word only counts next to a request for a thing
  let best: { id: string; n: number } | null = null;
  for (const m of MODELS)
    for (const w of [m.name.toLowerCase(), ...(WORDS[m.id] ?? [])]) {
      const at = t.indexOf(w);
      if (at < 0) continue;
      if (w.length < 2 && !asks && !new RegExp(`(?:一|換成|用|放|改成|變成|是)[一個隻把顆朵盞艘扇封棵座台支輛]{0,2}${w}`).test(t)) continue;
      if (/^[a-z]+$/.test(w) && !new RegExp(`\\b${w}`).test(t)) continue;
      if (!best || w.length > best.n) best = { id: m.id, n: w.length };
    }
  if (best) return { kind: "named", id: best.id };
  return { kind: asks ? "any" : null };
}

/** Without an image that names a thing: what suits the genre, best first. */
const BY_GENRE: Record<string, readonly string[]> = {
  punk: ["guitar", "padlock", "television"],
  "post-punk": ["television", "streetlamp", "neon"],
  metal: ["padlock", "guitar", "candles"],
  emo: ["letter", "guitar", "umbrella"],
  "hip-hop": ["neon", "microphone", "turntable"],
  "math-rock": ["guitar", "keys", "television"],
  "city-pop": ["neon", "turntable", "tram"],
  electronic: ["mirror-ball", "neon", "television"],
  "indie-pop": ["balloon", "heart", "snow-globe"],
  folk: ["tree", "lantern", "paper-boat"],
  ambient: ["armillary", "crescent", "hourglass"],
  "post-rock": ["armillary", "paper-boat", "door"],
  shoegaze: ["peony", "crescent", "heart"],
  "dream-pop": ["crescent", "peony", "snow-globe"],
  rnb: ["heart", "candles", "turntable"],
  jazz: ["microphone", "keys", "streetlamp"],
  psychedelic: ["armillary", "mirror-ball", "peony"],
  "indie-rock": ["guitar", "television", "tram"],
  "alt-rock": ["guitar", "door", "neon"],
  pop: ["heart", "balloon", "mirror-ball"],
};
const BALLAD: readonly string[] = ["candles", "letter", "hourglass", "keys", "streetlamp"];
/** A song that speaks of death or blood gets something quiet that keeps company, never a party or a lock. */
const GENTLE: ReadonlySet<string> = new Set(["candles", "streetlamp", "letter", "hourglass", "tree", "lantern", "paper-boat", "umbrella", "crescent", "armillary", "keys", "crane"]);

/** An image counts less for a model that names it further down its list. */
const PLACE = [1, 0.75, 0.55, 0.42, 0.34] as const;
/** From this score on the song itself asked for the model (its strongest image, in the model's first or second place). */
export const STRONG = 0.7;
/** How many songs in a hundred without such an image still get a model. */
export const LEAD_SHARE = 55;

export interface SculptureChoiceOptions {
  /** the library's most recent looks, latest first (form "model", texture = the model's id) */
  looks?: readonly RecentLook[];
  ballad?: boolean;
  dark?: boolean;
}

/** The models for a song, best first. */
export function rankSculptures(f: Findings, opts: SculptureChoiceOptions = {}): { id: string; score: number }[] {
  const top = f.imagery.slice(0, 5);
  const max = top[0]?.weight || 1;
  const genre = opts.ballad ? BALLAD : (BY_GENRE[f.genre?.id ?? ""] ?? []);
  const worn = (opts.looks ?? []).slice(0, 12).map((l) => (l.form === "model" ? l.texture : undefined));
  return LIBRARY_IDS.filter((id) => !opts.dark || GENTLE.has(id))
    .map((id, order) => {
      const m = MODELS.find((x) => x.id === id)!;
      let score = 0;
      for (const h of top) {
        const at = m.imagery.indexOf(h.family.id);
        if (at >= 0) score += (h.weight / max) * PLACE[Math.min(at, PLACE.length - 1)];
      }
      const g = genre.indexOf(id);
      if (g >= 0) score += 0.24 - 0.05 * Math.min(g, 4);
      const uses = worn.filter((w) => w === id).length;
      score *= uses === 0 ? 1 : uses === 1 ? 0.45 : 0.2;
      if (worn[0] === id) score *= 0.2;
      return { id, score, order };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ id, score }) => ({ id, score: Math.round(score * 1000) / 1000 }));
}

/**
 * The model the wall shows at this press of 「重新產生畫面」 (salt), or null for a drawn form. Two of
 * three presses show a model; the song's strongest image decides whether the first one does.
 */
export function wallSculpture(f: Findings, opts: SculptureChoiceOptions & { seed: number; salt: number; instruction?: string | null }): string | null {
  const wish = sculptureWish(opts.instruction);
  if (wish.kind === "none") return null;
  if (wish.kind === "named") return wish.id ?? null;
  const ranked = rankSculptures(f, opts);
  if (!ranked.length) return null;
  const salt = Math.max(0, Math.floor(opts.salt));
  if (wish.kind === "any") return ranked[salt % ranked.length].id;
  // without a word about it in the lyric, songs that wore a model twice in a row leave room for a drawn wall
  const run = (opts.looks ?? []).slice(0, 2).filter((l) => l.form === "model").length;
  const leads = ranked[0].score >= STRONG || (ranked[0].score > 0 && run < 2 && hashString(`model|${opts.seed}`) % 100 < LEAD_SHARE);
  const phase = salt % 3;
  if (phase === (leads ? 2 : 0)) return null;
  const before = Math.floor(salt / 3) * 2 + (leads ? phase : phase - 1);
  return ranked[before % ranked.length].id;
}
