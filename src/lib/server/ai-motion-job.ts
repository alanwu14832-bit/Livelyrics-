// AI 背景圖's motion clip (round 33): a generated still becomes a short looping clip.
//
// A clip takes minutes, longer than one request may run, so the work is two requests:
//
//   start   one atomic write checks the song's limits and the page's `expectCalls`, counts the call
//           and records `pending` with this request's lease. The still's bytes and the motion prompt
//           go to the provider. Its answer is either an interaction id (recorded on `pending`; the
//           page then polls `check`) or, when the model would not run in the background, the finished
//           clip (saved here).
//   check   takes the pending clip's lease (one request at a time), asks the provider about the
//           interaction and saves the clip when it has arrived. Still running: nothing changes.
//
// Saving puts the clip in the asset list as the motion of its still (`motionOf`), replacing an older
// clip of the same still, and clears `pending` in the same write. A still deleted meanwhile takes its
// pending clip with it (storage.removeAsset): the clip is then thrown away.
//
// The call is given back only when nothing was produced (a refused start, a failed / cancelled /
// blocked interaction). It stays counted when a clip was made but could not be used or stored, and
// whenever the outcome is unknown (a timeout, a start whose request died, a clip that never arrived).

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { AI_MOTION_SECONDS, aiBackgroundShape, isAiMotion, isAiStill, MAX_AI_BACKGROUND_BYTES, MAX_AI_MOTION_CALLS, type AiBackgroundShape, type AiMotionStatus } from "@/lib/ai-background";
import { MAX_ASSETS_PER_PROJECT } from "@/lib/assets";
import { aiStills } from "@/lib/console/ai-backgrounds";
import { backdropIsPlate, outputAspect } from "@/lib/output";
import type { Asset, Project } from "@/lib/types";
import { disabledMessage, type AiBackgroundAccess } from "./ai-background-access";
import { liveProcessing, STALE_MESSAGE } from "./ai-background-job";
import { AiBackgroundError } from "./ai-background-provider";
import { MotionRetryError, motionResolution, type GeneratedClip, type MotionProvider, type MotionShape } from "./ai-motion-provider";
import { motionLeaseActive, readMotionState, writeMotionState, type MotionFailure, type MotionState } from "./ai-motion-state";
import { buildGeneratedMotionAsset } from "./asset-routes";
import { takenAssetIds } from "./band-storage";
import { motionPrompt } from "./designer/motion-prompt";
import { HttpError } from "./http";
import { addAsset, assetFileOf, assetPath, createUploadTempPath, getProject, StorageError, updateProject } from "./storage";
import { files } from "./store";

/** Above the start route's maxDuration (300 s): a second press can never take over a live start. */
export const START_LEASE_MS = 320_000;
/** Above the check route's maxDuration (150 s). */
export const CHECK_LEASE_MS = 165_000;
/** A clip that has not arrived after this long is given up (the call stays counted: the provider may have made it). */
export const MOTION_GIVE_UP_MS = 30 * 60_000;

const COUNTED = "這次已計入生成次數。";

export interface MotionResult {
  project: Project;
  /** the clip this request stored */
  created?: string;
}

function log(id: string, outcome: string, fields: Record<string, string | number | undefined> = {}): void {
  const extra = Object.entries(fields).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => ` ${k}=${v}`).join("");
  console.info(`[livelyrics] ai-motion job project=${id} outcome=${outcome}${extra}`);
}

/** The output canvas as a clip shape; null for a square canvas (the video model makes 16:9 and 9:16 only). */
export function motionShapeOf(project: Pick<Project, "output">): MotionShape | null {
  const shape: AiBackgroundShape = aiBackgroundShape(outputAspect(project.output));
  return shape === "square" ? null : shape;
}

const isStillImage = (a: Asset): boolean => isAiStill(a) && a.mimeType.startsWith("image/");

/** A pending clip nobody will finish: its start died before the provider answered, or it never arrived. */
function abandoned(state: MotionState, now: number): string | null {
  const p = state.pending;
  if (!p || motionLeaseActive(p, now)) return null;
  if (!p.interaction) return `動態背景的生成在開始時中斷了，沒有拿到結果。供應商可能已經收到請求，所以${COUNTED}`;
  if (now - p.startedAt > MOTION_GIVE_UP_MS) return `等了 ${Math.round(MOTION_GIVE_UP_MS / 60_000)} 分鐘，動態背景還是沒有完成，已停止等待。${COUNTED}`;
  return null;
}

