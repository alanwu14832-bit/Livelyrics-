// 字卡質感 (round 39): one material for the title card's letters per request.
//
// The request carries a picture of the card's real glyphs, rendered by the browser with the stage's
// own layout (white on black, PNG, exactly TITLE_GLYPH_SIZE for the output's shape), and the layout
// key that picture was made for. The server asks the image provider to restyle it and stores the
// answer as a generated asset that names the layout key (`Asset.titleCard`); the stage uses it only
// as the colour of the real glyph mask, and only while the card's layout is still that one.
//
// Cost and concurrency are the AI 背景圖's: the same per-song lease (one image request at a time) and
// the same lifetime call counter (MAX_AI_BACKGROUND_CALLS), with the same refund rule (a call is
// given back only when nothing was billed). A song keeps one material: the new one replaces the old
// in the same write, so a material never takes one of the three stills' places.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { AI_BACKGROUND_PROVIDER_LABEL, aiBackgroundShape, isTitleMaterial, MAX_AI_BACKGROUND_CALLS, type AiBackgroundShape, type TitleMaterialStatus } from "@/lib/ai-background";
import { MAX_ASSETS_PER_PROJECT } from "@/lib/assets";
import { outputAspect } from "@/lib/output";
import { isTitleLayoutKey, MAX_TITLE_GLYPH_BYTES, TITLE_GLYPH_SIZE, titleMaterialById, type TitleMaterial } from "@/lib/title-material";
import { titleCardEnabled, titleCardText } from "@/lib/type/title-card";
import type { Asset, Project } from "@/lib/types";
import type { AiBackgroundAccess } from "./ai-background-access";
import { LEASE_MS, liveProcessing, STALE_MESSAGE } from "./ai-background-job";
import { AiBackgroundError, type BackgroundProvider, type GeneratedImage } from "./ai-background-provider";
import { keptBackgrounds, leaseActive, readBackgroundState, writeBackgroundState, type BackgroundState } from "./ai-background-state";
import { buildGeneratedTitleMaterial } from "./asset-routes";
import { takenAssetIds } from "./band-storage";
import { titleMaterialPrompt } from "./designer/title-material-prompt";
import { HttpError } from "./http";
import { addAsset, assetFileOf, assetPath, createUploadTempPath, StorageError, updateProject } from "./storage";
import { files } from "./store";

const COUNTED = "這次已計入生成次數。";

/** Why the song cannot buy a title material now (繁中), or null. */
export function materialRefusal(project: Project, state: BackgroundState, processing: boolean, now = Date.now()): string | null {
  if (leaseActive(state, now)) return "這首歌正在生成一張圖片，請等它完成。";
  if (!project.plan) return "主視覺設計完成後才能替字卡上質感。";
  if (processing) return "這首歌正在處理中，完成後才能替字卡上質感。";
  if (!project.plan.typeSystem) return "這首歌用的是舊版歌詞樣式，沒有歌名字卡。";
  if (!titleCardEnabled(project.output)) return "請先打開「歌名字卡」。";
  if (!titleCardText(project)) return "這首歌沒有可以顯示的歌名，沒有字卡可以上質感。";
  if (state.calls >= MAX_AI_BACKGROUND_CALLS) return `這首歌的 AI 圖片已經生成 ${MAX_AI_BACKGROUND_CALLS} 次，達到上限，不能再生成。`;
  // the new material takes the old one's place; without one it needs a free place
  const others = project.assets.filter((a) => !isTitleMaterial(a)).length;
  if (others >= MAX_ASSETS_PER_PROJECT) return `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），請先移除不需要的素材。`;
  return null;
}

/** GET: whether a press may buy a material (part of AiBackgroundStatus). */
export function materialStatus(project: Project, access: AiBackgroundAccess, processing: boolean, now = Date.now()): TitleMaterialStatus {
  // only a provider that takes a picture with the request can restyle one (Google Gemini)
  const supported = access.enabled && access.provider === "gemini";
  if (!supported) return { supported: false };
  const blocked = access.keyProblem ?? materialRefusal(project, readBackgroundState(project), processing, now);
  return { supported: true, ...(blocked ? { blocked } : {}) };
}

