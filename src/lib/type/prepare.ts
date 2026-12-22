// One call from a stored plan + lyrics + canvas to a line's composition: prepare the line's text
// (the lyric layer's tokenizer, timing and emphasis), resolve its hint, compose it. The stage's
// type layer, the export, the 排版 editor's thumbnails and the tests all go through here.

import { prepareLine } from "../stage/lyrics/model";
import type { DesignPlan, LyricLine, TypeSystem } from "../types";
import type { PosterLook } from "../poster/state";
import { posterViewOf, type PosterView } from "../poster/view";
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

/** 歌名字卡 on a poster: the title fills the wall on the first section's ground. */
function titleLook(view: PosterView): PosterLook {
  const first = view.table.sections[0] ?? view.table.lines.find((l) => l != null)!;
  return { ...first, layout: view.poster.style === "labels" ? "labels" : "fill", side: 0, tall: 0.86, beat: 0, block: false, shape: 0 };
}

export interface ComposeProjectOptions {
  duration: number;
  songTitle?: string;
  /** compose the generated version (no editor edits): the A/B comparison */
  generated?: boolean;
}

export interface ProjectLineComposition {
  comp: Composition;
  res: LineResolution;
  key: string;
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
  const look = view ? (view.lines === lines ? view.table.lines[index] : titleLook(view)) : null;
  if (look) {
    const sheet = { lt, lineId: lines[index].id, hint: res.hint, system, canvas, ctx: res.ctx, look };
    return { comp: composePosterLine({ ...sheet, measure }), res, key: posterKey(sheet) };
  }
  const input = { lt, lineId: lines[index].id, hint: res.hint, system, canvas, ctx: res.ctx, measure };
  return { comp: composeLine(input), res, key: composeKey(input) };
}
