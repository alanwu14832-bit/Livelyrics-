// 「請設計師挑一張」: the job around the designer's look at a song's kept AI 背景圖.
//
//   who may ask   the same gate as 看成品: Claude is connected and the deployment has not switched
//                 Claude's looking at pictures off (LIVELYRICS_VISUAL_REVIEW). The song has a plan, is
//                 not in the pipeline, is not generating a still, and keeps at least two stills.
//   what is sent  each kept still's stored bytes (the server cannot rescale: a file over
//                 MAX_PICK_IMAGE_BYTES, or one that is not JPEG / PNG / WebP, is left out and named in
//                 the answer; fewer than two left is refused before Claude is called), and the design
//                 summary of designer/background-pick.ts. No lyrics, title, artist or band name.
//   one at a time a lease on the project (the private `aiBackgroundPick`), taken in the same atomic
//                 write that checks everything else, released when the request ends, expiring on its
//                 own when a function was killed.
//   what is kept  the answer and the stills it was made for, only when Claude answered about exactly
//                 the stills sent and the song still keeps the same stills. Advisory: nothing is
//                 switched. No image-provider call happens, so nothing counts against the image quota.

import { materialStatus } from "./title-material-job";
import { randomUUID } from "node:crypto";
import {
  aiBackgroundShape,
  isAiStill,
  MAX_PICK_IMAGE_BYTES,
  MIN_PICK_STILLS,
  PICK_IMAGE_TYPES,
  type AiBackgroundPick,
  type AiBackgroundPickStatus,
  type AiBackgroundResponse,
} from "@/lib/ai-background";
import { backdropIsPlate, outputAspect } from "@/lib/output";
import type { Asset, Project } from "@/lib/types";
import * as designer from "@/lib/server/designer";
import type { DesignerDeps, PickStill } from "@/lib/server/designer";
import { aiBackgroundAccess, type AiBackgroundAccess } from "./ai-background-access";
import { liveProcessing } from "./ai-background-job";
import { pickLease, pickResult, pickRunning, setPickLease, setPickResult } from "./ai-background-pick-state";
import { backgroundStatus, leaseActive, readBackgroundState } from "./ai-background-state";
import { getBand } from "./band-storage";
import { pickBrief } from "./designer/background-pick";
import { describeError } from "./designer/messages";
import { HttpError } from "./http";
import { assetFileOf, StorageError, updateProject } from "./storage";
import { files, isCloudStorage } from "./store";
import { visualReviewConfig } from "./visual-review";

/** Cloud: Claude's budget for the one call, inside the route's 150 s. */
export const CLOUD_PICK_BUDGET_MS = 120_000;
/** Local: no platform limit, but a call that never settles must end. */
export const LOCAL_PICK_BUDGET_MS = 180_000;
/** A lease outlives the longest request a little, then expires on its own. */
export const PICK_LEASE_MS = 165_000;
export const LOCAL_PICK_LEASE_MS = LOCAL_PICK_BUDGET_MS + 45_000;

export const PICK_BUSY_MESSAGE = "設計師正在挑這首歌的背景圖，請等它完成。";

// ---------------------------------------------------------------------------
// who may ask
// ---------------------------------------------------------------------------

/** Why this server does not ask Claude at all (繁中), or null: the gate of 看成品 (visual-review.ts serverRefusal). */
export function pickServerRefusal(configured: boolean): string | null {
  if (!visualReviewConfig().enabled) return "這台伺服器關閉了請 Claude 看圖的功能（LIVELYRICS_VISUAL_REVIEW），不能請設計師挑背景圖。";
  if (!configured) return "沒有連接 Claude，無法請設計師挑背景圖。";
  return null;
}

/** The song's kept stills, in stage order. */
function keptStills(project: Pick<Project, "assets">): Asset[] {
  return (project.assets ?? []).filter(isAiStill);
}