/** A PNG's width and height from its header, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) return null;
  // the first chunk is IHDR: length (4), "IHDR" (4), width (4), height (4)
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const u32 = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

export interface TitleMaterialInput {
  /** base64 PNG of the card's glyphs */
  glyphs: string;
  layout: string;
  material: TitleMaterial;
  expectCalls: number;
}

/** Validate the request body (400 / 413 with a plain reason); the picture's size is checked against the song's shape by the job. */
export function readMaterialRequest(raw: unknown): TitleMaterialInput & { bytes: Uint8Array } {
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const { expectCalls, layout, glyphs } = body;
  if (typeof expectCalls !== "number" || !Number.isSafeInteger(expectCalls) || expectCalls < 0) throw new HttpError(400, "請求內容要附上這首歌目前的生成次數。");
  if (!isTitleLayoutKey(layout)) throw new HttpError(400, "請求內容缺少字卡的版面資訊，請重新整理後再試。");
  const material = titleMaterialById(body.material);
  if (!material) throw new HttpError(400, "沒有這種質感，請重新選擇。");
  if (typeof glyphs !== "string" || !glyphs || !/^[A-Za-z0-9+/]+=*$/.test(glyphs)) throw new HttpError(400, "請求內容缺少字卡的字形圖片。");
  if (glyphs.length > Math.ceil((MAX_TITLE_GLYPH_BYTES * 4) / 3) + 4) throw new HttpError(413, "字卡的字形圖片太大。");
  const bytes = new Uint8Array(Buffer.from(glyphs, "base64"));
  if (!pngSize(bytes)) throw new HttpError(400, "字卡的字形圖片不是 PNG。");
  return { glyphs, layout, material, expectCalls, bytes };
}

export interface MaterialResult {
  project: Project;
  /** the new material's asset id */
  created: string;
}

function logOutcome(id: string, provider: string, model: string | undefined, outcome: "saved" | "refunded" | "counted", calls: number): void {
  console.info(`[livelyrics] title-material job project=${id} provider=${provider}${model ? ` model=${model}` : ""} outcome=${outcome} calls=${calls}`);
}

