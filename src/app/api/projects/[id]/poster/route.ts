// 音樂祭看板 (round 43): POST { salt? } chooses a poster for a designed song and shows it (free, no Claude);
// answers { project }. `salt` asks for another suggestion.
// 全部換成看板 (round 44): POST { look, still?, given? } changes one song of a library to 看板 or 電影感 without
// moving it in the library; answers whether it changed, what the library says about it now, and its plan:
// { changed, summary, plan }. With `given` (復原) it changes only while it still wears that.
// See src/lib/server/poster.ts.

import { withBandAssets } from "@/lib/server/band-storage";
import { handle, json, readJson, requireProjectId } from "@/lib/server/http";
import { withLiveStatus } from "@/lib/server/pipeline";
import { choosePosterForProject, parsePosterRequest, switchLook } from "@/lib/server/poster";
import { summarize } from "@/lib/server/storage";
import { THUMB_MAX_CHARS } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  const body = parsePosterRequest(await readJson(req, THUMB_MAX_CHARS + 4 * 1024, {}));
  if ("look" in body) {
    const { project, changed } = await switchLook(id, body.look, body);
    return json({ changed, summary: withLiveStatus(summarize(project)), plan: project.plan });
  }
  const saved = await choosePosterForProject(id, { salt: body.salt });
  return json({ project: withLiveStatus(await withBandAssets(saved)) });
});
