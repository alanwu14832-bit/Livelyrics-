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
/** Lifetime ceiling of billable motion (image-to-video) calls per song (round 33): a clip costs about as much as a dozen stills. */
export const MAX_AI_MOTION_CALLS = 4;
/** A motion clip as stored (an 8 s 720p clip is a few megabytes). */
export const MAX_AI_MOTION_BYTES = 40 * 1024 * 1024;
/** How long a generated clip is, seconds. */
export const AI_MOTION_SECONDS = 8;
/** Display label of a motion clip in the library. */
export const AI_MOTION_TAG = "動態背景";
/** Display label of a still generated with the band's pictures as style references (round 32). */
export const AI_REFERENCE_TAG = "參考樂團素材";

export type AiBackgroundProvider = "gemini" | "openai";
export const AI_BACKGROUND_PROVIDER_LABEL: Record<AiBackgroundProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
};

/** Something the server generated and stored for the stage's background: a still, or a still's motion clip (never decided by a user-editable tag). */
export function isAiBackground(asset: Pick<Asset, "origin">): boolean {
  return asset.origin === AI_BACKGROUND_ORIGIN;
}

/** Round 33: the motion clip of a generated still (a video that names its still). */
export function isAiMotion(asset: Pick<Asset, "origin" | "motionOf">): boolean {
  return asset.origin === AI_BACKGROUND_ORIGIN && typeof asset.motionOf === "string" && asset.motionOf.length > 0;
}

/**
 * Round 39 (字卡質感): a generated material for the 歌名字卡's letters (an image that names the card
 * layout it was made for). Never a background: the stage shows it only inside the real glyphs.
 */
export function isTitleMaterial(asset: Pick<Asset, "origin" | "titleCard">): boolean {
  return asset.origin === AI_BACKGROUND_ORIGIN && typeof asset.titleCard === "string" && asset.titleCard.length > 0;
}

/** A generated still (what the song keeps at most MAX_AI_BACKGROUNDS of): not a motion clip, not a title material. */
export function isAiStill(asset: Pick<Asset, "origin" | "motionOf" | "titleCard">): boolean {
  return isAiBackground(asset) && !isAiMotion(asset) && !isTitleMaterial(asset);
}

/** The project without its motion clips: a single rendered frame (a key still, a thumbnail) shows the still. */
export function withoutMotion<T extends { assets?: Asset[] }>(project: T): T {
  const assets = project.assets;
  return Array.isArray(assets) && assets.some(isAiMotion) ? { ...project, assets: assets.filter((a) => !isAiMotion(a)) } : project;
}

/** The motion clip of the still `stillId`, switched on or not (a still has at most one). */
export function motionClipOf(assets: readonly Asset[] | null | undefined, stillId: string): Asset | null {
  return (assets ?? []).find((a) => a && isAiMotion(a) && a.motionOf === stillId) ?? null;
}

/** The clip the stage plays for a still: its motion clip, unless the operator switched the motion off. */
export function stageMotionOf(assets: readonly Asset[] | null | undefined, stillId: string): Asset | null {
  const clip = motionClipOf(assets, stillId);
  return clip && clip.stageOff !== true && typeof clip.mimeType === "string" && clip.mimeType.startsWith("video/") ? clip : null;
}

/** A generated still the stage may draw: an image the operator has not taken off the stage. */
export function isStageBackground(asset: Pick<Asset, "origin" | "stageOff" | "mimeType" | "titleCard">): boolean {
  return isAiBackground(asset) && !isTitleMaterial(asset) && asset.stageOff !== true && typeof asset.mimeType === "string" && asset.mimeType.startsWith("image/");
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
  /** 「請設計師挑一張」: whether Claude may be asked to choose among the kept stills, and its last answer */
  pick?: AiBackgroundPickStatus;
  /** round 39 (字卡質感): whether a press may buy a material for the title card (it uses the same `calls`) */
  material?: TitleMaterialStatus;
}

