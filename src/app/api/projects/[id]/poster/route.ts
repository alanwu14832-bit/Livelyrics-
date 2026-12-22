// 音樂祭看板 (round 43): POST { salt? } chooses a poster for a designed song and shows it (free, no Claude);
// answers { project }. `salt` asks for another suggestion. See src/lib/server/poster.ts.

import { withBandAssets } from "@/lib/server/band-storage";
import { handle, json, readJson, requireProjectId } from "@/lib/server/http";
import { withLiveStatus } from "@/lib/server/pipeline";
import { choosePosterForProject, parsePosterRequest } from "@/lib/server/poster";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  const { salt } = parsePosterRequest(await readJson(req, 4 * 1024, {}));
  const saved = await choosePosterForProject(id, { salt });
  return json({ project: withLiveStatus(await withBandAssets(saved)) });
});
