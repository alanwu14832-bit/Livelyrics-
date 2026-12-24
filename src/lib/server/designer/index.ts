// DESIGNER module: the AI stage-visual designer.
//
// researchSong — Claude (web search) researches the band and song as the band's
//                dedicated stage-visual director and writes a 繁中 Markdown brief.
// designSong   — a second Claude call with structured outputs produces the DesignPlan
//                (key visual, per-section scene + lyric presentation, cue notes).
//
// Both never throw for Claude problems: without a credential, or on any Claude error,
// refusal or unusable output, they fall back — research to 免費研究 (public facts from MusicBrainz
// and Wikipedia plus the local lyric and audio analysis, free-research.ts), design to the
// deterministic offline designer driven by those findings — and explain why through cb.onLog.
// Only cancellation (cb.signal) propagates.

import Anthropic from "@anthropic-ai/sdk";
import { formatTimeShort, linesOfSection } from "@/lib/timeline";
import { coerceBible, sanitizeFonts } from "@/lib/band";
import type { BandBible, DesignPlan, DirectionSet, Research, SceneProgram, SceneProgramCheck, SceneProgramReview, ShowArc } from "@/lib/types";
import { checkLine, critiqueBlock, critiqueProgram, reviewRegression } from "@/lib/stage/program/critique";
import { applyArc, ARC_SYSTEM, ArcDraftSchema, buildArcPrompt, normalizeArc, offlineArc, type ArcInput } from "./arc";
import { BIBLE_SYSTEM, BibleDraftSchema, buildBiblePrompt, offlineBible, type BibleInput } from "./bible";
import { bibleBlock } from "./prompts";
import { buildDirections, buildDirectionsPrompt, DirectionDraftSchema, DIRECTIONS_SYSTEM, directionsSummary, normalizeDirectionDrafts, offlineDirectionSpecs } from "./directions";
import { visionContent } from "./moodboard";
import { collectedVisionContent } from "./collected";
import { claudeStructured } from "./structured";
import { LYRIC_STYLES, SCENES } from "./catalog";
import { claudeDesign, claudeResearch, clientOptions, sdkTransport, type ClaudeTransport } from "./claude";
import { applyInstruction } from "./instruction";
import { asksNewDirection, keepWorld } from "./keep-world";
import { lookOfPlan } from "./recent";
import { describeError, modelRefused } from "./messages";
import { backupModelName, withRetries, type RetryOptions } from "./retry";
import { hasApiKey, storedApiKey } from "@/lib/server/api-key";
import { normalizePlan } from "./normalize";
import { isGrave, posterFromDraft, posterInput, printsPicture, withPoster, type PosterInput } from "./poster-choice";
import { ALREADY_SO, asksForNothing, CINEMA_ONLY, leavesPoster, namesPoster, posterByWords, posterDifference, posterForArc, readWords, refusesPoster, refusesPrinted, suitsArc, switchNote, thingAsked, withoutNames } from "./poster-words";
import { buildPosterReviewPrompt, buildPosterScenePrompt, ownModelProgram, POSTER_REVIEW_SYSTEM, POSTER_SCENE_SYSTEM, PosterReviewDraftSchema, PosterSceneDraftSchema, type PosterReviewDraft } from "./poster-scene";
import { INK_SETS } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLE_INFO, type Poster } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { normalizeSceneProgram } from "@/lib/stage/program/model";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import { pieceWish } from "./piece-choice";
import { isNearlySilent, SILENT_TITLE } from "@/lib/silence";
import { resolveDuration } from "./structure";
import { offlineDesign } from "./offline";
import { freeResearch, type FreeResearchOptions } from "./free-research";
import type { FetchLike } from "@/lib/server/research/http";
import { safeCallbacks, type DesignerCallbacks, type DesignerInput, type DesignRequest } from "./types";
import { buildScenePrompt, ensureSceneProgram, offlineSceneProgram, redrawSalt, programFromDraft, SCENE_SYSTEM, SceneProgramDraftSchema, SceneReviewDraftSchema, sculptureFromDraft, type SceneReviewDraft } from "./scene-program";
import { reviewBlock, reviewContent, type SceneReviewFrame } from "./scene-review";
import { buildPickPrompt, parsePickAnswer, PICK_SYSTEM, pickAnswerSchema, pickContent, type PickAnswer, type PickBrief, type PickStill } from "./background-pick";

export type { DesignerCallbacks, DesignerInput, DesignRequest } from "./types";
export { normalizePlan } from "./normalize";
export { offlineDesign, offlineResearch } from "./offline";
export { offlineSceneProgram, composerSalt, ensureSceneProgram, buildScenePrompt, SCENE_SYSTEM, SceneProgramDraftSchema } from "./scene-program";
export { freeResearch, freeBrief, freeSources } from "./free-research";
export { analyzeFindings, type Findings } from "./findings";
export { sanitizeSvg, generateMotifSvg } from "./svg";
export { offlineBible, type BibleInput, type BibleSong } from "./bible";
export { offlineArc, applyArc, type ArcInput, type ArcSong } from "./arc";
export { offlineDirectionSpecs, expandDirection, buildDirections, normalizeDirectionDrafts, type DirectionSpec } from "./directions";
export type { VisionImage } from "./moodboard";
export type { SceneReviewFrame } from "./scene-review";
export type { PickAnswer, PickBrief, PickStill } from "./background-pick";

/** true when an Anthropic credential is configured (otherwise the offline designer is used) */
export function isClaudeConfigured(): boolean {
  // the server's environment, or the key saved through 「設定」 (local mode; the environment wins)
  return hasApiKey();
}

export function modelName(): string {
  return process.env.LIVELYRICS_MODEL?.trim() || "claude-sonnet-5-5";
}

/**
 * Round 41: the model that writes a song's picture and its 立體主角, and looks at the result (看成品).
 * It is the hardest thing the site asks of Claude, so it gets the current Opus; that costs twice what the
 * model the rest of the design runs on does, so only this step uses it. `LIVELYRICS_SCENE_MODEL` names another one; an operator who set
 * `LIVELYRICS_MODEL` chose one model for everything, and keeps it.
 */
export function sceneModelName(env: Record<string, string | undefined> = process.env): string {
  return env.LIVELYRICS_SCENE_MODEL?.trim() || env.LIVELYRICS_MODEL?.trim() || "claude-opus-5-6";
}

/** Opus 5.6 and Sonnet 5.6 start at medium (their own default): it thinks longer per level than the 5.5 models do. */
export function sceneEffort(model: string): "medium" | "high" {
  return /-5-6$/.test(model) ? "medium" : "high";
}

/** Thinking counts toward the limit: a picture and a model of its own need room. */
const SCENE_MAX_TOKENS = 48_000;

