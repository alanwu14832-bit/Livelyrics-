// AI 背景圖 on the operator's side (design overview, console, phone console, asset library): which
// stills a song keeps, whether the LED safety settings let them show, the on / off of all of them,
// and the Traditional Chinese lines the controls share. The stage itself decides what it draws
// (src/lib/stage/media/background.ts); this file only describes it to the operator.

import { isAiBackground } from "@/lib/ai-background";
import { projectSafety } from "@/lib/stage/safety";
import type { Asset, Project } from "@/lib/types";

/** The song's generated stills, in stage order. */
export function aiStills(assets: readonly Asset[] | null | undefined): Asset[] {
  return (assets ?? []).filter(isAiBackground);
}

/**
 * Whether the stage, the preview and the export can show stills for these safety settings: only
 * through the LED safety pass with its flash limiter. The stage lane exports the same check as
 * `backgroundsCanShow(projectSafety(project))` from src/lib/stage/media/background.ts; swap this
 * one line for it once both are on one branch.
 */
export function stillsCanShow(project: Pick<Project, "output"> | null | undefined): boolean {
  const safety = projectSafety(project);
  return safety.on && safety.flashLimit;
}

/** Why the stills cannot show right now: LED safety off, or only its flash limiter off. */
export function stillsGate(project: Pick<Project, "output"> | null | undefined): "open" | "safety-off" | "flash-off" {
  if (stillsCanShow(project)) return "open";
  return projectSafety(project).on ? "flash-off" : "safety-off";
}

/** Shown wherever stills exist (or are about to be bought) while the safety gate is closed. */
export const STILLS_GATE_NOTE = "LED 安全模式或閃爍限制關閉時，AI 背景圖不會出現在舞台、預覽與匯出影片。";

/** One line under 閃爍限制 in the console's LED settings. */
export const STILLS_NEED_FLASH_LIMIT = "AI 背景圖只在 LED 安全與閃爍限制都開啟時顯示。";

/** The console tile's sub-line: 「已開啟・2 張」 / 「已關閉」 / why the stage cannot show them. */
export function stillsTileSub(project: Pick<Project, "output" | "assets">): string {
  const gate = stillsGate(project);
  if (gate === "safety-off") return "LED 安全關閉時不顯示";
  if (gate === "flash-off") return "閃爍限制關閉時不顯示";
  const on = aiStills(project.assets).filter((a) => a.stageOff !== true).length;
  return on > 0 ? `已開啟・${on} 張` : "已關閉";
}

/** At least one still is switched on for the stage (the on / off control's state). */
export function anyStillOn(assets: readonly Asset[] | null | undefined): boolean {
  return aiStills(assets).some((a) => a.stageOff !== true);
}

/** The asset list with every still switched on or off for the stage (other assets untouched). */
export function withStillsOnStage(assets: readonly Asset[], on: boolean): Asset[] {
  return assets.map((a) => {
    if (!isAiBackground(a) || (a.stageOff !== true) === on) return a;
    const next: Asset = { ...a };
    if (on) delete next.stageOff;
    else next.stageOff = true;
    return next;
  });
}

const CJK = /[㐀-鿿豈-﫿]/;

/**
 * An error as a Traditional Chinese sentence: the server's own message when it is one, a connection
 * line for a failed fetch, the fallback for anything else (`502 Bad Gateway`, a parser message).
 */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return "無法連線到伺服器，請確認網路後再試。";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return message && CJK.test(message) ? message : fallback;
}
