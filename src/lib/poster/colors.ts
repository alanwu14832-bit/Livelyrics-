// The colours a song is known by outside the wall: cards, headers, the timeline, the venue's lights. With
// a 音樂祭看板 on they are its inks — nothing on the wall is in the design's own colours then — else the
// design's. Kept free of the stage's modules, so a light page may import it.

import type { DesignPlan, SectionDesign, SectionKind } from "../types";
import { INK_SETS, inksFor, SECTION_INK, type InkSet, type InkSetId, type Pair } from "./inks";

type PlanLike = Pick<DesignPlan, "poster"> & { keyVisual?: { palette?: { hex?: string }[] } };

function inksOf(plan: Pick<DesignPlan, "poster"> | null | undefined): InkSet | null {
  const p = plan?.poster;
  return p?.on && INK_SETS[p.inks as InkSetId] ? inksFor(p.style, p.inks as InkSetId) : null;
}

/** A 音樂祭看板 is on the wall (the design's own scene, styles and transitions are not). */
export const posterShown = (plan: Pick<DesignPlan, "poster"> | null | undefined): boolean => inksOf(plan) != null;

/** How far a colour is from grey (0–1). */
function chroma(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return Math.max(...c) - Math.min(...c);
}

const lively = (colors: readonly string[]): string => colors.reduce((best, c) => (chroma(c) > chroma(best) ? c : best));

/** The song's colours, its ground first (a card's or a header's small picture). */
export function songColors(plan: PlanLike | null | undefined): string[] {
  const inks = inksOf(plan);
  if (!inks) return (plan?.keyVisual?.palette ?? []).map((c) => c?.hex).filter((h): h is string => typeof h === "string");
  return [...new Set([inks.calm.ground, inks.loud.ground, inks.calm.accent, inks.rise.ground])];
}

/** The inks a section starts in (its chorus lines may turn them over); null when the design itself is on the wall. */
export function sectionInks(plan: Pick<DesignPlan, "poster"> | null | undefined, kind: SectionKind): Pair | null {
  return inksOf(plan)?.[SECTION_INK[kind] ?? "calm"] ?? null;
}

/** [ground, main colour, accent] of a section, as its lists and the timeline show it. */
export function sectionColors(plan: Pick<DesignPlan, "poster"> | null | undefined, section: Pick<SectionDesign, "kind" | "colorway">): readonly string[] {
  const p = sectionInks(plan, section.kind);
  return p ? [p.ground, lively([p.ground, p.light, p.accent]), p.accent] : section.colorway;
}