/** Injection points for tests, and the time budget of a serverless request. */
export interface DesignerDeps {
  transport?: ClaudeTransport;
  /** override credential detection */
  configured?: boolean;
  model?: string;
  now?: () => Date;
  /**
   * Give Claude at most this long for the whole call (continuations included); when it runs out
   * the offline designer takes over, like any other Claude failure. Cloud mode sets it so a step
   * always finishes (and saves) inside the platform's 300 s limit.
   */
  timeoutMs?: number;
  /** the free research's HTTP (tests pass a fake: tests never reach MusicBrainz or Wikipedia) */
  fetch?: FetchLike;
  /** free-research lookup overrides (environment, budget, MusicBrainz spacing) */
  lookup?: FreeResearchOptions["lookup"];
  /**
   * Retries of transient Claude failures (5xx / overloaded). On by default for the real SDK transport;
   * an injected transport gets none unless this is set.
   */
  retry?: Omit<RetryOptions, "onLog"> | false;
}

/** Claude did not finish inside DesignerDeps.timeoutMs (not a cancellation: the offline designer takes over). */
export class ClaudeTimeoutError extends Error {
  constructor(seconds: number) {
    super(`Claude 超過 ${seconds} 秒還沒完成（雲端每個步驟最多 300 秒）`);
    this.name = "ClaudeTimeoutError";
  }
}

/** A transport that gives up at `deadline` (epoch ms) with ClaudeTimeoutError. */
export function withDeadline(transport: ClaudeTransport, deadline: number, seconds: number): ClaudeTransport {
  return {
    async stream(params, handlers, signal) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ClaudeTimeoutError(seconds);
      const timer = AbortSignal.timeout(remaining);
      try {
        return await transport.stream(params, handlers, signal ? AbortSignal.any([signal, timer]) : timer);
      } catch (err) {
        if (timer.aborted && !signal?.aborted) throw new ClaudeTimeoutError(seconds);
        throw err;
      }
    },
  };
}

type SafeCallbacks = ReturnType<typeof safeCallbacks>;

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("處理已取消");
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortReason(signal);
}

function isCancellation(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || err instanceof Anthropic.APIUserAbortError;
}

let sharedTransport: { key: string | null; transport: ClaudeTransport } | null = null;
function defaultTransport(): ClaudeTransport {
  // created lazily: the SDK reads ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the environment;
  // without them the key saved through 「設定」 is passed in (a new client when it changes)
  const stored = storedApiKey();
  if (!sharedTransport || sharedTransport.key !== stored) {
    sharedTransport = { key: stored, transport: sdkTransport(new Anthropic({ ...clientOptions(), ...(stored ? { apiKey: stored } : {}) })) };
  }
  return sharedTransport.transport;
}

function resolveDeps(deps: DesignerDeps) {
  const budget = deps.timeoutMs != null && deps.timeoutMs > 0 ? deps.timeoutMs : null;
  // the deadline starts with the designer call, so continuations share one budget
  const deadline = budget != null ? Date.now() + budget : null;
  const configured = deps.configured ?? isClaudeConfigured();
  return {
    configured,
    /** a key is set but this call was asked not to use it (免費研究 chosen for this run) */
    optedOut: !configured && deps.configured === false && isClaudeConfigured(),
    model: deps.model ?? modelName(),
    sceneModel: deps.model ?? sceneModelName(),
    /** what is left of this call's budget (ms; Infinity without one) — round 25: the critique turn needs room */
    remainingMs: () => (deadline == null ? Number.POSITIVE_INFINITY : deadline - Date.now()),
    /** a fresh transport per step: the deadline, then retries (a backup model sticks for that step only) */
    transport: (onLog?: (message: string) => void) => {
      const t = deps.transport ?? defaultTransport();
      const timed = deadline != null && budget != null ? withDeadline(t, deadline, Math.max(1, Math.round(budget / 1000))) : t;
      const retry = deps.retry ?? (deps.transport ? false : { backupModel: backupModelName() });
      return retry ? withRetries(timed, { ...retry, onLog }) : timed;
    },
    now: deps.now,
    free: { fetch: deps.fetch, now: deps.now, lookup: deps.lookup } satisfies FreeResearchOptions,
  };
}

/**
 * Research the band and song as a dedicated stage-visual designer would: Claude with web search when
 * configured, else 免費研究. Never throws for Claude failures: falls back to 免費研究.
 */
export async function researchSong(input: DesignerInput, cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<Research> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  let streamed = false;
  const tracked: SafeCallbacks = {
    ...cbs,
    onDelta: (t) => {
      streamed = true;
      cbs.onDelta(t);
    },
  };

  if (!d.configured) {
    cbs.onLog(
      `${d.optedOut ? "這次不呼叫 Claude API" : "沒有 Anthropic API 金鑰"}，改用免費研究：查詢 MusicBrainz 與維基百科的公開資料，再分析歌詞意象與音訊，不使用 API。`,
    );
    return freeResearch(input, tracked, d.free);
  }
  try {
    cbs.onLog(`Claude（${d.model}）開始研究「${input.meta?.artist || "樂團"}」與〈${input.meta?.title || "這首歌"}〉…`);
    return await claudeResearch(input, tracked, { transport: d.transport(cbs.onLog), model: d.model, now: d.now });
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    const why = describeError(err);
    cbs.onLog(`Claude 研究失敗：${why}。改用免費研究。`);
    return freeResearch(input, tracked, { ...d.free, reason: `Claude 研究失敗（${why}）`, afterPartial: streamed });
  }
}

/** Markdown progress summary of a plan (what the Claude path streams while designing). */
function planSummary(plan: DesignPlan): string {
  const rows = plan.sections.map((s) => `- ${formatTimeShort(s.start)} ${s.label}：${SCENES[s.scene].label}／${LYRIC_STYLES[s.lyricStyle].label}`);
  return `### 主視覺「${plan.keyVisual.title}」\n\n**段落設計**\n\n${rows.join("\n")}\n`;
}

/**
 * The offline path. With a previous plan and an instruction, the heuristics are applied
 * on top of the previous plan (a Claude-made plan is kept, not replaced). With a previous
 * plan after a Claude failure, the previous plan is kept.
 */
function offlinePath(req: DesignRequest, cb: SafeCallbacks, claudeFailed: boolean): OfflineResult {
  const made = offlinePlan(req, cb, claudeFailed);
  if (!req.arc) return made;
  const plan = applyArc(made.plan, req.arc, req);
  cb.onLog(`依整場弧線調整：第 ${req.arc.position + 1} 首，目標能量 ${req.arc.energy.toFixed(2)}`);
  return { ...made, plan };
}

/**
 * What became of the plan, for its poster (round 43): "new" designs get one of their own, an "edit" keeps the
 * one it had, and a plan that was only kept is not touched (an older one stays without).
 */
type OfflineResult = { plan: DesignPlan; made: "new" | "edit" | "kept" };

