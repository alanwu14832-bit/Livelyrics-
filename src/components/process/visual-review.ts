"use client";

// 看成品 (round 31) on the design overview: the page renders a few real frames of the song's program
// (the export renderer, the lyric of each moment composed in — what the audience sees) and sends them to
// the server, where Claude looks at them once and keeps or corrects the program.
//
// The server decides everything (`GET …/visual-review`): whether a review is due on its own, which
// moments to render, whether one is already running. The page starts at most one automatic review per
// program per visit; the operator's button asks again. A review started before a reload keeps running
// on the server: the page then waits for it instead of starting another.

import { useCallback, useEffect, useRef, useState } from "react";
import { OfflineStage } from "@/components/stage/export/OfflineStage";
import { enqueueRender } from "@/components/directions/style-frames";
import { withoutMotion } from "@/lib/ai-background";
import { api } from "@/lib/api-client";
import type { Project } from "@/lib/types";
import { REVIEW_MAX_FRAME_CHARS, reviewFrameSize, reviewKey, type ReviewFrameSpec, type ReviewPhase, type VisualReviewRequest, type VisualReviewStatus } from "@/lib/visual-review";

export { reviewPhaseLine, type ReviewPhase } from "@/lib/visual-review";

/** Render the frames a review asks for: one export renderer, the moments in song order, JPEG as a data URL. */
async function renderFrames(project: Project, specs: readonly ReviewFrameSpec[], onProgress: (done: number) => void, signal: AbortSignal): Promise<VisualReviewRequest["frames"]> {
  const { width, height } = reviewFrameSize(project.output);
  const staged: Project = { ...withoutMotion(project), output: { ...project.output, width, height } };
  const stage = new OfflineStage(staged);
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
  /** the server's word on this program (null until asked, or when the panel is not active) */
  status: VisualReviewStatus | null;
  phase: ReviewPhase;
  /** a review is being rendered, sent or waited for */
  busy: boolean;
  /** the operator's button: ask for a review now (also of a program that was already looked at) */
  ask: () => void;
}

/**
 * The design overview's review of the project's program. `active`: the panel may talk to the server
 * (the process page, no pipeline run, Claude connected). `ready`: the key still rendered and the
 * program compiled here, so the automatic review may start.
 */
export function useVisualReview(project: Project, opts: { active: boolean; ready: boolean; onProject?: (project: Project) => void }): VisualReviewControl {
  const { active, ready, onProject } = opts;
  const key = reviewKey(project);
  const [status, setStatus] = useState<{ key: string; value: VisualReviewStatus } | null>(null);
  const [phase, setPhase] = useState<{ key: string; value: ReviewPhase }>({ key: "", value: { phase: "idle" } });
  const live = useRef(true);
  const running = useRef(false);
  const projectRef = useRef(project);
  const onProjectRef = useRef(onProject);
  useEffect(() => {
    projectRef.current = project;
    onProjectRef.current = onProject;
  });
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // ask the server about this program (again whenever the program, or its review, changes)
  useEffect(() => {
    if (!active || !key) return;
    let current = true;
    api.visualReviewStatus(project.id).then(
      (value) => current && setStatus({ key, value }),
      () => current && setStatus(null),
    );
    return () => {
      current = false;
    };
    // the key covers the program; the id never changes for a mounted panel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  const known = active && status?.key === key ? status.value : null;

  /** Another request holds the review: wait for it, then take the saved project. */
  const waitForOther = useCallback(async (forKey: string) => {
    const id = projectRef.current.id;
    setPhase({ key: forKey, value: { phase: "waiting" } });
    const until = Date.now() + WAIT_MAX_MS;
    while (live.current && Date.now() < until) {
      await new Promise((r) => setTimeout(r, WAIT_POLL_MS));
      if (!live.current) return;
      const s = await api.visualReviewStatus(id).catch(() => null);
      if (s && !s.running) {
        const saved = await api.getProject(id).catch(() => null);
        if (live.current && saved) onProjectRef.current?.(saved);
        break;
      }
    }
    if (live.current) setPhase({ key: forKey, value: { phase: "idle" } });
  }, []);

  const start = useCallback(
    async (s: VisualReviewStatus, forKey: string, manual: boolean) => {
      if (running.current) return;
      running.current = true;
      const abort = new AbortController();
      try {
        const p = projectRef.current;
        setPhase({ key: forKey, value: { phase: "rendering", done: 0, total: s.frames.length } });
        const frames = await enqueueRender(() => renderFrames(p, s.frames, (done) => live.current && setPhase({ key: forKey, value: { phase: "rendering", done, total: s.frames.length } }), abort.signal));
        if (!live.current) return;
        setPhase({ key: forKey, value: { phase: "sending", frames: frames.length } });
        const answer = await api.visualReview(p.id, { stamp: s.stamp, manual, frames });
        if (!live.current) return;
        if (answer.running || !answer.project) {
          await waitForOther(forKey);
          return;
        }
        onProjectRef.current?.(answer.project);
        setPhase({ key: forKey, value: { phase: "idle" } });
      } catch (err) {
        if (live.current) setPhase({ key: forKey, value: { phase: "error", message: err instanceof Error ? err.message : String(err) } });
      } finally {
        running.current = false;
      }
    },
    [waitForOther],
  );

  // the automatic review: once per program per visit, after the key still showed the program compiles here
  useEffect(() => {
    if (!known || !key) return;
    if (known.running && !running.current && !attempted.has(`wait:${key}`)) {
      attempted.add(`wait:${key}`);
      void waitForOther(key);
      return;
    }
    if (!known.auto || !ready || attempted.has(key) || running.current || !known.frames.length) return;
    attempted.add(key);
    void start(known, key, false);
  }, [known, key, ready, start, waitForOther]);

  const shown: ReviewPhase = phase.key === key ? phase.value : { phase: "idle" };
  const busy = shown.phase === "rendering" || shown.phase === "sending" || shown.phase === "waiting";
  const ask = useCallback(() => {
    if (!known?.eligible || !known.frames.length || running.current) return;
    void start(known, key, true);
  }, [known, key, start]);
  return { status: known, phase: shown, busy, ask };
}
