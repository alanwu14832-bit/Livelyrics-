// Round 24 (N4): what the wall actually shows, in the operator's words. Since the scene program (專屬
// 畫面) took over the wall, a section's built-in scene (粒子星空, 水墨流動…) is only what a number key
// or a failed compile falls back to; the console, the timeline and the design tab name the program's
// form and what it does in the section (退後, 長大, 打開…) instead. Pure, client-safe.

import { POSTER_STYLE_INFO, type Poster, type PosterStyle } from "../../poster/spec";
import { activePoster } from "../../poster/view";
import { SCENE_LABELS } from "../scenes/labels";
import type { DesignPlan, SectionDesign, SectionKind } from "../../types";
import { activeProgram, planSection } from "./model";

export interface SectionWall {
  /** short name for lists and the timeline: 「軌道・打開」, or the built-in scene's label */
  name: string;
  /** one sentence: what the picture does in this section */
  note: string;
  /** the scene program draws this section (false: the built-in scene does) */
  program: boolean;
}

/** The verb of a section's program state: how the form behaves here. */
export function programRole(kind: SectionKind, mode: number, lyrics = true): string {
  if (mode === 1) return "長大";
  switch (kind) {
    case "chorus":
    case "solo":
      return lyrics ? "打開" : "展開";
    case "bridge":
      return "變形";
    case "breakdown":
      return "留白";
    case "intro":
      return "微光";
    case "outro":
      return "收光";
    case "pre-chorus":
      return "長大";
    case "interlude":
      return lyrics ? "退後" : "展開";
    default:
      return "退後";
  }
}

const ROLE_NOTE: Record<string, string> = {
  長大: "形狀隨著這一段慢慢長大，準備在下一段打開",
  打開: "形狀放大到越出畫面，整面牆打開",
  展開: "形狀完全展開，層次加到最多",
  變形: "同一個形狀換一個規則",
  留白: "幾乎只剩留白",
  微光: "只留一點點光",
  收光: "慢慢收回光",
  退後: "畫面退後，形狀退後、小小地站著，不搶字",
};

/** What a section's sheets of a 音樂祭看板 (round 43) are called. */
const POSTER_ROLE: Record<SectionKind, string> = { intro: "前奏", verse: "主歌", "pre-chorus": "鋪陳", chorus: "副歌", bridge: "橋段", solo: "獨奏", breakdown: "留白", interlude: "間奏", outro: "尾奏" };

/** What each style puts on the wall: under a quiet line, in a chorus, and while nobody sings. */
const POSTER_NOTE: Record<PosterStyle, { quiet: string; chorus: string; alone: string }> = {
  print: { quiet: "短句和主角各佔一邊，長句橫跨整面牆、下方是一塊色面", chorus: "滿版大字、一個詞放到最大、字和主角各一半，輪流換", alone: "主角放大到超出畫面" },
  billboard: { quiet: "字靠左排，下方是一塊色面", chorus: "字撐滿整面牆、一列反白，下一句把一個詞放到最大", alone: "一個被畫面切掉的大字，每兩小節換一個切法" },
  labels: { quiet: "短句的標籤和主角各佔一邊，長句的標籤橫跨整面牆", chorus: "一張大標籤斜貼，其餘是小標籤", alone: "主角做成貼紙，佔住整面牆" },
  collage: { quiet: "撕開的色紙上，字和主角各佔一邊", chorus: "麥克筆大字撐滿整面牆，或和剪下來的主角各一半", alone: "剪下來的主角貼在撕開的色紙上" },
  matrix: { quiet: "黑底燈牌，字用這首歌的顏色亮起", chorus: "字換成白光，每隔一句反成亮底暗字", alone: "燈點組成主角或一個大字" },
  showtime: { quiet: "幾塊招牌拼在上方，最下面一塊留空", chorus: "招牌拼滿整面牆，每一小句一塊", alone: "主角和大字各佔一塊招牌" },
  wave: { quiet: "字沿著波浪排在上方，下方是一塊色面", chorus: "字沿著波浪撐滿整面牆", alone: "整面牆都是波浪，主角在中間" },
  concrete: { quiet: "直排的字和主角各佔一邊", chorus: "亮色的底，直排大字佔滿整面牆", alone: "主角單獨站在平塗的底色上" },
  monolith: { quiet: "一個字頂天立地，整句放在旁邊", chorus: "每一句換一個頂天的大字，左右輪流", alone: "整面牆是一個字的局部" },
};
/** Without anything printed the words have the wall to themselves, and one character the breaks. */
const BARE: Partial<Record<PosterStyle, { quiet: string; chorus?: string; alone: string }>> = {
  print: { quiet: "字靠左排，下方是一塊色面", chorus: "滿版大字和一個詞放到最大，輪流換", alone: "一個被畫面切掉的大字" },
  labels: { quiet: "標籤貼在上方，下方是一塊色面", alone: "一個被畫面切掉的大字" },
  collage: { quiet: "麥克筆字在上方，下方是一張撕開的色紙", chorus: "麥克筆大字撐滿整面牆，或把一個詞放到最大", alone: "撕開的色紙上，一個被畫面切掉的大字" },
  matrix: { quiet: "黑底燈牌，字用這首歌的顏色亮起", alone: "燈點組成一個大字" },
  showtime: { quiet: "幾塊招牌拼在上方，最下面一塊留空", alone: "幾塊招牌，其中兩塊是大字" },
  wave: { quiet: "字沿著波浪排在上方，下方是一塊色面", alone: "整面牆都是波浪和一個大字" },
  concrete: { quiet: "直排的字，四周留白", alone: "平塗的底色上，一個被畫面切掉的大字" },
};

