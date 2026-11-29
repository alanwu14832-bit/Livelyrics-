import { generateProjectBackgrounds } from "@/lib/server/ai-background-job";
import { aiBackgroundEnabled, backgroundProvider } from "@/lib/server/ai-background-provider";
import { backgroundStatus } from "@/lib/server/ai-background-state";
import { handle, HttpError, isJsonRequest, json, readJson, requireProjectId } from "@/lib/server/http";
import { getProject } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 270;

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  if (!aiBackgroundEnabled()) throw new HttpError(404, "AI 背景圖功能未啟用。");
  const project = await getProject(requireProjectId((await ctx.params).id));
  if (!project) throw new HttpError(404, "找不到專案。");
  return json({ ...backgroundStatus(project), assets: project.assets });
});

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const provider = backgroundProvider();
  if (!provider) throw new HttpError(404, "AI 背景圖功能未啟用。");
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const protocol = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.slice(0, -1);
  if (req.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== `${protocol}://${host}`)) {
    throw new HttpError(403, "只能從本網站生成背景圖。");
  }
  if (!isJsonRequest(req)) throw new HttpError(415, "請以 JSON 指定生成張數。");
  const raw = (await readJson(req, 128)) as { target?: unknown } | null;
  const target = typeof raw?.target === "number" ? raw.target : 0;
  const project = await generateProjectBackgrounds(requireProjectId((await ctx.params).id), target, provider);
  return json({ ...backgroundStatus(project), assets: project.assets });
});
