// 字卡質感 (round 39): POST `{ glyphs, layout, material, expectCalls }` restyles the title card's
// glyphs once (src/lib/server/title-material-job.ts) and answers AiBackgroundResponse, like the
// AI 背景圖 routes whose call counter it shares (its GET carries `material`, the state of this button).
// `glyphs` is a base64 PNG the browser rendered with the stage's own layout; it shows the song's
// title and artist, so the page asks before sending it.

import { aiBackgroundAccess, assertSameSite, disabledMessage } from "@/lib/server/ai-background-access";
import { backgroundResponse } from "@/lib/server/ai-background-pick";
import { backgroundProvider } from "@/lib/server/ai-background-provider";
import { handle, HttpError, isJsonRequest, json, readJson, requireProjectId } from "@/lib/server/http";
import { generateTitleMaterial, readMaterialRequest } from "@/lib/server/title-material-job";
import { MAX_TITLE_GLYPH_BYTES } from "@/lib/title-material";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one image per request: the provider's budget (125 s) plus saving
export const maxDuration = 150;

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  assertSameSite(req);
  const access = aiBackgroundAccess();
  if (!access.enabled) throw new HttpError(403, disabledMessage(access));
  if (access.keyProblem) throw new HttpError(503, access.keyProblem);
  const provider = backgroundProvider();
  if (!provider) throw new HttpError(403, disabledMessage({ enabled: false, disabledReason: "no-key" }));
  if (!isJsonRequest(req)) throw new HttpError(415, "請以 JSON 格式送出請求。");
  const input = readMaterialRequest(await readJson(req, Math.ceil((MAX_TITLE_GLYPH_BYTES * 4) / 3) + 4096));
  const { project, created } = await generateTitleMaterial(id, input, provider);
  return json({ ...backgroundResponse(project, access), created });
});