function offlinePlan(req: DesignRequest, cb: SafeCallbacks, claudeFailed: boolean): OfflineResult {
  const instruction = req.instruction?.trim();
  const previous = req.previous ? normalizePlan(req.previous, req, { typeSystem: "keep" }) : null;

  // round 20 (m9): 「換一個新方向」 is a new world: designed as if the current look were the library's
  // latest song (the variety rules move off its form, hue, voice and fonts) and under a new title
  if (previous && !claudeFailed && asksNewDirection(instruction)) {
    const fresh = offlineDesign({ ...req, recentLooks: [lookOfPlan(previous), lookOfPlan(previous), ...(req.recentLooks ?? [])], takenTitles: [...(req.takenTitles ?? []), previous.keyVisual.title] });
    cb.onLog(`換一個新方向：主視覺「${fresh.keyVisual.title}」（原本是「${previous.keyVisual.title}」）。`);
    cb.onDelta(planSummary(fresh));
    return { plan: fresh, made: "new" };
  }

  if (previous && (instruction || (claudeFailed && !req.arc))) {
    if (instruction) {
      const poster = normalizePoster(previous.poster);
      const turn = posterTurn(req, "edit");
      const { plan, changes } = applyInstruction(previous, wordsForDesign(instruction, req, poster), req);
      const asked = turn === "new" ? ["換成音樂祭看板"] : turn === "edit" && poster ? posterDifference(poster, askedPoster(poster, wordsOf(req), posterInput(req, previous))) : [];
      const refused = !!poster?.on && refusesPoster(wordsOf(req));
      if (changes.length || asked.length) {
        cb.onLog(`離線設計師依指示調整目前的方案：${[...changes, ...asked].join("；")}`);
        const same = !!poster?.on && !asked.length && sheetsOf(req, plan) === sheetsOf(req, previous);
        if (refused || same) cb.onLog(refused ? switchNote(same) : CINEMA_ONLY);
        cb.onDelta(planSummary(plan));
        return { plan, made: "edit" };
      }
      const already = poster?.on && readWords(poster, wordsOf(req), posterInput(req, previous)).understood;
      cb.onLog(refused ? switchNote(true) : already ? ALREADY_SO : "離線設計師看不懂這個指示，保留目前的設計。在首頁的「設定」加入 Anthropic API 金鑰後，就能用一句話重新設計。");
    } else {
      cb.onLog("保留目前的設計方案（已重新對齊歌曲長度與歌詞）。");
    }
    cb.onDelta(planSummary(previous));
    return { plan: previous, made: "kept" };
  }

  let plan = offlineDesign(req);
  if (instruction) {
    const poster = normalizePoster(plan.poster);
    const applied = applyInstruction(plan, wordsForDesign(instruction, req, poster), req);
    const asked = poster ? posterDifference(poster, askedPoster(poster, wordsOf(req), posterInput(req, plan))) : [];
    if (applied.changes.length || asked.length) {
      plan = applied.plan;
      cb.onLog(`已套用指示：${[...applied.changes, ...asked].join("；")}`);
    } else {
      cb.onLog("離線設計師看不懂這個指示，已產生預設方案。");
    }
  }
  const chorus = plan.sections.filter((s) => s.kind === "chorus").length;
  cb.onLog(`離線設計完成：主視覺「${plan.keyVisual.title}」，${plan.sections.length} 個段落${chorus ? `（${chorus} 段副歌）` : ""}、${plan.cues.length} 個操作提示`);
  cb.onDelta(planSummary(plan));
  return { plan, made: "new" };
}

/** Produce a validated, normalized DesignPlan. Never throws for Claude failures: falls back to offline. */
export async function designSong(
  input: DesignRequest,
  cb: DesignerCallbacks = {},
  deps: DesignerDeps = {},
): Promise<DesignPlan> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  const req: DesignRequest = input;
  const previous = req.previous;
  if (req.keepWorld && previous) {
    // round 20 (m9): the world stays; the operator asks for another one in words
    // (the fresh design's own poster is thrown away with its world: it is not announced)
    const plan = await designFresh({ ...req, keepWorld: false }, cb, d, cbs, { quiet: true });
    cbs.onLog("保留目前的世界觀（主視覺、配色、字體與專屬畫面），只依新的研究更新段落、歌詞呈現與提示。想換一個方向，請在指示寫「換一個新方向」。");
    // the poster is part of that world: kept as it is (a design from before there were any keeps its own look)
    return posterFor(req, ensureSceneProgram(req, normalizePlan(keepWorld(plan, previous), req, { typeSystem: "keep" })), cbs, "new");
  }
  return designFresh(req, cb, d, cbs);
}

/** The poster as the words ask for it, offline; one that is not shown only by words that name it. */
const askedPoster = (poster: Poster, words: string, song: PosterInput): Poster => (poster.on || namesPoster(words) ? posterByWords(poster, words, song) : poster);

/**
 * What an instruction says about the design under it. While a poster is on the wall, or asked for, the names on its
 * panel are no words about the design (「網點海報」 is not its 海報 typeface); without one they are read as ever.
 */
const wordsForDesign = (instruction: string, req: DesignRequest, poster: Poster | null): string => (poster?.on || namesPoster(wordsOf(req)) ? withoutNames(instruction) : instruction);

/** All that a poster takes from an edited design: the sections that show their words, and those that show nothing at all. */
function sheetsOf(req: DesignRequest, plan: DesignPlan): string {
  const lines = req.lyrics?.lines ?? [];
  const duration = resolveDuration(req);
  const said = (l: (typeof lines)[number]) => !!l?.text?.trim();
  // (a line without a time may be anywhere)
  const untimed = lines.some((l) => said(l) && l.start == null);
  const sung = (i: number) => untimed || linesOfSection(plan, lines, i, duration).some(said);
  return plan.sections.map((s, i) => `${s.scene === "blackout"}/${s.lyricStyle === "hidden" || !sung(i)}`).join();
}

/** What the operator wrote. */
const wordsOf = (req: DesignRequest): string => (req.words ?? req.instruction ?? "").trim();

/** How the design under the poster was made: by Claude, by the offline designer, or by the offline designer on top of the previous one. */
type MadeBy = "claude" | "new" | "edit";

/**
 * What a run does with the song's poster (round 43): a design from before there were any stays without one ("none"),
 * and one that is there stays as the operator has it ("keep"), until words change it ("edit"). A poster of its own
 * ("new") is for a first design, for another direction, for a song whose operator asks for one by name, and for
 * Claude designing anew without having been told to keep the look.
 */
function posterTurn(req: DesignRequest, by: MadeBy): "none" | "keep" | "edit" | "new" {
  const words = wordsOf(req);
  if (!req.previous || (by !== "edit" && asksNewDirection(words))) return "new";
  const before = normalizePoster(req.previous.poster);
  if (!before) return !req.keepLook && namesPoster(words) ? "new" : "none";
  if (req.keepWorld || req.keepLook || leavesPoster(words) || refusesPoster(words)) return "keep";
  // one that is switched off is not on the wall: only words that name it are about it
  if (words) return before.on || namesPoster(words) ? "edit" : "keep";
  return by === "claude" && !req.arc ? "new" : "keep";
}

