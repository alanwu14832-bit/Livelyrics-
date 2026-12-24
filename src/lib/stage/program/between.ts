// 專屬畫面，換段的那一下 (round 46): the way a picture goes from one state of the song into the next.
//
// A program knows four states (uMode 0 rest, 1 build, 2 release, 3 turn) and how far its section has come
// (uSectionProgress). A section change used to count uMode up or down between the two and to hand over the new
// section's progress at once. In a composed picture that undid the build on the very beat it had been leading to: the
// subject had grown for a whole pre-chorus, fell back to a verse's size on the chorus's first frame, and only then
// opened. Now:
// - a build goes *up* into its release: the picture stays as far as it had come and opens from there;
// - everything else closes the old state first and then goes on as the new one, on the beat where the music arrives;
// - no state ever shows another one's progress (a chorus at the end of itself, a bridge already fallen apart);
// - where the words change sides, what stands opposite them changes with the state, at one point of it (`goesOverAt`):
//   on the beat where the music arrives, and in the dark where it lets go (runtime.ts).
//
// The composer's pictures carry their own text in the plan (songs saved since round 23 hold it), so what they need for
// that is put into the text as it is read (`composedCode`): between 2.1 and 2.5 uMode is a build that opens. At the
// whole numbers every picture is what it was. Pure.

import { steadied } from "./steady";

/** The composer's words for "how open" and "how far built up" (composer.ts, stageGrammar and layT). */
const OPEN = "smoothstep(1.5, 2.0, uMode)";
const BUILT = "step(0.5, uMode) * (1.0 - step(1.5, uMode)) * smoothstep(0.0, 1.0, uSectionProgress)";
const GROWN = "(OPEN() * (1.0 + 0.2 * ESC()) + 0.45 * BUILD())";
/** …and for how much of the brush's stroke is written: across the section, so a chorus began with an empty sheet. */
const STROKE = "0.08 + 0.92 * smoothstep(0.0, 0.7, uSectionProgress)";

const swap = (code: string, a: string, b: string) => code.split(a).join(b);

/**
 * A composed picture's code that can go from a build straight into its release (null: this is not one of the composer's).
 * uMode 2.5 − 0.4·x is open by x and still built up as far as uSectionProgress says; a chorus's brush lands whole.
 */
export function composedCode(code: string): string | null {
  if (!code.includes(`float OPEN() { return ${OPEN}`) || !code.includes(`float BUILD() { return ${BUILT}; }`) || !code.includes(GROWN)) return null;
  let out = swap(code, OPEN, `(${OPEN} * (1.0 - 2.5 * max(uMode - 2.1, 0.0) * step(uMode, 2.5)))`);
  out = swap(out, BUILT, "(step(0.5, uMode) * (1.0 - step(1.5, uMode)) + step(2.05, uMode) * (1.0 - step(2.5, uMode))) * smoothstep(0.0, 1.0, uSectionProgress)");
  out = swap(out, GROWN, "max(OPEN() * (1.0 + 0.2 * ESC()), 0.45 * BUILD())");
  // (…and what two of its forms do with the drums and with an opening chorus: steady.ts)
  return steadied(swap(out, `min(uParams.x, ${STROKE})`, `min(uParams.x, max(${STROKE}, OPEN()))`));
}

export interface ProgramState {
  /** uMode, uSectionProgress, uSection */
  mode: number;
  sectionProgress: number;
  section: number;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => x * x * (3 - 2 * x);
const unsmooth = (y: number) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp01(y)) / 3);

/** uMode where a picture that opens with smoothstep(1.5, 2.0, uMode) is open by x. */
const opened = (x: number) => 1.5 + 0.5 * unsmooth(x);
/** …where a composed one is open by x and has kept what it built. */
const lifted = (x: number) => 2.5 - 0.4 * Math.max(0.01, x);

/** Of a change (eased): how long a composed release takes to be all the way open; to close; and a build to go back. */
const OPENS = 0.9;
const CLOSES = 0.6;
const SINKS = 0.5;
/** The end of a build has the size of a release this far open (0.45 of the growth, 0.375 in the last chorus, which grows by 1.2). */
const BUILT_AS = 0.375;

/**
 * Where in a change (eased) the old state has given way to the new one: with the beat where the music arrives, else in the
 * middle of it. A composed picture has nothing that must switch between rest, build and release: it always closes softly.
 */
const givesWayAt = (from: number, to: number, cut: number, composed: boolean): number =>
  composed && from !== 3 && to !== 3 ? (from === 2 ? CLOSES : SINKS) : smooth(clamp01(cut));

/**
 * …and where the words' room goes over, when it is another one: a program asks which half of the wall the words are in and
 * puts its subject into the other, so the subject cannot be halfway across. Moved along with the words' box it stayed
 * where it had been until the box was past the middle: a chorus opened on its old side, and an eighth of a second after
 * the beat, large and lit by then, it was on the other. It goes over with the first beat where the music arrives, where
 * a release opens and where a state goes on as itself; else as soon as the old state has closed.
 */
export function goesOverAt(from: number, to: number, cut: number, composed: boolean): number {
  if (!(cut > 0) || from === to || (composed && to === 2 && from < 2)) return 0;
  return givesWayAt(from, to, cut, composed);
}

/** The progress of a change (0–1) as its numbers go by it. */
export const eased = (p: number): number => smooth(clamp01(p));

/**
 * The state at `p` (0–1, the change's own progress) between two sections of one program. `cut`: where in the change what
 * cannot be halfway switches (0 = with the first beat). `composed`: the picture's code went through `composedCode`.
 */
export function stateBetween(prev: ProgramState, cur: ProgramState, p: number, cut: number, composed: boolean): ProgramState {
  if (!(p < 1)) return { mode: cur.mode, sectionProgress: cur.sectionProgress, section: cur.section };
  const e = eased(p);
  const from = prev.mode;
  const to = cur.mode;
  const was = prev.sectionProgress;
  const is = cur.sectionProgress;
  if (from === to) return { mode: to, sectionProgress: lerp(was, is, e), section: cur.section };

  if (to === 2 && from < 2 && composed) {
    // it opens from the first frame on, and the clock of the new section comes in once it is open
    const x = Math.min(1, e / OPENS);
    const sectionProgress = lerp(was, is, clamp01((e - OPENS) / (1 - OPENS)));
    if (from === 0) return { mode: opened(x), sectionProgress, section: cur.section };
    return { mode: lifted(lerp(BUILT_AS * smooth(clamp01(was)), 1, x)), sectionProgress, section: cur.section };
  }

  const g = givesWayAt(from, to, cut, composed);
  if (e < g) {
    const x = e / g;
    // (the last chorus is larger than the others by its number: a composed one keeps it while it closes)
    const section = composed ? prev.section : cur.section;
    // a turn stays what it is until it is over, and what was built for a release waits for it
    if (from === 3 || to === 2) return { mode: from, sectionProgress: from === 0 ? was * (1 - x) : was, section };
    return { mode: from === 2 ? opened(1 - x) : from, sectionProgress: was * (1 - x), section };
  }
  const y = g < 1 ? (e - g) / (1 - g) : 1;
  if (to === 2) {
    // (code that knows a build in the composer's way goes on from the size it had)
    const x = from === 1 ? lerp(BUILT_AS * smooth(clamp01(was)), 1, y) : y;
    return { mode: opened(Math.max(0.01, x)), sectionProgress: is, section: cur.section };
  }
  return { mode: to, sectionProgress: composed && to !== 3 ? is * y : is, section: cur.section };
}
