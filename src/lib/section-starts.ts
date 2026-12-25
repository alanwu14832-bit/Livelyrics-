// Where a section begins (round 46). The words' own times mark many of them, and a singer comes in a little after the
// bar's first beat or a little before it. A picture that changed there changed between two beats, and what goes dark on
// the last beat before a chorus went dark ON the chorus' first one. Here every section after the first begins on the bar
// it belongs to, for a new design and for one that was saved long ago alike. Every line stays in the section it was
// designed for. Pure; asked again it moves nothing.

import { barAt, barsOf, type Bars } from "./audio/bars";
import { lineAnchor } from "./timeline";
import type { AudioAnalysis, DesignPlan, LyricLine } from "./types";

/** A mark this far behind a bar line was meant to be on it: as much of a bar, and as many seconds at most… */
const BEHIND = { bar: 0.4, most: 1 } as const;
/** …and this far before one: the pickup is sung, the section begins with the bar. */
const BEFORE = { bar: 0.35, most: 1.2 } as const;
/** Nearer than this to its place it is there already (s). */
const NEAR = 0.03;
/** A move makes no section shorter than this (s), or than it was (the designer merges what is under two seconds). */
const LEAST = 2.5;
/** Beats that can be counted on: as many of them, found this surely (the wall's own bars ask for the same, groove.ts). */
const SURE = { beats: 8, confidence: 0.45 } as const;
/** The bars are counted with the sections' own starts, so moving those can move a bar: asked again this often at most. */
const ROUNDS = 5;

const round3 = (x: number) => Math.round(x * 1000) / 1000;

type Span = { start: number; end: number };

/** Every place a mark at `t` may have meant, the likeliest first: the bar line by it, then the beat by it. */
function placesFor(t: number, bars: Bars, beats: readonly number[]): number[] {
  const out: number[] = [];
  const line = bars.starts[barAt(bars, t + Math.min(BEFORE.bar * bars.length, BEFORE.most))];
  if (t - line <= Math.min(BEHIND.bar * bars.length, BEHIND.most)) out.push(line);
  let near = beats[0];
  for (const b of beats) if (Math.abs(b - t) < Math.abs(near - t)) near = b;
  if (Math.abs(near - t) <= bars.length / 8 + 1e-6) out.push(near);
  return out.map((x) => (Math.abs(x - t) <= NEAR ? t : round3(x))).filter((x) => x > 0);
}

/**
 * The same sections, each after the first on its bar (or, in the middle of one, on its beat). The very same array when
 * nothing has to move, when the song has no beats to go by, or when no answer holds good. `known`: the song's bars when
 * they are counted already and these sections have no say in them (shift.ts).
 */
export function onBars<T extends Span>(
  sections: readonly T[],
  analysis: AudioAnalysis | null | undefined,
  lines: readonly LyricLine[],
  duration: number,
  known: Bars | null = null,
): readonly T[] {
  const beats = Array.isArray(analysis?.beats) ? analysis.beats.filter((b) => Number.isFinite(b)) : [];
  if (!analysis || sections.length < 2 || beats.length < SURE.beats || !(analysis.bpmConfidence >= SURE.confidence)) return sections;
  const anchors = lines.map((_, i) => lineAnchor(lines as LyricLine[], i, duration)).filter((a): a is number => a != null);
  let now: readonly T[] = sections;
  for (let round = 0; round < ROUNDS; round++) {
    const bars = known ?? barsOf(analysis, now);
    if (!bars) return sections;
    const next = sections.map((s) => ({ ...s }));
    for (let i = 1; i < next.length; i++) {
      const was = sections[i].start;
      const room = [sections[i - 1].end - sections[i - 1].start, sections[i].end - was].map((long) => Math.min(LEAST, long) - 1e-6);
      const at = placesFor(now[i].start, bars, beats).find(
        (x) =>
          x - next[i - 1].start >= room[0] &&
          sections[i].end - x >= room[1] &&
          // (no line may change sides: its look was made for the section it is sung in)
          !anchors.some((a) => a >= Math.min(x, was) && a < Math.max(x, was)),
      );
      next[i].start = at ?? was;
      next[i - 1].end = next[i].start;
    }
    if (next.every((s, i) => s.start === now[i].start)) return next.every((s, i) => s.start === sections[i].start) ? sections : now;
    now = next;
  }
  return sections;
}

/** A saved song's design with its sections on their bars: the very same plan when nothing has to move. */
export function planOnBars(plan: DesignPlan, analysis: AudioAnalysis | null | undefined, lines: readonly LyricLine[], duration: number): DesignPlan {
  const had = plan.sections;
  if (!Array.isArray(had) || had.length < 2 || had.some((s, i) => !Number.isFinite(s?.start) || !Number.isFinite(s?.end) || (i > 0 && s.start < had[i - 1].start))) return plan;
  const sections = onBars(had, analysis, lines, duration);
  return sections === had ? plan : { ...plan, sections: sections as DesignPlan["sections"] };
}
