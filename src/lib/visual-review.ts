// 看成品 (round 31): what the design overview and the server exchange so the designer can look at the
// song's real frames. The page asks the server whether a review is due and which moments to render
// (GET), renders them with the export renderer, and sends them back (POST); the server shows them to
// Claude once and stores the outcome on the program (`SceneProgram.review`).

import { activePoster } from "./poster/view";
import { programKey } from "./stage/program/validate";
import type { Project, SceneProgramReview } from "./types";

/** how many frames one review looks at (the song's arc states: a verse, the build, the first and the last chorus) */
export const REVIEW_MAX_FRAMES = 4;
/** the long edge of a rendered frame, px: enough to read the lyric, a fraction of a cent to look at */
export const REVIEW_FRAME_LONG_EDGE = 1280;
/** one frame as base64 text: a 1280 px JPEG of a dark stage picture is far below this */
export const REVIEW_MAX_FRAME_CHARS = 700_000;

export type ReviewState = "verse" | "build" | "chorus" | "last-chorus";
export const REVIEW_STATES: readonly ReviewState[] = ["verse", "build", "chorus", "last-chorus"];

/** One moment to render: an arc state of the song, in the section that carries it. */
export interface ReviewFrameSpec {
  state: ReviewState;
  sectionId: string;
  /** song time, seconds */
  t: number;
}

/** GET /api/projects/[id]/visual-review */
export interface VisualReviewStatus {
  /** the server can review at all (Claude is connected and the feature is on) */
  enabled: boolean;
  /** this song's program can be reviewed now */
  eligible: boolean;
  /** eligible, and Claude's program has never been looked at: the page starts one review on its own */
  auto: boolean;
  /** a review of this song is running (another tab, or one started before a reload) */
  running: boolean;
  /** identifies the program the frames must show: a review of another program is refused */
  stamp: string;
  /** the moments to render, in song order */
  frames: ReviewFrameSpec[];
  /** why not (繁中), when not eligible */
  blocked?: string;
}

/** POST /api/projects/[id]/visual-review */
export interface VisualReviewRequest {
  stamp: string;
  /** the operator pressed the button: a program that was already looked at may be looked at again */
  manual?: boolean;
  /** the server's frame specs with their picture: a JPEG as base64 (a data URL is accepted) */
  frames: Array<ReviewFrameSpec & { image: string }>;
}

/** The POST's answer: the saved project, or `running` when another request holds the review. */
export interface VisualReviewResponse {
  project?: Project;
  running?: boolean;
}

/** One line for the design overview and the console (繁中): what the look at the frames came to. */
export function reviewLine(review: SceneProgramReview | null | undefined): string | null {
  if (!review) return null;
  const seen = `設計師看過 ${review.frames} 張實際畫面`;
  switch (review.verdict) {
    case "keep":
      return `看成品：${seen}，沒有修改。${review.notes}`;
    case "revised":
      return `看成品：${seen}後修正了一次。${review.notes}`;
    case "rejected":
      return `看成品：${review.notes}`;
    case "failed":
      return review.notes.startsWith("看成品") ? review.notes : `看成品沒有完成：${review.notes}`;
  }
}

// ---------------------------------------------------------------------------
// the page's side (pure: the hook and the renderer are src/components/process/visual-review.ts)
// ---------------------------------------------------------------------------

export type ReviewPhase =
  | { phase: "idle" }
  | { phase: "rendering"; done: number; total: number }
  | { phase: "sending"; frames: number }
  /** a review of this song is running in another request (another tab, or one started before a reload) */
  | { phase: "waiting" }
  | { phase: "error"; message: string };

/** The frame size of a review picture: the output canvas' aspect, REVIEW_FRAME_LONG_EDGE on its long side. */
export function reviewFrameSize(output: Pick<Project, "output">["output"] | null | undefined): { width: number; height: number } {
  const w = output && output.width > 0 ? output.width : 1920;
  const h = output && output.height > 0 ? output.height : 1080;
  const aspect = w / h;
  const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);
  return aspect >= 1 ? { width: REVIEW_FRAME_LONG_EDGE, height: even(REVIEW_FRAME_LONG_EDGE / aspect) } : { width: even(REVIEW_FRAME_LONG_EDGE * aspect), height: REVIEW_FRAME_LONG_EDGE };
}

/** What the page shows while a review is on its way (繁中); null when idle. */
export function reviewPhaseLine(phase: ReviewPhase): string | null {
  switch (phase.phase) {
    case "rendering":
      return `正在算出 ${phase.total} 張實際畫面給設計師看（${phase.done}／${phase.total}）…`;
    case "sending":
      return `設計師正在看 ${phase.frames} 張實際畫面，需要時會修正一次；大約一到兩分鐘。`;
    case "waiting":
      return "設計師正在看這首歌的成品…";
    case "error":
      return `看成品沒有完成：${phase.message}`;
    case "idle":
      return null;
  }
}

/** Identifies the program on the page (its code, when it was written, whether it was looked at). */
export function reviewKey(project: Pick<Project, "id" | "plan">): string {
  const program = project.plan?.sceneProgram;
  if (!program) return "";
  // (with a 音樂祭看板 on, the picture is the poster's: another style is another thing to look at)
  const p = activePoster(project.plan);
  const poster = p ? [p.style, p.inks, p.subject, p.glyph, p.vary].join("/") : "";
  return `${project.id}|${poster}|${program.engine}|${program.enabled !== false}|${program.createdAt ?? ""}|${programKey(program.source)}|${program.review?.at ?? ""}`;
}
