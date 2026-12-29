"use client";

// 主視覺 (phase 7): the key still of a song — one frame of its scene program (with the lyric of that
// moment, in its composition) rendered by the export renderer (OfflineStage) at the program's key
// moment (the first chorus by default), in the output canvas' aspect at preview size. The render
// also says whether the program compiled on this computer (the page offers 「請 Claude 修正」).
// Cached client-side as object URLs (small LRU); queued with the style frames (one WebGL context).

import { useEffect, useState } from "react";
import { OfflineStage } from "@/components/stage/export/OfflineStage";
import { enqueueRender, frameSize } from "@/components/directions/style-frames";
import { noteWallThumb } from "@/components/home/wall-thumb";
import { keyMomentOf } from "@/lib/stage/program/model";
import { backgroundsKey } from "@/lib/stage/media/background";
import { drawnVersion } from "@/lib/stage/sculpture/baked/store";
import { withoutMotion } from "@/lib/ai-background";
import { api } from "@/lib/api-client";
import { planHash } from "@/lib/plan-hash";
import { songColors } from "@/lib/poster/colors";
import { wallModel } from "@/lib/poster/view";
import { unreached } from "@/lib/error-text";
import { THUMB_MAX_CHARS, type Project, type ProjectThumb } from "@/lib/types";

export interface KeyStill {
  url: string;
  width: number;
  height: number;
  t: number;
  /** the program on this renderer: ready, failed (with the log) or none */
  program: { state: "none" | "ready" | "failed"; log?: string };
}

const cache = new Map<string, KeyStill>();

function fnv(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function keyStillKey(project: Project): string {
  const { width, height } = frameSize(project);
  // round 31: the designer's note on the program (`review`) does not change the picture
  const program = project.plan?.sceneProgram;
  const plan = project.plan && program?.review ? { ...project.plan, sceneProgram: { ...program, review: undefined } } : project.plan;
  const lyrics = project.lyrics.lines.map((l) => `${l.id}:${l.start}:${l.text}`).join("|");
  // AI 背景圖 are drawn into the still: generating, deleting or switching one off renders it again
  return `${project.id}|${width}x${height}|${fnv(JSON.stringify(plan))}|${fnv(lyrics)}|${fnv(JSON.stringify(project.output?.safety ?? null))}|${fnv(backgroundsKey(project))}`;
}

async function render(project: Project): Promise<KeyStill> {
  const plan = project.plan;
  if (!plan) throw new Error("沒有設計方案");
  const { width, height } = frameSize(project);
  const out = project.output;
  // one frame: the still itself, never its motion clip (nothing to decode, and the same picture every time)
  const staged: Project = { ...withoutMotion(project), output: { ...out, width, height } };
  const t = keyMomentOf(plan, project.meta.duration || project.analysis?.duration || 0, project.lyrics?.lines ?? []);
  // (a still picture: a sheet whose parts come with the voice is shown complete)
  const stage = new OfflineStage(staged, { whole: true });
  try {
    await stage.prepare();
    if (!stage.webgl) throw new Error(stage.error ?? "這台電腦無法使用 WebGL，無法算出畫面");
    const program = stage.program;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    // paced (round 20): the page stays responsive while the still renders
    await stage.renderFrame(t, 12, { scene: true, background: false, lyrics: true, matte: false }, { signal: new AbortController().signal });
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    stage.drawFull(ctx);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) throw new Error("無法輸出畫面");
    return { url: URL.createObjectURL(blob), width, height, t, program };
  } finally {
    stage.destroy();
  }
}

/** `wanted` is asked when the still's turn comes: a pick that was already replaced by the next one is not rendered. */
export function keyStill(project: Project, wanted: () => boolean = () => true): Promise<KeyStill> {
  const key = keyStillKey(project);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  return enqueueRender(async () => {
    const made = cache.get(key);
    if (made) return made;
    if (!wanted()) throw new Error("這一格已經不需要了");
    const still = await render(project);
    cache.set(key, still);
    while (cache.size > 8) {
      const [k, old] = cache.entries().next().value as [string, KeyStill];
      cache.delete(k);
      URL.revokeObjectURL(old.url);
    }
    return still;
  });
}

export type KeyStillState = { status: "loading" } | { status: "ready"; still: KeyStill } | { status: "error"; error: string };

