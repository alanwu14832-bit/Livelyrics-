// 看成品 (round 31): the job around the designer's look at a song's real frames.
//
//   who may ask   Claude is connected, the feature is on (LIVELYRICS_VISUAL_REVIEW), the song has a
//                 program Claude wrote (or one pasted from claude.ai), switched on, and no pipeline
//                 run is in progress. A song that shows a 音樂祭看板 (round 43) is always worth a look:
//                 the frames are its printed sheets, and only the poster's choices may change.
//   how often     once per program on its own, and only a program that was just written
//                 (REVIEW_AUTO_WINDOW_MS: opening an old song never starts a paid turn): `SceneProgram.review` records every outcome, a failed
//                 turn included, and the project remembers which programs were looked at (`seen`), so
//                 a page opened again — or a stale tab that writes an older copy of the plan back —
//                 never pays twice. A poster is looked at on its own when the pipeline says that Claude has just made it
//                 (`due`), once per run: never for a pick by hand, an adopted direction or a switch of the
//                 look. The operator's button may ask again.
//   one at a time a lease on the project (the private `visualReview`, like AI 背景圖's), taken in the
//                 same atomic write that checks everything else and released when the request ends;
//                 it expires on its own when a function was killed.
//   what is kept  the designer module decides (reviewSceneProgram): the seen program, or a corrected
//                 one that passed the validator, the probe and the no-regression rule. It is saved
//                 only while the project still holds what was looked at: the program, or the poster's picks
//                 and what they print. Which of the two is on the wall by then does not matter.
//
// The frames come from the browser (the server has no GL). Their labels do not: state, section and
// time are the server's own plan (`reviewFrames`), a frame that is not in it is refused.

import { randomUUID } from "node:crypto";
import * as designer from "@/lib/server/designer";
import type { DesignerDeps, SceneReviewFrame } from "@/lib/server/designer";
import { stillsCanShow } from "@/lib/console/ai-backgrounds";
import { stageBackgrounds } from "@/lib/stage/media/background";
import { critiqueStates } from "@/lib/stage/program/critique";
import { KEY_SETTLE_SECONDS, keyMomentOf } from "@/lib/stage/program/model";
import { normalizePoster, type Poster } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { programKey } from "@/lib/stage/program/validate";
import type { DesignPlan, LyricLine, Project, SceneProgram, SceneProgramReview, SectionDesign } from "@/lib/types";
import {
  posterKey,
  REVIEW_MAX_FRAME_CHARS,
  REVIEW_MAX_FRAMES,
  REVIEW_STATES,
  type ReviewFrameSpec,
  type ReviewState,
  type VisualReviewRequest,
  type VisualReviewStatus,
} from "@/lib/visual-review";
import { planHash } from "@/lib/plan-hash";
import { HttpError } from "./http";
import { frameThumb } from "./thumb";
import { markSeen, programStamp, reviewDue, reviewLease, reviewRunning, reviewSeen, setLease, setReviewDue } from "./visual-review-state";
import { sceneDesignRequest, withLiveStatus } from "./pipeline";
import { updateProject } from "./storage";
import { isCloudStorage } from "./store";

/** Cloud: Claude's budget for the review turn, inside the route's 300 s. */
export const CLOUD_REVIEW_BUDGET_MS = 240_000;
/** Local: no platform limit, but a turn that never settles must end. */
export const LOCAL_REVIEW_BUDGET_MS = 10 * 60_000;
/** A lease outlives the longest request a little, then expires on its own. */
export const REVIEW_LEASE_MS = 330_000;
export const LOCAL_REVIEW_LEASE_MS = LOCAL_REVIEW_BUDGET_MS + 60_000;

/**
 * A program is looked at on its own only this soon after it was written: the review belongs to the
 * design that just finished. Opening an older song (a library designed before this existed, a song from
 * last month) never starts a paid turn; the operator's button still can.
 */
export const REVIEW_AUTO_WINDOW_MS = 24 * 60 * 60_000;

/** LIVELYRICS_VISUAL_REVIEW=off (0 / false / no) switches the feature off; anything else leaves it on. */
export function visualReviewConfig(env: Record<string, string | undefined> = process.env): { enabled: boolean } {
  const v = env.LIVELYRICS_VISUAL_REVIEW?.trim().toLowerCase();
  return { enabled: !(v === "off" || v === "0" || v === "false" || v === "no") };
}

// ---------------------------------------------------------------------------
// what to render
// ---------------------------------------------------------------------------

/**
 * Identifies the picture a review is about: the program (its code and when it was written), or for a poster
 * song (round 43) the poster and what it prints — frames of other inks, or of another model, are frames of
 * another picture. The program under a poster is not in it.
 */