/** A still the request can carry as it is stored. */
export function pickSendable(asset: Pick<Asset, "mimeType" | "bytes">): boolean {
  return PICK_IMAGE_TYPES.includes(asset.mimeType) && asset.bytes > 0 && asset.bytes <= MAX_PICK_IMAGE_BYTES;
}

/** 繁中: too few stills can be sent (named, so the operator knows which to replace). */
function tooFewSendable(skipped: readonly Asset[]): string {
  const names = skipped.map((a) => `「${a.name}」`).join("、");
  return `能送給設計師的背景圖不到 ${MIN_PICK_STILLS} 張：${names}的檔案超過 3.5 MB、不是 JPEG／PNG／WebP，或讀不到。這次沒有使用 Claude API。`;
}

/** Why this song cannot be picked for now (繁中), or null. `processing`: the live pipeline status. */
export function pickRefusal(project: Project, processing: boolean, now = Date.now()): string | null {
  if (pickRunning(project, now)) return PICK_BUSY_MESSAGE;
  if (!project.plan) return "主視覺設計完成後才能請設計師挑背景圖。";
  if (processing) return "這首歌正在處理中，完成後才能請設計師挑背景圖。";
  if (leaseActive(readBackgroundState(project), now)) return "這首歌正在生成一張背景圖，完成後才能請設計師挑。";
  const kept = keptStills(project);
  if (kept.length < MIN_PICK_STILLS) return `至少要保留 ${MIN_PICK_STILLS} 張 AI 背景圖，才能請設計師挑一張。`;
  const skipped = kept.filter((a) => !pickSendable(a));
  if (kept.length - skipped.length < MIN_PICK_STILLS) return tooFewSendable(skipped);
  return null;
}

export function pickStatus(project: Project, opts: { configured?: boolean; now?: number } = {}): AiBackgroundPickStatus {
  const off = pickServerRefusal(opts.configured ?? designer.isClaudeConfigured());
  const result = pickResult(project);
  const blocked = off ?? pickRefusal(project, liveProcessing(project), opts.now);
  return {
    enabled: !off,
    running: !off && pickRunning(project, opts.now),
    ...(blocked ? { blocked } : {}),
    ...(result ? { result } : {}),
  };
}

/** What both ai-backgrounds routes answer: the song's generation state, the pick state and the asset list. */
export function backgroundResponse(project: Project, access: AiBackgroundAccess = aiBackgroundAccess()): AiBackgroundResponse {
  const processing = liveProcessing(project);
  return { ...backgroundStatus(project, access, processing), pick: pickStatus(project), material: materialStatus(project, access, processing), assets: project.assets };
}

// ---------------------------------------------------------------------------
// the job
// ---------------------------------------------------------------------------

export interface BackgroundPickDeps extends DesignerDeps {
  /** override the lease length (tests) */
  leaseMs?: number;
}

