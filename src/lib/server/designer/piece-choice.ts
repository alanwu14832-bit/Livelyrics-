// 雕塑畫面 (round 42): which piece suits a song — its form from what the lyric sees, its material from the
// song's temperature and genre — and when the wall leads with one. A song whose strongest image is a thing
// (a boat, a lantern) keeps its 立體主角; a song of moods and movement gets the piece. Deterministic.

import { FORMS, FORM_IDS, type FormId } from "@/lib/stage/monument/forms";
import { MATERIAL_IDS, MATERIAL_LABEL, type MaterialId } from "@/lib/stage/monument/light";
import type { RecentLook } from "@/lib/types";
import type { Findings } from "./findings";

/** On in production; the unit tests switch it off in their setup and ask for it where they test it. */
export const pieceConfig = { enabled: true };

/** The images each form carries, strongest first. */
const IMAGES: Record<FormId, readonly string[]> = {
  ribbon: ["sea", "river", "road", "wind", "metal", "night", "storm", "harbor"],
  veil: ["window", "wind", "dream", "night", "home", "snow", "dusk", "lonely", "heaven"],
  ring: ["moon", "universe", "eyes", "world", "stars", "memory", "mirror", "dawn"],
  lily: ["flower", "heart", "spring", "embrace", "wither", "tears", "breath", "candle"],
  wing: ["wings", "freedom", "sky", "heaven", "fire", "war", "autumn", "youth"],
  loop: ["train", "road", "dance", "city", "signal", "voice", "neon", "youth"],
  helix: ["storm", "smoke", "desert", "ash", "dream", "memory", "chains", "dark"],
};

const GENRE_FORM: Record<string, readonly FormId[]> = {
  punk: ["wing", "loop"],
  "post-punk": ["helix", "ring"],
  metal: ["wing", "helix"],
  emo: ["veil", "wing"],
  "hip-hop": ["loop", "ring"],
  "math-rock": ["helix", "loop"],
  electronic: ["ring", "loop"],
  "city-pop": ["loop", "ribbon"],
  "indie-rock": ["ribbon", "wing"],
  "alt-rock": ["wing", "ribbon"],
  "indie-pop": ["lily", "loop"],
  pop: ["ribbon", "lily"],
  folk: ["veil", "lily"],
  ambient: ["veil", "ring"],
  "post-rock": ["ribbon", "ring"],
  shoegaze: ["veil", "lily"],
  "dream-pop": ["lily", "veil"],
  rnb: ["lily", "ribbon"],
  jazz: ["ribbon", "helix"],
  psychedelic: ["helix", "ring"],
};

const GENRE_MATERIAL: Record<string, readonly MaterialId[]> = {
  punk: ["obsidian", "silver"],
  "post-punk": ["obsidian", "silver"],
  metal: ["obsidian", "silver"],
  "hip-hop": ["champagne", "obsidian"],
  "city-pop": ["champagne", "silver"],
  rnb: ["champagne", "copper"],
  jazz: ["champagne", "copper"],
  folk: ["copper", "pearl"],
  "dream-pop": ["pearl", "ice"],
  shoegaze: ["pearl", "ice"],
  "indie-pop": ["pearl", "silver"],
  ambient: ["ice", "pearl"],
  electronic: ["silver", "ice"],
  "post-rock": ["silver", "ice"],
  psychedelic: ["copper", "ice"],
};

/** What people call them (an instruction that names one gets it). */
const FORM_WORDS: Record<FormId, readonly string[]> = {
  ribbon: ["緞帶", "絲帶", "彩帶", "ribbon"],
  veil: ["帷幕", "布幕", "窗簾", "薄紗", "絲綢", "veil", "curtain"],
  ring: ["圓環", "環", "圈", "ring"],
  lily: ["海芋", "花瓣", "百合", "lily"],
  wing: ["羽翼", "翅膀", "羽毛", "wing"],
  loop: ["迴環", "迴圈", "loop"],
  helix: ["螺旋", "旋轉", "helix", "spiral"],
};
const MATERIAL_WORDS: Record<MaterialId, readonly string[]> = {
  silver: ["液態銀", "液態金屬", "水銀", "銀色", "鉻", "chrome", "silver"],
  obsidian: ["黑曜石", "黑色金屬", "亮黑", "obsidian"],
  champagne: ["香檳金", "金色", "黃金", "gold"],
  copper: ["玫瑰銅", "玫瑰金", "古銅", "銅", "copper"],
  pearl: ["珍珠", "白瓷", "陶瓷", "pearl"],
  ice: ["霧面玻璃", "玻璃", "冰", "glass"],
};
const PIECE_RE = /雕塑|液態(?:銀|金屬)|sculptur/i;
const NONE_RE = /(?:不要|不用|別|拿掉|移除|去掉|沒有)[^，。；,.;]{0,6}雕塑/;

