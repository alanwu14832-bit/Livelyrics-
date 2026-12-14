// AI 背景圖's motion clip (round 33): POST (no body) asks whether the pending clip has arrived and
// stores it when it has. The page calls this every few seconds while a clip is pending; a call that
// finds nothing pending, or another request already fetching, only answers the current state.
// Answers AiMotionResponse; `created` is the clip this call stored.

import { aiBackgroundAccess, assertSameSite } from "@/lib/server/ai-background-access";
import { liveProcessing } from "@/lib/server/ai-background-job";
import { checkMotion, motionStatus } from "@/lib/server/ai-motion-job";
import { motionProvider } from "@/lib/server/ai-motion-provider";
import { handle, HttpError, json, requireProjectId } from "@/lib/server/http";
import { getProject } from "@/lib/server/storage";
import type { AiMotionResponse } from "@/lib/ai-background";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one status request and, when the clip is ready, its download and the save
export const maxDuration = 150;

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  assertSameSite(req, "只能從本網站的頁面製作動態背景。");
  const access = aiBackgroundAccess();
  const provider = access.enabled && !access.keyProblem ? motionProvider() : null;
  // without a usable key nothing can be fetched: answer the state as it is (a pending clip is given up after its time)
  const { project, created } = provider ? await checkMotion(id, provider) : { project: await getProject(id), created: undefined };
  if (!project) throw new HttpError(404, "找不到專案。");
  const body: AiMotionResponse = { ...motionStatus(project, access, liveProcessing(project)), assets: project.assets, ...(created ? { created } : {}) };
  return json(body);
});
