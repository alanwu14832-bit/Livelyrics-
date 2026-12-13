// 看成品 (round 31, 設計總覽): GET says whether the designer's look at this song's real frames is due
// and which moments to render (VisualReviewStatus); POST sends those frames (VisualReviewRequest) and
// answers the saved project once Claude has kept or corrected the program, or 202 `{ running: true }`
// while another request is reviewing the song. See src/lib/server/visual-review.ts.

import { after } from "next/server";
import { assertSameSite } from "@/lib/server/ai-background-access";
import { withBandAssets } from "@/lib/server/band-storage";
import { handle, HttpError, isJsonRequest, json, readJson, requireProjectId } from "@/lib/server/http";
import { withLiveStatus } from "@/lib/server/pipeline";
import { getProject } from "@/lib/server/storage";
import { parseReviewRequest, ReviewBusyError, runVisualReview, visualReviewStatus } from "@/lib/server/visual-review";
import type { VisualReviewResponse } from "@/lib/visual-review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one Claude turn with a budget inside it (CLOUD_REVIEW_BUDGET_MS); 300 s is the Vercel Hobby ceiling
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

// four JPEG frames as base64 plus the JSON around them
const MAX_BODY_BYTES = 3 * 1024 * 1024;

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const project = await getProject(requireProjectId((await ctx.params).id));
  if (!project) throw new HttpError(404, "找不到專案。");
  return json(visualReviewStatus(project));
});

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  // a paid Claude turn: only this site's own pages may ask for it
  assertSameSite(req, "只能從本網站的頁面請設計師看成品。");
  if (!isJsonRequest(req)) throw new HttpError(415, "請以 JSON 格式送出看成品的請求。");
  const request = parseReviewRequest(await readJson(req, MAX_BODY_BYTES));
  // a page that is closed or reloaded only loses the answer: the turn still finishes and saves
  const job = runVisualReview(id, request);
  const settled = job.then(
    () => {},
    () => {},
  );
  try {
    after(settled);
  } catch {
    // outside a request scope (a unit test calling the handler directly): awaiting the job below is enough
  }
  try {
    const saved = await job;
    const body: VisualReviewResponse = { project: withLiveStatus(await withBandAssets(saved)) };
    return json(body);
  } catch (err) {
    if (err instanceof ReviewBusyError) return json({ running: true } satisfies VisualReviewResponse, { status: 202 });
    throw err;
  }
});
