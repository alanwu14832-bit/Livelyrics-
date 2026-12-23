// 歌名字卡 (round 38): the song's title, set as a card during the intro, before the first line is sung.
//
// The card is not a picture and not a separate renderer: it is one synthetic lyric line whose text is
// the title (the artist rides as its second-language line), composed by the song's own type system
// with the `title-card` recipe. So it is drawn with real fonts (every character is right, whatever
// the script), in the song's typographic voice, through the same painter, legibility guarantee and
// LED safety pass as every sung line.
//
// When: from TITLE_CARD_IN seconds into the song until a little before the first timed line, for at
// most TITLE_CARD_HOLD seconds; never when the intro is shorter than TITLE_CARD_MIN. A song whose
// lines are not timed (cued live) shows it for the first seconds, and the first cue replaces it like
// any next line. Off unless the song turned it on (`output.titleCard`), so a show's existing songs do
// not change.

import type { DesignPlan, TypeLine, TypeSystem } from "@/lib/schema";
import type { LyricLine, Project, ProjectOutput } from "@/lib/types";
import { posterShown } from "../poster/colors";
import { BREATH } from "../poster/spec";

/** The synthetic line's id: never a real line's (real ids are "l0", "l1", …). */
export const TITLE_CARD_LINE_ID = "__title-card";
/** The index the type layer gives the card among its active compositions (a real line is ≥ 0). */
export const TITLE_CARD_INDEX = -1;
/** Seconds into the song when the card enters. */
export const TITLE_CARD_IN = 0.8;
/** The longest the card stays (s). */
export const TITLE_CARD_HOLD = 8;
/** The card has left this long before the first sung line (s). */
export const TITLE_CARD_GAP = 1;
/** An intro too short to hold the card this long shows none (s). */
export const TITLE_CARD_MIN = 2.5;
/** A title longer than this is not a card (it would be a paragraph). */
export const TITLE_CARD_MAX_CHARS = 40;
const ARTIST_MAX_CHARS = 48;

const oneLine = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** 歌名字卡 is on for this song. */
export function titleCardEnabled(output: Pick<ProjectOutput, "titleCard"> | null | undefined): boolean {
  return output?.titleCard === true;
}

/** What the card says: the title, and the artist under it when there is one. Null when there is no usable title. */
export function titleCardText(project: Pick<Project, "meta"> | null | undefined): { title: string; artist: string } | null {
  const title = oneLine(project?.meta?.title);
  if (!title || Array.from(title).length > TITLE_CARD_MAX_CHARS) return null;
  const artist = oneLine(project?.meta?.artist);
  return { title, artist: Array.from(artist).length <= ARTIST_MAX_CHARS ? artist : "" };
}

/** The first sung line's start (the earliest timed line with text), or null when no line is timed. */
function firstSungAt(lines: readonly LyricLine[] | null | undefined): number | null {
  let first: number | null = null;
  for (const l of lines ?? []) {
    if (!l || typeof l.text !== "string" || !l.text.trim()) continue;
    if (typeof l.start !== "number" || !Number.isFinite(l.start)) continue;
    if (first == null || l.start < first) first = l.start;
  }
  return first;
}

type Carded = Pick<Project, "meta" | "lyrics" | "output" | "analysis"> & Partial<Pick<Project, "plan">>;

/** The breath between the card and the first line. A 音樂祭看板 needs none: its card gives way to the first sheet. */
const gapOf = (project: Carded): number => (posterShown(project.plan) ? 0 : TITLE_CARD_GAP);

/**
 * When the card is on screen, in song time: [in, out], or null when this song shows none (switched
 * off, no title, an intro too short).
 */