/** React: the key still of the project's current plan (rendered when the plan changes). */
export function useKeyStill(project: Project | null): KeyStillState {
  const key = project?.plan ? keyStillKey(project) : "";
  const [state, setState] = useState<{ key: string; value: KeyStillState } | null>(null);
  useEffect(() => {
    if (!project?.plan || cache.has(key)) return;
    let live = true;
    keyStill(project, () => live).then(
      (still) => live && setState({ key, value: { status: "ready", still } }),
      (err: unknown) => live && setState({ key, value: { status: "error", error: err instanceof Error ? err.message : String(err) } }),
    );
    return () => {
      live = false;
    };
    // the key covers everything the still depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const hit = key ? cache.get(key) : undefined;
  if (hit) return { status: "ready", still: hit };
  return state && state.key === key ? state.value : { status: "loading" };
}

/** The plan each song's library thumbnail was last sent for: a still is sent once, and again when an earlier look comes back. */
const savedThumbs = new Map<string, string>();

/** Is this the picture of the plan as it is, with its 立體主角 as this window draws it? */
function shows(thumb: ProjectThumb | undefined, plan: string, model: string | undefined): boolean {
  // round 25: the server's program frame (kind "frame") is replaced by the full key still
  return thumb?.plan === plan && thumb.kind !== "frame" && (model === undefined || thumb.model === model);
}

/**
 * Save a small copy of the key still as the project's library card picture (Project.thumb), when
 * the stored one is missing or shows an older plan. Best effort: the card falls back to the drawn
 * artwork, so a failure is only logged.
 */
export async function saveThumb(project: Project, still: KeyStill): Promise<string | null> {
  return savedThumbs.get(project.id) === planHash(project.plan)
    ? null
    : sendThumb(project, still).catch((err: unknown) => {
        console.info("[Livelyrics] 無法儲存作品庫縮圖：", err);
        return null;
      });
}

/** The same for a song that was read from the server just now: what it has there is what counts, and a failure is the caller's. */
export async function sendThumb(project: Project, still: KeyStill): Promise<string | null> {
  const plan = planHash(project.plan);
  // (the still was made with the model's file, or with the parts where that could not be had: store.ts)
  const model = drawnVersion(wallModel(project.plan));
  if (!plan || shows(project.thumb, plan, model)) return null;
  savedThumbs.set(project.id, plan);
  try {
    const img = new Image();
    img.src = still.url;
    await img.decode();
    const w = 480;
    const h = Math.max(1, Math.round((w * still.height) / still.width));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    let url = canvas.toDataURL("image/jpeg", 0.72);
    if (url.length > THUMB_MAX_CHARS) url = canvas.toDataURL("image/jpeg", 0.5);
    if (url.length > THUMB_MAX_CHARS) return null;
    const { thumb } = await api.updateProject(project.id, { thumb: { url, plan, ...(model ? { model } : {}) } }).catch(unreached);
    // (整批換風格 or another window was faster: the server keeps the picture that fits the song now)
    if (thumb?.plan !== plan) throw new Error("這首歌的畫面已經換了");
    noteWallThumb(project.id, url, songColors(project.plan));
    return url;
  } catch (err) {
    if (savedThumbs.get(project.id) === plan) savedThumbs.delete(project.id);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// scene backdrops: the song's scene alone (no lyrics) at one moment, for small previews such as
// the 排版 editor's composition thumbnails
// ---------------------------------------------------------------------------

const backdrops = new Map<string, string>();

async function renderBackdrop(project: Project, t: number, width: number, height: number): Promise<string> {
  const staged: Project = { ...withoutMotion(project), output: { ...project.output, width, height } };
  // (a still picture: a sheet whose parts come with the voice is shown complete)
  const stage = new OfflineStage(staged, { whole: true });
  try {
    await stage.prepare();
    if (!stage.webgl) throw new Error(stage.error ?? "這台電腦無法使用 WebGL");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    // the background-only picture: no lyric, and no trace of it in the scene
    await stage.renderFrame(t, 12, { scene: false, background: true, lyrics: false, matte: false }, { signal: new AbortController().signal });
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(stage.sceneCanvas, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("無法輸出畫面");
    return URL.createObjectURL(blob);
  } finally {
    stage.destroy();
  }
}

/** React: an object URL of the scene at song time `t` (null while rendering, or without a plan / WebGL). */
export function useSceneBackdrop(project: Project | null, t: number | null, width = 480): string | null {
  const ratio = project?.output ? project.output.height / Math.max(1, project.output.width) : 9 / 16;
  const height = Math.max(1, Math.round(width * ratio));
  const key = project?.plan && t != null ? `${project.id}|${planHash(project.plan)}|${Math.round(t * 10)}|${width}x${height}` : "";
  const [url, setUrl] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key || !project || t == null || backdrops.has(key)) return;
    let live = true;
    enqueueRender(() => renderBackdrop(project, t, width, height)).then(
      (u) => {
        backdrops.set(key, u);
        while (backdrops.size > 12) {
          const [k, old] = backdrops.entries().next().value as [string, string];
          backdrops.delete(k);
          URL.revokeObjectURL(old);
        }
        if (live) setUrl({ key, url: u });
      },
      () => {
        /* no WebGL here: the tiles keep their flat background */
      },
    );
    return () => {
      live = false;
    };
    // the key covers everything the backdrop depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (key && backdrops.get(key)) || (url && url.key === key ? url.url : null);
}
