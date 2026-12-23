// AI 背景圖 on the operator's side (design overview, console, phone console, asset library): which
// stills a song keeps, whether the LED safety settings let them show, the on / off of all of them,
// and the Traditional Chinese lines the controls share. The stage itself decides what it draws
// (src/lib/stage/media/background.ts); this file only describes it to the operator.

import { isAiStill } from "@/lib/ai-background";
import { activePoster } from "@/lib/poster/view";
import { backgroundsCanShow } from "@/lib/stage/media/background";
import { activeProgram } from "@/lib/stage/program/model";
import { projectSafety } from "@/lib/stage/safety";
import type { Asset, Project } from "@/lib/types";

/** The song's generated stills, in stage order. */
export function aiStills(assets: readonly Asset[] | null | undefined): Asset[] {
  return (assets ?? []).filter(isAiStill);
}

type Gated = Pick<Project, "output"> & Partial<Pick<Project, "plan">>;

/** 雕塑畫面 (round 42) is the whole picture: the stage draws no still behind it. */
const pieceIsOn = (project: Gated | null | undefined) => !!activeProgram(project?.plan)?.monument;

/**
 * Whether the stage, the preview and the export can show stills for this song: only through the LED
 * safety pass with its flash limiter, not behind a 雕塑畫面, and on a 音樂祭看板 only as its 主角 (then it prints
 * them). The stage's own checks, so the operator is told exactly what the projection does.
 */
export function stillsCanShow(project: Gated | null | undefined): boolean {
  return stillsGate(project) === "open";
}

/** Why the stills cannot show right now: LED safety off, only its flash limiter off, a 音樂祭看板 on the wall, or a 雕塑畫面 in front. */
export function stillsGate(project: Gated | null | undefined): "open" | "safety-off" | "flash-off" | "poster" | "piece" {
  const safety = projectSafety(project);
  if (!backgroundsCanShow(safety)) return safety.on ? "flash-off" : "safety-off";
  // (the poster lies over the piece, too: it is the reason to give first)
  const poster = activePoster(project?.plan);
  if (poster) return poster.subject === "still" ? "open" : "poster";
  return pieceIsOn(project) ? "piece" : "open";
}

export interface StillsGateNote {
  /** asked before a still is paid for all the same */
  title: string;
  note: string;
  until: string;
}

/** Shown wherever stills exist (or are about to be bought) while they cannot show, and what brings them back; null when they can. */
export function stillsGateNote(project: Gated | null | undefined): StillsGateNote | null {
  switch (stillsGate(project)) {
    case "open":
      return null;
    case "poster":
      return { title: "牆上是看板，這張不會自動出現，仍要生成？", note: "這首歌正在用音樂祭看板，AI 背景圖不會出現在舞台、預覽與匯出影片。", until: "把看板的主角換成「AI 背景圖」，或把畫面風格切回電影感，就會顯示。" };
    case "piece":
      return { title: "畫面是雕塑，這張不會出現，仍要生成？", note: "這首歌正在用雕塑畫面，AI 背景圖不會出現在舞台、預覽與匯出影片。", until: "換掉雕塑畫面後才會顯示。" };
    default:
      return { title: "LED 安全保護關閉中，仍要生成？", note: "LED 安全模式或閃爍限制關閉時，AI 背景圖不會出現在舞台、預覽與匯出影片。", until: "重新開啟 LED 安全模式與閃爍限制後才會顯示。" };
  }
}

/** One line under 閃爍限制 in the console's LED settings. */
export const STILLS_NEED_FLASH_LIMIT = "AI 背景圖只在 LED 安全與閃爍限制都開啟時顯示。";

/** The console tile's sub-line: 「已開啟・2 張」 / 「已關閉」 / why the stage cannot show them. */
export function stillsTileSub(project: Gated & Pick<Project, "assets">): string {
  const gate = stillsGate(project);
  if (gate === "safety-off") return "LED 安全關閉時不顯示";
  if (gate === "flash-off") return "閃爍限制關閉時不顯示";
  if (gate === "poster") return "音樂祭看板開著時不顯示";
  if (gate === "piece") return "雕塑畫面開著時不顯示";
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
    if (!isAiStill(a) || (a.stageOff !== true) === on) return a;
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
