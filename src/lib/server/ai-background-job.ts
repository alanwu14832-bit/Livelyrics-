// AI 背景圖: one still per request.
//
//   1. One atomic write takes the song's lease and counts the call, after checking that no other
//      request is generating, that the page's `expectCalls` is the stored count (a stale tab, a double
//      click or a replay answers 409 without a write), and the song's limits.
//   2. The provider is asked for one still in the output's shape. Round 32: with a provider that takes
//      pictures (Gemini), the reference images the page named (ids from `referenceCandidates`, the
//      same list the operator was shown) are read from storage and sent along; an id that is no
//      longer a candidate, or a file that cannot be read, is left out (the answer says how many went).
//   3. Local: the bytes go to a temp file that addAsset moves into place under the project's lock (a
//      deleted song's folder is never recreated). Cloud: the blob is written first and removed again
//      when the record fails. The same write releases the lease.
//   4. On failure the lease is released; the call is given back only when nothing was billed
//      (AiBackgroundError.billed === false: a non-2xx answer, a request that never left, a prompt
//      Gemini blocked before generating anything). A timeout, a 2xx without a usable image and a
//      failed save keep it.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { AI_REFERENCE_TAG, aiBackgroundShape, MAX_AI_BACKGROUNDS, MAX_AI_REFERENCE_BYTES, MAX_AI_REFERENCES, referenceCandidates, type AiReferenceItem } from "@/lib/ai-background";
import { MAX_ASSETS_PER_PROJECT } from "@/lib/assets";
import { backdropIsPlate, outputAspect } from "@/lib/output";
import type { Project } from "@/lib/types";
import { AiBackgroundError, type BackgroundProvider, type GeneratedImage, type ReferenceImage } from "./ai-background-provider";
import { keptBackgrounds, leaseActive, readBackgroundState, stateRefusal, writeBackgroundState } from "./ai-background-state";
import { buildGeneratedImageAsset } from "./asset-routes";
import { bandAssetFileOf, takenAssetIds, withBandAssets } from "./band-storage";
import { backgroundPrompt } from "./designer/background-prompt";
import { HttpError } from "./http";
import { withLiveStatus } from "./pipeline";
import { addAsset, assetFileOf, assetPath, createUploadTempPath, StorageError, updateProject } from "./storage";
import { files } from "./store";

/**
 * Covers one request: the provider's whole budget (125 s) plus saving, above the route's maxDuration
 * (150 s) so a retry can never take over a live request. A killed function's lease simply expires.
 */
export const LEASE_MS = 165_000;

export const STALE_MESSAGE = "生成次數已經更新（可能在另一個分頁按過，或重複送出了），請重新整理後再試。";

export interface GenerationResult {
  project: Project;
  /** the new still's asset id */
  created: string;
  /** round 32: how many reference pictures went with the request (0 = the text description only) */
  referencesSent: number;
}

/** The pipeline is really running for this song (a stale stored "processing" does not block). */
export function liveProcessing(project: Project): boolean {
  return withLiveStatus(project).status === "processing";
}

function logOutcome(id: string, provider: string, model: string | undefined, outcome: "saved" | "refunded" | "counted", calls: number): void {
  console.info(`[livelyrics] ai-background job project=${id} provider=${provider}${model ? ` model=${model}` : ""} outcome=${outcome} calls=${calls}`);
}

/** The first free 「AI 背景圖 n」 among the stills kept now. */
function stillName(project: Project): string {
  const names = new Set(project.assets.map((a) => a.name));
  for (let n = 1; ; n++) if (!names.has(`AI 背景圖 ${n}`)) return `AI 背景圖 ${n}`;
}

/** The ids a request may name: a short list of short strings, anything else is ignored. */
export function requestedReferences(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 64))].slice(0, MAX_AI_REFERENCES);
}

/**
 * The reference pictures of a request, read from storage: only ids that are candidates right now
 * (referenceCandidates, the band's mood board attached), in the candidates' order. A file that is
 * missing, too large or unreadable is left out, never a failed generation.
 */
export async function loadReferences(project: Project, ids: readonly string[]): Promise<Array<{ item: AiReferenceItem; image: ReferenceImage }>> {
  if (!ids.length) return [];
  const withBand = await withBandAssets(project);
  const out: Array<{ item: AiReferenceItem; image: ReferenceImage }> = [];
  for (const item of referenceCandidates(withBand)) {
    if (!ids.includes(item.id)) continue;
    const stored = [...(withBand.bandMoodboard ?? []), ...(withBand.moodboard ?? []), ...(withBand.collected ?? [])].find((m) => m.id === item.id);
    if (!stored) continue;
    const file = item.scope === "band" && withBand.bandId ? bandAssetFileOf(withBand.bandId, stored) : assetFileOf(project.id, stored);
    try {
      const bytes = await files().read(file, { maxBytes: MAX_AI_REFERENCE_BYTES });
      if (!bytes.length) continue;
      out.push({ item, image: { mediaType: item.mimeType, data: Buffer.from(bytes).toString("base64") } });
    } catch {
      console.warn(`[livelyrics] ai-background job project=${project.id} reference skipped kind=${item.kind}`);
    }
  }
  return out;
}

