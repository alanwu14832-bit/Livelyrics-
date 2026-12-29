// 專屬畫面 (phase 7): the per-frame values of the uniform contract for the live stage (StageEngine)
// and the export (OfflineStage), from the project, the resolved look and the song clock. Pure.

import { parseHex, type RGB } from "../color";
import type { ProgramDraw } from "../gl/renderer";
import type { Groove, LiveCount } from "../groove";
import type { StageLook } from "../resolve";
import type { SectionRange } from "../../timeline";
import type { Project } from "../../types";
import { barsOf } from "../../audio/bars";
import { RELATION_CODE, SECTION_KIND_CODE } from "./contract";
import { storedMonument } from "../monument/spec";
import { monumentPose, monumentSeed, type MonumentPose } from "../monument/state";
import { storedSculpture } from "../sculpture/stored";
import { openOf } from "../sculpture/pose";
import { posterFrame } from "../../poster/frame";
import { posterViewOf } from "../../poster/view";
import { handOver, NO_PLACE, type WordsPlace } from "../words-place";
import { eased, goesOverAt, stateBetween } from "./between";
import { activeProgram, canvasZone, planSection, programCode } from "./model";

export interface ProgramFrameInput {
  project: Project;
  look: StageLook;
  /** song time, seconds */
  t: number;
  /** 0..1 phase inside the beat and the beat counter */
  beat: number;
  beatIndex: number;
  /** the operator's master intensity (0..1.5) */
  master: number;
  /** where the words are and how much of them is on the wall (words-place.ts) */
  place: WordsPlace;
  typeAmt: number;
  /** 音樂祭看板: the line that is seen (null between lines, and while the words are off), and the title card in its place */
  lineIndex?: number | null;
  title?: boolean;
  /** …the operator holds the section on stage, or switched the words off */
  held?: boolean;
  muted?: boolean;
  /** …the section is held or goes round (保持段落, 循環段落): a 雕塑 comes after itself in it, whatever comes before it in the song */
  kept?: boolean;
  /** …the moment of the song the picture itself stands at, where that is not `t` (a frozen stage) */
  at?: number;
  /** …which is past this section: a frozen stage was sent back to it, and it stands there as it begins */
  begins?: boolean;
  /** …it is the picture that leaves in a change: the song's clock has run out of its section already, and it goes as it was */
  leaving?: boolean;
  /** …a live stage tells how long the section has been on it (s), and how open 立體主角 stood when it came (`openOf`; null: as the section before it in the song leaves it). Without this both go by the song's clock (a file) */
  came?: { ago: number; from: number | null } | null;
  /** …only these sections' lines are part of what is played (循環段落, a section somebody went to) */
  among?: SectionRange | null;
  /** …the song played into this section (false after a jump, on a loop's pass and while it stands still) */
  crossed?: boolean;
  /** …when the line and the section were read (a live stage draws a little later), and whether the song brings its lines by itself now */
  read?: number;
  running?: boolean;
  /** …the song time its picture follows, playing or paused (null = the song's clock is not what runs; a frozen stage holds it): the plates are cut on the song's bars, so every window shows the same */
  songAt?: number | null;
  /** …one picture that stands for the section (a thumbnail, a cover): the first of its plates */
  still?: boolean;
  /** …the picture's own clock (s) where it is not the song's */
  clock?: number;
  /** …what the music does to it now (groove.ts; null = it hears nothing), and, on a live stage, since when this sheet has been up on that clock and the bars that were counted there */
  groove?: Groove | null;
  /** …as much of that (0–1) as the operator leaves (default: the song's setting; the live stage slides from one to the other) */
  share?: number | null;
  up?: { at: number; now: number; count?: LiveCount | null } | null;
  /** program keys this stage switched off (compile failure, over budget) */
  disabled?: ReadonlySet<string>;
  color?: (hex: string) => RGB;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/**
 * The program draw for this frame, or null: no active program, the operator forced a built-in
 * scene (overrides.scene), or this stage switched the program off.
 */
export function programFrame(f: ProgramFrameInput): ProgramDraw | null {
  const plan = f.project.plan;
  const program = activeProgram(plan);
  if (!program || !plan) return null;
  // an operator scene override (1–9) shows that built-in scene — round 24 (N4): also when it is the
  // section's own planned scene (that key used to keep drawing the program: a no-op on the wall)
  if (f.look.sceneForced) return null;
  const planScene = f.look.section?.scene;
  if (f.look.section && planScene && f.look.scene !== planScene) return null;
  if (f.look.scene === "blackout") return null;
  const code = programCode(program);
  if (!code || f.disabled?.has(code.key)) return null;
  const color = f.color ?? parseHex;
  const s = planSection(plan, program, f.look.section, f.look.sectionIndex);
  const duration = f.project.meta?.duration || f.project.analysis?.duration || plan.sections[plan.sections.length - 1]?.end || 1;
  const sec = f.look.section;
  const at = f.at ?? f.t;
  const progress = sec ? (f.begins ? 0 : clamp01((at - sec.start) / Math.max(0.001, sec.end - sec.start))) : clamp01(at / duration);
  const hexes = (plan.keyVisual?.palette ?? []).map((p) => p?.hex).filter((h): h is string => typeof h === "string" && /^#[0-9a-f]{6}$/i.test(h));
  const pal = hexes.length ? hexes : [...f.look.colorway];
  const palette = [0, 1, 2, 3, 4, 5].map((i) => color(pal[Math.min(i, pal.length - 1)])) as ProgramDraw["palette"];
  const bpm = f.project.analysis?.bpm;
  const out = f.project.output;
  const aspect = out && out.width > 0 && out.height > 0 ? out.width / out.height : 16 / 9;
  const z = canvasZone(s.zone, aspect);
  return {
    key: code.key,
    code: code.code,
    composed: code.composed,
    songTime: at,
    songProgress: clamp01(at / Math.max(1, duration)),
    bar: ((((f.beatIndex % 4) + 4) % 4) + clamp01(f.beat)) / 4,
    tempo: typeof bpm === "number" && bpm > 0 ? bpm / 60 : 2,
    master: f.master,
    section: f.look.sectionIndex ?? 0,
    sectionKind: sec ? (SECTION_KIND_CODE[sec.kind] ?? 1) : 1,
    sectionEnergy: clamp01(sec?.energy ?? 0.5),
    sectionProgress: progress,
    mode: s.mode,
    params: s.params,
    ink: color(f.look.lyricColor),
    palette,
    zone: [z.x, 1 - (z.y + z.h), z.x + z.w, 1 - z.y],
    aspect,
    relation: RELATION_CODE[s.relation] ?? 0,
    ...wordsOf(f.place, f.typeAmt),
    turn: s.mode === 3 ? 1 : 0,
    sculpture: storedSculpture(program.sculpture),
    unfolding: program.sculpture ? unfolding(f, plan, program, s.params[0]) : undefined,
    monument: monumentOf(f, program, plan),
    poster: posterOf(f, plan),
  };
}

/** 立體主角 opens over a bar of the song, but not in less than this nor in more (s), and never over more than half of its section. */
const UNFOLDS = [1.6, 2] as const;
/** …and a section that opens it by more than this is cut to: it is framed for it with the first beat. */
const CUTS_IN = 0.5;

/**
 * 立體主角 where a section has just come (undefined: it is all as open as its section). A louder section's light is there
 * with the first beat, a chorus's framing too (and then its light and its colours at once with it, `cutsOver`), and the
 * model opens over the bar that follows. It used to do everything at once: a chorus came on while a chain fell through its
 * light and a balloon's edge ran over the wall, which is light, dark and light again in a few frames (the flash limiter
 * then takes the light back out of the chorus), and what was seen of the opening was a jump. The bar goes by at an even
 * pace: every part eases its own stretch of it, and eased twice a chain fell the height of the wall in a third of a second.
 */
function unfolding(f: ProgramFrameInput, plan: NonNullable<Project["plan"]>, program: NonNullable<ReturnType<typeof activeProgram>>, open: number): ProgramDraw["unfolding"] {
  const { section: sec, sectionIndex: i, change } = f.look;
  if (!sec || i == null || f.still || f.leaving || !change.arrives || !(change.seconds > 0)) return undefined;
  // A stage goes by what has been on its wall, and by its own time, which goes on where the song is paused. A file goes
  // by the song
  const came = f.came ?? (f.songAt != null && !f.kept ? { ago: f.songAt - sec.start, from: null } : null);
  const from = came?.from ?? (i > 0 ? openOf(planSection(plan, program, plan.sections[i - 1], i - 1).params[0]) : null);
  if (!came || from == null || !(came.ago >= 0)) return undefined;
  const bpm = f.project.analysis?.bpm;
  const bar = typeof bpm === "number" && bpm > 0 ? 240 / bpm : UNFOLDS[1];
  const x = came.ago / Math.min(Math.max(UNFOLDS[0], Math.min(UNFOLDS[1], bar)), (sec.end - sec.start) / 2);
  const to = openOf(open);
  // (what closes does so with the change, also where the music hardly falls)
  return x < 1 && to > from ? { parts: lerp(from, to, x), ...(to - from > CUTS_IN ? { frame: open } : {}) } : undefined;
}

/**
 * What the words take of the picture: their box, how much of them is up, and the place of the line before them. On the
 * live stage the picture is made before the words are, and gets this once they are up (StageEngine.ts): with the frame
 * before's, a chorus had the last line's dark over its subject for one more frame.
 */
export function wordsOf(place: WordsPlace, amount: number): Pick<ProgramDraw, "typeBox" | "typeAmt" | "typeOver"> {
  const typeAmt = clamp01(amount);
  // (nothing on the wall, no box: a program may ask for either)
  const p = typeAmt >= 0.002 && place.box ? place : NO_PLACE;
  return { typeBox: p.box ?? [0, 0, 0, 0], typeAmt, typeOver: handOver(p) };
}

/** 音樂祭看板 (round 43): the sheet under the words (null = the song has no poster). */
function posterOf(f: ProgramFrameInput, plan: NonNullable<Project["plan"]>): ProgramDraw["poster"] {
  const view = posterViewOf(plan);
  if (!view) return null;
  return posterFrame({ groove: f.groove, level: f.share ?? f.project.output?.groove, up: f.up, bars: f.songAt != null ? barsOf(f.project.analysis, plan.sections) : null, picked: f.songAt ?? undefined, still: f.still, view, plan, sectionIndex: f.look.sectionIndex ?? null, lineIndex: f.lineIndex ?? null, held: f.held, muted: f.muted, among: f.among, crossed: f.crossed, t: f.t, read: f.read, running: f.running, clock: f.clock, beat: clamp01(f.beat), beatIndex: f.beatIndex, master: f.master, title: f.title, color: f.color });
}

/** 雕塑畫面 (round 42): the piece and where the song has it now (null = the program's own picture). */
function monumentOf(f: ProgramFrameInput, program: NonNullable<ReturnType<typeof activeProgram>>, plan: NonNullable<Project["plan"]>): ProgramDraw["monument"] {
  const piece = storedMonument(program.monument);
  if (!piece) return null;
  const bpm = f.project.analysis?.bpm;
  // the beats of the song's grid; without one, its tempo (or 100 a minute) on the song clock
  const at = f.at ?? f.t;
  const beats = f.project.analysis?.beats?.length ? f.beatIndex + clamp01(f.beat) : (at * (typeof bpm === "number" && bpm > 0 ? bpm : 100)) / 60;
  const t = f.leaving && f.look.section ? Math.min(at, f.look.section.end) : at;
  return { piece, pose: monumentPose(plan, f.look.sectionIndex ?? null, t, f.kept === true), beats, seed: monumentSeed(f.project.id ?? "") };
}

const blendPose = (a: MonumentPose, b: MonumentPose, t: number): MonumentPose => ({ open: lerp(a.open, b.open, t), lit: lerp(a.lit, b.lit, t), back: lerp(a.back, b.back, t), surge: lerp(a.surge, b.surge, t) });

/** How far a subject's parts stand open in this picture (0–1). */
export const openness = (pd: ProgramDraw): number => pd.unfolding?.parts ?? openOf(pd.params[0]);

/** The lookKey of a slot drawn with a program (the mode and parameters are part of the look). */
export function programLookKey(base: string, pd: ProgramDraw | null): string {
  return pd ? `${base}|p:${pd.key}:${pd.mode}:${pd.params.map((v) => v.toFixed(2)).join(",")}` : base;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRgb = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const lerp4 = (a: readonly number[], b: readonly number[], t: number): [number, number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)];

/** Where in a transition that lets go a mode that cannot be tweened switches: behind the flash's peak, else mid-sweep. (Where the music arrives it switches with the first beat: 0.) */
export const MODE_CUT: Record<number, number> = { 1: 0.5, 2: 0.12, 3: 0.5, 4: 0.5 };

/**
 * Round 18 (M1): a section change between two states of the *same* program is one render, not a
 * cross-fade of two (which showed the planet / sun / slab twice where the composition has one).
 * The parameters, the section energy and the colours tween (eased) from the outgoing state to the
 * incoming one; the mode and how far the section has come go the way between.ts says (what cannot be
 * halfway switches at `cut`: with the first beat, or behind the transition's flash / sweep), and the
 * words' zone with them where it is in another part of the wall (else it tweens too), and in the dark
 * (`movesDark`); the clocks and the words are the incoming state's. Where the music arrives with the
 * words on another side it is no change at all but a cut (`cutsOver`): the new state, whole, from the
 * first beat on. The same goes for a subject that is framed anew with that beat.
 */
export function blendProgramDraw(prev: ProgramDraw, cur: ProgramDraw, progress: number, cut = 0.5): ProgramDraw {
  const p = clamp01(progress);
  if (p >= 1 || cutsOver(prev, cur, cut)) return cur;
  const e = eased(p);
  const composed = cur.composed === true;
  const at = roomOf(prev) === roomOf(cur) ? null : goesOverAt(prev.mode, cur.mode, cut, composed);
  return {
    ...cur,
    // (a 雕塑 has its place for the whole song, and a sheet of 看板 is another picture)
    master: at == null || cur.monument || cur.poster ? cur.master : cur.master * movesDark(e, at),
    ...stateBetween(prev, cur, p, cut, composed),
    sectionEnergy: lerp(prev.sectionEnergy, cur.sectionEnergy, e),
    params: lerp4(prev.params, cur.params, e),
    ink: lerpRgb(prev.ink, cur.ink, e),
    palette: cur.palette.map((c, i) => lerpRgb(prev.palette[i] ?? c, c, e)) as ProgramDraw["palette"],
    zone: at == null ? lerp4(prev.zone, cur.zone, e) : e >= at ? cur.zone : prev.zone,
    turn: prev.turn === cur.turn ? cur.turn : lerp(prev.turn ?? 0, cur.turn ?? 0, e),
    // (a chorus that is taken back while its subject opens: it closes from where it stands, not from wide open)
    ...(prev.unfolding && !cur.unfolding && prev.section !== cur.section ? { unfolding: { parts: lerp(prev.unfolding.parts, openOf(cur.params[0]), e) } } : {}),
    // the piece's curve is one over the whole song; only a cue out of song order has something to blend
    ...(prev.monument && cur.monument ? { monument: { ...cur.monument, pose: blendPose(prev.monument.pose, cur.monument.pose, e) } } : {}),
  };
}

type InRoom = Pick<ProgramDraw, "zone" | "aspect" | "composed" | "sculpture">;

/**
 * Where the words' zone leaves room for a subject: in the other half of the wall, or over / under a band of words (on a
 * tall wall every zone is one, `canvasZone`). A model finds it by this rule (sculpture/pose.ts, `stageRoom`), and a
 * picture that Claude wrote may ask for it any way it likes, for it is told that the zone is in one of the four and never
 * on its way (contract.ts). A composed picture asks for the half alone on a wide wall, however wide the band is
 * (composer.ts, `focalUv`).
 */
function roomOf({ zone: [x0, y0, x1, y1], aspect = 16 / 9, composed, sculpture }: InRoom): "left" | "right" | "over" | "under" {
  if (aspect < 0.8 || (x1 - x0 >= 0.6 && !(composed && !sculpture))) return y0 + y1 > 1 ? "under" : "over";
  // (a band over the whole wall has its middle at 0.5: that is the right half, on the graphics card too)
  return x0 + x1 < 1 - 1e-6 ? "right" : "left";
}

/**
 * Where the music lets go, a subject that has to be on the other side of the words goes there as a moving lamp does, in
 * the dark: its light goes out while the old state closes, and comes up where it lands. It used to go at full light in
 * the middle of the change: a ring of a chorus drew in, still lit, jumped across and lit that side up, which is light and
 * dark four or five times over the same half second.
 */
const movesDark = (e: number, at: number): number => {
  if (!(at > 0)) return 1;
  const x = e < at ? 1 - e / at : at < 1 ? (e - at) / (1 - at) : 1;
  return x * x * (3 - 2 * x);
};

/**
 * The subject goes to another part of the wall, and it goes with the first beat (`cut` 0). Then it lands there as it is
 * going to be, in its size, its light and its colours: a cut. Brought over as it had stood and opened there, it went
 * dark on the one side, lit up on the other and swept its edges outward in the tenth of a second after: light, dark and
 * light again over half the wall where the beat is one change. (A 雕塑 has its place for the whole song and goes nowhere:
 * it opens as it always does.)
 *
 * So does one that is framed anew with the beat (`unfolding`, a chorus's 立體主角): only its parts take their time. With
 * its light and its colours on their way behind the new framing, a lantern stood there for three frames as large as the
 * chorus and as green as the verse, and then went to blue, which is far darker: a flash of green ahead of every chorus.
 */
export const cutsOver = (prev: InRoom, cur: InRoom & Pick<ProgramDraw, "monument" | "unfolding">, cut: number): boolean =>
  !(cut > 0) && !cur.monument && (cur.unfolding?.frame != null || roomOf(prev) !== roomOf(cur));

/**
 * Both slots of a transition draw the same program (the case `blendProgramDraw` merges). Round 41: a model that would
 * have to be in another part of the wall is not one picture: such a change is two under the compositor's transition.
 */
export function sameProgram(prev: { program?: ProgramDraw | null } | null | undefined, cur: { program?: ProgramDraw | null }): boolean {
  if (prev?.program?.sculpture && cur.program?.sculpture && roomOf(prev.program) !== roomOf(cur.program)) return false;
  return !!prev?.program && !!cur.program && prev.program.key === cur.program.key && (prev.program.sculpture ?? null) === (cur.program.sculpture ?? null) && (prev.program.monument?.piece ?? null) === (cur.program.monument?.piece ?? null);
}

/** The colours of a merged slot: the scene uniforms tween like the program's. */
export function blendSlotColors<T extends { bg: RGB; primary: RGB; accent: RGB }>(prev: T, cur: T, progress: number): T {
  const p = clamp01(progress);
  const e = p * p * (3 - 2 * p);
  return { ...cur, bg: lerpRgb(prev.bg, cur.bg, e), primary: lerpRgb(prev.primary, cur.primary, e), accent: lerpRgb(prev.accent, cur.accent, e) };
}