/** 字卡質感: the configured provider can restyle a picture (Google Gemini), and why a press would be refused now. */
export interface TitleMaterialStatus {
  supported: boolean;
  /** 繁中: absent when a press can generate */
  blocked?: string;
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

// ---------------------------------------------------------------------------
// POST /api/projects/[id]/ai-backgrounds/pick: 「請設計師挑一張」 (advisory, one Claude call)
// ---------------------------------------------------------------------------

/** how many kept stills a pick needs */
export const MIN_PICK_STILLS = 2;
/** a still as it is stored: larger files are not sent (the server does not rescale images) */
export const MAX_PICK_IMAGE_BYTES = 3_500_000;
export const PICK_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
/** the designer's sentences are short: one line under a card, one under the button */
export const PICK_NOTE_MAX = 40;
export const PICK_SUMMARY_MAX = 80;

/** What the designer said about one still. */
export interface AiBackgroundPickVerdict {
  /** the still's asset id */
  id: string;
  /** worth keeping on the stage */
  keep: boolean;
  /** 繁中, one short reason (≤ PICK_NOTE_MAX characters) */
  note: string;
}

/**
 * The designer's stored answer. Advisory: nothing is switched by it. `stills` is the set of kept
 * stills it was made for (ids and files); once the song keeps a different set, the answer is stale
 * (`pickIsCurrent`).
 */
export interface AiBackgroundPick {
  /** ISO time of the answer */
  at: string;
  /** the still that serves the stage best (one of `verdicts`) */
  best: string;
  /** one per still that was shown to the designer */
  verdicts: AiBackgroundPickVerdict[];
  /** 繁中, one line (≤ PICK_SUMMARY_MAX characters) */
  summary: string;
  /** the stills the song kept when it was asked */
  stills: Array<{ id: string; file: string }>;
  /** kept stills that could not be shown (a file over MAX_PICK_IMAGE_BYTES, or not JPEG / PNG / WebP) */
  skipped?: string[];
}

export interface AiBackgroundPickStatus {
  /** Claude is connected and the deployment allows it (the same rule as 看成品) */
  enabled: boolean;
  /** a pick is running for this song now */
  running: boolean;
  /** 繁中: why a press would be refused right now (absent when a press can ask) */
  blocked?: string;
  /** the last answer, also when it is stale (the page decides with `pickIsCurrent`) */
  result?: AiBackgroundPick;
}

/** The pick was made for exactly the stills the song keeps now (the same ids and files, in any order). */
export function pickIsCurrent(pick: Pick<AiBackgroundPick, "stills"> | null | undefined, assets: readonly Asset[] | null | undefined): boolean {
  if (!pick || !Array.isArray(pick.stills)) return false;
  const kept = (assets ?? []).filter(isAiStill);
  if (kept.length !== pick.stills.length) return false;
  const seen = new Set(pick.stills.map((s) => `${s.id}/${s.file}`));
  return seen.size === kept.length && kept.every((a) => seen.has(`${a.id}/${a.file}`));
}

// ---------------------------------------------------------------------------
// GET / POST /api/projects/[id]/ai-motion (round 33): a generated still's motion clip
// ---------------------------------------------------------------------------

/**
 * The song's motion state. A clip is made from one generated still and takes a few minutes: POST
 * starts it, POST …/check asks whether it has arrived (the page does that while `pending`), and the
 * clip is stored as an asset that names its still (`Asset.motionOf`).
 */
export interface AiMotionStatus {
  /** an image key is configured and the deployment is not an open cloud one (the same rule as AI 背景圖) */
  enabled: boolean;
  disabledReason?: AiBackgroundDisabledReason;
  provider?: AiBackgroundProvider;
  /** the configured provider can make motion clips (Google Gemini) and the output canvas is 16:9 or 9:16 */
  supported: boolean;
  /** what one press buys: the clip's length in seconds and its size ("360p" / "720p", the server's setting) */
  seconds: number;
  resolution: string;
  /** billable motion calls this song has used */
  calls: number;
  /** MAX_AI_MOTION_CALLS */
  maxCalls: number;
  /** a clip is being made now: which still, and since when (ISO) */
  pending?: { still: string; startedAt: string };
  /** why the last clip did not arrive (kept until the next press) */
  failed?: { still: string; message: string; at: string };
  /** 繁中: why a press would be refused right now (absent when a press can start one) */
  blocked?: string;
}

export interface AiMotionResponse extends AiMotionStatus {
  /** the project's asset list (the clips included) */
  assets: Asset[];
  /** the id of the clip this request stored */
  created?: string;
}

/** POST body: the still to animate, and the `calls` the page last read (a stale value answers 409, nothing is bought). */
export interface AiMotionRequest {
  still: string;
  expectCalls: number;
}
