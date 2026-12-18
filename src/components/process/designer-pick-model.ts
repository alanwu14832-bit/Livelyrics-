// 「請設計師挑一張」 (設計總覽, AI 背景圖): the parts of the control that are not React — whether the
// stored answer still applies, what each card says, why the button is off, which stills
// 「只用推薦的這張」 switches, and the copy. Contract: src/lib/ai-background.ts.

import { isAiStill, MIN_PICK_STILLS, pickIsCurrent, type AiBackgroundPick, type AiBackgroundPickStatus } from "@/lib/ai-background";
import type { Asset } from "@/lib/types";

export const PICK_BUTTON = "請設計師挑一張";
export const PICK_ONLY_BUTTON = "只用推薦的這張";
export const PICK_BADGE = "設計師推薦";
/** under the button: what a press costs */
export const PICK_COST_LINE = "會用一次 Claude API，不會生成新圖。";
export const PICK_RUNNING_LINE = "設計師正在看這幾張背景圖，通常不到一分鐘…";
export const PICK_STALE_LINE = "背景圖有變動，上次的建議已經不適用。";
export const PICK_SKIPPED_NOTE = "檔案太大或格式不合，這次沒有給設計師看。";

/** What the page shows of the stored answer: nothing, that it no longer applies, or the answer itself. */
export type PickView = { kind: "none" } | { kind: "stale" } | { kind: "current"; pick: AiBackgroundPick; best: Asset };

/**
 * The stored answer against the stills the page shows now. It is current only for exactly the stills
 * it was made for (the same ids and files) and while its recommended still exists; anything else is
 * stale and is never shown as advice.
 */
export function pickView(status: Pick<AiBackgroundPickStatus, "result"> | null | undefined, assets: readonly Asset[]): PickView {
  const pick = status?.result;
  if (!pick) return { kind: "none" };
  const best = pickIsCurrent(pick, assets) ? assets.find((a) => isAiStill(a) && a.id === pick.best) : undefined;
  return best ? { kind: "current", pick, best } : { kind: "stale" };
}

/** What one card says: the recommended still, a still with a verdict, or one that was not shown to the designer. */
export type CardVerdict = { kind: "best" | "keep" | "drop"; note: string } | { kind: "skipped"; note: string } | null;

export function cardVerdict(view: PickView, assetId: string): CardVerdict {
  if (view.kind !== "current") return null;
  const verdict = view.pick.verdicts.find((v) => v.id === assetId);
  if (verdict) return { kind: assetId === view.pick.best ? "best" : verdict.keep ? "keep" : "drop", note: verdict.note };
  return view.pick.skipped?.includes(assetId) ? { kind: "skipped", note: PICK_SKIPPED_NOTE } : null;
}

/** The short word in front of a card's note (the badge of the recommended still is PICK_BADGE). */
export const VERDICT_LABEL: Record<"best" | "keep" | "drop" | "skipped", string> = { best: PICK_BADGE, keep: "可以留著", drop: "建議關掉", skipped: "沒有看這張" };

/** 「設計師推薦「AI 背景圖 2」。暗部乾淨，歌詞站得住。」 */
export function summaryLine(view: PickView): string {
  if (view.kind !== "current") return "";
  return `設計師推薦「${view.best.name}」。${view.pick.summary}`;
}

/** Why the button cannot be pressed now (繁中), or null. The page's own stills decide the count. */
export function askBlocked(status: Pick<AiBackgroundPickStatus, "enabled" | "running" | "blocked">, stills: number, generating: boolean): string | null {
  if (!status.enabled) return status.blocked ?? "沒有連接 Claude，無法請設計師挑背景圖。";
  if (stills < MIN_PICK_STILLS) return `至少要保留 ${MIN_PICK_STILLS} 張背景圖，才能請設計師挑。`;
  if (generating) return "背景圖生成完成後才能請設計師挑。";
  if (status.running) return null; // the status line says it
  return status.blocked ?? null;
}

/**
 * 「只用推薦的這張」: the stage switches to change, in order — the recommended still on (when it was
 * off), every other kept still that is on, off. Empty when no other still is on (the button is hidden).
 */
export function onlyBestChanges(view: PickView, assets: readonly Asset[]): Array<{ id: string; on: boolean }> {
  if (view.kind !== "current") return [];
  const others = assets.filter((a) => isAiStill(a) && a.id !== view.best.id && a.stageOff !== true);
  if (!others.length) return [];
  return [...(view.best.stageOff === true ? [{ id: view.best.id, on: true }] : []), ...others.map((a) => ({ id: a.id, on: false }))];
}

/** After 「只用推薦的這張」. */
export function onlyBestDone(view: PickView, switchedOff: number): string {
  return view.kind === "current" ? `舞台現在只用「${view.best.name}」，其他 ${switchedOff} 張已關閉「用在舞台」（圖還留著，隨時可以再打開）。` : "";
}
