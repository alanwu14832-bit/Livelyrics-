// One call from a stored plan + lyrics + canvas to a line's composition: prepare the line's text
// (the lyric layer's tokenizer, timing and emphasis), resolve its hint, compose it. The stage's
// type layer, the export, the 排版 editor's thumbnails and the tests all go through here.

import { prepareLine } from "../stage/lyrics/model";
import type { DesignPlan, LyricLine, TypeSystem } from "../types";
import { lineLook, type PosterLook } from "../poster/state";
import { posterViewOf } from "../poster/view";
import { composeKey, composeLine } from "./compose";
import { composePosterLine, posterKey } from "./poster";
import type { CanvasSpec, Composition, Measure } from "./model";
import { resolveLine, resolveSystem, type LineResolution } from "./resolve";
import { lineText, wordStartsOf, type LineText } from "./text";

export function prepareLineText(lines: readonly LyricLine[], index: number, emphasis: readonly string[], songDuration: number): LineText | null {
  const p = prepareLine(lines, index, { maxChars: 16, maxLines: 2, songDuration, emphasis });
  if (!p || !p.units.some((u) => u.kind === "cjk" || u.kind === "latin")) return null;
  return lineText(p.text, p.units, p.emphasis, p.translation, wordStartsOf(p.text, p.units, lines[index]?.words));
}

export interface ComposeProjectOptions {
  duration: number;
  songTitle?: string;
  /** compose the generated version (no editor edits): the A/B comparison */
  generated?: boolean;
  /** the section on stage, and whether the operator holds it (音樂祭看板: a line without a time gets its sheet from there) */
  stage?: { section: number | null; held?: boolean };
}

export interface ProjectLineComposition {
  comp: Composition;
  res: LineResolution;
  key: string;
}

/**
 * The hint a line is drawn with. A repeat takes over the nudge of the first time it is sung; where a 音樂祭看板 has
 * it on the other side of the wall it goes the other way, and across the whole wall it is not nudged at all. The
 * 排版 editor shows and starts from this one, not from the stored one.
 */
export function drawnHint(plan: DesignPlan & { typeSystem: TypeSystem }, lines: readonly LyricLine[], index: number, res: LineResolution, look?: PosterLook | null): LineResolution["hint"] {
  const view = posterViewOf(plan);
  if (!res.hint.dx || res.sourceIndex === index || !view || view.lines !== lines) return res.hint;
  const from = view.table.lines[res.sourceIndex];
  const to = look ?? view.table.lines[index];
  if (!from || !to || from.side === to.side) return res.hint;
  // (the halves of a tall wall lie over each other: sideways both stand in the same place)
  if (view.aspect < 0.8) return res.hint;
  return { ...res.hint, dx: from.side === -to.side ? -res.hint.dx : 0 };
}

/** The composition of line `index` of a plan with a type system (null for an empty line). */
export function composeProjectLine(plan: DesignPlan & { typeSystem: TypeSystem }, lines: readonly LyricLine[], index: number, canvas: CanvasSpec, measure: Measure, opts: ComposeProjectOptions): ProjectLineComposition | null {
  const res = resolveLine(plan, lines, index, { duration: opts.duration, songTitle: opts.songTitle, generated: opts.generated });
  if (!res) return null;
  const lt = prepareLineText(lines, index, res.hint.emphasis, opts.duration);
  if (!lt) return null;
  const system = resolveSystem(plan.typeSystem);
  // 音樂祭看板 (round 43): the line is a sheet of the flat look
  const view = posterViewOf(plan);
  // (a line that is not one of the song's is its title card)
  const own = view?.lines === lines;
  const look = view ? (own ? lineLook(view.table, index, { section: null, ...opts.stage, bare: opts.generated }) : view.title) : null;
  if (look) {
    // (the beats while the line is up, on the line's own clock)
    const { start } = lines[index];
    const last = lt.units.reduce((t, u) => Math.max(t, u.t1), 0);
    const beats = own && start != null ? view!.beats.filter((b) => b >= start - 1e-3 && b <= start + last).map((b) => b - start) : undefined;
    const sheet = { lt, lineId: lines[index].id, hint: drawnHint(plan, lines, index, res, look), system, canvas, ctx: res.ctx, look, beats };
    return { comp: composePosterLine({ ...sheet, measure }), res, key: posterKey(sheet) };
  }
  const input = { lt, lineId: lines[index].id, hint: res.hint, system, canvas, ctx: res.ctx, measure };
  return { comp: composeLine(input), res, key: composeKey(input) };
}
