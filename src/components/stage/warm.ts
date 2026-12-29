// Getting a project ready before it is on stage (show mode, phase 2b): its lyric fonts (the
// unicode-range slices of the CJK fonts that its text needs, loaded through the FontFaceSet with
// next/font's generated family names) and its band media (decoded images and buffered videos
// through a MediaSources of its own, with the same crossOrigin="anonymous" handling as the stage,
// so cloud Blob redirects stay CORS-clean and the stage's own loads hit the cache), AI 背景圖 stills
// included (the same URLs as the stage, so a cacheable response is there before the item starts), and its
// 立體主角's file, when it is one made in Blender. Nothing here renders anything, and nothing throws.

import { stageAssets } from "@/lib/asset-scope";
import { backgroundsCanShow, stageBackgrounds } from "@/lib/stage/media/background";
import { projectSafety } from "@/lib/stage/safety";
import { allOf, askBaked, bakedNow } from "@/lib/stage/sculpture/baked/store";
import { buildMesh } from "@/lib/stage/sculpture/mesh";
import type { Sculpture } from "@/lib/stage/sculpture/spec";
import { resolveTypography } from "@/lib/stage/typography";
import { printedModel } from "@/lib/poster/frame";
import { activePoster, posterProject, posterViewOf, wallModel } from "@/lib/poster/view";
import { hasTypeSystem, resolveSystem } from "@/lib/type/resolve";
import type { FontId, Project } from "@/lib/types";
import { MediaSources } from "./MediaSources";
import { loadFaces, resolveFamilies } from "./type/fonts";

/** Every distinct character the project can show (lyrics, translations, a look's text), capped. */
export function projectText(project: Project, max = 3000): string {
  const parts: string[] = [];
  for (const line of project.lyrics?.lines ?? []) {
    parts.push(line.text ?? "");
    if (line.translation) parts.push(line.translation);
  }
  const unique = [...new Set([...parts.join("")])].filter((ch) => ch.trim()).join("");
  return [...unique].slice(0, max).join("");
}

/** A font-family list with each var(--x) replaced by its value on `el` (next/font defines them on <html>). */
export function resolveFontFamily(family: string, el: Element): string {
  let style: CSSStyleDeclaration | null = null;
  try {
    style = getComputedStyle(el);
  } catch {
    style = null;
  }
  return family.replace(/var\((--[\w-]+)\)/g, (_, name: string) => style?.getPropertyValue(name).trim() || "sans-serif");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The faces the type layer will ask for, and the characters it sets in them: those of the plan as the wall shows
 * it (a 音樂祭看板 has its own), its large character among them. Null for a plan without 字體藝術.
 */
export function typeFaces(given: Project): { fonts: { cjk: FontId; latin: FontId }; weights: number[]; text: string } | null {
  const plan = posterProject(given).plan;
  if (!hasTypeSystem(plan)) return null;
  const sys = resolveSystem(plan.typeSystem);
  const text = [...new Set([...`${posterViewOf(plan)?.glyph ?? ""}${given.meta?.title ?? ""}${projectText(given)}`])].filter((ch) => ch.trim()).join("");
  return { fonts: sys.fonts, weights: [...new Set([sys.weight, 700])], text };
}

/** Load the project's lyric fonts; resolves when they are in, or after `timeoutMs` at the latest. */
export async function warmFonts(project: Project, timeoutMs = 1500): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  try {
    const faces = typeFaces(project);
    if (faces) {
      await loadFaces(resolveFamilies(document.body, faces.fonts), faces.weights, faces.text, timeoutMs);
      return;
    }
    const typography = resolveTypography(project.plan);
    const family = resolveFontFamily(typography.family, document.documentElement);
    const text = projectText(project) || project.meta?.title || "Livelyrics";
    const weights = new Set([typography.weight, 700]);
    const loads = [...weights].map((w) => document.fonts.load(`${w} 64px ${family}`, text).catch(() => []));
    await Promise.race([Promise.all(loads), sleep(timeoutMs)]);
  } catch {
    /* a font that cannot load falls back like any other */
  }
}

/** 立體主角's file: how often it is looked after while its song is the next one (ms), … */
const TEND_MS = 100;
/** …and for how long at a time the parts are worked on that will have to stand in for it. */
const SLICE_MS = 4;

/** Keeps the next item's media warm (one project at a time; a new one replaces it). */
export class ProjectWarmer {
  private media = new MediaSources();
  private key = "";
  private asking: ReturnType<typeof setInterval> | undefined;

  warm(project: Project): void {
    void warmFonts(project, 20000);
    this.fetchModel(wallModel(project.plan), !!activePoster(project.plan));
    // AI 背景圖: every still the stage will draw (only while the LED safety gate lets them show)
    const stills = backgroundsCanShow(projectSafety(project)) ? stageBackgrounds(project) : [];
    const assets = [...stageAssets(project), ...stills];
    const used = new Set<string>();
    for (const s of project.plan?.sections ?? []) if (s?.media?.assetId) used.add(s.media.assetId);
    for (const a of stills) used.add(a.id);
    const key = `${project.id}|${project.bandId ?? ""}|${[...used].sort().join(",")}|${stills.map((a) => a.file).join(",")}`;
    if (key === this.key) return;
    this.key = key;
    this.media.setAssets(project, assets, used);
  }

  /**
   * 立體主角's file, held by this window from then on: the stage finds it there. A song may be the next one for minutes
   * while the hall's network is out, and nothing else asks for its model before its first frame: it goes on being asked
   * for (the loader keeps to its own pauses) until it is here. Once the wall would no longer wait for it, the parts it
   * would show instead are put together meanwhile, a little at a time: they too are there from the song's first frame.
   */
  private fetchModel(model: Sculpture | null, print: boolean): void {
    clearInterval(this.asking);
    if (!model?.baked) return;
    askBaked(model);
    this.asking = setInterval(() => {
      const now = bakedNow(model);
      if (typeof now === "object" && allOf(now)) return clearInterval(this.asking);
      askBaked(model);
      if (now === "none") buildMesh(print ? printedModel(model, 0, 1) : model, SLICE_MS);
    }, TEND_MS);
  }

  destroy(): void {
    clearInterval(this.asking);
    this.media.destroy();
    this.key = "";
  }
}
