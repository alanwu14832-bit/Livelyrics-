// Pure helpers for the console's quick plan edits and the 1–9 scene bank.

import { LYRIC_PLACEMENTS, LYRIC_STYLE_IDS, MEDIA_BLENDS, MEDIA_FITS, MEDIA_TREATMENTS, SCENE_IDS } from "@/lib/schema";
import { linesOfSection } from "@/lib/timeline";
import type { DesignPlan, LyricPlacement, LyricStyleId, Project, SceneId, SectionDesign, SectionMedia } from "@/lib/types";

export type SectionPatch = Partial<Pick<SectionDesign, "scene" | "lyricStyle" | "lyricPlacement" | "lyricScale" | "transitionIn" | "media">>;

const TREATMENT_SET = new Set<string>(MEDIA_TREATMENTS);
const FIT_SET = new Set<string>(MEDIA_FITS);
const BLEND_SET = new Set<string>(MEDIA_BLENDS);

/** A well-formed media value (opacity clamped and rounded), or undefined when invalid. */
export function cleanMedia(m: SectionMedia | null): SectionMedia | null | undefined {
  if (m === null) return null;
  if (!m || typeof m.assetId !== "string" || !m.assetId) return undefined;
  if (!TREATMENT_SET.has(m.treatment) || !FIT_SET.has(m.fit) || !BLEND_SET.has(m.blend) || !Number.isFinite(m.opacity)) return undefined;
  return { assetId: m.assetId, treatment: m.treatment, fit: m.fit, opacity: Math.round(Math.min(1, Math.max(0, m.opacity)) * 100) / 100, blend: m.blend };
}

export const LYRIC_SCALE_MIN = 0.6;
export const LYRIC_SCALE_MAX = 1.8;

const SCENES = new Set<string>(SCENE_IDS);
const STYLES = new Set<string>(LYRIC_STYLE_IDS);
const PLACEMENTS = new Set<string>(LYRIC_PLACEMENTS);
const TRANSITIONS = new Set<string>(["cut", "fade", "flash", "wipe", "bloom"]);

export const isSceneId = (x: unknown): x is SceneId => typeof x === "string" && SCENES.has(x);
export const isLyricStyleId = (x: unknown): x is LyricStyleId => typeof x === "string" && STYLES.has(x);
export const isPlacement = (x: unknown): x is LyricPlacement => typeof x === "string" && PLACEMENTS.has(x);

/**
 * Returns a new plan with section `index` patched (invalid values are ignored), or the
 * same plan object when nothing changed.
 */
export function patchSection(plan: DesignPlan, index: number, patch: SectionPatch): DesignPlan {
  const section = plan.sections[index];
  if (!section) return plan;
  const next: SectionDesign = { ...section };
  let changed = false;
  if (patch.scene !== undefined && isSceneId(patch.scene) && patch.scene !== section.scene) {
    next.scene = patch.scene;
    changed = true;
  }
  if (patch.lyricStyle !== undefined && isLyricStyleId(patch.lyricStyle) && patch.lyricStyle !== section.lyricStyle) {
    next.lyricStyle = patch.lyricStyle;
    changed = true;
  }
  if (patch.lyricPlacement !== undefined && isPlacement(patch.lyricPlacement) && patch.lyricPlacement !== section.lyricPlacement) {
    next.lyricPlacement = patch.lyricPlacement;
    changed = true;
  }
  if (patch.lyricScale !== undefined && Number.isFinite(patch.lyricScale)) {
    const scale = Math.round(Math.min(LYRIC_SCALE_MAX, Math.max(LYRIC_SCALE_MIN, patch.lyricScale)) * 100) / 100;
    if (scale !== section.lyricScale) {
      next.lyricScale = scale;
      changed = true;
    }
  }
  if (patch.transitionIn !== undefined && TRANSITIONS.has(patch.transitionIn) && patch.transitionIn !== section.transitionIn) {
    next.transitionIn = patch.transitionIn;
    changed = true;
  }
  if (patch.media !== undefined) {
    const media = cleanMedia(patch.media);
    if (media !== undefined && JSON.stringify(media) !== JSON.stringify(section.media ?? null)) {
      next.media = media;
      changed = true;
    }
  }
  if (!changed) return plan;
  const sections = plan.sections.slice();
  sections[index] = next;
  return { ...plan, sections };
}