export function reviewStamp(program: Pick<SceneProgram, "source" | "createdAt" | "sculpture">, poster: Poster | null = null, assets?: Project["assets"]): string {
  return poster ? programKey(`poster|${posterKey(poster, { plan: { sceneProgram: program }, assets })}`) : programStamp(program);
}

type TimedLine = Pick<LyricLine, "text" | "start" | "end">;

/** A moment inside `section` with a settled lyric on screen, away from the section's own transition. */
function momentIn(section: Pick<SectionDesign, "start" | "end">, timed: readonly TimedLine[], prefer: number | null): number {
  const length = Math.max(0, section.end - section.start);
  if (prefer != null && prefer >= section.start && prefer < section.end) return prefer;
  const middle = section.start + length * 0.55;
  const lead = Math.min(2, length * 0.25);
  const inside = timed.filter((l) => (l.start as number) >= section.start + lead && (l.start as number) < section.end - 0.3);
  if (!inside.length) return Math.max(section.start, Math.min(middle, section.end - 0.05));
  const line = inside.reduce((best, l) => (Math.abs((l.start as number) - middle) < Math.abs((best.start as number) - middle) ? l : best));
  const start = line.start as number;
  const next = timed[timed.indexOf(line) + 1];
  const end = Math.min(typeof line.end === "number" && line.end > start ? line.end : ((next?.start as number | undefined) ?? section.end), section.end);
  const t = start + Math.max(KEY_SETTLE_SECONDS, (end - start) * 0.45);
  return Math.max(start + 0.2, Math.min(t, end - 0.1, section.end - 0.05));
}

/**
 * The frames a review looks at: one per arc state the song has (a verse, the build, the first chorus —
 * at the key still's moment when that falls in it — and the last chorus), each at a moment a lyric has
 * settled on screen.
 */
export function reviewFrames(plan: DesignPlan, duration: number, lines: readonly TimedLine[] = []): ReviewFrameSpec[] {
  const timed = lines
    .filter((l) => typeof l?.start === "number" && Number.isFinite(l.start) && typeof l.text === "string" && l.text.trim())
    .sort((a, b) => (a.start as number) - (b.start as number));
  const key = keyMomentOf(plan, duration, lines);
  return critiqueStates(plan.sections)
    .slice(0, REVIEW_MAX_FRAMES)
    .map(({ state, index }) => {
      const section = plan.sections[index];
      return { state, sectionId: section.id, t: Math.round(momentIn(section, timed, state === "chorus" ? key : null) * 100) / 100 };
    });
}

function framesOf(project: Project): ReviewFrameSpec[] {
  if (!project.plan) return [];
  return reviewFrames(project.plan, project.meta.duration || project.analysis?.duration || 0, project.lyrics?.lines ?? []);
}

// ---------------------------------------------------------------------------
// who may ask
// ---------------------------------------------------------------------------

/** The pipeline is really running for this song (a stale stored "processing" does not block). */
function liveProcessing(project: Project): boolean {
  return withLiveStatus(project).status === "processing";
}

/** Why this song's program cannot be reviewed now (繁中), or null. */
export function reviewRefusal(project: Project, processing: boolean): string | null {
  const program = project.plan?.sceneProgram;
  if (!program) return "這首歌還沒有專屬畫面。";
  if (activePoster(project.plan)) {
    // the wall shows the poster, whoever drew the picture underneath
    if (processing) return "這首歌正在處理中，完成後才能看成品。";
    return framesOf(project).length ? null : "這首歌沒有可以看的段落。";
  }
  if (program.monument) return "雕塑畫面由舞台直接算出，沒有程式需要修正。";
  if (program.engine !== "claude" && program.engine !== "manual") return "這個畫面由離線作曲器產生；先用「重新產生畫面」請 Claude 寫一個，才能請它看成品。";
  if (program.enabled === false) return "專屬畫面目前關閉（投影用內建場景），打開後才能看成品。";
  if (processing) return "這首歌正在處理中，完成後才能看成品。";
  if (!framesOf(project).length) return "這首歌沒有可以看的段落。";
  return null;
}

/** Why this program is not looked at on its own (繁中), or null when an automatic review is due. */
export function autoRefusal(project: Project, program: SceneProgram, now = Date.now()): string | null {
  if (activePoster(project.plan)) {
    const due = reviewDue(project);
    if (due == null) return "只有 Claude 剛做好、還沒有人換過的看板會自動看成品；可以按「請設計師看成品」。";
    return now - due > REVIEW_AUTO_WINDOW_MS ? "這張看板不是剛設計好的，不會自動看成品；可以按「請設計師看成品」。" : null;
  }
  if (program.engine !== "claude") return "只有 Claude 寫的畫面會自動看成品；可以按「請設計師看成品」。";
  if (program.review || reviewSeen(project, programStamp(program))) return "這個畫面已經看過成品了。";
  const written = Date.parse(program.createdAt ?? "");
  if (!Number.isFinite(written) || now - written > REVIEW_AUTO_WINDOW_MS) return "這個畫面不是剛寫好的，不會自動看成品；可以按「請設計師看成品」。";
  return null;
}

