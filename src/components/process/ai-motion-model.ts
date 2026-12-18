// AI 背景圖's motion clips (round 33): the parts of the panel that are not React — reading the
// routes' answers, the copy, and what a card shows for its still. Contract: src/lib/ai-background.ts.

import { AI_BACKGROUND_PROVIDER_LABEL, motionClipOf, type AiMotionResponse, type AiMotionStatus } from "@/lib/ai-background";
import type { Asset } from "@/lib/types";
import { BackgroundRequestError } from "./ai-backgrounds-model";

function isMotionShape(body: Record<string, unknown>): boolean {
  return typeof body.enabled === "boolean" && typeof body.supported === "boolean" && typeof body.calls === "number" && typeof body.maxCalls === "number" && Array.isArray(body.assets);
}

/** The route's answer, or a BackgroundRequestError with a Traditional Chinese message (never a parser's). */
export async function readMotionResponse(response: Response): Promise<AiMotionResponse> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (response.ok && record && isMotionShape(record)) return record as unknown as AiMotionResponse;
  if (!response.ok && record && typeof record.error === "string" && record.error.trim()) throw new BackgroundRequestError(record.error, response.status, false);
  throw new BackgroundRequestError(response.status === 504 ? "伺服器等待逾時。" : `伺服器的回應無法讀取（狀態 ${response.status}）。`, response.status, true);
}

/** What a card shows under its still. */
export type MotionCardState =
  /** nothing to offer: the feature is off, the provider cannot make clips, or the canvas is square */
  | { kind: "none" }
  /** 「讓它動起來」; `blocked` says why the button is disabled */
  | { kind: "offer"; blocked?: string }
  /** this still's clip is being made */
  | { kind: "pending"; startedAt: string }
  /** the clip is stored (the offer to make it again follows the same rules as `offer`) */
  | { kind: "clip"; clip: Asset; on: boolean };

export function motionCardState(status: AiMotionStatus | null, assets: readonly Asset[], stillId: string): MotionCardState {
  if (status?.pending?.still === stillId) return { kind: "pending", startedAt: status.pending.startedAt };
  const clip = motionClipOf(assets, stillId);
  // a stored clip can always be switched and deleted, also without a key
  if (clip) return { kind: "clip", clip, on: clip.stageOff !== true };
  if (!status || !status.supported) return { kind: "none" };
  return status.blocked ? { kind: "offer", blocked: status.blocked } : { kind: "offer" };
}

/** Roughly how a clip compares with one still, from Google's list prices (a still is the unit the operator already knows). */
function priceWord(resolution: string): string {
  return resolution === "360p" ? "大約是五、六張背景圖的價錢" : "大約是十幾張背景圖的價錢";
}

/** Round 37: how a clip repeats, for its card. */
export function motionLoopWord(clip: Pick<Asset, "motionLoop">): string {
  return clip.motionLoop === true ? "無縫循環" : "循環點淡回原圖";
}

/** The confirm dialog: what is bought, what leaves the server, what counts. */
export function motionConsent(status: Pick<AiMotionStatus, "provider" | "seconds" | "resolution" | "calls" | "maxCalls">): string {
  const who = status.provider ? AI_BACKGROUND_PROVIDER_LABEL[status.provider] : "生圖服務";
  return [
    `會把這張背景圖送到 ${who}，做成一段 ${status.seconds} 秒、${status.resolution} 的循環影片，通常要等幾分鐘。`,
    "這張圖會同時當影片的第一格和最後一格，讓循環沒有接縫；模型不接受時改成只當第一格，循環點會淡回原圖。",
    `影片比圖片貴：${priceWord(status.resolution)}，實際以 ${who} 的帳單為準。`,
    `每按一次付費一次；逾時或影片不能用也算一次（這首歌已用 ${status.calls}／${status.maxCalls} 次）。`,
    "只送出這張圖和「怎麼動」的文字，不含歌詞、歌名與團名。",
  ].join("");
}

export function motionCountsLine(status: Pick<AiMotionStatus, "calls" | "maxCalls">): string {
  return `動態背景：這首歌已用 ${status.calls}／${status.maxCalls} 次`;
}

/** 「已等 1 分 20 秒」 */
export function waitedLine(startedAt: string, now: number): string {
  const start = Date.parse(startedAt);
  const seconds = Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `已等 ${m} 分 ${s} 秒` : `已等 ${s} 秒`;
}

/** What a dropped start turned out to have done, from the calls before it and the status after it. */
export function motionVerifiedLine(callsBefore: number, after: Pick<AiMotionStatus, "calls" | "pending">, hasClip: boolean): string {
  if (after.pending) return "已確認：動態背景正在製作中。";
  if (hasClip) return "已確認：動態背景已經做好。";
  if (after.calls > callsBefore) return "已確認：這次沒有做出動態背景，已計入生成次數。";
  return "已確認：這次沒有開始製作，不計入生成次數。";
}
