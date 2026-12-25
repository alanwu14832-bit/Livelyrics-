// Test helpers: a lyric line as the sheet of a poster sets it, on the demo song's plan (no browser, letters measured
// approximately). Used by the tests of the layouts (type/poster.test.ts) and of what the music does on them
// (poster/strips.test.ts, poster/signs.test.ts).

import type { Poster, PosterStyle } from "../../poster/spec";
import { posterTable, type PosterLook } from "../../poster/state";
import { createDemoPlan, DEMO_DURATION } from "../../stage/demo";
import type { LyricLine, LyricSafeArea } from "../../types";
import type { CanvasSpec, Composition, ResolvedHint, ResolvedTypeSystem } from "../model";
import { composePosterLine, posterFaces, type PosterInput } from "../poster";
import { prepareLineText } from "../prepare";
import { approxMeasure } from "../text";
import { VOICES } from "../vocab";

export const PLAN = createDemoPlan();
export const PARAMS = { ...VOICES["title-sequence"].params, texture: 0, ornament: 0 };
export const safe = (top: number, right: number, bottom: number, left: number): LyricSafeArea => ({ top, right, bottom, left });
export const EVEN = safe(0.05, 0.05, 0.05, 0.05);
export const SIZES = [
  [1920, 1080],
  [1080, 1920],
  [3840, 1080],
] as const;

/** Lines five seconds apart. */
export const timed = (texts: readonly string[]): LyricLine[] => texts.map((text, i) => ({ id: `l${i}`, text, start: 4 + i * 5, end: null }));

export function hint(over: Partial<ResolvedHint> = {}): ResolvedHint {
  return { recipe: "poster", emphasis: [], orientation: "h", energy: 0.5, motionWord: "", seed: 1, dx: 0, dy: 0, scale: 1, rotate: 0, enter: "auto", exit: "auto", color: "auto", escalate: false, motion: null, ...over };
}
export function systemOf(style: PosterStyle): ResolvedTypeSystem {
  const f = posterFaces(style, 0.85);
  return { voice: "title-sequence", params: PARAMS, color: "solid", fonts: { cjk: f.cjk, latin: f.latin }, weight: f.weight, ornaments: [], seal: "" };
}
/** (every other arrangement has something printed beside its words) */
export const posterOf = (style: PosterStyle, vary = 0, inks: Poster["inks"] = "ember"): Poster => ({ on: true, style, inks, subject: vary % 2 ? "none" : "umbrella", glyph: "", vary });

export function inputOf(style: PosterStyle, lines: readonly LyricLine[], index: number, look: PosterLook, canvas: CanvasSpec, over: Partial<ResolvedHint> = {}, emphasis: string[] = []): PosterInput {
  const lt = prepareLineText(lines, index, emphasis, DEMO_DURATION)!;
  return { lt, lineId: lines[index].id, hint: hint(over), system: systemOf(style), canvas, ctx: { lineIndex: index, lineCount: lines.length, sectionIndex: 0, sectionKind: "verse", sectionLabel: "", songTitle: "", first: false }, measure: approxMeasure, look };
}

export interface Sheet {
  look: PosterLook;
  canvas: CanvasSpec;
  comp: Composition;
  /** for a failure message */
  at: string;
}

/** Every line on the sheet its style gives it, on the three walls. */
export function sheetsOf(style: PosterStyle, lines: readonly LyricLine[], { vary = 0, inks = "ember" as Poster["inks"], sizes = SIZES as readonly (readonly [number, number])[], area = EVEN } = {}): Sheet[] {
  return posterTable(PLAN, lines, DEMO_DURATION, posterOf(style, vary, inks)).lines.flatMap((look, i) =>
    look
      ? sizes.map(([width, height]) => {
          const canvas = { width, height, safe: area };
          return { look, canvas, comp: composePosterLine(inputOf(style, lines, i, look, canvas)), at: `${style}/${look.layout} side ${look.side} seed ${look.seed} ${width}x${height} 「${lines[i].text}」` };
        })
      : []
  );
}