/** The finished design with its 音樂祭看板 (poster-choice.ts), said in the log. Last of all: what is printed depends on the program. */
function posterFor(req: DesignRequest, plan: DesignPlan, cbs: SafeCallbacks, by: MadeBy, opts: { proposed?: unknown; quiet?: boolean } = {}): DesignPlan {
  const turn = posterTurn(req, by);
  if (turn === "none") return { ...plan, poster: undefined };
  const words = wordsOf(req);
  // (a poster may wait for a model of its own when the scene step comes next to build it)
  const awaiting = by === "claude" && !!req.sceneStep;
  let out: DesignPlan;
  if (turn === "new") {
    // a new direction is another poster too: as if the look it replaces were the library's latest song
    const away = req.previous && asksNewDirection(words) ? { looks: [lookOfPlan(req.previous), ...(req.recentLooks ?? [])] } : {};
    out = withPoster(req, plan, { proposed: opts.proposed, awaiting, asked: (p, song) => askedPoster(p, words, song), ...(req.arc ? { energy: req.arc.energy } : {}), ...away });
    // the song's first one, asked for by name, is for the wall whatever new designs start with; turned down it is not
    if (!normalizePoster(req.previous?.poster) && (namesPoster(words) || refusesPoster(words))) out = { ...out, poster: { ...out.poster!, on: namesPoster(words) } };
  } else if (turn === "keep") {
    out = withPoster(req, plan, { keep: true, asked: (p, song) => (req.arc && p.on ? posterForArc(p, req.arc.energy, song) : p) });
  } else if (by === "claude") {
    // 主角 is the operator's: Claude changes it when the words ask for a thing, and takes it away when they say so
    const before = normalizePoster(req.previous!.poster)!;
    const thing = thingAsked(words);
    const subject = asksForNothing(words) || refusesPrinted(words, before, req.previous!) ? "none" : thing ? (opts.proposed as { subject?: unknown } | null | undefined)?.subject : undefined;
    out = withPoster(req, plan, { keep: true, proposed: { ...(opts.proposed && typeof opts.proposed === "object" ? opts.proposed : {}), subject }, awaiting: awaiting && !!thing, asked: (p) => (thing?.id ? { ...p, subject: thing.id } : p) });
  } else {
    out = withPoster(req, plan, { keep: true, asked: (p, song) => askedPoster(p, words, song) });
  }
  const poster = normalizePoster(out.poster);
  if (by === "claude" && poster?.on && refusesPoster(words)) cbs.onLog(switchNote(!!req.previous && sheetsOf(req, plan) === sheetsOf(req, req.previous)));
  if (poster && !opts.quiet) {
    const inks = INK_SETS[poster.inks].label;
    const look = `「${POSTER_STYLE_INFO[poster.style].label}」配「${inks}」${poster.on ? "" : "（目前關閉，牆上是電影感的設計）"}`;
    const reason = (opts.proposed as { reason?: unknown } | null | undefined)?.reason;
    if (turn !== "keep") cbs.onLog(`音樂祭看板：${look}${typeof reason === "string" && reason.trim() ? `。${reason.trim().slice(0, 80)}` : ""}`);
    else if (!req.arc || !poster.on) cbs.onLog(`音樂祭看板沿用${look}`);
    else if (poster.inks !== normalizePoster(req.previous?.poster)?.inks) cbs.onLog(`依整場弧線，看板的墨色換成「${inks}」；風格、主角與排法不變。`);
    else cbs.onLog(suitsArc(poster, req.arc.energy) ? `看板的墨色「${inks}」已經合這首歌在弧線裡的能量，沒有換。` : `看板的墨色「${inks}」沒有換：適合這首歌的墨色裡，沒有更接近它在弧線裡的能量的。`);
  }
  return out;
}

/** The offline designer's plan, finished. */
function finishOffline(req: DesignRequest, cbs: SafeCallbacks, claudeFailed: boolean, opts: { quiet?: boolean } = {}): DesignPlan {
  const { plan, made } = offlinePath(req, cbs, claudeFailed);
  const done = ensureSceneProgram(req, plan);
  return made === "kept" ? done : posterFor(req, done, cbs, made, opts);
}

async function designFresh(req: DesignRequest, cb: DesignerCallbacks, d: ReturnType<typeof resolveDeps>, cbs: SafeCallbacks, opts: { quiet?: boolean } = {}): Promise<DesignPlan> {
  if (isNearlySilent(req.analysis)) {
    // round 19: nothing to hear, nothing for Claude to design to — one quiet picture, no invented sections
    cbs.onLog(`${SILENT_TITLE}：不分段、不設高潮，只設計一個安靜的單一畫面。`);
    return finishOffline(req, cbs, false, opts);
  }
  if (!d.configured) {
    cbs.onLog(
      `${d.optedOut ? "這次不呼叫 Claude API" : "沒有 Anthropic API 金鑰"}，使用離線設計師：依免費研究的發現（曲風的視覺語法、歌詞意象與情緒、音訊情緒）、段落結構與能量產生方案。`,
    );
    return finishOffline(req, cbs, false, opts);
  }
  try {
    cbs.onLog(`Claude（${d.model}）開始${req.instruction?.trim() ? "依指示重新" : ""}設計主視覺與段落…`);
    const { plan, repairs, poster, model } = await claudeDesign(req, cbs, { transport: d.transport(cbs.onLog), model: d.model, now: d.now });
    if (repairs.length) cbs.onLog(`已自動修正方案：${repairs.slice(0, 5).join("；")}${repairs.length > 5 ? "…" : ""}`);
    cbs.onLog(`設計完成（${model}）：主視覺「${plan.keyVisual.title}」，${plan.sections.length} 個段落、${plan.cues.length} 個操作提示`);
    return posterFor(req, ensureSceneProgram(req, plan), cbs, "claude", { proposed: poster, ...opts });
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    const why = describeError(err);
    cbs.onLog(`Claude 設計失敗：${why}。改用離線設計師。`);
    return finishOffline(req, cbs, true, opts);
  }
}

// ---------------------------------------------------------------------------
// band-level jobs: the visual bible and the show arc
// ---------------------------------------------------------------------------

/** 從作品產生視覺聖經. Claude when configured, the offline heuristic otherwise (or on failure). */
export async function generateBible(input: BibleInput, cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<BandBible> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  const now = d.now?.() ?? new Date();
  const fallback = () => offlineBible(input, now);
  if (!d.configured) {
    cbs.onLog("未設定 Claude，使用離線設計師整理作品的共同配色、字體與場景。");
    return fallback();
  }
  try {
    cbs.onLog(`Claude（${d.model}）開始整理「${input.bandName}」的視覺聖經…`);
    const { raw, model } = await claudeStructured({ system: BIBLE_SYSTEM, prompt: buildBiblePrompt(input), schema: BibleDraftSchema, label: "視覺聖經" }, cbs, {
      transport: d.transport(cbs.onLog),
      model: d.model,
      now: d.now,
    });
    const draft = coerceBible(raw);
    const base = fallback();
    const bible: BandBible = {
      ...draft,
      // anything Claude left empty keeps the heuristic's reading of the songs
      palette: draft.palette.length >= 3 ? draft.palette : base.palette,
      fonts: sanitizeFonts((raw as { fonts?: unknown })?.fonts, base.fonts),
      summary: draft.summary || base.summary,
      source: { engine: "claude", model, updatedAt: now.toISOString() },
    };
    cbs.onLog("視覺聖經完成");
    return bible;
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    cbs.onLog(`Claude 無法產生視覺聖經：${describeError(err)}。改用離線設計師。`);
    return fallback();
  }
}