/** The same part of two copies of a plan (absent and null are both "none"). */
export const samePart = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What another window changed in this song's plan and saved itself: the type system (the 排版 editor) and
 * the poster (the design overview). The rest of `plan` stays, so section edits made here, saved or not,
 * survive. The picture under a poster, which may print its 3D model, comes along when `from` brings it: only
 * the server's copy does, another window's may be older. The same plan object when nothing changed.
 */
export function adoptShared(plan: DesignPlan, from: Pick<DesignPlan, "typeSystem" | "poster" | "sceneProgram">): DesignPlan {
  const type = !samePart(plan.typeSystem, from.typeSystem);
  const poster = !samePart(plan.poster, from.poster);
  const program = from.poster != null && from.sceneProgram != null && !samePart(plan.sceneProgram, from.sceneProgram);
  if (!type && !poster && !program) return plan;
  const next: DesignPlan = { ...plan };
  if (type) {
    if (from.typeSystem) next.typeSystem = from.typeSystem;
    else delete next.typeSystem;
  }
  if (poster) {
    if (from.poster) next.poster = from.poster;
    else delete next.poster;
  }
  if (program) next.sceneProgram = from.sceneProgram;
  return next;
}

/**
 * The plan as every window saves it that does not pick the poster: without one, so that the stored poster
 * stays. A copy that was read before the last pick would otherwise write the old one back.
 */
export function withoutPoster(plan: DesignPlan): DesignPlan {
  const next: DesignPlan = { ...plan };
  delete next.poster;
  return next;
}

/** Scenes that fill the bank after the song's own scenes, most useful first. */
const BANK_FILL: SceneId[] = ["motif", "gradient", "nebula", "particles", "waves", "bokeh", "rain", "ink", "shards", "grid", "tunnel"];

export const SCENE_BANK_SIZE = 9;

/**
 * The 9 scenes on keys 1–9: the scenes this song's plan uses (in order of first
 * appearance, "blackout" excluded — B is the blackout key), then the rest by usefulness.
 */
export function sceneBank(plan: DesignPlan | null): SceneId[] {
  const bank: SceneId[] = [];
  const add = (s: SceneId) => {
    if (s !== "blackout" && !bank.includes(s) && bank.length < SCENE_BANK_SIZE) bank.push(s);
  };
  for (const section of plan?.sections ?? []) if (isSceneId(section.scene)) add(section.scene);
  for (const s of BANK_FILL) add(s);
  return bank;
}

/**
 * Round 25 (m8): the lyric styles the console offers as overrides — only the ones the engine really
 * renders for these lines. 卡拉 OK 填色 sweeps a line by its timing: it is offered only when every
 * timed line (of the section, when given) has a real start (no estimated or untimed lines), never for
 * a show look's free text. The style in use stays offered so it can be switched back.
 */
export function offeredLyricStyles(
  project: Pick<Project, "lyrics" | "plan">,
  opts: { text?: boolean; sectionIndex?: number | null; current?: LyricStyleId | null } = {},
): LyricStyleId[] {
  const plan = project.plan;
  const all = project.lyrics?.lines ?? [];
  const own = plan && opts.sectionIndex != null && plan.sections[opts.sectionIndex] ? linesOfSection(plan, all, opts.sectionIndex, plan.sections[plan.sections.length - 1].end) : all;
  const lines = own.filter((l) => l.text.trim());
  const timed = !opts.text && lines.length > 0 && lines.every((l) => typeof l.start === "number" && !l.estimated);
  return LYRIC_STYLE_IDS.filter((s) => s !== "karaoke" || timed || s === opts.current);
}