/** A poster's picks: the switch is not one. */
function picksOf({ style, inks, subject, glyph, vary }: Poster): Omit<Poster, "on"> {
  return { style, inks, subject, glyph, vary };
}

function serverRefusal(configured: boolean): string | null {
  if (!visualReviewConfig().enabled) return "這台伺服器關閉了「看成品」（LIVELYRICS_VISUAL_REVIEW）。";
  if (!configured) return "沒有連接 Claude，無法看成品。";
  return null;
}

export function visualReviewStatus(project: Project, opts: { configured?: boolean; now?: number } = {}): VisualReviewStatus {
  const off = serverRefusal(opts.configured ?? designer.isClaudeConfigured());
  const program = project.plan?.sceneProgram ?? null;
  const refusal = off ?? reviewRefusal(project, liveProcessing(project));
  const running = reviewRunning(project, opts.now);
  const eligible = !refusal;
  const stamp = program ? reviewStamp(program, activePoster(project.plan), project.assets) : "";
  return {
    enabled: !off,
    eligible,
    auto: eligible && !running && !!program && autoRefusal(project, program, opts.now) === null,
    running,
    stamp,
    frames: eligible ? framesOf(project) : [],
    ...(refusal ? { blocked: refusal } : {}),
  };
}

// ---------------------------------------------------------------------------
// the request
// ---------------------------------------------------------------------------

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** A JPEG as base64: the SOI marker (FF D8 FF) reads "/9j/". */
function jpegBase64(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const data = value.startsWith("data:") ? (/^data:image\/jpeg;base64,(.*)$/.exec(value)?.[1] ?? "") : value;
  if (data.length < 64 || data.length > REVIEW_MAX_FRAME_CHARS || !data.startsWith("/9j/") || !BASE64_RE.test(data)) return null;
  return data;
}

export interface ParsedReviewRequest {
  stamp: string;
  manual: boolean;
  frames: Array<{ state: ReviewState; sectionId: string; data: string }>;
}

export function parseReviewRequest(body: unknown): ParsedReviewRequest {
  const bad = (message: string) => new HttpError(400, message);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("看成品的請求格式錯誤。");
  const raw = body as Partial<Record<keyof VisualReviewRequest, unknown>>;
  if (typeof raw.stamp !== "string" || !raw.stamp || raw.stamp.length > 32) throw bad("看成品的請求缺少畫面的識別碼。");
  if (!Array.isArray(raw.frames) || raw.frames.length < 1 || raw.frames.length > REVIEW_MAX_FRAMES) throw bad(`看成品需要 1 到 ${REVIEW_MAX_FRAMES} 張畫面。`);
  const frames = raw.frames.map((f: unknown) => {
    const r = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    const data = jpegBase64(r.image);
    if (!REVIEW_STATES.includes(r.state as ReviewState) || typeof r.sectionId !== "string" || r.sectionId.length > 32) throw bad("看成品的畫面沒有標明段落。");
    if (!data) throw bad("看成品的畫面必須是 JPEG，而且不能太大。");
    return { state: r.state as ReviewState, sectionId: r.sectionId, data };
  });
  if (new Set(frames.map((f) => f.state)).size !== frames.length) throw bad("看成品的畫面重複了。");
  return { stamp: raw.stamp, manual: raw.manual === true, frames };
}

/** 202: another request is reviewing this song now. */
export class ReviewBusyError extends HttpError {
  constructor() {
    super(202, "設計師正在看這首歌的成品。");
    this.name = "ReviewBusyError";
  }
}

// ---------------------------------------------------------------------------
// the job
// ---------------------------------------------------------------------------

export interface VisualReviewDeps extends DesignerDeps {
  /** override the lease length (tests) */
  leaseMs?: number;
}

/**
 * Review the song's program with the frames of `request`. Resolves with the saved project (its
 * program carries `review`). Throws HttpError for everything the page should say: 409 when the song
 * cannot be reviewed or changed meanwhile, ReviewBusyError (202) while another review holds the lease.
 */
