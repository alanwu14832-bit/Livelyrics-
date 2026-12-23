// A section's strips (音樂祭看板: the sheet of the section before is still being covered) are drawn only while the
// song plays into it. After a jump, on a loop's next pass and in a song that stands still the wall is the section's at once.

export interface SectionRun {
  section: number | null;
  /** song time of the last frame (s) */
  t: number;
  /** the song has just played from the section before into this one */
  crossed: boolean;
}

/** One frame further. */
export function stepRun(run: SectionRun, section: number | null, t: number, playing: boolean): void {
  if (section !== run.section) run.crossed = run.section != null && t > run.t && t - run.t < 0.5;
  // (a jump within the section; the tenth of a second is the clock settling)
  else if (t < run.t - 0.1 || t - run.t > 0.5) run.crossed = false;
  if (!playing) run.crossed = false;
  run.section = section;
  run.t = t;
}