/** Why the song cannot start a clip now (繁中), or null. */
export function motionRefusal(project: Project, state: MotionState, processing: boolean, now = Date.now()): string | null {
  if (state.pending && !abandoned(state, now)) return "這首歌正在製作一段動態背景，請等它完成。";
  if (!project.plan) return "主視覺設計完成後才能製作動態背景。";
  if (processing) return "這首歌正在處理中，完成後才能製作動態背景。";
  if (!motionShapeOf(project)) return "方形畫面目前不能製作動態背景（影片模型只支援 16:9 與 9:16）。";
  if (state.calls >= MAX_AI_MOTION_CALLS) return `這首歌的動態背景已經生成 ${MAX_AI_MOTION_CALLS} 次，達到上限，不能再生成。`;
  return null;
}

export function motionStatus(project: Project, access: AiBackgroundAccess, processing: boolean, now = Date.now()): AiMotionStatus {
  const state = readMotionState(project);
  const gone = abandoned(state, now);
  const supported = access.enabled && access.provider === "gemini" && !!motionShapeOf(project);
  const blocked = !access.enabled
    ? disabledMessage(access)
    : access.provider !== "gemini"
      ? "動態背景需要 Google Gemini 的金鑰（GEMINI_API_KEY）。"
      : access.keyProblem ?? motionRefusal(project, state, processing, now);
  const failed: MotionFailure | undefined = gone && state.pending ? { still: state.pending.still, message: gone, at: new Date(now).toISOString() } : state.failed;
  return {
    enabled: access.enabled,
    ...(access.disabledReason ? { disabledReason: access.disabledReason } : {}),
    ...(access.provider ? { provider: access.provider } : {}),
    supported,
    seconds: AI_MOTION_SECONDS,
    resolution: motionResolution(),
    calls: state.calls,
    maxCalls: MAX_AI_MOTION_CALLS,
    ...(state.pending && !gone ? { pending: { still: state.pending.still, startedAt: new Date(state.pending.startedAt).toISOString() } } : {}),
    ...(failed ? { failed } : {}),
    ...(blocked ? { blocked } : {}),
  };
}

const NO_CHANGE = Symbol("no change");

/**
 * End the pending clip `pendingId` without a result: clear it, record why, and give the call back
 * when nothing was produced. No write when the pending clip is no longer this one.
 */
