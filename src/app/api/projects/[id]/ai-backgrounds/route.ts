// AI 背景圖 (設計總覽): GET the song's state, POST `{ expectCalls, references? }` to generate exactly one still.
// GET answers 200 for every existing project, also when the feature is off (no key, or a cloud
// deployment without LIVELYRICS_PASSWORD), so stored stills can be managed without a key.
// Both answer AiBackgroundResponse (src/lib/ai-background.ts), which also carries the state of
// 「請設計師挑一張」 (`pick`; its POST is ./pick/route.ts).

import type { AiBackgroundResponse } from "@/lib/ai-background";
import { aiBackgroundAccess, assertSameSite, disabledMessage, type AiBackgroundAccess } from "@/lib/server/ai-background-access";
import { generateOneBackground } from "@/lib/server/ai-background-job";
import { backgroundProvider } from "@/lib/server/ai-background-provider";
import { backgroundResponse } from "@/lib/server/ai-background-pick";
import { handle, HttpError, isJsonRequest, json, readJson, requireProjectId } from "@/lib/server/http";
import { getProject } from "@/lib/server/storage";
import type { Project } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one still per request: the provider's budget (125 s) plus saving
export const maxDuration = 150;

type Ctx = { params: Promise<{ id: string }> };

function respond(project: Project, access: AiBackgroundAccess, made?: { created: string; referencesSent: number }): Response {
  const body: AiBackgroundResponse = {
    // the generation state, 「請設計師挑一張」 (`pick`) and the asset list
    ...backgroundResponse(project, access),
    ...(made ? { created: made.created, referencesSent: made.referencesSent } : {}),
  };
  return json(body);
}

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const project = await getProject(requireProjectId((await ctx.params).id));
  if (!project) throw new HttpError(404, "找不到專案。");
  return respond(project, aiBackgroundAccess());
});

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  assertSameSite(req);
  const access = aiBackgroundAccess();
  if (!access.enabled) throw new HttpError(403, disabledMessage(access));
  if (access.keyProblem) throw new HttpError(503, access.keyProblem);
  const provider = backgroundProvider();
  if (!provider) throw new HttpError(403, disabledMessage({ enabled: false, disabledReason: "no-key" }));
  if (!isJsonRequest(req)) throw new HttpError(415, "請以 JSON 格式送出生成請求。");
  const raw = await readJson(req, 1024);
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { expectCalls?: unknown; references?: unknown }) : {};
  // round 32: `references` names the pictures the page showed the operator; the job sends only those that are still candidates
  const { project, created, referencesSent } = await generateOneBackground(id, body.expectCalls, provider, { references: body.references });
  return respond(project, access, { created, referencesSent });
});
