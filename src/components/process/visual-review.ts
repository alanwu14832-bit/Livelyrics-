"use client";

// 看成品 (round 31) on the design overview: the page renders a few real frames of the song's program
// (the export renderer, the lyric of each moment composed in — what the audience sees) and sends them to
// the server, where Claude looks at them once and keeps or corrects the program.
//
// The server decides everything (`GET …/visual-review`): whether a review is due on its own, which
// moments to render, whether one is already running. The page starts at most one automatic review per
// program per visit, and none once the operator has picked something by hand; the operator's button asks
// again. Every review asks the server first what is stored now, and shows Claude exactly that. A review
// started before a reload keeps running on the server: the page then waits for it instead of starting
// another. It also goes on when the look is switched meanwhile: the answer is kept with the picture it is about.

import { useCallback, useEffect, useRef, useState } from "react";
import { OfflineStage } from "@/components/stage/export/OfflineStage";
import { enqueueRender } from "@/components/directions/style-frames";
import { withoutMotion } from "@/lib/ai-background";
import { api } from "@/lib/api-client";
import { errorText } from "@/lib/console/ai-backgrounds";
import type { DesignPlan, Project } from "@/lib/types";
import { REVIEW_MAX_FRAME_CHARS, reviewFrameSize, reviewKey, reviewLine, reviewPhaseLine, type ReviewFrameSpec, type ReviewPhase, type VisualReviewRequest, type VisualReviewStatus } from "@/lib/visual-review";
import { lookOf, wallReview, type Look } from "./poster-model";

/** Render the frames a review asks for: one export renderer, the moments in song order, JPEG as a data URL. */
async function renderFrames(project: Project, specs: readonly ReviewFrameSpec[], onProgress: (done: number) => void, signal: AbortSignal): Promise<VisualReviewRequest["frames"]> {
  signal.throwIfAborted();
  const { width, height } = reviewFrameSize(project.output);
  const staged: Project = { ...withoutMotion(project), output: { ...project.output, width, height } };
  // (still pictures for Claude to look at: every sheet complete, whichever of its parts the voice has reached)
  const stage = new OfflineStage(staged, { whole: true });
  try {
    await stage.prepare();
    if (!stage.webgl) throw new Error(stage.error ?? "這台電腦無法使用 WebGL，無法算出畫面");
    if (stage.program.state === "failed") throw new Error("這台電腦無法編譯這個畫面");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const out: VisualReviewRequest["frames"] = [];
    for (const spec of specs) {
      signal.throwIfAborted();
      // paced like the key still: the page stays responsive while the frames render
      await stage.renderFrame(spec.t, 12, { scene: true, background: false, lyrics: true, matte: false }, { signal });
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      stage.drawFull(ctx);
      let image = canvas.toDataURL("image/jpeg", 0.82);
      if (image.length > REVIEW_MAX_FRAME_CHARS) image = canvas.toDataURL("image/jpeg", 0.6);
      if (image.length > REVIEW_MAX_FRAME_CHARS) throw new Error("畫面太大，無法送出");
      out.push({ ...spec, image });
      onProgress(out.length);
    }
    return out;
  } finally {
    stage.destroy();
  }
}

/** Programs an automatic review was started for during this visit (one try each, whatever came of it). */
const attempted = new Set<string>();

const WAIT_POLL_MS = 6000;
const WAIT_MAX_MS = 7 * 60_000;

export interface VisualReviewControl {
  /** the server's word on this picture (null until asked, or when the panel is not active) */
  status: VisualReviewStatus | null;
  phase: ReviewPhase;
  /** the look whose frames are on their way; null = none, or another window's (the server does not say which) */
  about: Look | null;
  /** a review is being rendered, sent or waited for */
  busy: boolean;
  /** the poster's own frames are with Claude, or the operator asked for it: a pick now would throw the answer away */
  holds: boolean;
  /** the operator's button: ask for a review now (also of a picture that was already looked at) */
  ask: () => void;
}

/** What the panels show of it. `key`: the picture it is about (a review that failed is only shown with that one). */
interface Shown {
  key: string;
  about: Look | null;
  manual: boolean;
  value: ReviewPhase;
}

const IDLE: Shown = { key: "", about: null, manual: false, value: { phase: "idle" } };

/** The review this page is at. `frames`: they are still being rendered; until they are sent nothing is paid for. */
interface Run {
  about: Look | null;
  manual: boolean;
  frames: AbortController | null;
}

export interface VisualReviewOptions {
  /** the panel may talk to the server (the process page, no pipeline run, Claude connected) */
  active: boolean;
  /** the key still rendered and the program compiled here, so the automatic review may start */
  ready: boolean;
  /** the operator picked something by hand on this visit: nothing starts by itself any more */
  touched?: boolean;
  /** resolves once the operator's last pick is stored; false when it was refused */
  settled?: () => Promise<boolean>;
  onProject?: (project: Project) => void;
}

