// 音樂祭看板 (round 43) in the panels: what a pick lays on the plan, and the poster in words for every
// place that names a song's look (設計總覽, 控制台, 設計方向, 一頁提案, 排版). Pure: no request, no Claude,
// no charge. The design under the poster is never touched, so switching back to 電影感 finds it as it was.

import { errorText } from "@/lib/console/ai-backgrounds";
import { INK_SETS, type InkSet } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLE_INFO, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { MODELS } from "@/lib/stage/sculpture/library";
import { sculptureName } from "@/lib/stage/sculpture/compose";
import { posterFaces } from "@/lib/type/poster";
import type { DesignPlan, FontId, Project } from "@/lib/types";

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

/** Styles that set one character as tall as the wall while nobody sings (their sheets draw it: poster-model.test.ts). */
const TOWERS: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["print", "labels", "collage", "matrix", "monolith"]);
/** 「一個字」 does something here: this style draws it, and nothing is printed in its place. */
export const glyphShows = (style: PosterStyle, subject: string): boolean => TOWERS.has(style) && subject === "none";

/** Where a style prints its picture, in one line for the panel. */
export function pictureNote(style: PosterStyle, subject: string): string {
  if (subject === "none") return TOWERS.has(style) ? "沒有主角：沒有人唱的時候，「一個字」會放大到整面牆。" : "沒有主角：牆上只有字、色塊和這個風格自己的圖形。";
  switch (style) {
    case "print":
    case "labels":
    case "collage":
      return "主角印在字的旁邊；字撐滿整面牆時，它淡淡地印在字的後面。";
    case "concrete":
      return "主角像模板噴在直排歌詞的旁邊。";
    case "billboard":
    case "matrix":
    case "wave":
      return "主角淡淡地留在字的後面；沒有人唱的時候，整面牆都是它。";
    case "showtime":
    case "monolith":
      return "主角只在沒有人唱的時候出現。";
  }
}

/** The name of the song's own 3D model, "" when its design has none. */
export const ownSubject = (plan: DesignPlan | null | undefined): string => sculptureName(plan?.sceneProgram);

/** What is printed: a song whose design lost its model shows none, whatever the poster says. */
export function shownSubject(plan: DesignPlan | null | undefined, poster: Poster): { id: string; name: string } {
  const own = ownSubject(plan);
  if (poster.subject === "still") return { id: "still", name: "AI 背景圖" };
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

/** The poster on the wall in the operator's words; null when the design itself is. */
export function posterFacts(plan: DesignPlan | null | undefined): PosterFacts | null {
  const poster = activePoster(plan);
  if (!poster) return null;
  const info = POSTER_STYLE_INFO[poster.style];
  const set = INK_SETS[poster.inks];
  return { poster, style: info.label, description: info.description, inks: set.label, set, subject: shownSubject(plan, poster).name, fonts: posterFaces(poster.style, set.heat) };
}

/** The four grounds of a poster as a palette (音樂祭看板 prints nothing in the design's own colours), each once. */
export function posterPalette(facts: PosterFacts): { hex: string; role: string }[] {
  const s = facts.set;
  const all = [
    { hex: s.calm.ground, role: "主歌" },
    { hex: s.rise.ground, role: "鋪陳" },
    { hex: s.loud.ground, role: "副歌" },
    { hex: s.flip.ground, role: "反面" },
  ];
  return all.filter((c, i) => all.findIndex((x) => x.hex === c.hex) === i);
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
