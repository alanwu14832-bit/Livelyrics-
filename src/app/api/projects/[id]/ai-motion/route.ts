// AI 背景圖's motion clip (round 33): GET the song's motion state, POST `{ still, expectCalls }` to
// start the clip of one generated still. A clip takes minutes: the POST answers as soon as the
// provider has accepted the job (`pending`), and the page asks POST …/ai-motion/check until the clip
// is in the asset list. When the video model will not run in the background the POST waits for the
// clip itself, which is why it may run for the whole 300 s.
// Both answer AiMotionResponse (src/lib/ai-background.ts).

import { aiBackgroundAccess, assertSameSite, disabledMessage } from "@/lib/server/ai-background-access";
import { liveProcessing } from "@/lib/server/ai-background-job";
import { motionStatus, startMotion } from "@/lib/server/ai-motion-job";
import { motionProvider } from "@/lib/server/ai-motion-provider";
import { handle, HttpError, isJsonRequest, json, readJson, requireProjectId } from "@/lib/server/http";
import { getProject } from "@/lib/server/storage";
import type { AiMotionResponse } from "@/lib/ai-background";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const project = await getProject(requireProjectId((await ctx.params).id));
  if (!project) throw new HttpError(404, "找不到專案。");
  const body: AiMotionResponse = { ...motionStatus(project, aiBackgroundAccess(), liveProcessing(project)), assets: project.assets };
  return json(body);
});

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  assertSameSite(req, "只能從本網站的頁面製作動態背景。");
  const access = aiBackgroundAccess();
  if (!access.enabled) throw new HttpError(403, disabledMessage(access));
  if (access.keyProblem) throw new HttpError(503, access.keyProblem);
  const provider = motionProvider();
  if (!provider) throw new HttpError(403, "動態背景需要 Google Gemini 的金鑰（GEMINI_API_KEY）。");
  if (!isJsonRequest(req)) throw new HttpError(415, "請以 JSON 格式送出生成請求。");
  const raw = await readJson(req, 1024);
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { still?: unknown; expectCalls?: unknown }) : {};
  const { project, created } = await startMotion(id, input, provider);
  const body: AiMotionResponse = { ...motionStatus(project, access, liveProcessing(project)), assets: project.assets, ...(created ? { created } : {}) };
  return json(body);
});