/** 整場弧線: per-song energy, palette emphasis and notes for the ordered setlist. */
export async function planShowArc(input: ArcInput, cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<ShowArc> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  const now = d.now?.() ?? new Date();
  const fallback = offlineArc(input, now);
  if (!d.configured || input.songs.length === 0) {
    if (!d.configured) cbs.onLog("未設定 Claude，使用離線設計師依能量與順序排出整場弧線。");
    return fallback;
  }
  try {
    cbs.onLog(`Claude（${d.model}）開始規劃「${input.showName}」的整場弧線…`);
    const { raw, model } = await claudeStructured(
      { system: ARC_SYSTEM, prompt: buildArcPrompt(input, bibleBlock(input.bible, input.bandName)), schema: ArcDraftSchema, label: "整場弧線" },
      cbs,
      { transport: d.transport(cbs.onLog), model: d.model, now: d.now },
    );
    return normalizeArc(raw, input, fallback, model, now);
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    cbs.onLog(`Claude 無法規劃整場弧線：${describeError(err)}。改用離線設計師。`);
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// 提出設計方向 (phase 4)
// ---------------------------------------------------------------------------

/**
 * 2–3 distinct design directions for the song, each expanded to a full plan. One Claude
 * structured-output call (mood board images as vision input) when configured, the offline
 * directions otherwise or on any failure / timeout. Never throws for Claude problems.
 */
export async function proposeDirections(req: DesignRequest, cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<DirectionSet> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  const now = (d.now?.() ?? new Date()).toISOString();
  const offline = offlineDirectionSpecs(req);
  const offlineSet = (): DirectionSet => {
    const directions = buildDirections(offline, req, { engine: "offline", now });
    cbs.onDelta(directionsSummary(directions));
    return { engine: "offline", createdAt: now, directions };
  };
  if (!d.configured) {
    cbs.onLog(`${d.optedOut ? "這次不呼叫 Claude API" : "未設定 Claude"}，使用離線設計師提出三個方向：冷暖、飽和與黑白三個軸線各一個，並依這首歌的曲風、意象與情緒調整。`);
    return offlineSet();
  }
  try {
    const mood = visionContent(req.moodboard, req.moodboardImages);
    const found = collectedVisionContent(req.collected, req.collectedImages);
    const images = [...mood, ...found];
    const seen = [mood.length ? `${mood.length / 2} 張參考圖` : "", found.length ? `${found.length / 2} 張研究找到的素材` : ""].filter(Boolean).join("與");
    cbs.onLog(`Claude（${d.model}）開始提出設計方向${seen ? `，參考 ${seen}` : ""}…`);
    const { raw, model } = await claudeStructured(
      { system: DIRECTIONS_SYSTEM, prompt: buildDirectionsPrompt(req), schema: DirectionDraftSchema, label: "設計方向", before: images, effort: "medium", maxTokens: 16_000 },
      cbs,
      { transport: d.transport(cbs.onLog), model: d.model, now: d.now },
    );
    const specs = normalizeDirectionDrafts(raw, req, offline);
    const directions = buildDirections(specs, req, { engine: "claude", model, now });
    cbs.onDelta(directionsSummary(directions));
    cbs.onLog(`提出 ${directions.length} 個方向（${model}）：${directions.map((x) => `${x.letter}「${x.name}」`).join("、")}`);
    return { engine: "claude", model, createdAt: now, directions };
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    cbs.onLog(`Claude 無法提出設計方向：${describeError(err)}。改用離線設計師。`);
    return offlineSet();
  }
}

// ---------------------------------------------------------------------------
// 專屬畫面 (phase 7)
// ---------------------------------------------------------------------------

/** Round 25: the critique turn is only sent with at least this much of the step's budget left (ms). */
export const CRITIQUE_MIN_REMAINING_MS = 75_000;

type SceneRun = (errors?: string[], critique?: { block: string; program: SceneProgram }) => Promise<{ raw: unknown; model: string }>;

/**
 * Round 25: render Claude's program on the CPU in the song's arc states (critiqueProgram), and when a
 * composition target is missed send ONE follow-up turn with the numbers and the failed checks; the
 * corrected program is validated and kept only when it scores better. Any failure of that turn keeps
 * the first program; only cancellation propagates. The result carries `check` (shown in the console).
 */
export async function critiqueAndFix(
  first: SceneProgram,
  plan: DesignPlan,
  meta: { model: string; instruction?: string; now: Date },
  run: SceneRun,
  remainingMs: number,
  cbs: SafeCallbacks,
  signal?: AbortSignal,
): Promise<{ program: SceneProgram; model?: string }> {
  const measure = (p: SceneProgram) => {
    // round 42: a 雕塑畫面 is drawn by the stage; its GLSL is only the spare picture
    if (p.monument) return null;
    try {
      return critiqueProgram(p, plan);
    } catch {
      return null;
    }
  };
  const c1 = measure(first);
  if (!c1) return { program: first };
  let best = { program: first, critique: c1, model: undefined as string | undefined };
  let fixTurn = false;
  let fixFailed = false;
  if (c1.failed.length && remainingMs >= CRITIQUE_MIN_REMAINING_MS) {
    fixTurn = true;
    cbs.onLog(`畫面自我檢查：通過 ${c1.check.passed}／${c1.check.total} 項（${c1.failed.slice(0, 2).map((f) => f.split("——")[0]).join("；")}），請 Claude 依渲染結果修正一次…`);
    try {
      const { raw, model } = await run(undefined, { block: critiqueBlock(c1), program: first });
      const fixed = programFromDraft(raw, plan, { ...meta, model });
      const c2 = fixed.program ? measure(fixed.program) : null;
      if (!fixed.program) {
        fixFailed = true;
        cbs.onLog(`修正版沒有通過檢查（${fixed.errors.slice(0, 2).join("；")}），保留第一版。`);
      } else if (c2 && c2.score > c1.score) {
        best = { program: fixed.program, critique: c2, model };
        cbs.onLog(`修正版較好：通過 ${c2.check.passed}／${c2.check.total} 項，採用修正版。`);
      } else cbs.onLog(`修正版沒有比較好（通過 ${c2?.check.passed ?? "?"}／${c2?.check.total ?? c1.check.total} 項），保留第一版。`);
    } catch (err) {
      if (isCancellation(err, signal)) throw signal?.aborted ? abortReason(signal) : err;
      fixFailed = true;
      cbs.onLog(`畫面修正失敗：${describeError(err)}，保留第一版。`);
    }
  } else if (c1.failed.length) cbs.onLog(`畫面自我檢查：通過 ${c1.check.passed}／${c1.check.total} 項；這個步驟剩下的時間不夠再修正一次。`);
  else cbs.onLog(`畫面自我檢查：通過 ${c1.check.passed}／${c1.check.total} 項。`);
  const check: SceneProgramCheck = {
    ...best.critique.check,
    fixTurn,
    kept: best.program === first ? "first" : "fixed",
    ...(fixTurn ? { firstPassed: c1.check.passed } : {}),
    ...(fixFailed ? { fixFailed: true } : {}),
    summary: "",
  };
  check.summary = checkLine(check) ?? "";
  return { program: { ...best.program, check }, model: best.model };
}

export interface SceneProgramResult {
  program: SceneProgram;
  engine: "claude" | "offline";
  model?: string;
  /** round 43: the song's 音樂祭看板 after this step (absent = the song shows its design) */
  poster?: Poster;
  /** nothing was made, and why (繁中): the poster is complete without a picture */
  skipped?: string;
}

/**
 * A job of the scene step on its model. An account that may not use that model gets the same job on
 * the design model (which wrote every picture before round 41) instead of no Claude picture at all.
 */
async function onSceneModel<T>(d: ReturnType<typeof resolveDeps>, onLog: (message: string) => void, job: (model: string) => Promise<T>): Promise<T> {
  try {
    return await job(d.sceneModel);
  } catch (err) {
    if (d.sceneModel === d.model || !modelRefused(err)) throw err;
    onLog(`不能使用 ${d.sceneModel}：${describeError(err)}。改用 ${d.model}`);
    d.sceneModel = d.model;
    return job(d.model);
  }
}

/**
 * The song's own scene program for `plan`: Claude (one structured-output call under the same budget
 * rules as the designer; a program the validator refuses gets one repair turn) when configured,
 * else — or on any failure — the offline composer (`salt` draws another composition). Never throws
 * for Claude problems; only cancellation propagates.
 */
export async function designSceneProgram(req: DesignRequest, plan: DesignPlan, cb: DesignerCallbacks = {}, deps: DesignerDeps = {}, opts: { salt?: number; redraw?: boolean } = {}): Promise<SceneProgramResult> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  const poster = activePoster(plan);
  if (poster) return designPosterScene(req, plan, poster, cbs, d, opts);
  const previous = plan.sceneProgram ?? null;
  const offline = (why: string): SceneProgramResult => {
    const program = offlineSceneProgram(req, plan, redrawSalt(req, plan, opts.salt ?? 0));
    cbs.onLog(`${why}離線作曲器產生專屬畫面「${program.title}」：${program.concept.slice(0, 60)}…`);
    cbs.onDelta(`### 專屬畫面「${program.title}」\n\n${program.concept}\n`);
    return { program: previous?.enabled === false ? { ...program, enabled: false } : program, engine: "offline" };
  };
  if (!d.configured) return offline(`${d.optedOut ? "這次不呼叫 Claude API" : "未設定 Claude"}，`);
  const now = d.now?.() ?? new Date();
  const instruction = req.instruction?.trim() || undefined;
  try {
    cbs.onLog(`Claude（${d.sceneModel}）開始寫這首歌的專屬畫面${instruction ? "（依指示）" : ""}…`);
    const editing = previous && (previous.engine === "claude" || previous.engine === "manual") && instruction ? previous : null;
    // phase 8: the band's real material (cover, MV stills, key visual) as vision input
    const images = [...visionContent(req.moodboard, req.moodboardImages), ...collectedVisionContent(req.collected, req.collectedImages)];
    const run = async (errors?: string[], critique?: { block: string; program: SceneProgram }) =>
      onSceneModel(d, cbs.onLog, (sceneModel) =>
        claudeStructured(
          {
            system: SCENE_SYSTEM,
            prompt: buildScenePrompt(req, plan, { errors, previous: critique?.program ?? editing, critique: critique?.block }),
            schema: SceneProgramDraftSchema,
            label: critique ? "專屬畫面修正" : "專屬畫面",
            effort: sceneEffort(sceneModel),
            maxTokens: SCENE_MAX_TOKENS,
            ...(images.length ? { before: images } : {}),
          },
          cbs,
          { transport: d.transport(), model: sceneModel, now: d.now },
        ),
      );
    let { raw, model } = await run();
    let made = programFromDraft(raw, plan, { model, instruction, now });
    if (!made.program) {
      cbs.onLog(`Claude 的程式沒有通過檢查（${made.errors.slice(0, 3).join("；")}），請它修正一次…`);
      ({ raw, model } = await run(made.errors));
      made = programFromDraft(raw, plan, { model, instruction, now });
    }
    if (!made.program) return offline(`Claude 的程式仍然沒有通過檢查（${made.errors.slice(0, 2).join("；")}），改用`);
    // round 25: render → metrics → at most one critique turn; the better-scoring version is kept
    const checked = await critiqueAndFix(made.program, plan, { model, instruction, now }, run, d.remainingMs(), cbs, cb.signal);
    model = checked.model ?? model;
    const program = previous?.enabled === false ? { ...checked.program, enabled: false } : checked.program;
    cbs.onDelta(`### 專屬畫面「${program.title}」\n\n${program.concept}\n`);
    cbs.onLog(`專屬畫面完成（${model}）：「${program.title}」，${program.sections.length} 個段落的狀態`);
    return { program, engine: "claude", model };
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    return offline(`Claude 無法寫專屬畫面：${describeError(err)}。改用`);
  }
}

/**
 * The scene step of a poster song (round 43): Claude builds the song's own 3D model for the halftone print
 * and may correct the poster's style, inks and character; the picture underneath becomes that model on one of
 * the stage's backdrops. 主角 is the operator's: an instruction gets a new one only when it asks for a thing, and
 * 「不要立體主角」 is not worth a call. Not asked either when the style prints no picture. `redraw` is this step on its
 * own: without a new model the sheets are at least arranged anew.
 */
async function designPosterScene(req: DesignRequest, plan: DesignPlan, poster: Poster, cbs: SafeCallbacks, d: ReturnType<typeof resolveDeps>, opts: { salt?: number; redraw?: boolean }): Promise<SceneProgramResult> {
  const current = plan.sceneProgram ?? null;
  const instruction = req.instruction?.trim() || undefined;
  // (「看板不要動」: whatever thing the words name, it is not for the print)
  const alone = leavesPoster(instruction ?? "");
  const thing = alone ? null : thingAsked(instruction);
  const redrawn = () => ({ ...offlineSceneProgram(req, plan, redrawSalt(req, plan, opts.salt ?? 0)), enabled: current?.enabled !== false });
  /** What is left without Claude: the composer's program (a written one is never thrown away for it) and the library's models. */
  const without = (why: string, redrawProgram: boolean): SceneProgramResult => {
    const program = !current ? offlineSceneProgram(req, plan, 0) : redrawProgram && current.engine === "offline" ? redrawn() : current;
    const next = withPoster({ ...req, previous: plan }, { ...plan, sceneProgram: program }, { keep: true }).poster as Poster;
    if (opts.redraw) next.vary = (next.vary + 1) % 1000;
    // the thing that was asked for, drawn by the composer: print that one
    if (program !== current && storedSculpture(program.sculpture) && thing) next.subject = "own";
    const kept = program === current && program.engine !== "offline" ? `沿用目前的主角「${storedSculpture(program.sculpture)?.name ?? program.title}」，` : "";
    cbs.onLog(`${why}${kept}${opts.redraw ? "看板換了一個排法。" : "看板用目前的樣子。"}`);
    return { program, engine: program === current && program.engine === "claude" ? "claude" : "offline", poster: next };
  };
  const noModel = !alone && asksForNothing(instruction);
  if (noModel || pieceWish(instruction).kind === "none") {
    // the picture it stood in, or took the place of, is drawn again: free, with or without Claude
    const has = noModel ? current?.sculpture : current?.monument;
    const before = has ? normalizeSceneProgram(current!.replaced, { sections: plan.sections }) : null;
    const usable = before && !(noModel ? before.sculpture : before.monument) ? { ...before, enabled: current!.enabled } : null;
    const program = has ? (usable ?? redrawn()) : (current ?? offlineSceneProgram(req, plan, 0));
    const next: Poster = noModel ? { ...poster, subject: "none" } : poster;
    if (program === current && next.subject === poster.subject) return { ...without("", false), skipped: `這首歌沒有${noModel ? "立體主角" : "雕塑畫面"}` };
    cbs.onLog(`${noModel ? "看板不印主角" : "看板不變"}；電影感的畫面${has ? `改用畫的「${program.title}」` : "不變"}（不呼叫 Claude）。`);
    return { program, engine: "offline", poster: next };
  }
  if (!d.configured) return without(`${d.optedOut ? "這次不呼叫 Claude API" : "未設定 Claude"}，`, !!opts.redraw);
  // a note about something else (「副歌再亮一點」) is no reason to pay for a model, nor is a style that would not print it;
  // a new poster that Claude has just designed around a model of its own waits for it, whatever the words were about
  const waits = poster.subject === "own" && !storedSculpture(current?.sculpture);
  const note = !!instruction && !asksNewDirection(instruction) && !waits;
  if ((note || !printsPicture(poster)) && !thing) {
    const why = printsPicture(poster) ? "這個指示沒有要換主角，看板印的東西不變" : `「${POSTER_STYLE_INFO[poster.style].label}」只有字和形狀，不需要另外做畫面`;
    return { ...without(`${why}；`, false), ...(opts.redraw || !current ? {} : { skipped: why }) };
  }
  const now = d.now?.() ?? new Date();
  try {
    cbs.onLog(`Claude（${d.sceneModel}）開始替這首歌的看板做 3D 主角${instruction ? "（依指示）" : ""}…`);
    const images = [...visionContent(req.moodboard, req.moodboardImages), ...collectedVisionContent(req.collected, req.collectedImages)];
    const run = (errors?: string[]) =>
      onSceneModel(d, cbs.onLog, (sceneModel) =>
        claudeStructured(
          {
            system: POSTER_SCENE_SYSTEM,
            prompt: buildPosterScenePrompt(req, plan, poster, { errors }),
            schema: PosterSceneDraftSchema,
            label: "看板主角",
            effort: sceneEffort(sceneModel),
            maxTokens: SCENE_MAX_TOKENS,
            ...(images.length ? { before: images } : {}),
          },
          cbs,
          { transport: d.transport(), model: sceneModel, now: d.now },
        ),
      );
    const read = (raw: unknown) => {
      const draft = (raw && typeof raw === "object" ? raw : {}) as { sculpture?: unknown; concept?: unknown; poster?: unknown };
      const made = sculptureFromDraft(draft.sculpture);
      const errors = made.errors.length ? made.errors : made.sculpture ? [] : ["sculpture：要有一個模型（JSON），或 \"library:<id>\"；雕塑畫面（piece）不能印成看板"];
      return { draft, sculpture: made.sculpture, errors };
    };
    let { raw, model } = await run();
    let got = read(raw);
    if (!got.sculpture) {
      cbs.onLog(`Claude 的模型沒有通過檢查（${got.errors.slice(0, 3).join("；")}），請它修正一次…`);
      ({ raw, model } = await run(got.errors));
      got = read(raw);
    }
    if (!got.sculpture) return without(`Claude 的模型仍然沒有通過檢查（${got.errors.slice(0, 2).join("；")}），`, false);
    const library = got.sculpture.library;
    const program = library ? (current ?? offlineSceneProgram(req, plan, 0)) : ownModelProgram(req, plan, got.sculpture, { model, concept: typeof got.draft.concept === "string" ? got.draft.concept : undefined, now });
    if (!program) return without("Claude 的模型畫不出來，", false);
    const next: Poster = { ...posterFromDraft(got.draft.poster, poster, { sceneProgram: program }, req.meta?.title, { grave: isGrave(posterInput(req, plan)) }), subject: library ?? "own" };
    const name = storedSculpture(got.sculpture)?.name ?? "";
    cbs.onDelta(`### 看板主角「${name}」\n\n${typeof got.draft.concept === "string" ? got.draft.concept.trim() : ""}\n`);
    cbs.onLog(`看板主角完成（${model}）：「${name}」，印在「${POSTER_STYLE_INFO[next.style].label}」配「${INK_SETS[next.inks].label}」上`);
    return { program, engine: "claude", model, poster: next };
  } catch (err) {
    if (isCancellation(err, cbs.signal)) throw cbs.signal?.aborted ? abortReason(cbs.signal) : err;
    return without(`Claude 無法做看板主角：${describeError(err)}。`, false);
  }
}

// ---------------------------------------------------------------------------
// 看成品 (round 31)
// ---------------------------------------------------------------------------

/** A review's sentence for the operator: one line, bounded. */
function reviewNotes(text: unknown, fallback: string): string {
  const t = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  return (t || fallback).slice(0, 200);
}

/**
 * 看成品: Claude looks at real frames of the plan's scene program (rendered by the browser, the words on
 * screen) and keeps it or writes ONE corrected version. The correction replaces the program only when
 * it passes the validator and the probe, loses no guard check (nothing white, healthy, the words dark
 * and calm) and passes no fewer of the measured checks. The returned program carries `review` — also
 * when the turn failed (verdict "failed", so an automatic review is not repeated). Never throws for
 * Claude problems; only cancellation propagates.
 */
export async function reviewSceneProgram(
  req: DesignRequest,
  plan: DesignPlan,
  frames: readonly SceneReviewFrame[],
  cb: DesignerCallbacks = {},
  deps: DesignerDeps = {},
  opts: { backgrounds?: boolean } = {},
): Promise<SceneProgram> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const current = plan.sceneProgram;
  if (!current) throw new Error("這個方案沒有專屬畫面");
  const d = resolveDeps(deps);
  const now = d.now?.() ?? new Date();
  const stamp = (verdict: SceneProgramReview["verdict"], notes: string, model?: string): SceneProgramReview => ({
    verdict,
    notes,
    frames: frames.length,
    ...(model ? { model } : {}),
    at: now.toISOString(),
  });
  if (!d.configured) return { ...current, review: stamp("failed", "沒有連接 Claude，無法看成品。") };
  const measure = (p: SceneProgram) => {
    // round 42: a 雕塑畫面 is drawn by the stage; its GLSL is only the spare picture
    if (p.monument) return null;
    try {
      return critiqueProgram(p, plan);
    } catch {
      return null;
    }
  };
  const before = measure(current);
  try {
    cbs.onLog(`Claude（${d.sceneModel}）正在看 ${frames.length} 張成品畫面…`);
    const { raw, model } = await onSceneModel(d, cbs.onLog, (sceneModel) =>
      claudeStructured(
        {
          system: SCENE_SYSTEM,
          prompt: buildScenePrompt({ ...req, instruction: undefined }, plan, { previous: current, review: reviewBlock(frames, plan, before, opts) }),
          schema: SceneReviewDraftSchema,
          label: "看成品",
          effort: sceneEffort(sceneModel),
          maxTokens: SCENE_MAX_TOKENS,
          before: reviewContent(frames, plan),
        },
        cbs,
        { transport: d.transport(cbs.onLog), model: sceneModel, now: d.now },
      ),
    );
    const draft: Partial<SceneReviewDraft> = raw && typeof raw === "object" ? (raw as Partial<SceneReviewDraft>) : {};
    if (draft.verdict !== "revise" || !draft.program) {
      const notes = reviewNotes(draft.notes || draft.seen, "看過成品，畫面成立，不需要修改。");
      cbs.onLog(`看成品：保留目前的畫面。${notes}`);
      return { ...current, review: stamp("keep", notes, model) };
    }
    const notes = reviewNotes(draft.notes, "依成品修正了畫面。");
    const fixed = programFromDraft(draft.program, plan, { model, instruction: current.instruction, now });
    if (!fixed.program) {
      cbs.onLog(`看成品：修正版沒有通過程式檢查（${fixed.errors.slice(0, 2).join("；")}），保留原本的畫面。`);
      return { ...current, review: stamp("rejected", `設計師想修改（${notes}），但修正版沒有通過程式檢查，保留原本的畫面。`, model) };
    }
    const after = measure(fixed.program);
    const worse = reviewRegression(before, after);
    if (worse) {
      cbs.onLog(`看成品：修正版${worse}，保留原本的畫面。`);
      return { ...current, review: stamp("rejected", `設計師想修改（${notes}），但修正版${worse}，保留原本的畫面。`, model) };
    }
    let check: SceneProgramCheck | undefined;
    if (after) {
      check = { ...after.check, fixTurn: false, kept: "first", summary: "" };
      check.summary = checkLine(check) ?? "";
    }
    cbs.onLog(`看成品：採用修正版${after ? `（通過 ${after.check.passed}／${after.check.total} 項）` : ""}。${notes}`);
    return {
      ...fixed.program,
      enabled: current.enabled,
      ...(check ? { check } : {}),
      review: stamp("revised", notes, model),
    };
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    const why = describeError(err);
    cbs.onLog(`看成品沒有完成：${why}`);
    return { ...current, review: stamp("failed", `看成品沒有完成：${why}`.slice(0, 200)) };
  }
}

