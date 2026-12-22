// 音樂祭看板: the design as the stage shows it. `posterProject` lays the song's poster over its plan and
// gives the renderer a project it can draw like any other: the sections take the sheet's inks, the words
// the style's faces, the picture a flat program. Nothing is written back — the stored plan keeps the
// design underneath, the operator's own edits of a line included. The result is cached by the objects it
// is made of, so the stage may ask every frame.

import { normalizeOutput } from "../output";
import { storedSculpture } from "../stage/sculpture/stored";
import type { Sculpture } from "../stage/sculpture/spec";
import { POSTER_FONTS } from "../type/poster";
import { VOICES } from "../type/vocab";
import type { DesignPlan, LyricLine, Project, SceneProgram, SectionDesign, TypeSystem } from "../types";
import { splitOf } from "./frame";
import { titleGlyph } from "./glyph";
import { normalizePoster, type Poster } from "./spec";
import { posterTable, titleLook, type PosterLook, type PosterTable } from "./state";

export interface PosterView {
  poster: Poster;
  table: PosterTable;
  lines: readonly LyricLine[];
  duration: number;
  /** what is printed; null = the glyph, or shapes only */
  subject: Sculpture | null;
  glyph: string;
  /** the sheet of the song's title card */
  title: PosterLook | null;
  /** where the words' half of the wall ends (frame.ts splitOf) */
  split: [number, number];
}

type PosterPlan = DesignPlan & { posterView?: PosterView };

/** The poster a plan shows, or null (none, or switched off). */
export function activePoster(plan: DesignPlan | null | undefined): Poster | null {
  const p = plan?.poster ? normalizePoster(plan.poster) : null;
  return p?.on ? p : null;
}

/** The view of a plan made by `posterProject` (null for a stored plan). */
export function posterViewOf(plan: DesignPlan | null | undefined): PosterView | null {
  return (plan as PosterPlan | null | undefined)?.posterView ?? null;
}

/**
 * The flat program behind a poster (the scene program contract's GLSL): what a machine that cannot run
 * the poster's own pass shows, and what the server's checks read.
 */
export const POSTER_SOURCE = `// 音樂祭看板：平塗的底色與一塊色面（看板自己的繪圖通道畫不出來時才會看到）
vec3 scene(vec2 fc) {
  vec2 p = centered(fc);
  float side = uZone.x + uZone.z < 1.0 ? 1.0 : -1.0;
  float d = length(p - vec2(side * 0.45, 0.0)) - 0.3;
  return mix(uBg, uPri, 1.0 - smoothstep(-px(), px(), d));
}`;

const WORD_ZONE = { x: 0.05, y: 0.08, w: 0.46, h: 0.8 };

function subjectOf(plan: DesignPlan, poster: Poster): Sculpture | null {
  if (poster.subject === "none" || poster.subject === "still") return null;
  if (poster.subject !== "own") return storedSculpture({ library: poster.subject });
  return storedSculpture(plan.sceneProgram?.sculpture ?? null);
}

function derive(plan: DesignPlan, lines: readonly LyricLine[], duration: number, title: string, poster: Poster, split: [number, number]): PosterPlan {
  const table = posterTable(plan, lines, duration, poster);
  const subject = subjectOf(plan, poster);
  // the giant character: the designer's, or the title's own
  const glyph = poster.glyph || titleGlyph(title);
  const sections: SectionDesign[] = plan.sections.map((s, i) => {
    const p = table.sections[i].pair;
    return { ...s, colorway: [p.ground, p.light, p.accent], lyricColor: p.ink, transitionIn: "cut" };
  });
  const faces = POSTER_FONTS[poster.style];
  const base = plan.typeSystem;
  const typeSystem: TypeSystem = {
    ...(base ?? { lines: [], seal: "", ornaments: [] }),
    voice: "title-sequence",
    params: { ...VOICES["title-sequence"].params, texture: 0, ornament: 0 },
    color: "solid",
    fonts: { cjk: faces.cjk, latin: faces.latin },
    weight: faces.weight,
    ornaments: [],
    seal: "",
    lines: base?.lines ?? [],
    sections: [],
  } as TypeSystem;
  const own = plan.sceneProgram;
  const sceneProgram: SceneProgram = {
    version: 1,
    engine: own?.engine ?? "manual",
    title: own?.title ?? "音樂祭看板",
    concept: own?.concept ?? "",
    source: POSTER_SOURCE,
    sections: plan.sections.map((s) => ({ sectionId: s.id, mode: 0, params: [0.5, 0.5, 0.6, 0.5], zone: WORD_ZONE, relation: "plain", note: "" })),
    keyMoment: own?.keyMoment ?? null,
    enabled: true,
  };
  return { ...plan, sections, typeSystem, sceneProgram, posterView: { poster, table, lines, duration, subject, glyph, title: titleLook(table, poster.style, title, !!subject || poster.subject === "still"), split } };
}

const plans = new WeakMap<DesignPlan, { lines: readonly LyricLine[]; duration: number; title: string; split: string; out: PosterPlan }>();
const projects = new WeakMap<Project, Project>();

/** The project the stage draws: the poster over the plan, or the project itself when it has none. */
export function posterProject<P extends Project | null>(project: P): P {
  if (!project) return project;
  const plan = project.plan;
  if (!plan || posterViewOf(plan)) return project;
  const hit = projects.get(project);
  if (hit) return hit as P;
  const poster = activePoster(plan);
  if (!poster) return project;
  const lines = project.lyrics?.lines ?? [];
  const duration = project.meta?.duration || project.analysis?.duration || plan.sections[plan.sections.length - 1]?.end || 0;
  const title = project.meta?.title ?? "";
  const at = splitOf(normalizeOutput(project.output).lyricSafe);
  const split = at.join();
  let made = plans.get(plan);
  if (!made || made.lines !== lines || made.duration !== duration || made.title !== title || made.split !== split) {
    made = { lines, duration, title, split, out: derive(plan, lines, duration, title, poster, at) };
    plans.set(plan, made);
  }
  const out = { ...project, plan: made.out } as Project;
  projects.set(project, out);
  return out as P;
}
