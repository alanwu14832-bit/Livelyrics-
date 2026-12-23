// 音樂祭看板 (round 43) in the panels: what a pick lays on the plan, and the poster in words for every
// place that names a song's look (設計總覽, 控制台, 設計方向, 一頁提案, 排版). Pure: no request, no Claude,
// no charge. The design under the poster is never touched, so switching back to 電影感 finds it as it was.

import { errorText } from "@/lib/console/ai-backgrounds";
import { INK_SETS, INK_STATES, inksFor, swatch, type InkSet, type InkState } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLE_INFO, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { backgroundsCanShow, stageBackgrounds } from "@/lib/stage/media/background";
import { projectSafety } from "@/lib/stage/safety";
import { MODELS } from "@/lib/stage/sculpture/library";
import { sculptureName } from "@/lib/stage/sculpture/compose";
import { posterFaces } from "@/lib/type/poster";
import { titleCardNote } from "@/lib/type/title-card";
import type { DesignPlan, FontId, Project, SceneProgram } from "@/lib/types";

export type Look = "poster" | "cinema";

/** Which look is on the wall; a song from before the posters shows its design (電影感). */
export const lookOf = (plan: DesignPlan | null | undefined): Look => (activePoster(plan) ? "poster" : "cinema");

/** The song's poster, on or off; null = it never had one (the server suggests the first). */
export const storedPoster = (plan: DesignPlan | null | undefined): Poster | null => normalizePoster(plan?.poster);

export function withPoster(project: Project, poster: Poster | null): Project {
  return project.plan ? { ...project, plan: { ...project.plan, poster } } : project;
}

/** The design without its poster, for the panels that show the 電影感 underneath (never saved). */
export function cinemaProject(project: Project): Project {
  const poster = activePoster(project.plan);
  return poster ? withPoster(project, { ...poster, on: false }) : project;
}

/** 換一個排法: the next arrangement of the same style. */
export const nextVary = (p: Poster): Pick<Poster, "vary"> => ({ vary: (p.vary + 1) % 1000 });

/** The character a text field asks for: the last one typed that can be set, "" for none. */
export function oneGlyph(text: string): string {
  const all = [...text.trim()].filter((c) => /[\p{L}\p{N}]/u.test(c));
  return all[all.length - 1] ?? "";
}

/** 「一個字」 does something here: where nothing is printed it has the wall while nobody sings; a street sign and a board of lamps show it beside, or in turn with, the picture (poster-model.test.ts asks the stage). */
export const glyphShows = (style: PosterStyle, subject: string): boolean => subject === "none" || style === "showtime" || style === "matrix";

/** Where a style prints its picture, in one line for the panel. */
export function pictureNote(style: PosterStyle, subject: string): string {
  if (subject === "none") return style === "showtime" ? "沒有主角：沒有人唱的時候，招牌上是「一個字」。" : "沒有主角：沒有人唱的時候，「一個字」會放大到整面牆。";
  switch (style) {
    case "print":
    case "labels":
    case "collage":
      return "短句的旁邊印主角；沒有人唱的時候，主角放大，整面牆都是它。";
    case "concrete":
      return "主角在直排歌詞的旁邊；沒有人唱的時候，它單獨站在牆上。";
    case "billboard":
    case "monolith":
    case "wave":
      return "主角只在沒有人唱的時候出現，整面牆都是它。";
    case "matrix":
      return "主角只在沒有人唱的時候出現，由燈點組成，和「一個字」輪流。";
    case "showtime":
      return "主角只在沒有人唱的時候出現，旁邊的招牌上是「一個字」。";
  }
}

/** The name of the song's own 3D model, "" when its design has none. */
export const ownSubject = (plan: DesignPlan | null | undefined): string => sculptureName(plan?.sceneProgram);

/** One of the song's AI 背景圖 is on the stage, for a poster to print: switched on, and let through by the LED settings. */
export const stillOnStage = (project: Pick<Project, "assets" | "output">): boolean => stageBackgrounds(project).length > 0 && backgroundsCanShow(projectSafety(project));

/**
 * What is printed: none for a song whose design lost its model, or without an AI 背景圖 on stage
 * (`still`: stillOnStage), whatever the poster says.
 */
export function shownSubject(plan: DesignPlan | null | undefined, poster: Poster, still: boolean): { id: string; name: string } {
  const own = ownSubject(plan);
  if (poster.subject === "still") return still ? { id: "still", name: "AI 背景圖" } : { id: "none", name: "" };
  if (poster.subject === "own") return own ? { id: "own", name: own } : { id: "none", name: "" };
  const model = MODELS.find((m) => m.id === poster.subject);
  return model ? { id: model.id, name: model.name } : { id: "none", name: "" };
}

export interface PosterFacts {
  poster: Poster;
  style: string;
  description: string;
  inks: string;
  set: InkSet;
  subject: string;
  fonts: { cjk: FontId; latin: FontId; weight: number };
}