/** What an instruction asks about the piece: none, one of any kind, or parts of it by name. */
export function pieceWish(instruction: string | null | undefined): { kind: "none" | "any" | null; form?: FormId; material?: MaterialId } {
  const t = (instruction ?? "").toLowerCase();
  if (!t.trim()) return { kind: null };
  if (NONE_RE.test(t)) return { kind: "none" };
  if (!PIECE_RE.test(t)) return { kind: null };
  const find = <T extends string>(table: Record<T, readonly string[]>): T | undefined => {
    let best: { id: T; n: number } | undefined;
    for (const id of Object.keys(table) as T[]) for (const w of table[id]) if (t.includes(w) && (!best || w.length > best.n)) best = { id, n: w.length };
    return best?.id;
  };
  const form = find(FORM_WORDS);
  const material = find(MATERIAL_WORDS);
  return { kind: "any", ...(form ? { form } : {}), ...(material ? { material } : {}) };
}

const PLACE = [1, 0.8, 0.65, 0.5, 0.42, 0.36, 0.3, 0.26, 0.22] as const;

export interface PieceOptions {
  /** the library's most recent looks, latest first (form "piece", texture = the form's id) */
  looks?: readonly RecentLook[];
  ballad?: boolean;
  dark?: boolean;
  temperature?: string | null;
}

/** The forms for a song, best first. */
export function rankPieces(f: Findings, opts: PieceOptions = {}): FormId[] {
  const top = f.imagery.slice(0, 6);
  const max = top[0]?.weight || 1;
  const genre = GENRE_FORM[f.genre?.id ?? ""] ?? [];
  const worn = (opts.looks ?? []).slice(0, 10).map((l) => (l.form === "piece" ? l.texture : undefined));
  const ranked = FORM_IDS.map((id, order) => {
    let score = 0.05;
    for (const h of top) {
      const at = IMAGES[id].indexOf(h.family.id);
      if (at >= 0) score += (h.weight / max) * PLACE[at];
    }
    const g = genre.indexOf(id);
    if (g >= 0) score += 0.34 - 0.12 * g;
    if (opts.ballad && (id === "veil" || id === "lily" || id === "ribbon")) score += 0.15;
    const uses = worn.filter((w) => w === id).length;
    score *= uses === 0 ? 1 : uses === 1 ? 0.5 : 0.25;
    return { id, score, order };
  })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.id);
  // two songs in a row never open with the same form, however well it fits
  if (ranked[0] === worn[0]) ranked.splice(0, 2, ranked[1], ranked[0]);
  return ranked;
}

/** The materials for a song, best first. */
export function rankMaterials(f: Findings, opts: PieceOptions = {}): MaterialId[] {
  const lead: MaterialId[] = [];
  if (opts.dark) lead.push("obsidian", "ice");
  else {
    const strong = f.imagery[0]?.family.id;
    if (strong === "snow" || strong === "glass") lead.push("ice");
    if (strong === "metal" || strong === "chains") lead.push("obsidian");
    if (strong === "autumn" || strong === "candle" || strong === "fire") lead.push("copper");
    if (strong === "dusk" || strong === "dawn") lead.push("champagne");
    lead.push(...(GENRE_MATERIAL[f.genre?.id ?? ""] ?? []));
    const warm = opts.temperature === "warm" || f.hints.temperature === "warm";
    if (opts.ballad) lead.push(warm ? "copper" : "pearl");
    lead.push(...(warm ? (["champagne", "copper"] as const) : (["silver", "ice"] as const)));
  }
  return [...new Set<MaterialId>([...lead, ...MATERIAL_IDS])];
}

/** The piece at this press of 「重新產生畫面」: another form each time, the material with it every other time. */
export function wallPiece(f: Findings, opts: PieceOptions & { turn: number; instruction?: string | null }): { form: FormId; material: MaterialId } {
  const wish = pieceWish(opts.instruction);
  const forms = rankPieces(f, opts);
  const materials = rankMaterials(f, opts);
  const turn = Math.max(0, Math.floor(opts.turn));
  return { form: wish.form ?? forms[turn % forms.length], material: wish.material ?? materials[Math.floor(turn / 2) % 3] };
}

/** The list Claude chooses from (scene-program.ts puts it in the brief). */
export const PIECE_DOC = `雕塑畫面：不寫 GLSL 主角，改用舞台內建的一件即時 3D 雕塑當整個畫面（真的反射、折射、自我倒影；主歌收著、快到副歌時展開、副歌一次打開，都由舞台照段落處理，字的位置也由它安排）。適合講心情、流動、距離、時間，說不出一樣具體東西的歌。
要用它就把 sculpture 寫成 "piece:<造型>/<材質>"，例如 "piece:ribbon/silver"；這時 source 不會用到，寫一個最短的 scene 就好；每段的 note 照樣寫，字的位置由舞台決定。
造型：${FORM_IDS.map((id) => `${id}（${FORMS[id].name}：${FORMS[id].note}）`).join("；")}
材質：${MATERIAL_IDS.map((id) => `${id}（${MATERIAL_LABEL[id]}）`).join("、")}`;
