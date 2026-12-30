// 「換成音樂祭看板」 (round 43), the server side of POST /api/projects/[id]/poster: the site's own choice for
// an existing song (no Claude, free). It is laid over the design; the design itself is not changed, so
// 電影感 brings the first look back. 「全部換成看板」 (round 44) is the same for a whole library, a song a
// request: the browser goes through them, shows how far it is, and can stop or take everything back.

import { normalizePoster, type Look } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { stillWears } from "@/lib/poster/worn";
import { withPoster } from "@/lib/server/designer/poster-choice";
import { lookOfPlan, looksBeside } from "@/lib/server/designer/recent";
import type { CardStill, DesignPlan, Project, RecentLook } from "@/lib/types";
import { planHash } from "@/lib/plan-hash";
import { designRequestFor } from "./directions";
import { HttpError } from "./http";
import { withLiveStatus } from "./pipeline";
import { getProject, listProjects, updateProject } from "./storage";
import { frameThumb } from "./thumb";
import { parseModelVersion, parseStill } from "./validate";
import { settleHandPick } from "./visual-review-state";

const MAX_SALT = 9999;

export type PosterRequest =
  /** choose a poster for this song and show it; `salt`: another one */
  | { salt: number }
  /**
   * one song of a library that changes its look as a whole; `still`: the card's picture from when it last had that
   * look; `given`: only while it wears this (復原: what the run gave it, by its name in lib/poster/worn.ts)
   */
  | { look: Look; still?: CardStill; given?: string };

export function parsePosterRequest(raw: unknown): PosterRequest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "請求內容必須是物件 { salt? } 或 { look, still?, given? }");
  const { salt, look, still, given } = raw as { salt?: unknown; look?: unknown; still?: unknown; given?: unknown };
  if (look !== undefined) {
    if (look !== "poster" && look !== "cinema") throw new HttpError(400, "look 必須是 poster 或 cinema");
    if (salt !== undefined) throw new HttpError(400, "look 和 salt 不能一起用");
    if (given !== undefined && typeof given !== "string") throw new HttpError(400, "given 必須是字串");
    const only = given === undefined ? {} : { given };
    if (still === undefined) return { look, ...only };
    const { url, updatedAt, model } = (still ?? {}) as { url?: unknown; updatedAt?: unknown; model?: unknown };
    if (typeof updatedAt !== "string") throw new HttpError(400, "still 必須是物件 { url, updatedAt, model? }");
    const version = parseModelVersion(model, "still.model");
    return { look, still: { url: parseStill(url, "still.url"), updatedAt, ...(version ? { model: version } : {}) }, ...only };
  }
  if (salt === undefined) return { salt: 0 };
  if (typeof salt !== "number" || !Number.isInteger(salt) || salt < 0 || salt > MAX_SALT) throw new HttpError(400, `salt 必須是 0 到 ${MAX_SALT} 的整數`);
  return { salt };
}

/** The song's design, when its look may be changed now. */
function settledPlan(p: Project): DesignPlan {
  if (withLiveStatus(p).status === "processing") throw new HttpError(409, "這首歌正在處理中，完成後再換畫面風格。");
  if (!p.plan) throw new HttpError(409, "這首歌還沒有設計方案，先完成設計再換成看板。");
  return p.plan;
}

/** Put another look on the song's wall: a pick by hand, and its card's picture follows. */
function wear(p: Project, plan: DesignPlan, still?: CardStill): void {
  const before = p.plan;
  p.plan = plan;
  settleHandPick(p, before);
  if (still) p.thumb = { url: still.url, plan: planHash(plan), ...(still.model ? { model: still.model } : {}) };
  else if (p.thumb?.plan !== planHash(plan)) p.thumb = frameThumb(p) ?? p.thumb;
}

export async function choosePosterForProject(id: string, opts: { salt: number }): Promise<Project> {
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "找不到專案");
  const req = await designRequestFor(project, { vision: false });
  return updateProject(id, (p) => {
    const plan = withPoster({ ...req, lyrics: p.lyrics, meta: p.meta }, settledPlan(p), { salt: opts.salt });
    // asked for by hand: shown whatever the song's or the server's default is
    wear(p, { ...plan, poster: { ...plan.poster!, on: true } });
  });
}

/**
 * What the songs beside one wear in the library once 「全部換成看板」 is through with them: the ones right above and
 * below may have a poster that is switched off for now, and that comes back as it was.
 */
async function looksAround(id: string): Promise<RecentLook[]> {
  const library = await listProjects();
  const at = library.findIndex((s) => s.id === id);
  const back = new Map(
    await Promise.all(
      [library[at - 1], library[at + 1]]
        .filter((s) => s && !s.look?.poster)
        .map(async (s) => {
          // (one whose file cannot be read says nothing about its own look, and must not keep this song from changing)
          const plan = (await getProject(s.id).catch(() => null))?.plan;
          const poster = normalizePoster(plan?.poster);
          return [s.id, plan && poster ? lookOfPlan({ ...plan, poster: { ...poster, on: true } }) : undefined] as const;
        }),
    ),
  );
  return looksBeside(library.map((s) => ({ id: s.id, look: back.get(s.id) ?? s.look })), id);
}

/**
 * One song of 「全部換成看板」, or of the way back. 看板 brings back the poster the song had, every pick of it; its
 * first one is chosen away from what the songs beside it in the library wear when all of them are through. 電影感
 * takes it off the wall, it stays stored. Nobody worked on the song: it keeps its date, and so its place in the library.
 * `changed` false: it had the look already (another window was first), so 復原 has nothing to take back; or it does
 * not wear what it was `given` any more: somebody has picked another poster since, and that one stays.
 */
export async function switchLook(id: string, look: Look, opts: { still?: CardStill; given?: string } = {}): Promise<{ project: Project; changed: boolean }> {
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "找不到專案");
  const changes = (p: Project, plan: DesignPlan): boolean =>
    (activePoster(plan) ? "poster" : "cinema") !== look && (opts.given === undefined || stillWears({ look: lookOfPlan(plan), updatedAt: p.updatedAt }, opts.given));
  if (!changes(project, settledPlan(project))) return { project, changed: false };
  const first = look === "poster" && !normalizePoster(project.plan?.poster);
  const req = first ? await designRequestFor(project, { vision: false, looks: await looksAround(id) }) : null;
  let changed = false;
  const saved = await updateProject(
    id,
    (p) => {
      const plan = settledPlan(p);
      changed = changes(p, plan);
      if (!changed) return;
      const poster = normalizePoster(plan.poster) ?? (req && withPoster({ ...req, lyrics: p.lyrics, meta: p.meta }, plan).poster);
      if (!poster) throw new HttpError(409, "這首歌的設計剛剛在別的視窗改過，請再換一次。");
      // (a still of an older design is no picture of this one)
      const still = opts.still?.updatedAt === p.updatedAt ? opts.still : undefined;
      wear(p, { ...plan, poster: { ...poster, on: look === "poster" } }, still);
    },
    { keepDate: true },
  );
  return { project: saved, changed };
}