async function saveImage(project: Project, leaseId: string, image: GeneratedImage, referencesSent = 0): Promise<GenerationResult> {
  const taken = await takenAssetIds(project.bandId);
  for (const a of [...project.assets, ...(project.moodboard ?? []), ...(project.collected ?? [])]) taken.add(a.id);
  const asset = buildGeneratedImageAsset(image.bytes, image.fileName, { name: stillName(project), width: image.width, height: image.height }, taken);
  // a still made with the band's pictures says so in the library
  if (referencesSent > 0) asset.tags = [...(asset.tags ?? []), AI_REFERENCE_TAG];
  const beforeAdd = (current: Project) => {
    const state = readBackgroundState(current);
    if (keptBackgrounds(current) >= MAX_AI_BACKGROUNDS) throw new HttpError(409, `這首歌已保留 ${MAX_AI_BACKGROUNDS} 張 AI 背景圖，這張沒有存下來。`);
    // the same write releases this request's lease
    writeBackgroundState(current, state.lease?.id === leaseId ? { calls: state.calls } : state);
  };
  const store = files();
  if (store.mode === "local") {
    const temp = await createUploadTempPath();
    try {
      await fs.writeFile(temp, image.bytes);
      return { project: await addAsset(project.id, asset, temp, MAX_ASSETS_PER_PROJECT, beforeAdd), created: asset.id, referencesSent };
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  }
  const stored = await store.write({ diskPath: assetPath(project.id, asset), blobPathname: `projects/${project.id}/${asset.file}` }, image.bytes, asset.mimeType);
  if (stored.kind === "blob") asset.blob = stored.blob;
  try {
    return { project: await addAsset(project.id, asset, null, MAX_ASSETS_PER_PROJECT, beforeAdd), created: asset.id, referencesSent };
  } catch (err) {
    await store.remove([stored]).catch(() => {});
    throw err;
  }
}

/** A failed save of a paid still: say so in plain words (the call stays counted). */
function saveError(err: unknown): unknown {
  if (err instanceof StorageError && err.code === "not_found") return new HttpError(404, "這首歌已經被刪除，生成的圖片沒有存下來。");
  if (err instanceof HttpError) return new HttpError(err.status, `${err.message.replace(/[。.]?$/, "。")}這次已計入生成次數。`);
  if (err instanceof Error && /素材數量已達上限/.test(err.message)) {
    return new HttpError(409, `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），生成的圖片沒有存下來。這次已計入生成次數。`);
  }
  console.error(`[livelyrics] ai-background job save failed error=${err instanceof Error ? err.name : typeof err}`);
  return new HttpError(502, "圖片已生成，但儲存失敗沒有存下來。這次已計入生成次數，請稍後再試。");
}

const NO_CHANGE = Symbol("no change");

/** Release this request's lease and give the call back when nothing was billed; no write when neither applies. */
async function release(id: string, leaseId: string, refund: boolean): Promise<number | null> {
  let calls: number | null = null;
  try {
    await updateProject(id, (current) => {
      const state = readBackgroundState(current);
      const ours = state.lease?.id === leaseId;
      if (!ours && !refund) throw NO_CHANGE;
      calls = refund ? Math.max(keptBackgrounds(current), state.calls - 1) : state.calls;
      writeBackgroundState(current, { calls, ...(!ours && state.lease ? { lease: state.lease } : {}) });
    });
  } catch (err) {
    // a deleted song, or a storage hiccup: the lease expires on its own
    if (err !== NO_CHANGE && !(err instanceof StorageError && err.code === "not_found")) {
      console.error(`[livelyrics] ai-background job release failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    }
  }
  return calls;
}

/** POST /api/projects/[id]/ai-backgrounds: generate exactly one still. */
export async function generateOneBackground(id: string, expectCalls: unknown, provider: BackgroundProvider, opts: { references?: unknown } = {}): Promise<GenerationResult> {
  if (typeof expectCalls !== "number" || !Number.isSafeInteger(expectCalls) || expectCalls < 0) {
    throw new HttpError(400, "請求內容要附上這首歌目前的生成次數。");
  }
  const leaseId = randomUUID();
  const project = await updateProject(id, (current) => {
    const state = readBackgroundState(current);
    if (leaseActive(state)) throw new HttpError(409, "這首歌正在生成一張背景圖，請等它完成。");
    if (state.calls !== expectCalls) throw new HttpError(409, STALE_MESSAGE);
    const refusal = stateRefusal(current, state, liveProcessing(current));
    if (refusal) throw new HttpError(409, refusal);
    writeBackgroundState(current, { calls: state.calls + 1, lease: { id: leaseId, until: Date.now() + LEASE_MS } });
  });
  const counted = readBackgroundState(project).calls;
  const shape = aiBackgroundShape(outputAspect(project.output));
  const index = Math.min(keptBackgrounds(project), MAX_AI_BACKGROUNDS - 1);
  // round 36: the song shows its stills as the main picture, so this one is asked for (and drawn by a model) as one
  const plate = backdropIsPlate(project.output);

  let refund = false;
  let model: string | undefined;
  try {
    let image: GeneratedImage;
    let prompt: string;
    let references: Array<{ item: AiReferenceItem; image: ReferenceImage }> = [];
    try {
      if (provider.references) references = await loadReferences(project, requestedReferences(opts.references));
      prompt = backgroundPrompt(project, index, shape, { references: references.map((r) => r.item.kind), plate });
    } catch (err) {
      refund = true; // nothing was sent
      throw err;
    }
    try {
      image = await provider.generate({ prompt, shape, ...(references.length ? { references: references.map((r) => r.image) } : {}), ...(plate ? { plate } : {}) });
    } catch (err) {
      refund = err instanceof AiBackgroundError && !err.billed;
      model = err instanceof AiBackgroundError ? err.model : undefined;
      throw err;
    }
    model = image.model;
    try {
      const result = await saveImage(project, leaseId, image, references.length);
      logOutcome(id, provider.name, model, "saved", counted);
      return result;
    } catch (err) {
      throw saveError(err);
    }
  } catch (err) {
    if (!refund) logOutcome(id, provider.name, model, "counted", counted);
    throw err;
  } finally {
    const after = await release(id, leaseId, refund);
    if (refund) logOutcome(id, provider.name, model, "refunded", after ?? counted - 1);
  }
}
