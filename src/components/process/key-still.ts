"use client";

// 主視覺 (phase 7): the key still of a song — one frame of its scene program (with the lyric of that
// moment, in its composition) rendered by the export renderer (OfflineStage) at the program's key
// moment (the first chorus by default), in the output canvas' aspect at preview size. The render
// also says whether the program compiled on this computer (the page offers 「請 Claude 修正」).
// Cached client-side as object URLs (small LRU); queued with the style frames (one WebGL context).

import { useEffect, useState } from "react";
import { OfflineStage, STILL_WAIT_MS } from "@/components/stage/export/OfflineStage";
import { enqueueRender, frameSize } from "@/components/directions/style-frames";
import { noteWallThumb } from "@/components/home/wall-thumb";
import { keyMomentOf } from "@/lib/stage/program/model";
import { backgroundsKey } from "@/lib/stage/media/background";
import { bakedLine } from "@/lib/stage/sculpture/baked/list";
import { allOf, askBaked, bakedNow, loadBaked } from "@/lib/stage/sculpture/baked/store";
import type { Sculpture } from "@/lib/stage/sculpture/spec";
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
  /** the version of the file its 立體主角 has; none where the song has no such model, or the picture shows it made of its parts, without all of its surface, or not at all */
  model?: string;
  /** that model, where it is made of its parts only because its file had not come yet: the picture is made again once it is here */
  early?: Sculpture;
  /** this computer could not draw all of it: it is shown here, where the wall looks the same, and never kept as the song's picture */
  partial?: true;
}

const cache = new Map<string, KeyStill>();
/** a still that had to do without its model's file waits for that so long, and looks for it so often */
const LATE_MS = 600_000;
const LOOK_MS = 2_000;
/** …and once it is here, so long for the last of its surface (a slow line brings that a few seconds later) */
const SURFACE_MS = 15_000;

/** this computer draws 立體主角 from its parts or not at all, also where the file made in Blender is there (no WebGL2, or shaders that do not compile) */
let partsOnly = typeof WebGL2RenderingContext === "undefined";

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
  const model = wallModel(plan);
  const file = model && !partsOnly ? await loadBaked(model, STILL_WAIT_MS) : null;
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
    const from = stage.modelFrom;
    if (file && (from === "parts" || from === "missing")) partsOnly = true;
    // (a moment without the model looks the same whatever its version is)
    const shown = from === "none" || (from === "blender" && file && allOf(file)) ? bakedLine(model?.baked)?.v : undefined;
    const early = model?.baked && from === "parts" && !partsOnly ? model : undefined;
    return { url: URL.createObjectURL(blob), width, height, t, program, model: shown, early, ...(stage.partial ? { partial: true } : {}) };
  } finally {
    stage.destroy();
  }
}

/** The still that is here already, unless its 立體主角 has come since. */
function kept(key: string): KeyStill | undefined {
  const still = cache.get(key);
  return still?.early && typeof bakedNow(still.early) === "object" ? undefined : still;
}

/** `wanted` is asked when the still's turn comes: a pick that was already replaced by the next one is not rendered. */
export function keyStill(project: Project, wanted: () => boolean = () => true): Promise<KeyStill> {
  const key = keyStillKey(project);
  const hit = kept(key);
  if (hit) return Promise.resolve(hit);
  return enqueueRender(async () => {
    const made = kept(key);
    if (made) return made;
    if (!wanted()) throw new Error("這一格已經不需要了");
    const still = await render(project);
    // (the early one may still be on the page: it leaves with the others)
    const early = cache.get(key);
    if (early) cache.set(`${key}|early`, early);
    // (the youngest again: at its old place it could be the one to leave now)
    cache.delete(key);
    cache.set(key, still);
    while (cache.size > 8) {
      const [k, old] = cache.entries().next().value as [string, KeyStill];
      cache.delete(k);
      URL.revokeObjectURL(old.url);
    }
    return still;
  });
}

