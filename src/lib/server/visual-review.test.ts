// 看成品 (round 31): the designer's look at a song's real frames — the review turn (keep, a corrected
// program accepted or refused, a failed turn), who may ask and how often, the lease, and the route.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/projects/[id]/visual-review/route";
import { critiqueProgram, reviewRegression } from "@/lib/stage/program/critique";
import { keyMomentOf, normalizeSceneProgram } from "@/lib/stage/program/model";
import type { DesignPlan, Project, SceneProgram } from "@/lib/types";
import { planHash } from "@/lib/plan-hash";
import { REVIEW_MAX_FRAMES, reviewLine, type VisualReviewResponse, type VisualReviewStatus } from "@/lib/visual-review";
import { reviewSceneProgram, type SceneReviewFrame } from "./designer";
import { offlineDesign } from "./designer/offline";
import { programFromDraft } from "./designer/scene-program";
import { auditInput, auditSong } from "./designer/testing/audit-songs";
import { fakeTransport, message, text } from "./designer/testing/fake-claude";
import { createProject, getProject, updateProject } from "./storage";
import { parseReviewRequest, REVIEW_AUTO_WINDOW_MS, ReviewBusyError, reviewFrames, reviewStamp, runVisualReview, visualReviewConfig, visualReviewStatus, type ParsedReviewRequest } from "./visual-review";
import { reviewRunning, reviewSeen } from "./visual-review-state";

/** One disc on the right whose radius is uParams.x × 0.6, cleared under the words (round25.test.ts's fixture). */
const DISC = `vec3 scene(vec2 fc) {
  vec2 p = centered(fc) - vec2(0.35, 0.0);
  float d = sdCircle(p, uParams.x * 0.6);
  vec3 col = uBg * 0.6;
  col = mix(col, vec3(0.62, 0.55, 0.5), fill(d));
  col = mix(col, uBg * 0.6, wordsMask(fc / uRes, 0.05));
  return col;
}`;

const input = auditInput(auditSong("citypop"));
// round 43: the song shows its design (電影感); the look at a poster is poster.test.ts's
const basePlan: DesignPlan = { ...offlineDesign(input), poster: undefined };

/** A Claude draft of the disc: `verse` sets the verse's radius parameter (0.3 passes the checks, 0.5 fails verse-quiet). */
function discDraft(verse: number, source = DISC) {
  const choruses = basePlan.sections.filter((s) => s.kind === "chorus").map((s) => s.id);
  return {
    title: "右邊的圓",
    concept: "一個圓。",
    rationale: "測試。",
    source,
    keyMoment: null,
    sections: basePlan.sections.map((s) => ({
      sectionId: s.id,
      mode: s.kind === "chorus" ? 2 : 0,
      params: [s.kind === "chorus" ? (s.id === choruses[choruses.length - 1] && choruses.length > 1 ? 0.7 : 0.667) : s.kind === "verse" || s.kind === "pre-chorus" ? verse : 0.25, 0.5, 0.5, 0.5],
      zone: { x: 0.05, y: 0.2, w: 0.32, h: 0.6 },
      relation: "plain",
      note: "圓",
    })),
  };
}

// "just written": the automatic review only looks at a fresh program
const NOW = new Date();
function discProgram(verse: number): SceneProgram {
  const made = programFromDraft(discDraft(verse), basePlan, { model: "m0", now: NOW });
  if (!made.program) throw new Error(made.errors.join("；"));
  return made.program;
}
const planWith = (program: SceneProgram): DesignPlan => ({ ...basePlan, sceneProgram: program });