async function saveMaterial(project: Project, leaseId: string, image: GeneratedImage, input: TitleMaterialInput): Promise<MaterialResult> {
  const taken = await takenAssetIds(project.bandId);
  for (const a of [...project.assets, ...(project.moodboard ?? []), ...(project.collected ?? [])]) taken.add(a.id);
  const asset = buildGeneratedTitleMaterial(image.bytes, image.fileName, { name: `歌名字卡質感（${input.material.label}）`, width: image.width, height: image.height }, taken, input.layout);
  let replaced: Asset[] = [];
  const beforeAdd = (current: Project) => {
    const state = readBackgroundState(current);
    // one material per song: the new one takes the old one's place
    replaced = current.assets.filter(isTitleMaterial);
    const kept = current.assets.filter((a) => !replaced.includes(a));
    if (kept.length >= MAX_ASSETS_PER_PROJECT) throw new HttpError(409, `素材已達上限（${MAX_ASSETS_PER_PROJECT} 個），這張質感沒有存下來。`);
    current.assets = kept;
    // the same write releases this request's lease
    writeBackgroundState(current, state.lease?.id === leaseId ? { calls: state.calls } : state);
  };
  // the limit is checked in beforeAdd (a replaced material frees its own place)
  const limit = MAX_ASSETS_PER_PROJECT + 1;
  const store = files();
  let saved: Project;
  if (store.mode === "local") {
    const temp = await createUploadTempPath();
    try {
      await fs.writeFile(temp, image.bytes);
      saved = await addAsset(project.id, asset, temp, limit, beforeAdd);
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  } else {
    const stored = await store.write({ diskPath: assetPath(project.id, asset), blobPathname: `projects/${project.id}/${asset.file}` }, image.bytes, asset.mimeType);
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

function saveError(err: unknown): unknown {
  if (err instanceof StorageError && err.code === "not_found") return new HttpError(404, "這首歌已經被刪除，生成的質感沒有存下來。");
  if (err instanceof HttpError) return new HttpError(err.status, `${err.message.replace(/[。.]?$/, "。")}${COUNTED}`);
  console.error(`[livelyrics] title-material job save failed error=${err instanceof Error ? err.name : typeof err}`);
  return new HttpError(502, `質感已經生成，但儲存失敗沒有存下來。${COUNTED}請稍後再試。`);
}

const NO_CHANGE = Symbol("no change");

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
    if (err !== NO_CHANGE && !(err instanceof StorageError && err.code === "not_found")) {
      console.error(`[livelyrics] title-material job release failed project=${id} error=${err instanceof Error ? err.name : typeof err}`);
    }
  }
  return calls;
}

/** The size the glyph picture must have for this song's output. */
export function glyphSizeFor(project: Pick<Project, "output">): { shape: AiBackgroundShape; width: number; height: number } {
  const shape = aiBackgroundShape(outputAspect(project.output));
  return { shape, ...TITLE_GLYPH_SIZE[shape] };
}

/** POST /api/projects/[id]/title-card: restyle the card's glyphs once and keep the answer as the song's material. */
export async function generateTitleMaterial(id: string, input: TitleMaterialInput & { bytes: Uint8Array }, provider: BackgroundProvider): Promise<MaterialResult> {
  if (!provider.references) throw new HttpError(409, "目前設定的圖片服務不能依圖片改畫，字卡質感需要 Google Gemini 的金鑰。");
  const leaseId = randomUUID();
  const project = await updateProject(id, (current) => {
    const state = readBackgroundState(current);
    if (leaseActive(state)) throw new HttpError(409, "這首歌正在生成一張圖片，請等它完成。");
    if (state.calls !== input.expectCalls) throw new HttpError(409, STALE_MESSAGE);
    const refusal = materialRefusal(current, state, liveProcessing(current));
    if (refusal) throw new HttpError(409, refusal);
    // the picture is this song's card in this song's shape (checked before anything is counted)
    const want = glyphSizeFor(current);
    const got = pngSize(input.bytes);
    if (!got || got.width !== want.width || got.height !== want.height) throw new HttpError(409, "字卡的字形圖片和這首歌的輸出比例不符，請重新整理後再試。");
    writeBackgroundState(current, { calls: state.calls + 1, lease: { id: leaseId, until: Date.now() + LEASE_MS } });
  });
  const counted = readBackgroundState(project).calls;
  const { shape } = glyphSizeFor(project);

  let refund = false;
  let model: string | undefined;
  try {
    let image: GeneratedImage;
    let prompt: string;
    try {
      prompt = titleMaterialPrompt(project, input.material, shape);
    } catch (err) {
      refund = true; // nothing was sent
      throw err;
    }
    try {
      // `plate`: the model that keeps a given picture's content best (the stills' main-picture model)
      image = await provider.generate({ prompt, shape, references: [{ mediaType: "image/png", data: input.glyphs }], plate: true });
    } catch (err) {
      refund = err instanceof AiBackgroundError && !err.billed;
      model = err instanceof AiBackgroundError ? err.model : undefined;
      // a content refusal: the provider's own words are about a still's description of the song, which is not what was sent here
      if (err instanceof AiBackgroundError && err.status === 422) {
        throw new AiBackgroundError(422, `${AI_BACKGROUND_PROVIDER_LABEL[provider.name]} 基於內容安全拒絕了這次請求（送出的是字卡的字形圖片與質感描述），沒有產生圖片。${err.billed ? COUNTED : "這次不計入生成次數。"}可以換一種質感再試。`, err.billed, err.model);
      }
      throw err;
    }
    model = image.model;
    try {
      const result = await saveMaterial(project, leaseId, image, input);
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
