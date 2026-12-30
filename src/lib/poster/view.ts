// 音樂祭看板: the design as the stage shows it. `posterProject` lays the song's poster over its plan and
// gives the renderer a project it can draw like any other: the sections take the sheet's inks, the words
// the style's faces, the picture a flat program. Nothing is written back — the stored plan keeps the
// design underneath, the operator's own edits of a line included. The result is cached by the objects it
// is made of, so the stage may ask every frame.

import { normalizeOutput } from "../output";
import { beatStarts } from "../stage/media/model";
import { activeProgram } from "../stage/program/model";
import { storedSculpture } from "../stage/sculpture/stored";
import type { Sculpture } from "../stage/sculpture/spec";
import { isTimed, type StageState } from "../stage/protocol";
import { sectionIndexAt } from "../timeline";
import { boardPitch, posterFaces } from "../type/poster";
import { titleCardWindow } from "../type/title-card";
import { resolveLine } from "../type/resolve";
import { VOICES } from "../type/vocab";
import type { AudioAnalysis, DesignPlan, LyricLine, Project, SceneProgram, SectionDesign, TypeSystem } from "../types";
import { splitOf } from "./frame";
import { INK_SETS } from "./inks";
import { speltTitle, titleGlyph } from "./glyph";
import { normalizePoster, type Poster } from "./spec";
import { posterTable, sheetLine, titleLook, type PosterLook, type PosterTable } from "./state";

export interface PosterView {
  poster: Poster;
  table: PosterTable;
  lines: readonly LyricLine[];
  duration: number;
  /** when the song's beats fall (s), where it has a grid: a long line turns its page on one */
  beats: readonly number[];
  /** what is printed; null = the glyph, or shapes only */
  subject: Sculpture | null;
  glyph: string;
  /** …and the title in characters, where the wall may spell it while nothing is sung (else empty) */
  spelt: string[];
  /** the sheet of the song's title card */
  title: PosterLook | null;
  /** when that card is up (song time, s; null = this song shows none) */
  card: [number, number] | null;
  /** where the words' half of the wall ends (frame.ts splitOf) */
  split: [number, number];
  /** the output's shape */
  aspect: number;
  /** the lamp board's pitch, as a fraction of the output's height */
  lamp: number;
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

/** The 立體主角 on a song's wall: what its poster prints, or the model in the design's own picture. A stored plan, or one made by `posterProject`. */
export function wallModel(plan: DesignPlan | null | undefined): Sculpture | null {
  if (!plan) return null;
  const view = posterViewOf(plan);
  if (view) return view.subject;
  const poster = activePoster(plan);
  return poster ? subjectOf(plan, poster) : storedSculpture(activeProgram(plan)?.sculpture);
}

/** Every beat of a song, from its start to its end. */
function beatsOf(analysis: AudioAnalysis | null | undefined, duration: number): number[] {
  const at = beatStarts(analysis);
  if (!at) return [];
  let k = 0;
  while (k > -64 && at(k) > 0) k--;
  const out: number[] = [];
  // (a grid of a tenth of a second is no song's)
  for (let t = at(k); t <= duration && out.length < duration * 10; t = at(++k)) out.push(t);
  return out;
}

function derive(plan: DesignPlan, lines: readonly LyricLine[], duration: number, title: string, poster: Poster, split: [number, number], aspect: number, lamp: number, card: [number, number] | null, beats: readonly number[]): PosterPlan {
  const subject = subjectOf(plan, poster);
  const pictured = !!subject || poster.subject === "still";
  // the giant character: the designer's, or the title's own
  const glyph = poster.glyph || titleGlyph(title);
  const faces = posterFaces(poster.style, INK_SETS[poster.inks].heat);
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
  // (the 構圖 the operator picked for a line: its sheet is laid out for it, ground and all)
  const picked = typeSystem.lines.some((l) => l?.edit?.recipe != null);
  const edited = (index: number) => {
    const hint = picked ? resolveLine({ ...plan, typeSystem }, lines, index, { duration, songTitle: title })?.hint : null;
    return hint?.recipeFixed ? hint.recipe : null;
  };
  const table = posterTable(plan, lines, duration, poster, pictured, edited);
  const sections: SectionDesign[] = plan.sections.map((s, i) => {
    const p = table.sections[i].pair;
    // (a photograph is printed or it is not: how far it shone through the design's own picture says nothing here)
    const media = s.media ? { ...s.media, opacity: 1 } : s.media;
    return { ...s, media, colorway: [p.ground, p.light, p.accent], lyricColor: p.ink, transitionIn: "cut" };
  });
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
  return { ...plan, sections, typeSystem, sceneProgram, posterView: { poster, table, lines, duration, beats, subject, glyph, spelt: glyph ? speltTitle(title) : [], title: titleLook(table, poster.style, title, pictured), card, split, aspect, lamp } };
}

const plans = new WeakMap<DesignPlan, { lines: readonly LyricLine[]; analysis: AudioAnalysis | null | undefined; duration: number; title: string; split: string; out: PosterPlan }>();
const projects = new WeakMap<Project, Project>();

/**
 * The stage's state as a 音樂祭看板 has it on the wall. A sheet goes as a whole: the line that was just sung stays on it
 * until the next sheet is up. Only on the song's own clock: what an operator cues by hand is there exactly as long as they say.
 * `t` is the time the state was read at. (A live stage draws a little later than that: asked at the time it draws, the
 * next line would have begun while the state still says that nobody sings, and the wall would flash the picture.)
 */
export function posterState<S extends Pick<StageState, "mode" | "timed" | "lineIndex" | "sectionIndex" | "sectionHeld" | "among">>(project: Project | null, state: S, t: number): S {
  const view = posterViewOf(project?.plan);
  if (!view || !isTimed(state)) return state;
  const stage = { section: state.sectionIndex ?? sectionIndexAt(project!.plan, t), held: state.sectionHeld === true, among: state.among };
  const i = sheetLine(view.table, view.lines, view.duration, stage, state.lineIndex, t);
  return i == null || i === state.lineIndex ? state : { ...state, lineIndex: i };
}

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
  const output = normalizeOutput(project.output);
  const at = splitOf(output.lyricSafe);
  const aspect = output.width > 0 && output.height > 0 ? output.width / output.height : 16 / 9;
  const lamp = output.width > 0 && output.height > 0 ? boardPitch(output.width, output.height) / output.height : 1 / 54;
  const card = titleCardWindow(project);
  const split = `${at.join()}|${aspect.toFixed(4)}|${lamp.toFixed(5)}|${card?.join() ?? ""}`;
  let made = plans.get(plan);
  if (!made || made.lines !== lines || made.analysis !== project.analysis || made.duration !== duration || made.title !== title || made.split !== split) {
    made = { lines, analysis: project.analysis, duration, title, split, out: derive(plan, lines, duration, title, poster, at, aspect, lamp, card, beatsOf(project.analysis, duration)) };
    plans.set(plan, made);
  }
  const out = { ...project, plan: made.out } as Project;
  projects.set(project, out);
  return out as P;
}