/**
 * 看成品 of a poster song (round 43): Claude looks at the printed sheets and keeps them, or changes the
 * poster's style, inks, subject and arrangement once. The program is never rewritten here; it only carries the
 * `review`, like any looked-at picture. Never throws for Claude problems; only cancellation propagates.
 */
export async function reviewPoster(req: DesignRequest, plan: DesignPlan, frames: readonly SceneReviewFrame[], cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<{ program: SceneProgram; poster: Poster }> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const program = plan.sceneProgram;
  const poster = activePoster(plan);
  if (!program || !poster) throw new Error("這個方案沒有看板");
  const d = resolveDeps(deps);
  const at = (d.now?.() ?? new Date()).toISOString();
  const done = (verdict: SceneProgramReview["verdict"], notes: string, model?: string, next = poster) => ({ program: { ...program, review: { verdict, notes, frames: frames.length, ...(model ? { model } : {}), at } }, poster: next });
  if (!d.configured) return done("failed", "沒有連接 Claude，無法看成品。");
  try {
    cbs.onLog(`Claude（${d.sceneModel}）正在看 ${frames.length} 張看板成品…`);
    const { raw, model } = await onSceneModel(d, cbs.onLog, (sceneModel) =>
      claudeStructured(
        { system: POSTER_REVIEW_SYSTEM, prompt: buildPosterReviewPrompt(req, plan, poster, frames), schema: PosterReviewDraftSchema, label: "看成品", effort: "medium", maxTokens: 8000, before: reviewContent(frames, plan) },
        cbs,
        { transport: d.transport(cbs.onLog), model: sceneModel, now: d.now },
      ),
    );
    const draft: Partial<PosterReviewDraft> = raw && typeof raw === "object" ? (raw as Partial<PosterReviewDraft>) : {};
    // (the character is not Claude's to change here; an unknown value keeps what is on the wall)
    const next = draft.verdict === "revise" && draft.poster ? posterFromDraft({ ...draft.poster, glyph: undefined }, poster, plan, req.meta?.title, { grave: isGrave(posterInput(req, plan)) }) : poster;
    const changed = (["style", "inks", "subject", "vary"] as const).some((k) => next[k] !== poster[k]);
    if (!changed) {
      const notes = reviewNotes(draft.notes || draft.seen, "看過成品，看板成立，不需要修改。");
      cbs.onLog(`看成品：保留目前的看板。${notes}`);
      return done("keep", notes, model);
    }
    const notes = reviewNotes(draft.notes, "依成品調整了看板。");
    cbs.onLog(`看成品：看板改為「${POSTER_STYLE_INFO[next.style].label}」配「${INK_SETS[next.inks].label}」。${notes}`);
    return done("revised", notes, model, next);
  } catch (err) {
    if (isCancellation(err, cb.signal)) throw cb.signal?.aborted ? abortReason(cb.signal) : err;
    const why = describeError(err);
    cbs.onLog(`看成品沒有完成：${why}`);
    return done("failed", `看成品沒有完成：${why}`.slice(0, 200));
  }
}