/** The file of a model whose still was made without it: true once it is here, false when it is not worth waiting for any longer. */
async function comes(model: Sculpture, wanted: () => boolean): Promise<boolean> {
  let here = Infinity;
  for (const since = performance.now(); wanted() && performance.now() - since < LATE_MS; ) {
    // (where the attempts have ended without it, they start again after a rest)
    askBaked(model);
    const file = bakedNow(model);
    if (typeof file === "object") {
      here = Math.min(here, performance.now());
      if (allOf(file) || performance.now() - here >= SURFACE_MS) return true;
    }
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
  return false;
}

export type KeyStillState = { status: "loading" } | { status: "ready"; still: KeyStill } | { status: "error"; error: string };

/** React: the key still of the project's current plan (rendered when the plan changes). */
export function useKeyStill(project: Project | null): KeyStillState {
  const key = project?.plan ? keyStillKey(project) : "";
  const [state, setState] = useState<{ key: string; value: KeyStillState } | null>(null);
  useEffect(() => {
    const here = cache.get(key);
    if (!project?.plan || (here && !here.early)) return;
    let live = true;
    const make = (): Promise<void> =>
      keyStill(project, () => live).then(
        async (still) => {
          if (!live) return;
          setState({ key, value: { status: "ready", still } });
          if (still.early && (await comes(still.early, () => live)) && live) await make();
        },
        (err: unknown) => {
          if (live) setState({ key, value: { status: "error", error: err instanceof Error ? err.message : String(err) } });
        },
      );
    void make();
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

/** What each song's library thumbnail was last sent for (plan and model): a still is sent once, and again when an earlier look comes back. */
const savedThumbs = new Map<string, string>();
const sentFor = (project: Project, { model }: Pick<KeyStill, "model">): string => `${planHash(project.plan)}|${model ?? ""}`;

/** Is this the picture of the plan as it is, with its 立體主角 as the still shows it? */
function shows(thumb: ProjectThumb | undefined, plan: string, model: string | undefined): boolean {
  // round 25: the server's program frame (kind "frame") is replaced by the full key still
  return thumb?.plan === plan && thumb.kind !== "frame" && (model === undefined || thumb.model === model);
}

/**
 * Would a still made on this computer show more than the song's stored picture does? Where that one is of the plan as
 * it is, and only shows an older version of its 立體主角, not unless the new one can be had and drawn here.
 */
export async function stillHelps(project: Project): Promise<boolean> {
  if (!shows(project.thumb, planHash(project.plan), undefined)) return true;
  const model = wallModel(project.plan);
  const line = bakedLine(model?.baked);
  if (!model || !line || project.thumb?.model === line.v || partsOnly) return false;
  const file = await loadBaked(model, STILL_WAIT_MS);
  return !!file && allOf(file);
}

/** A song's small picture as it was stored, and which version of its 立體主角 it shows. */
export type CardPicture = Pick<ProjectThumb, "url" | "model">;

/**
 * Save a small copy of the key still as the project's library card picture (Project.thumb), when
 * the stored one is missing or shows an older plan. Best effort: the card falls back to the drawn
 * artwork, so a failure is only logged.
 */
export async function saveThumb(project: Project, still: KeyStill): Promise<CardPicture | null> {
  return savedThumbs.get(project.id) === sentFor(project, still)
    ? null
    : sendThumb(project, still).catch((err: unknown) => {
        console.info("[Livelyrics] 無法儲存作品庫縮圖：", err);
        return null;
      });
}

/** The same for a song that was read from the server just now: what it has there is what counts, and a failure is the caller's. */
export async function sendThumb(project: Project, still: KeyStill): Promise<CardPicture | null> {
  const plan = planHash(project.plan);
  const { model } = still;
  if (!plan || still.partial || shows(project.thumb, plan, model)) return null;
  const sent = sentFor(project, still);
  savedThumbs.set(project.id, sent);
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
    const picture: CardPicture = { url, ...(model ? { model } : {}) };
    const { thumb } = await api.updateProject(project.id, { thumb: { ...picture, plan } }).catch(unreached);
    // (整批換風格 or another window was faster: the server keeps the picture that fits the song now)
    if (thumb?.plan !== plan) throw new Error("這首歌的畫面已經換了");
    noteWallThumb(project.id, url, songColors(project.plan));
    return picture;
  } catch (err) {
    if (savedThumbs.get(project.id) === sent) savedThumbs.delete(project.id);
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
