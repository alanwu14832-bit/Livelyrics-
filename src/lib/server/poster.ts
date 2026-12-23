// 「換成音樂祭看板」 (round 43), the server side of POST /api/projects/[id]/poster: the site's own choice for
// an existing song (no Claude, free). It is laid over the design; the design itself is not changed, so
// 電影感 brings the first look back.

import { withPoster } from "@/lib/server/designer/poster-choice";
import type { Project } from "@/lib/types";
import { planHash } from "@/lib/plan-hash";
import { designRequestFor } from "./directions";
import { HttpError } from "./http";
import { withLiveStatus } from "./pipeline";
import { getProject, updateProject } from "./storage";
import { frameThumb } from "./thumb";
import { settleHandPick } from "./visual-review-state";

const MAX_SALT = 9999;

/** The body's `salt` (another suggestion), 0 without one. */
export function parsePosterRequest(raw: unknown): { salt: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "請求內容必須是物件 { salt? }");
  const { salt } = raw as { salt?: unknown };
  if (salt === undefined) return { salt: 0 };
  if (typeof salt !== "number" || !Number.isInteger(salt) || salt < 0 || salt > MAX_SALT) throw new HttpError(400, `salt 必須是 0 到 ${MAX_SALT} 的整數`);
  return { salt };
}

export async function choosePosterForProject(id: string, opts: { salt: number }): Promise<Project> {
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "找不到專案");
  const req = await designRequestFor(project, { vision: false });
  return updateProject(id, (p) => {
    if (withLiveStatus(p).status === "processing") throw new HttpError(409, "這首歌正在處理中，完成後再換成看板。");
    if (!p.plan) throw new HttpError(409, "這首歌還沒有設計方案，先完成設計再換成看板。");
    const before = p.plan;
    const plan = withPoster({ ...req, lyrics: p.lyrics, meta: p.meta }, p.plan, { salt: opts.salt });
    // asked for by hand: shown whatever the song's or the server's default is
    p.plan = { ...plan, poster: { ...plan.poster!, on: true } };
    settleHandPick(p, before);
    const thumb = p.thumb?.plan === planHash(p.plan) ? null : frameThumb(p);
    if (thumb) p.thumb = thumb;
  });
}