/** A JPEG as base64: the SOI marker and some bytes. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]).toString("base64");
const answer = (body: Record<string, unknown>) => message([text(JSON.stringify(body))], "end_turn", { model: "m1" });
const keep = (notes = "主角在右、字在左，副歌打開得夠。") => answer({ seen: "右邊一個圓，字在左邊的留白。", verdict: "keep", notes, program: null });
const revise = (verse: number, notes = "主歌的圓太大，縮小了。", source = DISC) => answer({ seen: "主歌的圓佔了半個畫面。", verdict: "revise", notes, program: discDraft(verse, source) });
const deps = (t: ReturnType<typeof fakeTransport>) => ({ transport: t, configured: true, model: "m1", now: () => NOW });

function framesFor(plan: DesignPlan): SceneReviewFrame[] {
  return reviewFrames(plan, input.meta.duration, input.lyrics.lines).map((f) => ({ ...f, image: { mediaType: "image/jpeg", data: JPEG } }));
}

describe("the review turn (reviewSceneProgram)", () => {
  it("shows Claude the frames, labelled, before the prompt, with the program and what to look for", async () => {
    const plan = planWith(discProgram(0.3));
    const frames = framesFor(plan);
    const t = fakeTransport([keep()]);
    const program = await reviewSceneProgram({ ...input, research: null, instruction: "舊的指示" } as never, plan, frames, {}, deps(t));
    expect(t.calls).toHaveLength(1);
    const content = t.calls[0].messages[0].content as Array<{ type: string; text?: string; source?: { media_type: string; data: string } }>;
    const images = content.filter((b) => b.type === "image");
    expect(images).toHaveLength(frames.length);
    expect(images.every((b) => b.source!.media_type === "image/jpeg" && b.source!.data === JPEG)).toBe(true);
    // each picture sits under its label, and all of them before the prompt text
    expect(content[0]).toMatchObject({ type: "text" });
    expect(content[0].text).toMatch(/^成品畫面 1：/);
    expect(content[1].type).toBe("image");
    const prompt = content[content.length - 1].text!;
    expect(content.length).toBe(frames.length * 2 + 1);
    expect(prompt).toContain("# 看成品");
    expect(prompt).toContain("sdCircle(p, uParams.x * 0.6)");
    expect(prompt).toContain("伺服器上把你的程式渲染出來量到的結果");
    expect(prompt).toContain("原本通過的檢查項目不能變少");
    expect(prompt).toContain("seen、verdict、notes、program");
    expect(prompt).not.toContain("這次的指示");
    for (const f of frames) expect(prompt).toContain(`（${f.sectionId}，`);
    // kept as it was, with what the designer said
    expect(program.source).toBe(plan.sceneProgram!.source);
    expect(program.review).toEqual({ verdict: "keep", notes: "主角在右、字在左，副歌打開得夠。", frames: frames.length, model: "m1", at: NOW.toISOString() });
    expect(reviewLine(program.review)).toBe(`看成品：設計師看過 ${frames.length} 張實際畫面，沒有修改。主角在右、字在左，副歌打開得夠。`);
  });

  it("a corrected program that measures better replaces the seen one", async () => {
    const plan = planWith({ ...discProgram(0.5), enabled: true });
    const before = critiqueProgram(plan.sceneProgram!, plan)!;
    expect(before.check.checks.find((c) => c.id === "verse-quiet")!.ok).toBe(false);
    const logs: string[] = [];
    const program = await reviewSceneProgram(input as never, plan, framesFor(plan), { onLog: (m) => logs.push(m) }, deps(fakeTransport([revise(0.3)])));
    expect(program.review).toMatchObject({ verdict: "revised", notes: "主歌的圓太大，縮小了。", model: "m1" });
    expect(program.engine).toBe("claude");
    expect(program.model).toBe("m1");
    const verse = plan.sections.find((s) => s.kind === "verse")!;
    expect(program.sections.find((s) => s.sectionId === verse.id)!.params[0]).toBe(0.3);
    expect(program.check!.passed).toBeGreaterThan(before.check.passed);
    expect(program.check!.summary).toMatch(/^畫面自我檢查：通過 \d+／\d+ 項/);
    expect(reviewLine(program.review)).toContain("後修正了一次。主歌的圓太大，縮小了。");
    expect(logs.join("\n")).toContain("採用修正版");
  });

  it("a corrected program that measures worse, or does not validate, is refused and the seen one stays", async () => {
    const good = discProgram(0.3);
    const plan = planWith(good);
    const worse = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, deps(fakeTransport([revise(0.5, "想讓主歌更滿。")])));
    expect(worse.source).toBe(good.source);
    expect(worse.sections).toEqual(good.sections);
    expect(worse.review!.verdict).toBe("rejected");
    expect(worse.review!.notes).toMatch(/^設計師想修改（想讓主歌更滿。），但修正版.*保留原本的畫面。$/);
    expect(reviewLine(worse.review)).toBe(`看成品：${worse.review!.notes}`);
    const invalid = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, deps(fakeTransport([revise(0.3, "改了寫法。", "#define X 1\n" + DISC)])));
    expect(invalid.review!.verdict).toBe("rejected");
    expect(invalid.review!.notes).toContain("沒有通過程式檢查");
    expect(invalid.sections).toEqual(good.sections);
    // "revise" without a program is a keep
    const empty = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, deps(fakeTransport([answer({ seen: "x", verdict: "revise", notes: "", program: null })])));
    expect(empty.review!.verdict).toBe("keep");
  });

  it("a switched-off program stays off after a correction", async () => {
    const plan = planWith({ ...discProgram(0.5), enabled: false });
    const program = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, deps(fakeTransport([revise(0.3)])));
    expect(program.review!.verdict).toBe("revised");
    expect(program.enabled).toBe(false);
  });

  it("a failed turn is recorded, never thrown; only a cancellation propagates", async () => {
    const plan = planWith(discProgram(0.3));
    const failed = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, deps(fakeTransport([new Error("overloaded")])));
    expect(failed.review).toMatchObject({ verdict: "failed", frames: framesFor(plan).length });
    expect(failed.review!.notes).toMatch(/^看成品沒有完成：/);
    expect(reviewLine(failed.review)).toBe(failed.review!.notes);
    expect(failed.source).toBe(plan.sceneProgram!.source);
    const off = await reviewSceneProgram(input as never, plan, framesFor(plan), {}, { configured: false });
    expect(off.review!.verdict).toBe("failed");
    const stop = new AbortController();
    stop.abort(new Error("處理已取消"));
    await expect(reviewSceneProgram(input as never, plan, framesFor(plan), { signal: stop.signal }, deps(fakeTransport([keep()])))).rejects.toThrow("處理已取消");
  });

  it("the review travels with the program through normalization", () => {
    const review = { verdict: "keep" as const, notes: "好。", frames: 3, model: "m1", at: NOW.toISOString() };
    expect(normalizeSceneProgram({ ...discProgram(0.3), review }, { sections: basePlan.sections })!.review).toEqual(review);
    expect(normalizeSceneProgram({ ...discProgram(0.3), review: { verdict: "great" } }, { sections: basePlan.sections })!.review).toBeUndefined();
  });
});

describe("the no-regression rule", () => {
  const good = critiqueProgram(discProgram(0.3), basePlan)!;
  const bad = critiqueProgram(discProgram(0.5), basePlan)!;
  it("accepts an equal or better measurement, refuses fewer passed checks or a lost guard check", () => {
    expect(reviewRegression(bad, good)).toBeNull();
    expect(reviewRegression(good, good)).toBeNull();
    expect(reviewRegression(good, bad)).toMatch(/通過的檢查變少了/);
    expect(reviewRegression(good, null)).toBe("無法在伺服器上量測");
    expect(reviewRegression(null, bad)).toBeNull();
    // the same number of passed checks, but the words are no longer dark behind them
    const swapped = { ...good, check: { ...good.check, checks: good.check.checks.map((c) => (c.id === "words-dark" ? { ...c, ok: false } : c)) } };
    const before = { ...good, check: { ...good.check, passed: good.check.passed - 1, checks: good.check.checks.map((c) => (c.id === "chorus-open" ? { ...c, ok: false } : c)) } };
    expect(reviewRegression(before, { ...swapped, check: { ...swapped.check, passed: before.check.passed } })).toMatch(/讓原本通過的檢查失敗了/);
  });
});

describe("what to render", () => {
  it("one frame per arc state, inside its section, the chorus at the key still's moment", () => {
    const plan = planWith(discProgram(0.3));
    const frames = reviewFrames(plan, input.meta.duration, input.lyrics.lines);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    expect(frames.length).toBeLessThanOrEqual(REVIEW_MAX_FRAMES);
    expect(new Set(frames.map((f) => f.state)).size).toBe(frames.length);
    for (const f of frames) {
      const s = plan.sections.find((x) => x.id === f.sectionId)!;
      expect(f.t).toBeGreaterThanOrEqual(s.start);
      expect(f.t).toBeLessThan(s.end);
    }
    const chorus = frames.find((f) => f.state === "chorus")!;
    expect(chorus.t).toBeCloseTo(keyMomentOf(plan, input.meta.duration, input.lyrics.lines), 1);
    // a frame lands on a settled lyric when the section has one
    const timed = input.lyrics.lines.filter((l) => typeof l.start === "number");
    const verse = frames.find((f) => f.state === "verse")!;
    const section = plan.sections.find((x) => x.id === verse.sectionId)!;
    if (timed.some((l) => (l.start as number) >= section.start + 2 && (l.start as number) < section.end - 0.3)) {
      expect(timed.some((l) => verse.t - (l.start as number) >= 0.2 && verse.t - (l.start as number) < 12)).toBe(true);
    }
    // no lyrics at all: still one moment per state
    expect(reviewFrames(plan, input.meta.duration, []).map((f) => f.state)).toEqual(frames.map((f) => f.state));
  });
});

describe("the request", () => {
  const frame = (over: Record<string, unknown> = {}) => ({ state: "chorus", sectionId: "s2", t: 1, image: JPEG, ...over });
  it("accepts base64 or a data URL, and refuses anything that is not a small JPEG with a label", () => {
    expect(parseReviewRequest({ stamp: "abc", frames: [frame()] })).toEqual({ stamp: "abc", manual: false, frames: [{ state: "chorus", sectionId: "s2", data: JPEG }] });
    expect(parseReviewRequest({ stamp: "abc", manual: true, frames: [frame({ image: `data:image/jpeg;base64,${JPEG}` })] }).manual).toBe(true);
    for (const bad of [
      null,
      { frames: [frame()] },
      { stamp: "abc", frames: [] },
      { stamp: "abc", frames: Array.from({ length: REVIEW_MAX_FRAMES + 1 }, (_, i) => frame({ state: ["verse", "build", "chorus", "last-chorus", "verse"][i] })) },
      { stamp: "abc", frames: [frame({ state: "intro" })] },
      { stamp: "abc", frames: [frame({ image: "data:image/png;base64,iVBORw0KGgo=" })] },
      { stamp: "abc", frames: [frame({ image: Buffer.alloc(120, 7).toString("base64") })] },
      { stamp: "abc", frames: [frame({ image: `/9j/${"A".repeat(800_000)}` })] },
      { stamp: "abc", frames: [frame(), frame()] },
    ]) {
      expect(() => parseReviewRequest(bad)).toThrow();
    }
  });
});

// ---------------------------------------------------------------------------
// the job and the route
// ---------------------------------------------------------------------------

let root: string | undefined;
let logs: string[];

beforeEach(() => {
  logs = [];
  for (const level of ["error", "warn", "info", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
  // a frame never reaches the server log
  for (const line of logs) expect(line).not.toContain("/9j/");
});

async function makeSong(program: SceneProgram | null = discProgram(0.3)): Promise<Project> {
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-review-"));
  vi.stubEnv("LIVELYRICS_DATA_DIR", root);
  vi.stubEnv("LIVELYRICS_STORAGE", "local");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "");
  const tempPath = path.join(root, "audio.part");
  await fs.writeFile(tempPath, "mock audio");
  const project = await createProject({ meta: input.meta, analysis: input.analysis, audio: { tempPath, ext: "wav" } });
  return updateProject(project.id, (p) => {
    p.lyrics = input.lyrics;
    p.plan = program ? planWith(program) : { ...basePlan, sceneProgram: undefined };
    p.status = "ready";
  });
}

const makeSongWith = (id: string, program: SceneProgram) =>
  updateProject(id, (p) => {
    p.plan = planWith(program);
  });

function requestFor(project: Project, over: Partial<ParsedReviewRequest> = {}): ParsedReviewRequest {
  const status = visualReviewStatus(project, { configured: true });
  return { stamp: status.stamp, manual: false, frames: status.frames.map((f) => ({ state: f.state, sectionId: f.sectionId, data: JPEG })), ...over };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (id: string, body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request(`http://localhost/api/projects/${id}/visual-review`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), ctx(id));

describe("who may ask, and how often", () => {
  it("a program Claude wrote and nobody looked at is due once; the switch and the key decide the rest", async () => {
    const project = await makeSong();
    const status = visualReviewStatus(project, { configured: true });
    expect(status).toMatchObject({ enabled: true, eligible: true, auto: true, running: false, stamp: reviewStamp(project.plan!.sceneProgram!) });
    expect(status.frames).toEqual(reviewFrames(project.plan!, input.meta.duration, input.lyrics.lines));
    expect(status.blocked).toBeUndefined();
    // no key, or the owner's switch
    expect(visualReviewStatus(project, { configured: false })).toMatchObject({ enabled: false, eligible: false, auto: false, frames: [], blocked: expect.stringContaining("沒有連接 Claude") });
    vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "off");
    expect(visualReviewConfig().enabled).toBe(false);
    expect(visualReviewStatus(project, { configured: true })).toMatchObject({ enabled: false, auto: false, blocked: expect.stringContaining("LIVELYRICS_VISUAL_REVIEW") });
    await expect(runVisualReview(project.id, requestFor(project), deps(fakeTransport([keep()])))).rejects.toMatchObject({ status: 409 });
    for (const v of ["", "on", "1", "yes"]) expect(visualReviewConfig({ LIVELYRICS_VISUAL_REVIEW: v }).enabled).toBe(true);
    for (const v of ["off", "0", "false", "NO"]) expect(visualReviewConfig({ LIVELYRICS_VISUAL_REVIEW: v }).enabled).toBe(false);
  });

  it("the composer's program, a switched-off program, a song in the pipeline and a song without a program are not reviewed", async () => {
    const offline = await makeSong({ ...discProgram(0.3), engine: "offline" });
    expect(visualReviewStatus(offline, { configured: true })).toMatchObject({ enabled: true, eligible: false, auto: false, blocked: expect.stringContaining("離線作曲器") });
    const t = fakeTransport([keep()]);
    await expect(runVisualReview(offline.id, { ...requestFor(offline), stamp: reviewStamp(offline.plan!.sceneProgram!), frames: [{ state: "chorus", sectionId: "s2", data: JPEG }] }, deps(t))).rejects.toMatchObject({ status: 409 });
    expect(t.calls).toHaveLength(0);
    const off = await updateProject(offline.id, (p) => {
      p.plan = planWith({ ...discProgram(0.3), enabled: false });
    });
    expect(visualReviewStatus(off, { configured: true }).blocked).toContain("目前關閉");
    const none = await updateProject(offline.id, (p) => {
      p.plan = { ...basePlan, sceneProgram: undefined };
    });
    expect(visualReviewStatus(none, { configured: true })).toMatchObject({ eligible: false, stamp: "", blocked: expect.stringContaining("還沒有專屬畫面") });
    // a pasted program is reviewed when the operator asks, never on its own
    const manual = await updateProject(offline.id, (p) => {
      p.plan = planWith({ ...discProgram(0.3), engine: "manual" });
    });
    expect(visualReviewStatus(manual, { configured: true })).toMatchObject({ eligible: true, auto: false });
  });

  it("keeps the program, records the review, and never reviews the same program on its own again", async () => {
    const project = await makeSong();
    const t = fakeTransport([keep(), keep("再看一次，還是成立。")]);
    const saved = await runVisualReview(project.id, requestFor(project), deps(t));
    expect(t.calls).toHaveLength(1);
    expect(saved.plan!.sceneProgram!.review).toMatchObject({ verdict: "keep", frames: requestFor(project).frames.length });
    expect(saved.plan!.sceneProgram!.source).toBe(project.plan!.sceneProgram!.source);
    expect(reviewRunning(saved)).toBe(false);
    expect(visualReviewStatus(saved, { configured: true })).toMatchObject({ eligible: true, auto: false, running: false });
    await expect(runVisualReview(project.id, requestFor(saved), deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("已經看過") });
    expect(t.calls).toHaveLength(1);
    // the operator's button asks again
    const again = await runVisualReview(project.id, requestFor(saved, { manual: true }), deps(t));
    expect(t.calls).toHaveLength(2);
    expect(again.plan!.sceneProgram!.review!.notes).toBe("再看一次，還是成立。");
    // a stale tab writes the plan back without the review: still not due on its own
    const stale = await updateProject(project.id, (p) => {
      p.plan = planWith(project.plan!.sceneProgram!);
    });
    expect(stale.plan!.sceneProgram!.review).toBeUndefined();
    expect(reviewSeen(stale, reviewStamp(stale.plan!.sceneProgram!))).toBe(true);
    expect(visualReviewStatus(stale, { configured: true }).auto).toBe(false);
    await expect(runVisualReview(project.id, requestFor(stale), deps(t))).rejects.toMatchObject({ status: 409 });
    expect(t.calls).toHaveLength(2);
    expect(logs.some((l) => l.includes("verdict=keep") && l.includes("saved=true"))).toBe(true);
  });

  it("saves a corrected program, with the operator's switch as it is now", async () => {
    const project = await makeSong(discProgram(0.5));
    const saved = await runVisualReview(project.id, requestFor(project), deps(fakeTransport([revise(0.3)])));
    const program = saved.plan!.sceneProgram!;
    expect(program.review!.verdict).toBe("revised");
    expect(program.enabled).toBe(true);
    const verse = saved.plan!.sections.find((s) => s.kind === "verse")!;
    expect(program.sections.find((s) => s.sectionId === verse.id)!.params[0]).toBe(0.3);
    expect((await getProject(project.id))!.plan!.sceneProgram!.review!.verdict).toBe("revised");
    // the corrected program is not due again either
    expect(visualReviewStatus(saved, { configured: true }).auto).toBe(false);
  });

  it("the library card's picture follows the plan: kept as it is, a frame of the corrected program otherwise", async () => {
    const project = await makeSong(discProgram(0.5));
    const carded = await updateProject(project.id, (p) => {
      p.thumb = { url: "data:image/jpeg;base64,AAAA", plan: planHash(p.plan) };
    });
    const kept = await runVisualReview(project.id, requestFor(carded), deps(fakeTransport([keep()])));
    expect(kept.thumb).toEqual({ url: "data:image/jpeg;base64,AAAA", plan: planHash(kept.plan) });
    const revised = await runVisualReview(project.id, requestFor(kept, { manual: true }), deps(fakeTransport([revise(0.3)])));
    expect(revised.plan!.sceneProgram!.review!.verdict).toBe("revised");
    expect(revised.thumb).toMatchObject({ plan: planHash(revised.plan), kind: "frame" });
    expect(revised.thumb!.url).toMatch(/^data:image\/png;base64,/);
  });

  it("an old program is never looked at on its own (opening last month's song costs nothing); the button still asks", async () => {
    const old = { ...discProgram(0.3), createdAt: new Date(NOW.getTime() - REVIEW_AUTO_WINDOW_MS - 60_000).toISOString() };
    const project = await makeSong(old);
    const status = visualReviewStatus(project, { configured: true });
    expect(status).toMatchObject({ eligible: true, auto: false });
    expect(status.blocked).toBeUndefined();
    expect(visualReviewStatus(await makeSongWith(project.id, { ...old, createdAt: undefined }), { configured: true }).auto).toBe(false);
    const t = fakeTransport([keep()]);
    const stale = await getProject(project.id);
    await expect(runVisualReview(project.id, requestFor(stale!), deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("不是剛寫好的") });
    expect(t.calls).toHaveLength(0);
    const asked = await runVisualReview(project.id, requestFor(stale!, { manual: true }), deps(t));
    expect(asked.plan!.sceneProgram!.review!.verdict).toBe("keep");
    // the window is a day: a program written this morning is still due tonight
    const morning = await makeSongWith(project.id, { ...discProgram(0.3), createdAt: new Date(NOW.getTime() - 10 * 60 * 60_000).toISOString(), source: DISC + "\n" });
    expect(visualReviewStatus(morning, { configured: true }).auto).toBe(true);
  });

  it("a failed turn is saved as failed: the page does not pay again on its own, the button can", async () => {
    const project = await makeSong();
    const t = fakeTransport([new Error("overloaded"), keep()]);
    const saved = await runVisualReview(project.id, requestFor(project), deps(t));
    expect(saved.plan!.sceneProgram!.review!.verdict).toBe("failed");
    expect(visualReviewStatus(saved, { configured: true })).toMatchObject({ eligible: true, auto: false });
    const again = await runVisualReview(project.id, requestFor(saved, { manual: true }), deps(t));
    expect(again.plan!.sceneProgram!.review!.verdict).toBe("keep");
  });

  it("refuses frames of another program or of sections the plan does not show, before Claude is called", async () => {
    const project = await makeSong();
    const t = fakeTransport([keep()]);
    await expect(runVisualReview(project.id, requestFor(project, { stamp: "older" }), deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("已經更新") });
    await expect(runVisualReview(project.id, requestFor(project, { frames: [{ state: "chorus", sectionId: "nope", data: JPEG }] }), deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("對不上") });
    expect(t.calls).toHaveLength(0);
    expect(reviewRunning((await getProject(project.id))!)).toBe(false);
  });
});

const REGENERATED = new Date(NOW.getTime() + 1000).toISOString();

describe("one review at a time", () => {
  it("a second request while one runs is answered 「running」; the lease ends with the request", async () => {
    const project = await makeSong();
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const inner = fakeTransport([keep()]);
    const slow = {
      calls: inner.calls,
      stream: async (...args: Parameters<typeof inner.stream>) => {
        started.resolve();
        await gate.promise;
        return inner.stream(...args);
      },
    };
    const first = runVisualReview(project.id, requestFor(project), deps(slow as never));
    await started.promise;
    try {
      const during = (await getProject(project.id))!;
      expect(reviewRunning(during)).toBe(true);
      expect(visualReviewStatus(during, { configured: true })).toMatchObject({ running: true, auto: false });
      await expect(runVisualReview(project.id, requestFor(project), deps(inner))).rejects.toBeInstanceOf(ReviewBusyError);
      await expect(runVisualReview(project.id, requestFor(project, { manual: true }), deps(inner))).rejects.toBeInstanceOf(ReviewBusyError);
    } finally {
      gate.resolve();
    }
    const saved = await first;
    expect(inner.calls).toHaveLength(1);
    expect(reviewRunning(saved)).toBe(false);
  });

  it("a lease left by a killed request expires on its own", async () => {
    const project = await makeSong();
    const t = fakeTransport([keep()]);
    const stuck = await updateProject(project.id, (p) => {
      (p as Project & { visualReview?: unknown }).visualReview = { lease: { id: "dead", until: Date.now() - 1 } };
    });
    expect(reviewRunning(stuck)).toBe(false);
    const saved = await runVisualReview(project.id, requestFor(stuck), deps(t));
    expect(saved.plan!.sceneProgram!.review!.verdict).toBe("keep");
  });

  it("a program that was regenerated while Claude was looking keeps its own state: nothing is applied", async () => {
    const project = await makeSong(discProgram(0.5));
    const inner = fakeTransport([revise(0.3)]);
    const racing = {
      calls: inner.calls,
      stream: async (...args: Parameters<typeof inner.stream>) => {
        await updateProject(project.id, (p) => {
          p.plan = planWith({ ...discProgram(0.25), createdAt: REGENERATED });
        });
        return inner.stream(...args);
      },
    };
    await expect(runVisualReview(project.id, requestFor(project), deps(racing as never))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("沒有套用") });
    const stored = (await getProject(project.id))!;
    expect(stored.plan!.sceneProgram!.createdAt).toBe(REGENERATED);
    expect(stored.plan!.sceneProgram!.review).toBeUndefined();
    expect(reviewRunning(stored)).toBe(false);
    // the new program is its own: it is due
    expect(visualReviewStatus(stored, { configured: true }).auto).toBe(true);
  });
});

describe("the route", () => {
  it("GET answers the status; an unknown song is 404", async () => {
    const project = await makeSong();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    const res = await GET(new Request(`http://localhost/api/projects/${project.id}/visual-review`), ctx(project.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as VisualReviewStatus;
    expect(body).toMatchObject({ enabled: false, eligible: false, auto: false, running: false });
    expect((await GET(new Request("http://localhost/api/projects/aaaaaaaaaaaa/visual-review"), ctx("aaaaaaaaaaaa"))).status).toBe(404);
  });

  it("POST is refused from another site, without Claude, and with a bad body; a running review answers 202", async () => {
    const project = await makeSong();
    const request = requestFor(project);
    const body = { stamp: request.stamp, frames: request.frames.map((f) => ({ state: f.state, sectionId: f.sectionId, t: 0, image: f.data })) };
    expect((await post(project.id, body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(project.id, body, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(project.id, { stamp: request.stamp, frames: [] })).status).toBe(400);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    const off = await post(project.id, body);
    expect(off.status).toBe(409);
    expect(((await off.json()) as { error: string }).error).toContain("沒有連接 Claude");
    // with a key and a live lease: 202 and nothing sent
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-0000000000000000");
    await updateProject(project.id, (p) => {
      (p as Project & { visualReview?: unknown }).visualReview = { lease: { id: "other", until: Date.now() + 60_000 } };
    });
    const busy = await post(project.id, body);
    expect(busy.status).toBe(202);
    expect((await busy.json()) as VisualReviewResponse).toEqual({ running: true });
    for (const line of logs) expect(line).not.toContain("sk-ant-test");
  });
});
