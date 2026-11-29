import { randomUUID } from "node:crypto";
import { MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import { MAX_ASSETS_PER_PROJECT } from "@/lib/assets";
import type { Project } from "@/lib/types";
import { backgroundStatus, readBackgroundState, writeBackgroundState } from "./ai-background-state";
import type { BackgroundProvider, GeneratedImage } from "./ai-background-provider";
import { buildGeneratedImageAsset } from "./asset-routes";
import { takenAssetIds } from "./band-storage";
import { backgroundPrompt } from "./designer/background-prompt";
import { HttpError } from "./http";
import { addAsset, assetPath, updateProject } from "./storage";
import { files } from "./store";

// Outlives the route's hard deadline, so a client retry cannot take over an active request.
const LEASE_MS = 300_000;

async function saveImage(project: Project, leaseId: string, index: number, image: GeneratedImage): Promise<Project> {
  const taken = await takenAssetIds(project.bandId);
  for (const a of [...project.assets, ...(project.moodboard ?? []), ...(project.collected ?? [])]) taken.add(a.id);
  const asset = buildGeneratedImageAsset(image.bytes, image.fileName, {
    name: `AI 背景圖 ${index + 1}`,
    width: image.width,
    height: image.height,
  }, taken);
  const store = files();
  const stored = await store.write({
    diskPath: assetPath(project.id, asset),
    blobPathname: `projects/${project.id}/${asset.file}`,
  }, image.bytes, asset.mimeType);
  if (stored.kind === "blob") asset.blob = stored.blob;
  try {
    return await addAsset(project.id, asset, null, MAX_ASSETS_PER_PROJECT, (current) => {
      const state = readBackgroundState(current);
      if (state.lease?.id !== leaseId || state.used >= MAX_AI_BACKGROUNDS) {
        throw new HttpError(409, "AI 背景圖生成已結束，請重新整理。");
      }
      writeBackgroundState(current, { ...state, used: state.used + 1 });
    });
  } catch (err) {
    await store.remove([stored]);
    throw err;
  }
}

/** Target is the total number ever saved for this song. Replaying it cannot buy another image. */
export async function generateProjectBackgrounds(id: string, target: number, provider: BackgroundProvider): Promise<Project> {
  if (!Number.isInteger(target) || target < 1 || target > MAX_AI_BACKGROUNDS) {
    throw new HttpError(400, `每首歌最多生成 ${MAX_AI_BACKGROUNDS} 張，請選擇有效的張數。`);
  }
  const leaseId = randomUUID();
  let project = await updateProject(id, (current) => {
    const state = readBackgroundState(current);
    if (target <= state.used) return;
    if (!current.plan || current.status === "processing") throw new HttpError(409, "主視覺設計完成後才能生成背景圖。");
    if (state.lease && state.lease.until > Date.now()) throw new HttpError(409, "這首歌正在生成背景圖，請稍候。");
    if (current.assets.length + target - state.used > MAX_ASSETS_PER_PROJECT) throw new HttpError(409, "專案素材已達上限，請先移除不需要的素材。");
    writeBackgroundState(current, { ...state, lease: { id: leaseId, until: Date.now() + LEASE_MS } });
  });
  if (readBackgroundState(project).lease?.id !== leaseId) return project;

  try {
    const input = project;
    for (let index = backgroundStatus(project).used; index < target; index++) {
      const image = await provider.generate(backgroundPrompt(input, index));
      project = await saveImage(project, leaseId, index, image);
    }
  } finally {
    // A completed image is individually committed before the next provider call.
    project = await updateProject(id, (current) => {
      const state = readBackgroundState(current);
      if (state.lease?.id === leaseId) writeBackgroundState(current, { used: state.used });
    });
  }
  return project;
}