const sameStills = (a: readonly Asset[], b: readonly Asset[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.file === b[i].file);

/** The stills' stored bytes, in order; a file that is missing, too large or unreadable is left out. */
async function loadStills(project: Project, stills: readonly Asset[]): Promise<{ sent: PickStill[]; unread: Asset[] }> {
  const sent: PickStill[] = [];
  const unread: Asset[] = [];
  for (const asset of stills) {
    try {
      const bytes = await files().read(assetFileOf(project.id, asset), { maxBytes: MAX_PICK_IMAGE_BYTES });
      if (!bytes.length) throw new Error("empty");
      sent.push({ id: asset.id, image: { mediaType: asset.mimeType as PickStill["image"]["mediaType"], data: Buffer.from(bytes).toString("base64") } });
    } catch {
      console.warn(`[livelyrics] ai-background pick project=${project.id} still skipped (unreadable)`);
      unread.push(asset);
    }
  }
  return { sent, unread };
}

/**
 * POST /api/projects/[id]/ai-backgrounds/pick: ask the designer once. Resolves with the saved project
 * (its pick state holds the answer). Throws HttpError for everything the page should say: 409 when the
 * song cannot be picked for now (another pick is running included), 502 when Claude did not give a usable
 * answer (nothing is stored).
 */
export async function runBackgroundPick(id: string, deps: BackgroundPickDeps = {}): Promise<Project> {
  const configured = deps.configured ?? designer.isClaudeConfigured();
  const off = pickServerRefusal(configured);
  if (off) throw new HttpError(409, off);
  const leaseId = randomUUID();
  const leaseMs = deps.leaseMs ?? (isCloudStorage() ? PICK_LEASE_MS : LOCAL_PICK_LEASE_MS);

  // every check and the lease in one atomic write: a second tab or a double press is refused before Claude is called
  const claimed = await updateProject(id, (p) => {
    const refusal = pickRefusal(p, liveProcessing(p));
    if (refusal) throw new HttpError(409, refusal);
    setPickLease(p, { id: leaseId, until: Date.now() + leaseMs });
  });

  let saved: Project | null = null;
  try {
    const kept = keptStills(claimed);
    const oversize = kept.filter((a) => !pickSendable(a));
    const { sent, unread } = await loadStills(claimed, kept.filter(pickSendable));
    const skipped = kept.filter((a) => oversize.includes(a) || unread.includes(a));
    if (sent.length < MIN_PICK_STILLS) throw new HttpError(409, tooFewSendable(skipped));

    const band = claimed.bandId ? await getBand(claimed.bandId).catch(() => null) : null;
    const brief = pickBrief(claimed, { shape: aiBackgroundShape(outputAspect(claimed.output)), names: [band?.name], plate: backdropIsPlate(claimed.output) });
    let answer: Awaited<ReturnType<typeof designer.pickBackgroundStill>>;
    try {
      answer = await designer.pickBackgroundStill(
        brief,
        sent,
        { onLog: (message) => console.info(`[livelyrics] ai-background pick project=${id} ${message}`) },
        { timeoutMs: isCloudStorage() ? CLOUD_PICK_BUDGET_MS : LOCAL_PICK_BUDGET_MS, ...deps, configured },
      );
    } catch (err) {
      console.info(`[livelyrics] ai-background pick project=${id} outcome=failed stills=${sent.length}`);
      throw new HttpError(502, `設計師沒有挑成：${describeError(err).replace(/[。.]$/, "")}。沒有存下任何建議，可以再試一次。`);
    }

    const result: AiBackgroundPick = {
      at: (deps.now?.() ?? new Date()).toISOString(),
      best: answer.best,
      verdicts: answer.verdicts,
      summary: answer.summary,
      stills: kept.map((a) => ({ id: a.id, file: a.file })),
      ...(skipped.length ? { skipped: skipped.map((a) => a.id) } : {}),
    };
    let changed = false;
    saved = await updateProject(id, (p) => {
      if (pickLease(p)?.id === leaseId) setPickLease(p, null);
      // a still was deleted or generated while Claude was looking: the answer is about another set
      if (!sameStills(keptStills(p), kept)) {
        changed = true;
        return;
      }
      setPickResult(p, result);
    });
    console.info(`[livelyrics] ai-background pick project=${id} outcome=${changed ? "stale" : "saved"} stills=${sent.length} skipped=${skipped.length} model=${answer.model}`);
    if (changed) throw new HttpError(409, "設計師挑選的期間背景圖有變動，這次的建議沒有存下來，請再挑一次。");
    return saved;
  } finally {
    // a failure before the save (Claude's, a cancelled request, storage trouble): let the next request in
    if (!saved) {
      await updateProject(id, (p) => {
        if (pickLease(p)?.id === leaseId) setPickLease(p, null);
      }).catch((err) => {
        if (!(err instanceof StorageError && err.code === "not_found")) console.error(`[livelyrics] ai-background pick release failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
      });
    }
  }
}