function posterNote(poster: Poster, section: SectionDesign | null): string {
  const kind = section?.kind ?? "verse";
  const bare = poster.subject === "none" ? BARE[poster.style] : undefined;
  const note = { ...POSTER_NOTE[poster.style], ...bare };
  if (kind === "intro" || kind === "solo" || kind === "interlude" || section?.lyricStyle === "hidden") return `沒有人唱的時候：${note.alone}`;
  if (kind === "chorus") return note.chorus;
  return `${kind === "pre-chorus" || kind === "bridge" ? "換一個底色；" : "安靜的底色；"}${note.quiet}`;
}

/** The program's name on the wall (its title), or null when no program draws the song. With a 音樂祭看板 on, its style. */
export function programName(plan: DesignPlan | null | undefined): string | null {
  const poster = activePoster(plan);
  if (poster) return POSTER_STYLE_INFO[poster.style].label;
  const p = activeProgram(plan);
  return p ? p.title?.trim() || "專屬畫面" : null;
}

/** The song has words on the wall (an instrumental's plan hides every section). */
function hasWords(plan: DesignPlan): boolean {
  return (plan.typeSystem?.lines?.length ?? 0) > 0 || plan.sections.some((s) => s.lyricStyle !== "hidden");
}

/** What the wall shows in a section: the program's form and its role there, else the built-in scene. */
export function sectionWall(plan: DesignPlan | null | undefined, index: number | null): SectionWall {
  const section: SectionDesign | null = plan && index != null ? (plan.sections[index] ?? null) : null;
  const poster = activePoster(plan);
  if (poster) {
    const role = POSTER_ROLE[section?.kind ?? "verse"] ?? POSTER_ROLE.verse;
    return { name: `${POSTER_STYLE_INFO[poster.style].label}・${role}`, note: posterNote(poster, section), program: true };
  }
  const program = activeProgram(plan);
  if (program && plan) {
    const state = planSection(plan, program, section, index);
    const title = program.title?.trim() || "專屬畫面";
    const role = programRole(section?.kind ?? "verse", Math.round(state.mode), hasWords(plan));
    const note = program.sections.find((s) => s.sectionId === section?.id)?.note?.trim() || ROLE_NOTE[role] || "";
    return { name: `${title}・${role}`, note, program: true };
  }
  const scene = section?.scene ?? "gradient";
  return { name: SCENE_LABELS[scene] ?? scene, note: "", program: false };
}
