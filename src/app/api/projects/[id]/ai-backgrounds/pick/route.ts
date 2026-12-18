// 「請設計師挑一張」 (設計總覽, AI 背景圖): POST asks Claude once which of the song's kept stills serves
// the stage best and answers AiBackgroundResponse (its `pick.result` holds the answer). Advisory: no
// still is switched, no image is generated, nothing counts against the image quota. No body is read.
// See src/lib/server/ai-background-pick.ts.

import { after } from "next/server";
import { assertSameSite } from "@/lib/server/ai-background-access";
import { backgroundResponse, runBackgroundPick } from "@/lib/server/ai-background-pick";
import { handle, json, requireProjectId } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one Claude call with a budget inside it (CLOUD_PICK_BUDGET_MS) plus reading the stills and saving
export const maxDuration = 150;

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  // a paid Claude call: only this site's own pages may ask for it
  assertSameSite(req, "只能從本網站的頁面請設計師挑背景圖。");
  // a page that is closed or reloaded only loses the answer: the call still finishes and saves
  const job = runBackgroundPick(id);
  const settled = job.then(
    () => {},
    () => {},
  );
  try {
    after(settled);
  } catch {
    // outside a request scope (a unit test calling the handler directly): awaiting the job below is enough
  }
  return json(backgroundResponse(await job));
});
