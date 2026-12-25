// 歌詞偏移 (round 46): what the operator's offset moves, and what stays with the music.
//
// The offset is there because the words come too late or too early: their file was timed to another recording, or the
// singer likes to read a little ahead. It used to be added to the song's clock, and with the words it moved everything
// that is drawn by that clock: every drum the wall answered, every bar a poster turned on, every step of a model came
// that much off the music, all evening. Now the clock is the song's own and the words are moved instead, so whoever
// draws reads this project and the song's time (`songState` in stage/protocol.ts).
//
// The design's sections were made around those words. A small offset leaves them where the music changes; a large one
// (another intro) takes them along, onto the bar nearest to where they then belong. Every line keeps the section it was
// designed for either way. Pure; the same project and offset give the same object.

import { barsOf } from "./audio/bars";
import { onBars } from "./section-starts";
import { lineAnchor } from "./timeline";
import type { CueNote, DesignPlan, LyricLine, Project, SectionDesign } from "./types";

/** The most the words can be moved either way (s). */
export const OFFSET_LIMIT = 10;
/** The offset that counts: 手動切換 has none (what is cued by hand, or by a timecode, has its own time). */
export const offsetIn = (mode: "track" | "live", offset: number): number => (mode === "track" ? offset : 0);
/** Up to here the words are only early or late, and the song's sections were right (s). */
const STAYS = 0.6;
/** A cue from this long before a section's start (s) until it begins is about that section. */
const CUED = 0.5;

const lineMoved = (line: LyricLine, by: number): LyricLine => ({
  ...line,
  start: line.start == null ? null : line.start - by,
  end: line.end == null ? null : line.end - by,
  ...(line.words ? { words: line.words.map((w) => ({ ...w, start: w.start - by, end: w.end - by })) } : {}),
});

function sectionsMoved(had: readonly SectionDesign[], project: Project, lines: LyricLine[], by: number): readonly SectionDesign[] {
  if (had.length < 2) return had;
  const duration = project.meta?.duration || project.analysis?.duration || had[had.length - 1].end || 0;
  const first = had[0].start;
  const over = Math.max(first, duration);
  const moved = had.map((s, i) => (i === 0 ? first : Math.min(over, Math.max(first, s.start - by))));
  let starts: number[];
  if (Math.abs(by) <= STAYS) {
    const anchors = lines.map((_, i) => lineAnchor(lines, i, duration)).filter((a): a is number => a != null);
    starts = [];
    had.forEach((s, i) => {
      const lo = Math.min(moved[i], s.start);
      const hi = Math.max(moved[i], s.start);
      const crossed = i > 0 && anchors.some((a) => a >= lo && a < hi);
      starts.push(i === 0 ? first : Math.max(starts[i - 1], crossed ? moved[i] : s.start));
    });
  } else {
    // (sections that are now over before the song begins, or that it ends before, have no bar to look for)
    let from = 0;
    while (from + 1 < moved.length && moved[from + 1] <= first) from++;
    let to = from + 1;
    while (to < moved.length && moved[to] < over) to++;
    const within = moved.slice(from, to).map((start, k) => ({ start, end: moved[from + k + 1] ?? over }));
    // (the bars are the music's: as they were counted before anything was moved)
    const placed = onBars(within, project.analysis, lines, duration, barsOf(project.analysis, had));
    starts = moved.map((t, i) => placed[i - from]?.start ?? t);
  }
  if (starts.every((t, i) => t === had[i].start)) return had;
  return had.map((s, i) => ({ ...s, start: starts[i], end: starts[i + 1] ?? Math.max(s.end, starts[i]) }));
}

function planMoved(plan: DesignPlan, project: Project, lines: LyricLine[], by: number): DesignPlan {
  const had = Array.isArray(plan.sections) ? plan.sections : [];
  const sections = sectionsMoved(had, project, lines, by);
  const cueMoved = (cue: CueNote): CueNote => {
    const of = had.findIndex((s) => cue.time >= s.start - CUED && cue.time <= s.start + 0.05);
    return { ...cue, time: Math.max(0, cue.time + (of >= 0 ? sections[of].start - had[of].start : -by)) };
  };
  return { ...plan, sections: sections as SectionDesign[], ...(Array.isArray(plan.cues) ? { cues: plan.cues.map(cueMoved) } : {}) };
}

/** (asked again on every frame, for one offset at a time) */
const made = new WeakMap<object, { by: number; project: Project }>();

/** The project with its words `offset` seconds earlier (negative: later) on the song's own clock. Without an offset, the very same one. */
export function movedBy<P extends Project | null>(project: P, offset: number): P {
  if (!project || !offset || !Number.isFinite(offset)) return project;
  const by = Math.min(OFFSET_LIMIT, Math.max(-OFFSET_LIMIT, offset));
  const known = made.get(project);
  if (known?.by === by) return known.project as P;
  const lines = (project.lyrics?.lines ?? []).map((line) => lineMoved(line, by));
  const moved: Project = {
    ...project,
    ...(project.lyrics ? { lyrics: { ...project.lyrics, lines } } : {}),
    ...(project.plan ? { plan: planMoved(project.plan, project, lines, by) } : {}),
  };
  made.set(project, { by, project: moved });
  return moved as P;
}