export function titleCardWindow(project: Carded | null | undefined): [number, number] | null {
  if (!project || !titleCardEnabled(project.output) || !titleCardText(project)) return null;
  const first = firstSungAt(project.lyrics?.lines);
  const duration = project.meta?.duration || project.analysis?.duration || 0;
  const limit = first != null ? first - gapOf(project) : duration > 0 ? duration : Number.POSITIVE_INFINITY;
  let out = Math.min(limit, TITLE_CARD_IN + TITLE_CARD_HOLD);
  // (no picture of a poster comes up for less than a breath)
  if (first != null && posterShown(project.plan) && first - out < BREATH) out = first;
  return out - TITLE_CARD_IN >= TITLE_CARD_MIN ? [TITLE_CARD_IN, out] : null;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** One line for the console's switch: when the card shows for this song, or why it cannot (繁中). */
export function titleCardNote(project: Carded | null | undefined): string {
  const about = "前奏時顯示歌名與團名，第一句歌詞之前會退場。";
  if (!project) return about;
  const title = oneLine(project.meta?.title);
  if (!title) return "這首歌沒有歌名，沒有東西可以顯示。";
  if (Array.from(title).length > TITLE_CARD_MAX_CHARS) return `歌名超過 ${TITLE_CARD_MAX_CHARS} 個字，不適合做成字卡。`;
  const w = titleCardWindow({ ...project, output: { ...project.output, titleCard: true } as ProjectOutput });
  if (!w) return `第一句歌詞太早開始（前奏不到 ${Math.ceil(TITLE_CARD_IN + TITLE_CARD_MIN + gapOf(project))} 秒），這首歌不會顯示字卡。`;
  if (!titleCardEnabled(project.output)) return about;
  const text = titleCardText(project);
  return `${clock(w[0])} 到 ${clock(w[1])} 顯示「${title}」${text?.artist ? `與「${text.artist}」` : ""}，用這首歌自己的字型。`;
}

/** The card is what the words' layer shows at song time `t`: inside its window and no lyric line is current. */
export function titleCardShowing(project: Carded | null | undefined, t: number, lineIndex: number | null | undefined): boolean {
  if (typeof lineIndex === "number") return false;
  const w = titleCardWindow(project);
  return !!w && Number.isFinite(t) && t >= w[0] && t < w[1];
}

export interface TitleCardLine {
  plan: DesignPlan & { typeSystem: TypeSystem };
  lines: LyricLine[];
}

/**
 * The card is the intro's only words, so it is set larger than a sung line: the type layer tries
 * these scales in order and keeps the first whose drawing stays inside the lyric safe area.
 */
export const TITLE_CARD_SCALES: readonly number[] = [1.8, 1.5, 1.25, 1];

const cards = new WeakMap<TypeSystem, Map<string, TitleCardLine>>();

/**
 * The plan and the one-line lyric the type system composes the card from: the song's own system
 * (fonts, voice, colours, parameters) with a single `title-card` line and no per-section overrides.
 * `scale` enlarges the whole card (the editor's own scale). Memoised per type system, text and scale,
 * so the composer's own caches hold from frame to frame.
 */
export function titleCardLine(plan: DesignPlan & { typeSystem: TypeSystem }, text: { title: string; artist: string }, window: readonly [number, number], scale = 1): TitleCardLine {
  const key = `${text.title}\n${text.artist}\n${window[0]}\n${window[1]}\n${scale}`;
  let held = cards.get(plan.typeSystem);
  const hit = held?.get(key);
  if (hit && hit.plan.sections === plan.sections) return hit;
  const hint: TypeLine = { lineId: TITLE_CARD_LINE_ID, recipe: "title-card", emphasis: [], orientation: "h", energy: 0.6, motionWord: "", seed: 1, ...(scale !== 1 ? { edit: { scale } } : {}) };
  const line: LyricLine = { id: TITLE_CARD_LINE_ID, text: text.title, ...(text.artist ? { translation: text.artist } : {}), start: window[0], end: window[1] };
  const card: TitleCardLine = { plan: { ...plan, typeSystem: { ...plan.typeSystem, lines: [hint], sections: [] } }, lines: [line] };
  if (!held || held.size > 12) cards.set(plan.typeSystem, (held = new Map()));
  held.set(key, card);
  return card;
}