export async function runVisualReview(id: string, request: ParsedReviewRequest, deps: VisualReviewDeps = {}): Promise<Project> {
  const configured = deps.configured ?? designer.isClaudeConfigured();
  const off = serverRefusal(configured);
  if (off) throw new HttpError(409, off);
  const leaseId = randomUUID();
  const leaseMs = deps.leaseMs ?? (isCloudStorage() ? REVIEW_LEASE_MS : LOCAL_REVIEW_LEASE_MS);
  let frames: SceneReviewFrame[] = [];

  // every check and the lease in one atomic write: a second tab or a replay is refused before Claude is called
  const claimed = await updateProject(id, (p) => {
    const refusal = reviewRefusal(p, liveProcessing(p));
    if (refusal) throw new HttpError(409, refusal);
    const program = p.plan!.sceneProgram!;
    const poster = activePoster(p.plan);
    if (reviewStamp(program, poster, p.assets) !== request.stamp) throw new HttpError(409, poster ? "看板已經換過了，請再按一次「請設計師看成品」。" : "專屬畫面已經更新，請重新整理頁面後再看成品。");
    if (reviewRunning(p)) throw new ReviewBusyError();
    const notDue = request.manual ? null : autoRefusal(p, program);
    if (notDue) throw new HttpError(409, notDue);
    const plan = framesOf(p);
    frames = request.frames.map((f) => {
      const spec = plan.find((s) => s.state === f.state && s.sectionId === f.sectionId);
      if (!spec) throw new HttpError(409, "送來的畫面和這首歌的段落對不上，請重新整理頁面後再試。");
      return { state: spec.state, sectionId: spec.sectionId, t: spec.t, image: { mediaType: "image/jpeg" as const, data: f.data } };
    });
    setLease(p, { id: leaseId, until: Date.now() + leaseMs });
  });

  let saved: Project | null = null;
  try {
    const plan = claimed.plan!;
    const req = await sceneDesignRequest(claimed, plan, { vision: false });
    const backgrounds = stageBackgrounds(claimed).length > 0 && stillsCanShow(claimed);
    const cb = { onLog: (message: string) => console.info(`[livelyrics] visual-review project=${id} ${message}`) };
    const turn = { timeoutMs: isCloudStorage() ? CLOUD_REVIEW_BUDGET_MS : LOCAL_REVIEW_BUDGET_MS, ...deps, configured };
    const printed = activePoster(plan) ? await designer.reviewPoster(req, plan, frames, cb, turn) : null;
    const reviewed = printed?.program ?? (await designer.reviewSceneProgram(req, plan, frames, cb, turn, { backgrounds }));
    const review: SceneProgramReview = { ...reviewed.review!, of: printed ? picksOf(printed.poster) : null };
    const due = reviewDue(claimed);
    let changed = false;
    saved = await updateProject(id, (p) => {
      if (reviewLease(p)?.id === leaseId) setLease(p, null);
      // the turn was paid for whatever happens next: what Claude made in that run is never looked at on its own again
      markSeen(p, [programStamp(claimed.plan!.sceneProgram!), programStamp(reviewed)]);
      if (reviewDue(p) === due) setReviewDue(p, null);
      const current = p.plan?.sceneProgram;
      // (whether the poster is switched on is the operator's, and no part of what was looked at)
      const poster = printed ? normalizePoster(p.plan?.poster) : null;
      // the program was regenerated, or the poster picked anew, while Claude was looking: its review is void
      if (!p.plan || !current || !!poster !== !!printed || reviewStamp(current, poster, p.assets) !== request.stamp) {
        changed = true;
        return;
      }
      const cardShowsPlan = p.thumb != null && p.thumb.plan === planHash(p.plan);
      // only a corrected program takes the place of the one that is there; else it keeps what was changed on it meanwhile
      const sceneProgram = !printed && review.verdict === "revised" ? { ...reviewed, review, enabled: current.enabled } : { ...current, review };
      p.plan = { ...p.plan, sceneProgram, ...(printed && poster ? { poster: { ...printed.poster, on: poster.on } } : {}) };
      // the library card's picture follows the plan's hash: a program that was only looked at is the same picture
      if (cardShowsPlan && p.thumb && review.verdict !== "revised") p.thumb = { ...p.thumb, plan: planHash(p.plan) };
    });
    // …and a corrected one gets a frame of the new program right away (round 25, m2), until the design
    // overview saves its key still again
    if (!changed && saved.plan && saved.thumb?.plan !== planHash(saved.plan)) {
      const thumb = frameThumb(saved);
      if (thumb) {
        saved = await updateProject(id, (p) => {
          if (planHash(p.plan) === thumb.plan && p.thumb?.plan !== thumb.plan) p.thumb = thumb;
        });
      }
    }
    console.info(`[livelyrics] visual-review project=${id} verdict=${reviewed.review?.verdict ?? "?"} frames=${frames.length} saved=${!changed}`);
    if (changed) throw new HttpError(409, `看成品的期間${printed ? "看板" : "專屬畫面"}已經換過了，這次的結果沒有套用。`);
    return saved;
  } finally {
    // a failure before the save (a cancelled request, storage trouble): let the next request in
    if (!saved) {
      await updateProject(id, (p) => {
        if (reviewLease(p)?.id === leaseId) setLease(p, null);
      }).catch(() => {});
    }
  }
}
