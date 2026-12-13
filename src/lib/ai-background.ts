import { mergedMoodboard } from "./moodboard";
import type { Asset, CollectedVisual, MoodImage, Project } from "./types";

/** AI 背景圖 kept at once per song (deleting one frees its place). */
export const MAX_AI_BACKGROUNDS = 3;
/** Lifetime ceiling of billable image-provider calls per song (timeouts and discarded images count). */
export const MAX_AI_BACKGROUND_CALLS = 9;
export const MAX_AI_BACKGROUND_BYTES = 8 * 1024 * 1024;
/** Display label only. Whether an asset is a generated background is decided by `Asset.origin`. */
export const AI_BACKGROUND_TAG = "AI 生成";
export const AI_BACKGROUND_ORIGIN = "ai-background" as const;
/** Display label of a still generated with the band's pictures as style references (round 32). */
export const AI_REFERENCE_TAG = "參考樂團素材";

export type AiBackgroundProvider = "gemini" | "openai";
export const AI_BACKGROUND_PROVIDER_LABEL: Record<AiBackgroundProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
};

/** A still the server generated and stored (never decided by a user-editable tag). */
export function isAiBackground(asset: Pick<Asset, "origin">): boolean {
  return asset.origin === AI_BACKGROUND_ORIGIN;
}

/** A generated still the stage may draw: an image the operator has not taken off the stage. */
export function isStageBackground(asset: Pick<Asset, "origin" | "stageOff" | "mimeType">): boolean {
  return isAiBackground(asset) && asset.stageOff !== true && typeof asset.mimeType === "string" && asset.mimeType.startsWith("image/");
}

// ---------------------------------------------------------------------------
// The shape a still is generated in: the project's output canvas (src/lib/output.ts outputAspect)
// ---------------------------------------------------------------------------

export type AiBackgroundShape = "landscape" | "portrait" | "square";

/** landscape ≥ 1.5, portrait ≤ 0.67, anything between is generated square (the renderer cover-crops). */
export function aiBackgroundShape(aspect: number): AiBackgroundShape {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return "landscape";
  if (aspect >= 1.5) return "landscape";
  if (aspect <= 0.67) return "portrait";
  return "square";
}

/** What each provider is asked for, and the width / height the returned still is checked against. */
export const AI_BACKGROUND_SHAPES: Record<AiBackgroundShape, { gemini: string; openai: string; ratio: number }> = {
  landscape: { gemini: "16:9", openai: "1536x864", ratio: 16 / 9 },
  portrait: { gemini: "9:16", openai: "864x1536", ratio: 9 / 16 },
  square: { gemini: "1:1", openai: "1024x1024", ratio: 1 },
};

// ---------------------------------------------------------------------------
// Reference images (round 32): the band's own pictures as style references for a generation
// ---------------------------------------------------------------------------

/** how many reference images one generation carries at most */
export const MAX_AI_REFERENCES = 3;
/** a reference as it is stored: larger files are not offered (the server does not rescale images) */
export const MAX_AI_REFERENCE_BYTES = 2_500_000;
export const AI_REFERENCE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

export type AiReferenceKind = "cover" | "keyvisual" | "moodboard";
export const AI_REFERENCE_KIND_LABEL: Record<AiReferenceKind, string> = { cover: "專輯封面", keyvisual: "主視覺", moodboard: "參考圖" };

/** One image a generation may send along: a mood board image or a collected cover / key visual. */
export interface AiReferenceItem {
  id: string;
  kind: AiReferenceKind;
  name: string;
  /** "band": the band's shared mood board (its file lives with the band) */
  scope?: "band";
  mimeType: string;
  bytes: number;
}

function referenceOf(image: MoodImage, kind: AiReferenceKind): AiReferenceItem | null {
  if (!image || typeof image.id !== "string" || !AI_REFERENCE_TYPES.includes(image.mimeType)) return null;
  if (!(image.bytes > 0) || image.bytes > MAX_AI_REFERENCE_BYTES) return null;
  return { id: image.id, kind, name: image.name, ...(image.scope === "band" ? { scope: "band" as const } : {}), mimeType: image.mimeType, bytes: image.bytes };
}

/**
 * The images a generation may carry as style references, in the order they are sent: the album cover
 * (the band's own world), the mood board (what the operator asked for: the band's, then the song's),
 * a key visual, then further covers; at most MAX_AI_REFERENCES. Left out on purpose: MV stills and
 * live photos (people), logos (lettering), GIFs, and files over MAX_AI_REFERENCE_BYTES. The page and
 * the server both use this list, so what the operator is shown is what can be sent.
 */
export function referenceCandidates(project: Pick<Project, "moodboard" | "bandMoodboard" | "collected"> | null | undefined): AiReferenceItem[] {
  if (!project) return [];
  const collected: CollectedVisual[] = Array.isArray(project.collected) ? project.collected : [];
  const covers = collected.filter((c) => c?.provenance?.kind === "cover").map((c) => referenceOf(c, "cover"));
  const keyVisuals = collected.filter((c) => c?.provenance?.kind === "keyvisual").map((c) => referenceOf(c, "keyvisual"));
  const mood = mergedMoodboard(project).map((m) => referenceOf(m, "moodboard"));
  const seen = new Set<string>();
  const out: AiReferenceItem[] = [];
  for (const item of [covers[0], ...mood, ...keyVisuals, ...covers.slice(1)]) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= MAX_AI_REFERENCES) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// GET / POST /api/projects/[id]/ai-backgrounds
// ---------------------------------------------------------------------------

/** Why the feature is off: no image key on the server, or a cloud deployment without LIVELYRICS_PASSWORD. */
export type AiBackgroundDisabledReason = "no-key" | "needs-password";

/**
 * The song's AI background state. GET always answers it for an existing project (also when the
 * feature is off, so stored stills can be managed without a key); POST answers the same shape.
 */
export interface AiBackgroundStatus {
  /** a key is configured and the deployment is not an open cloud one */
  enabled: boolean;
  disabledReason?: AiBackgroundDisabledReason;
  /** which provider's key is configured (also when the feature is off because of the password rule) */
  provider?: AiBackgroundProvider;
  /** stills stored now (assets with origin "ai-background") */
  kept: number;
  /** MAX_AI_BACKGROUNDS */
  maxKept: number;
  /** billable provider calls this song has used (never decreases for a billed call) */
  calls: number;
  /** MAX_AI_BACKGROUND_CALLS */
  maxCalls: number;
  /** a generation request is running for this song now */
  running: boolean;
  /** 繁中: why a press would be refused right now (absent when a press can generate) */
  blocked?: string;
  /** round 32: the configured provider can take reference images (Google Gemini) */
  references?: boolean;
}

export interface AiBackgroundResponse extends AiBackgroundStatus {
  /** the project's asset list (the generated stills included) */
  assets: Asset[];
  /** POST only: the id of the still this request created */
  created?: string;
  /** POST only (round 32): how many reference pictures went with the request */
  referencesSent?: number;
}

/**
 * POST body. One request generates exactly one still. `expectCalls` is the `calls` the page last
 * read: a different stored value (a stale tab, a double click, a replay) answers 409 and nothing is
 * bought. The client loops for several stills.
 */
export interface AiBackgroundRequest {
  expectCalls: number;
  /**
   * Round 32: ids of the reference images to send along (from `referenceCandidates`, as the page
   * showed them). The server sends only ids that are still candidates; absent or empty = text only.
   */
  references?: string[];
}
