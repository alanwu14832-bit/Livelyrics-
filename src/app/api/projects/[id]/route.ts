import { handle, HttpError, json, readJson, requireProjectId } from "@/lib/server/http";
import { remapPlanLines } from "@/lib/lyrics/remap";
import { nextTimingChange } from "@/lib/lyrics/timing-change";
import { planHash } from "@/lib/plan-hash";
import { cancelRun, withLiveStatus } from "@/lib/server/pipeline";
import { isValidBandId } from "@/lib/band";
import { getBand, withBandAssets } from "@/lib/server/band-storage";
import { withLiveProjectJob } from "@/lib/server/jobs";
import { deleteProject, getProject, updateProject } from "@/lib/server/storage";
import { settleHandPick } from "@/lib/server/visual-review-state";
import { normalizePoster, type Poster } from "@/lib/poster/spec";
import { applyMetaPatch, applyOutputPatch, parseLyricsPatch, parsePlanPatch, parseThumbPatch, parseTimecodePatch, parseVocalPatch } from "@/lib/server/validate";
import type { DesignPlan, Lyrics, ProjectOutput, ProjectThumb, SongMeta, SongTimecode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const MAX_PATCH_BYTES = 8 * 1024 * 1024;

export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  const project = await getProject(id);
  if (!project) throw new HttpError(404, "找不到專案");
  return json(withLiveProjectJob(withLiveStatus(await withBandAssets(project))));
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  const body = await readJson(req, MAX_PATCH_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "請求內容必須是物件 { meta?, lyrics?, plan?, poster?, output?, timecode?, thumb?, vocal? }");
  const patch = body as Record<string, unknown>;

  // validate everything before touching the file
  let lyrics: Lyrics | undefined;
  let plan: DesignPlan | undefined;
  if (patch.lyrics !== undefined) lyrics = parseLyricsPatch(patch.lyrics);
  if (patch.plan !== undefined) plan = parsePlanPatch(patch.plan);
  // round 43: a pick of the 音樂祭看板 alone — a page that holds an older plan must not save the rest of it over
  // what the console or the 排版 editor changed meanwhile
  let poster: Poster | undefined;
  if (patch.poster !== undefined) {
    poster = normalizePoster(patch.poster) ?? undefined;
    if (!poster) throw new HttpError(400, "poster 不是有效的看板設定");
  }
  if (patch.meta !== undefined && (typeof patch.meta !== "object" || patch.meta === null || Array.isArray(patch.meta))) {
    throw new HttpError(400, "meta 必須是物件");
  }
  if (patch.output !== undefined && (typeof patch.output !== "object" || patch.output === null || Array.isArray(patch.output))) {
    throw new HttpError(400, "output 必須是物件");
  }
  // phase 5a: the song's start timecode (null = the default 01:00:00:00)
  let timecode: SongTimecode | null | undefined;
  if (patch.timecode !== undefined) timecode = parseTimecodePatch(patch.timecode);
  // the library card's picture (a small key still), saved by the design overview
  let thumb: ProjectThumb | null | undefined;
  if (patch.thumb !== undefined) thumb = parseThumbPatch(patch.thumb);
  let bandId: string | null | undefined;
  if (patch.bandId !== undefined) {
    if (patch.bandId === null || patch.bandId === "") bandId = null;
    else if (typeof patch.bandId === "string" && isValidBandId(patch.bandId) && (await getBand(patch.bandId))) bandId = patch.bandId;
    else throw new HttpError(400, "找不到指定的樂團");
  }

  const existing = await getProject(id);
  if (!existing) throw new HttpError(404, "找不到專案");
  let meta: SongMeta | undefined;
  if (patch.meta !== undefined) meta = applyMetaPatch(existing.meta, patch.meta);
  let output: ProjectOutput | undefined;
  if (patch.output !== undefined) output = applyOutputPatch(existing.output, patch.output);
  // round 14: the 人聲 curve the lyric editor computed for a song analysed before it existed
  // (validated against the stored analysis's envelope grid; nothing else in the analysis changes)
  let vocal: number[] | undefined;
  if (patch.vocal !== undefined) vocal = parseVocalPatch(patch.vocal, existing.analysis);
  if (poster && !plan && !existing.plan) throw new HttpError(409, "這首歌還沒有設計方案，先完成設計再換成看板。");
  if (!meta && !lyrics && !plan && !poster && !output && bandId === undefined && timecode === undefined && thumb === undefined && !vocal) return json(withLiveStatus(await withBandAssets(existing)));

  // the small picture alone (the library made it) is no work on the song: it keeps its date and its place in the list
  const keepDate = thumb !== undefined && !meta && !lyrics && !plan && !poster && !output && bandId === undefined && timecode === undefined && !vocal;
  const saved = await updateProject(id, (p) => {
    // (a design step replaces the plan when it ends; the scene step decides what the poster prints)
    if (poster && withLiveStatus(p).status === "processing") throw new HttpError(409, "這首歌正在處理中，完成後再換看板。");
    const before = p.plan;
    if (meta) p.meta = applyMetaPatch(p.meta, patch.meta);
    if (lyrics) {
      // ids are re-numbered on every lyrics save: keep per-line designs on the same text
      if (!plan && p.plan) p.plan = remapPlanLines(p.plan, p.lyrics, lyrics);
      // round 19 (M6): timing moved since the design → the editor and the console suggest a re-design
      // (a plan sent with the lyrics is a new plan: it follows them)
      if (p.plan && !plan) p.timingChange = nextTimingChange(p.timingChange, p.lyrics, lyrics, new Date().toISOString());
      else delete p.timingChange;
      p.lyrics = lyrics;
    }
    // a plan that says nothing of a 音樂祭看板 leaves the song's: the console and the editors never change it, and
    // may hold an older one
    if (plan) p.plan = "poster" in plan || !before?.poster ? plan : { ...plan, poster: before.poster };
    if (poster && p.plan) p.plan = { ...p.plan, poster };
    if (plan || poster) settleHandPick(p, before);
    if (vocal && p.analysis) p.analysis = { ...p.analysis, vocal: parseVocalPatch(vocal, p.analysis) };
    if (output) p.output = applyOutputPatch(p.output, patch.output);
    if (timecode !== undefined) {
      if (timecode) p.timecode = timecode;
      else delete p.timecode;
    }
    if (thumb !== undefined) {
      if (!thumb) delete p.thumb;
      // (a still that was on its way when the song's look changed is no picture of it any more)
      else if (thumb.plan === planHash(p.plan)) p.thumb = thumb;
    }
    if (bandId !== undefined && bandId !== (p.bandId ?? null)) {
      // leaving a band: sections that showed the old band's material fall back to the scene
      const own = new Set(p.assets.map((a) => a.id));
      if (p.plan) p.plan = { ...p.plan, sections: p.plan.sections.map((s) => (s.media && !own.has(s.media.assetId) ? { ...s, media: null } : s)) };
      if (bandId) p.bandId = bandId;
      else delete p.bandId;
    }
  }, { keepDate });
  return json(withLiveStatus(await withBandAssets(saved)));
});

export const DELETE = handle(async (_req: Request, ctx: Ctx) => {
  const id = requireProjectId((await ctx.params).id);
  cancelRun(id, { discard: true });
  const existed = await deleteProject(id);
  if (!existed) throw new HttpError(404, "找不到專案");
  return json({ ok: true as const });
});