// ---------------------------------------------------------------------------
// 「請設計師挑一張」
// ---------------------------------------------------------------------------

/**
 * One Claude call that looks at a song's kept AI 背景圖 (`stills`, as stored) next to the design summary
 * and says which serves the stage best, with one verdict per still (background-pick.ts holds the prompt
 * and the strict reading of the answer). Unlike the designer's other jobs there is no offline stand-in:
 * every Claude problem — no credential, a refusal, a timeout, an answer about other pictures — throws,
 * and the caller reports it and stores nothing.
 */
export async function pickBackgroundStill(brief: PickBrief, stills: readonly PickStill[], cb: DesignerCallbacks = {}, deps: DesignerDeps = {}): Promise<PickAnswer & { model: string }> {
  const cbs = safeCallbacks(cb);
  throwIfAborted(cb.signal);
  const d = resolveDeps(deps);
  if (!d.configured) throw new Error("沒有連接 Claude");
  const ids = stills.map((s) => s.id);
  cbs.onLog(`Claude（${d.model}）正在看 ${stills.length} 張背景圖…`);
  const { raw, model } = await claudeStructured(
    { system: PICK_SYSTEM, prompt: buildPickPrompt(brief, ids), schema: pickAnswerSchema(ids), label: "挑背景圖", effort: "medium", maxTokens: 8000, before: pickContent(stills) },
    cbs,
    { transport: d.transport(cbs.onLog), model: d.model, now: d.now },
  );
  return { ...parsePickAnswer(raw, ids), model };
}