async function endPending(id: string, pendingId: string, message: string, refund: boolean): Promise<Project | null> {
  try {
    return await updateProject(id, (current) => {
      const state = readMotionState(current);
      if (state.pending?.id !== pendingId) throw NO_CHANGE;
      writeMotionState(current, {
        calls: refund ? Math.max(0, state.calls - 1) : state.calls,
        failed: { still: state.pending.still, message: message.slice(0, 400), at: new Date().toISOString() },
      });
    });
  } catch (err) {
    if (err !== NO_CHANGE && !(err instanceof StorageError && err.code === "not_found")) {
      console.error(`[livelyrics] ai-motion job end failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    }
    return null;
  }
}

/** Release this request's lease on the pending clip (it is still being made). */
async function releaseLease(id: string, pendingId: string, leaseId: string, patch: { interaction?: string; model?: string; loop?: boolean } = {}): Promise<Project | null> {
  try {
    return await updateProject(id, (current) => {
      const state = readMotionState(current);
      const p = state.pending;
      if (p?.id !== pendingId || p.lease?.id !== leaseId) throw NO_CHANGE;
      const next = { id: p.id, still: p.still, startedAt: p.startedAt, ...(p.interaction ? { interaction: p.interaction } : {}), ...(p.model ? { model: p.model } : {}), ...(p.loop ? { loop: true } : {}), ...patch };
      writeMotionState(current, { ...state, pending: next });
    });
  } catch (err) {
    if (err !== NO_CHANGE && !(err instanceof StorageError && err.code === "not_found")) {
      console.error(`[livelyrics] ai-motion job release failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    }
    return null;
  }
}

function clipName(project: Project, still: Asset): string {
  const names = new Set(project.assets.filter((a) => !(isAiMotion(a) && a.motionOf === still.id)).map((a) => a.name));
  const base = `${still.name}（動態）`.slice(0, 80);
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** Store the finished clip as the motion of its still, replacing an older clip; the same write clears `pending`. */
async function saveClip(project: Project, pendingId: string, stillId: string, clip: GeneratedClip, loop = false): Promise<MotionResult> {
  const still = project.assets.find((a) => a.id === stillId);
  if (!still) throw new HttpError(409, `這張背景圖已經被刪除，動態背景沒有存下來。${COUNTED}`);
  const taken = await takenAssetIds(project.bandId);
  for (const a of [...project.assets, ...(project.moodboard ?? []), ...(project.collected ?? [])]) taken.add(a.id);
  const asset = buildGeneratedMotionAsset(clip.bytes, clip.fileName, { name: clipName(project, still), width: clip.width, height: clip.height, duration: clip.duration }, taken, stillId, loop);
  let replaced: Asset[] = [];
  const beforeAdd = (current: Project) => {
    const state = readMotionState(current);
    if (state.pending?.id !== pendingId) throw new HttpError(409, `這次動態背景的生成已經結束或被取消，影片沒有存下來。${COUNTED}`);
    if (!current.assets.some((a) => a.id === stillId && isStillImage(a))) throw new HttpError(409, `這張背景圖已經被刪除，動態背景沒有存下來。${COUNTED}`);
    // one clip per still: the new one takes the old one's place
    replaced = current.assets.filter((a) => isAiMotion(a) && a.motionOf === stillId);
    const kept = current.assets.filter((a) => !replaced.includes(a));
    if (kept.length >= MAX_ASSETS_PER_PROJECT) throw new HttpError(409, `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），動態背景沒有存下來。${COUNTED}`);
    current.assets = kept;
    writeMotionState(current, { calls: state.calls });
  };
  // the limit is checked in beforeAdd (a replaced clip frees its own place)
  const limit = MAX_ASSETS_PER_PROJECT + 1;
  const store = files();
  let saved: Project;
  if (store.mode === "local") {
    const temp = await createUploadTempPath();
    try {
      await fs.writeFile(temp, clip.bytes);
      saved = await addAsset(project.id, asset, temp, limit, beforeAdd);
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  } else {
    const stored = await store.write({ diskPath: assetPath(project.id, asset), blobPathname: `projects/${project.id}/${asset.file}` }, clip.bytes, asset.mimeType);
    if (stored.kind === "blob") asset.blob = stored.blob;
    try {
      saved = await addAsset(project.id, asset, null, limit, beforeAdd);
    } catch (err) {
      await store.remove([stored]).catch(() => {});
      throw err;
    }
  }
  if (replaced.length) await store.remove(replaced.map((a) => assetFileOf(project.id, a))).catch(() => {});
  return { project: saved, created: asset.id };
}

/** A clip that was made but could not be stored: say so in plain words; the pending clip ends, the call stays counted. */
async function saveFailed(id: string, pendingId: string, err: unknown): Promise<HttpError> {
  let error: HttpError;
  if (err instanceof StorageError && err.code === "not_found") error = new HttpError(404, "這首歌已經被刪除，動態背景沒有存下來。");
  else if (err instanceof HttpError) error = err;
  else {
    console.error(`[livelyrics] ai-motion job save failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    error = new HttpError(502, `動態背景已經生成，但儲存失敗沒有存下來。${COUNTED}請稍後再試。`);
  }
  await endPending(id, pendingId, error.message, false);
  return error;
}

/** POST /api/projects/[id]/ai-motion: start the clip of one still. */
export async function startMotion(id: string, body: { still?: unknown; expectCalls?: unknown }, provider: MotionProvider): Promise<MotionResult> {
  const { still: stillId, expectCalls } = body;
  if (typeof stillId !== "string" || !stillId || stillId.length > 64) throw new HttpError(400, "請求內容要指定一張 AI 背景圖。");
  if (typeof expectCalls !== "number" || !Number.isSafeInteger(expectCalls) || expectCalls < 0) throw new HttpError(400, "請求內容要附上這首歌目前的動態背景生成次數。");

  const pendingId = randomUUID();
  const leaseId = randomUUID();
  const project = await updateProject(id, (current) => {
    const now = Date.now();
    const state = readMotionState(current);
    if (state.calls !== expectCalls) throw new HttpError(409, STALE_MESSAGE);
    const refusal = motionRefusal(current, state, liveProcessing(current), now);
    if (refusal) throw new HttpError(409, refusal);
    const still = current.assets.find((a) => a.id === stillId);
    if (!still || !isStillImage(still)) throw new HttpError(404, "找不到這張 AI 背景圖，可能已經被刪除。");
    const hasClip = current.assets.some((a) => isAiMotion(a) && a.motionOf === stillId);
    if (!hasClip && current.assets.length >= MAX_ASSETS_PER_PROJECT) throw new HttpError(409, `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），請先移除不需要的素材。`);
    writeMotionState(current, { calls: state.calls + 1, pending: { id: pendingId, still: stillId, startedAt: now, lease: { id: leaseId, until: now + START_LEASE_MS } } });
  });
  const still = project.assets.find((a) => a.id === stillId)!;
  const shape = motionShapeOf(project)!;
  const counted = readMotionState(project).calls;

  let image: { mediaType: string; data: string };
  try {
    const bytes = await files().read(assetFileOf(id, still), { maxBytes: MAX_AI_BACKGROUND_BYTES });
    if (!bytes.length) throw new Error("empty");
    image = { mediaType: still.mimeType, data: Buffer.from(bytes).toString("base64") };
  } catch {
    // nothing was sent
    const message = "讀不到這張背景圖的檔案，動態背景沒有開始生成。這次不計入生成次數。";
    await endPending(id, pendingId, message, true);
    log(id, "refunded", { reason: "still-unreadable", calls: counted - 1 });
    throw new HttpError(500, message);
  }
  const index = Math.max(0, aiStills(project.assets).findIndex((a) => a.id === stillId));

  let started;
  try {
    // round 37: the still as both the first and the last frame (a seamless loop); round 36: a plate's own words
    started = await provider.start({ prompt: motionPrompt(index, shape, { loop: true, plate: backdropIsPlate(project.output) }), shape, image, loop: true });
  } catch (err) {
    const billed = !(err instanceof AiBackgroundError) || err.billed;
    const message = err instanceof AiBackgroundError ? err.message : `動態背景的生成沒有完成。${COUNTED}`;
    await endPending(id, pendingId, message, !billed);
    log(id, billed ? "counted" : "refunded", { model: err instanceof AiBackgroundError ? err.model : undefined, calls: billed ? counted : counted - 1 });
    if (err instanceof AiBackgroundError) throw err;
    console.error(`[livelyrics] ai-motion job start failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    throw new HttpError(502, message);
  }

  if (started.kind === "pending") {
    const saved = await releaseLease(id, pendingId, leaseId, { interaction: started.interaction, model: started.model, ...(started.loop ? { loop: true } : {}) });
    log(id, "started", { model: started.model, calls: counted, loop: started.loop ? "yes" : "no" });
    // the still was deleted while the provider answered: nothing is pending any more
    return { project: saved ?? project };
  }
  try {
    const result = await saveClip(project, pendingId, stillId, started.clip, started.loop);
    log(id, "saved", { model: started.clip.model, calls: counted });
    return result;
  } catch (err) {
    log(id, "counted", { model: started.clip.model, calls: counted, reason: "save" });
    throw await saveFailed(id, pendingId, err);
  }
}

/**
 * POST /api/projects/[id]/ai-motion/check: fetch the pending clip when it has arrived. Answers the
 * project as it is now; a clip still being made (or being fetched by another request) changes nothing.
 */
export async function checkMotion(id: string, provider: MotionProvider): Promise<MotionResult> {
  const leaseId = randomUUID();
  let ended: string | null = null;
  let claimed = false;
  const project = await updateProject(id, (current) => {
    const now = Date.now();
    const state = readMotionState(current);
    const p = state.pending;
    ended = null;
    claimed = false;
    if (!p || motionLeaseActive(p, now)) throw NO_CHANGE;
    const gone = abandoned(state, now);
    if (gone) {
      ended = gone;
      writeMotionState(current, { calls: state.calls, failed: { still: p.still, message: gone, at: new Date(now).toISOString() } });
      return;
    }
    claimed = true;
    writeMotionState(current, { ...state, pending: { ...p, lease: { id: leaseId, until: now + CHECK_LEASE_MS } } });
  }).catch(async (err) => {
    if (err !== NO_CHANGE) throw err;
    return null;
  });
  if (!project) {
    const current = await getProject(id);
    if (!current) throw new HttpError(404, "找不到專案。");
    return { project: current };
  }
  if (ended) log(id, "counted", { reason: "abandoned", calls: readMotionState(project).calls });
  if (!claimed) return { project };

  const pending = readMotionState(project).pending!;
  const shape = motionShapeOf(project) ?? "landscape";
  let result;
  try {
    result = await provider.check(pending.interaction!, pending.model ?? "", shape);
  } catch (err) {
    const saved = await releaseLease(id, pending.id, leaseId);
    if (err instanceof MotionRetryError) return { project: saved ?? project };
    console.error(`[livelyrics] ai-motion job check failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    return { project: saved ?? project };
  }
  if (result.kind === "pending") {
    const saved = await releaseLease(id, pending.id, leaseId);
    return { project: saved ?? project };
  }
  if (result.kind === "failed") {
    const saved = await endPending(id, pending.id, result.message, !result.billed);
    log(id, result.billed ? "counted" : "refunded", { model: pending.model, calls: saved ? readMotionState(saved).calls : undefined });
    return { project: saved ?? project };
  }
  try {
    const stored = await saveClip(project, pending.id, pending.still, result.clip, pending.loop === true);
    log(id, "saved", { model: result.clip.model, calls: readMotionState(stored.project).calls });
    return stored;
  } catch (err) {
    log(id, "counted", { model: result.clip.model, reason: "save" });
    const error = await saveFailed(id, pending.id, err);
    if (error.status === 404) throw error;
    // the page reads why from the status (`failed`): a check never fails for a clip that could not be kept
    const current = await getProject(id);
    if (!current) throw error;
    return { project: current };
  }
}