/** The design overview's review of what is on the wall: the song's program, or its poster. */
export function useVisualReview(project: Project, opts: VisualReviewOptions): VisualReviewControl {
  const { active, ready, touched = false } = opts;
  const key = reviewKey(project);
  const look = lookOf(project.plan);
  const [status, setStatus] = useState<{ key: string; look: Look; value: VisualReviewStatus } | null>(null);
  const [review, setReview] = useState<Shown>(IDLE);
  const live = useRef(true);
  const run = useRef<Run | null>(null);
  const projectRef = useRef(project);
  const optsRef = useRef(opts);
  useEffect(() => {
    projectRef.current = project;
    optsRef.current = opts;
  });
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // ask the server about this picture: whenever it, or its review, changes, and again once the change is
  // stored (a pick shows before it is saved, and the answer until then is about the picture before it)
  const savedAt = project.updatedAt;
  useEffect(() => {
    if (!active || !key) return;
    let current = true;
    api.visualReviewStatus(project.id).then(
      (value) => current && setStatus({ key, look, value }),
      () => current && setStatus(null),
    );
    return () => {
      current = false;
    };
    // the key covers the picture; the id never changes for a mounted panel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, savedAt]);

  const known = active && status?.key === key ? status.value : null;

  /** Another request holds the review: wait for it, then take the saved project. */
  const waitForOther = useCallback(async () => {
    run.current = { about: null, manual: false, frames: null };
    const id = projectRef.current.id;
    setReview({ ...IDLE, value: { phase: "waiting" } });
    const until = Date.now() + WAIT_MAX_MS;
    while (live.current && Date.now() < until) {
      await new Promise((r) => setTimeout(r, WAIT_POLL_MS));
      if (!live.current) return;
      const s = await api.visualReviewStatus(id).catch(() => null);
      if (s && !s.running) {
        const saved = await api.getProject(id).catch(() => null);
        if (live.current && saved) optsRef.current.onProject?.(saved);
        break;
      }
    }
    run.current = null;
    if (live.current) setReview(IDLE);
  }, []);

  const start = useCallback(
    async (manual: boolean, frames: number) => {
      if (run.current) return;
      const id = projectRef.current.id;
      const abort = new AbortController();
      const mine: Run = { about: lookOf(projectRef.current.plan), manual, frames: abort };
      run.current = mine;
      let of = reviewKey(projectRef.current);
      // (called off, or the page was left: nothing more to say)
      const wanted = () => live.current && run.current === mine;
      const say = (value: ReviewPhase) => {
        if (wanted()) setReview(value.phase === "idle" ? IDLE : { key: of, about: mine.about, manual, value });
      };
      try {
        say({ phase: "rendering", done: 0, total: frames });
        // a pick made a moment ago is stored first (refused: the panel says why)
        if (!((await optsRef.current.settled?.()) ?? true)) return say({ phase: "idle" });
        const now = await api.visualReviewStatus(id);
        if (!wanted()) return;
        if (now.running) return await waitForOther();
        if (manual ? !now.eligible || !now.frames.length : !now.auto) return say(manual ? { phase: "error", message: now.blocked ?? "現在沒有畫面可以看。" } : { phase: "idle" });
        // what the stamp stands for: the stored song, which another window may have changed since this page read it
        const song = await api.getProject(id);
        if (!wanted()) return;
        mine.about = lookOf(song.plan);
        of = reviewKey(song);
        if (of !== reviewKey(projectRef.current)) {
          if (!manual) attempted.add(of);
          optsRef.current.onProject?.(song);
        }
        const total = now.frames.length;
        const seen = await enqueueRender(() => renderFrames(song, now.frames, (done) => say({ phase: "rendering", done, total }), abort.signal));
        if (!wanted()) return;
        mine.frames = null;
        say({ phase: "sending", frames: seen.length });
        const answer = await api.visualReview(id, { stamp: now.stamp, manual, frames: seen });
        if (!live.current) return;
        if (answer.running || !answer.project) return await waitForOther();
        optsRef.current.onProject?.(answer.project);
        say({ phase: "idle" });
      } catch (err) {
        say({ phase: "error", message: errorText(err, "伺服器沒有正常回應，請稍後再試。") });
      } finally {
        if (run.current === mine) run.current = null;
      }
    },
    [waitForOther],
  );

  // while the frames are being rendered: a pick by hand calls an automatic review off, a switch of the look any
  useEffect(() => {
    const r = run.current;
    if (!r?.frames || (r.about === look && (r.manual || !touched))) return;
    r.frames.abort();
    run.current = null;
    setReview(IDLE);
  }, [look, touched]);

  // the automatic review: once per program per visit, after the key still showed the program compiles here
  useEffect(() => {
    if (!known || !key) return;
    if (known.running && !run.current && !attempted.has(`wait:${key}`)) {
      attempted.add(`wait:${key}`);
      void waitForOther();
      return;
    }
    if (!known.auto || !ready || touched || attempted.has(key) || run.current || !known.frames.length) return;
    attempted.add(key);
    void start(false, known.frames.length);
  }, [known, key, ready, touched, start, waitForOther]);

  const busy = review.value.phase === "rendering" || review.value.phase === "sending" || review.value.phase === "waiting";
  // a review on its way is shown whatever is on the wall by now; one that failed only with its own picture
  const phase: ReviewPhase = busy || review.key === key ? review.value : { phase: "idle" };
  const holds = busy && review.about !== "cinema" && (phase.phase !== "rendering" || review.manual);
  // (every pick is another picture: the button of the poster stays while the server is asked again)
  const told = known ?? (active && look === "poster" && status?.look === "poster" ? status.value : null);
  const ask = useCallback(() => {
    if (told?.eligible) void start(true, told.frames.length);
  }, [told, start]);
  return { status: told, phase, about: busy ? review.about : null, busy, holds, ask };
}

/** The line under a panel's picture: a review on its way, else what the last one said of this very picture. */
export function reviewNote(review: VisualReviewControl, plan: DesignPlan): string | null {
  const look = lookOf(plan);
  if (review.about && review.about !== look) {
    // (one at a time: the button here waits, and this says for what)
    if (!review.status?.eligible) return null;
    return look === "poster" ? "正在請設計師看電影感的畫面，看完才能看這張看板。" : "正在請設計師看音樂祭看板，看完才能看這個畫面。";
  }
  return reviewPhaseLine(review.phase) ?? reviewLine(wallReview(plan));
}