/** The poster on the wall in the operator's words; null when the design itself is. `still`: stillOnStage(song), where the subject is named. */
export function posterFacts(plan: DesignPlan | null | undefined, still = false): PosterFacts | null {
  const poster = activePoster(plan);
  if (!poster) return null;
  const info = POSTER_STYLE_INFO[poster.style];
  const set = inksFor(poster.style, poster.inks);
  return { poster, style: info.label, description: info.description, inks: set.label, set, subject: shownSubject(plan, poster, still).name, fonts: posterFaces(poster.style, set.heat) };
}

const STATE_ROLE: Record<InkState, string> = { calm: "主歌", rise: "鋪陳", loud: "副歌", flip: "反面" };

/** The colours of a poster as a palette (音樂祭看板 prints nothing in the design's own colours), each once: its four sheets', and the one it sets a word in. */
export function posterPalette(facts: PosterFacts): { hex: string; role: string }[] {
  const all = [...INK_STATES.map((state) => ({ hex: swatch(facts.poster.style, facts.set[state]), role: STATE_ROLE[state] })), { hex: facts.set.loud.accent, role: "點綴" }];
  return all.filter((c, i) => all.findIndex((x) => x.hex === c.hex) === i);
}

/** Instructions that do something to this poster, with Claude or without (no style or inks it already has). */
export function posterSuggestions(poster: Poster): string[] {
  const style = POSTER_STYLE_INFO[poster.style === "collage" ? "print" : "collage"].label;
  const inks = INK_SETS[poster.inks === "acid" ? "ember" : "acid"].label;
  return ["副歌更熱血一點", "整體更安靜、留白多一點", `換成${style}`, `換成${inks}`, "減少歌詞，讓畫面當主角", "換一個新方向"];
}

/** What a run says when its instruction changed nothing on the wall, cut out of its log; null when it did. */
export function wallUnchanged(log: readonly { message: string }[]): string | null {
  for (const l of log) {
    const said = /[^。]*牆上的看板沒有變[^。]*。?/.exec(l.message);
    if (said) return said[0];
  }
  return null;
}

/** 歌名字卡's line under its switch: on a poster the card is set in the poster's faces. */
export function cardNote(project: Project): string {
  const note = titleCardNote(project);
  return activePoster(project.plan) ? note.replace("用這首歌自己的字型", "用看板的字型") : note;
}

/** The sentence over 「電影感的設定」: what is in there is not on the wall, but for what this poster takes from it. */
export function cinemaNote(poster: Poster, titleCard: boolean): string {
  const also = [
    ...(titleCard ? ["「歌名字卡」開著的話，看板也會顯示"] : []),
    ...(poster.subject === "own" ? ["看板的主角用的是這裡的「立體主角」，加入、更換、改用雕塑畫面或重新產生畫面，牆上也會跟著變"] : []),
    ...(poster.subject === "still" ? ["看板的主角用的是這裡的「AI 背景圖」，生成、開關或刪除，牆上也會跟著變"] : []),
  ];
  return `這些都屬於電影感，現在不在牆上。改了會留著，畫面風格切回電影感就看得到。${also.length ? `例外：${also.join("；")}。` : ""}`;
}

type Review = NonNullable<SceneProgram["review"]>;
/** What a look at the frames was about: these picks of the poster, or null = the 電影感 picture (absent before round 43). */
type SeenPoster = Pick<Poster, "style" | "inks" | "subject" | "glyph" | "vary">;

/**
 * 看成品's word on the picture that is on the wall now, or null: on a poster only while its picks are the
 * ones that were looked at, on 電影感 only when its own frames were.
 */
export function wallReview(plan: DesignPlan | null | undefined): Review | null {
  const review = (plan?.sceneProgram?.review ?? null) as (Review & { of?: SeenPoster | null }) | null;
  if (!review) return null;
  const now = activePoster(plan);
  const seen = normalizePoster(review.of);
  if (!now || !seen) return now || seen ? null : review;
  return now.style === seen.style && now.inks === seen.inks && now.subject === seen.subject && now.glyph === seen.glyph && now.vary === seen.vary ? review : null;
}

/**
 * Save picks one at a time, the newest first in line: a swatch tapped while the last one is still being
 * saved is sent next, and what was tapped in between is never sent. `take` hands over the waiting pick.
 * Answers the last project the server confirmed and, when the final pick was refused, why.
 */
export async function savePicks(take: () => Poster | null, send: (poster: Poster) => Promise<Project>): Promise<{ saved: Project | null; error: string | null }> {
  let saved: Project | null = null;
  let error: string | null = null;
  for (let next = take(); next; next = take()) {
    try {
      saved = await send(next);
      error = null;
    } catch (e) {
      error = errorText(e, "伺服器沒有正常回應，請再試一次。");
    }
  }
  return { saved, error };
}
