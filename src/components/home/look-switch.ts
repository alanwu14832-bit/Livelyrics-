// 整批換風格 (round 44): which songs of a list change their look, going through them one at a time, what 復原
// takes back, and what is said about it. One at a time because a song's first poster is chosen away from the
// ones beside it in the library, so the songs before it must have theirs. The page hands in the request.

import { errorText, saidNo } from "@/lib/error-text";
import type { Look } from "@/lib/poster/spec";
import { isUnknownWall, stillWears, unknownWall } from "@/lib/poster/worn";
import type { CardStill, ProjectSummary } from "@/lib/types";

/** This many songs in a row refused: the connection or the server is gone, the rest would fail too. */
export const GIVE_UP_AFTER = 3;
/** An answer that got lost is asked for once more, after this long. */
const AGAIN_MS = 500;

export const LOOK_NAME: Record<Look, string> = { poster: "看板", cinema: "電影感" };
export const otherLook = (look: Look): Look => (look === "poster" ? "cinema" : "poster");

/** What a song's wall shows, as the library knows it. */
export const lookOfSong = (p: Pick<ProjectSummary, "look">): Look => (p.look?.poster ? "poster" : "cinema");

const settled = (p: ProjectSummary): boolean => !!p.hasPlan && p.status !== "processing";

/** The designed songs of a list by what their wall shows, and those that are being processed right now. */
export function countLooks(songs: readonly ProjectSummary[]): Record<Look, number> & { busy: number } {
  const of = (look: Look) => songs.filter((p) => settled(p) && lookOfSong(p) === look).length;
  return { poster: of("poster"), cinema: of("cinema"), busy: songs.filter((p) => p.status === "processing").length };
}

/** The songs that change when the list goes over to `look`, in its order. */
export const songsToSwitch = (songs: readonly ProjectSummary[], look: Look): ProjectSummary[] => songs.filter((p) => settled(p) && lookOfSong(p) !== look);

/** A song in one of its looks: work on it moves its date and makes it another picture, a change of the whole library's look does not. */
const inLook = (p: ProjectSummary, look: Look): string => `${p.id}@${p.updatedAt}@${look}`;

/** A picture of the wall with its words, made in the browser; the server's rough frames are PNGs. */
export const isStill = (thumb: string | undefined): thumb is string => !!thumb?.startsWith("data:image/jpeg");

/**
 * The stills the cards have shown on this page: a song that gets its look back gets its picture back too
 * (the server alone can only make a rough one).
 */
export class StillMemory {
  private readonly stills = new Map<string, Pick<CardStill, "url" | "model">>();

  /** Keep what the cards show now, but for the server's rough frames. */
  see(songs: readonly ProjectSummary[]): void {
    for (const p of songs) if (isStill(p.thumb)) this.stills.set(inLook(p, lookOfSong(p)), { url: p.thumb, ...(p.thumbModel ? { model: p.thumbModel } : {}) });
  }

  /** The still of a song in a look it does not wear now, with the date of the song it is of. */
  of(song: ProjectSummary, look: Look): CardStill | undefined {
    const still = this.stills.get(inLook(song, look));
    return still && { ...still, updatedAt: song.updatedAt };
  }
}

type SongAsked = Pick<ProjectSummary, "id" | "title" | "updatedAt">;

/** What a press of the button gave to which songs. */
export interface Undo {
  look: Look;
  /** by id: what a song wore then (`wallPicks`), or `unknownWall` where the answer got lost */
  given: Readonly<Record<string, string>>;
  /** the press before it, as long as nobody knows whether this one changed anything */
  before?: Undo;
}

/** One press of the button, until its last song. */
export interface SwitchJob {
  look: Look;
  /** 復原: the way back it goes; null = the main button */
  back: Undo | null;
  /** its songs, in the list's order */
  ids: readonly string[];
  /** what they were given so far, over several goes (繼續), as in `Undo` */
  given: Readonly<Record<string, string>>;
  /** those that were refused so far, each with what was said last */
  failed: SwitchReport["failed"];
  /** those 復原 left alone: somebody has picked another poster since */
  theirs: SwitchReport["theirs"];
}

export const newJob = (songs: readonly ProjectSummary[], look: Look, back: Undo | null = null): SwitchJob => ({ look, back, ids: songs.map((p) => p.id), given: {}, failed: [], theirs: [] });

export interface SwitchReport {
  /** what the songs that changed wear now (`wallPicks`), by id */
  changed: Record<string, string>;
  /** `lost`: there was no answer, so it may have changed all the same */
  failed: (SongAsked & { why: string; lost: boolean })[];
  theirs: SongAsked[];
  /** the songs after GIVE_UP_AFTER refusals in a row were not asked for */
  gaveUp: boolean;
}

/** What a song answered: what it wears now, and whether it changed (it may have had the look already: another window was first). */
export interface SwitchAnswer {
  wall: string;
  changed: boolean;
  /** it still has the other look: it was left alone, as somebody's own pick */
  theirs?: boolean;
}

/**
 * Change the songs one after the other. Where an answer got lost the change perhaps did not: the song is asked once
 * more and says how it stands. A refusal is noted and the next song goes on. `onSong` hears of each song before it
 * is asked, and what came of the ones before it.
 */
export async function switchSongs(
  songs: readonly ProjectSummary[],
  send: (song: ProjectSummary) => Promise<SwitchAnswer>,
  { onSong, stopped, againMs = AGAIN_MS }: { onSong?: (song: ProjectSummary, index: number, soFar: SwitchReport) => void; stopped?: () => boolean; againMs?: number } = {},
): Promise<SwitchReport> {
  const ask = async (song: ProjectSummary): Promise<SwitchAnswer> => {
    try {
      return await send(song);
    } catch (err) {
      if (saidNo(err)) throw err;
      await new Promise((r) => setTimeout(r, againMs));
      const answer = await send(song);
      return { ...answer, changed: !answer.theirs };
    }
  };
  const report: SwitchReport = { changed: {}, failed: [], theirs: [], gaveUp: false };
  let refused = 0;
  for (const [i, song] of songs.entries()) {
    if (stopped?.()) return report;
    if (refused >= GIVE_UP_AFTER) return { ...report, gaveUp: true };
    onSong?.(song, i, report);
    const { id, title, updatedAt } = song;
    try {
      const { changed, wall, theirs } = await ask(song);
      if (changed) report.changed[id] = wall;
      else if (theirs) report.theirs.push({ id, title, updatedAt });
      refused = 0;
    } catch (err) {
      report.failed.push({ id, title, updatedAt, why: errorText(err, "伺服器沒有正常回應。"), lost: !saidNo(err) });
      refused += 1;
    }
  }
  return report;
}

/** The songs 復原 takes back: those that still wear what they were given. A poster somebody has picked since is theirs. */
export const givenSongs = (songs: readonly ProjectSummary[], undo: Undo | null): ProjectSummary[] =>
  undo ? songs.filter((p) => lookOfSong(p) === undo.look && stillWears(p, undo.given[p.id])) : [];

/** The job after a go at it. A song without an answer may have changed all the same, so it counts as given something. */
export function jobAfter(job: SwitchJob, went: SwitchReport): SwitchJob {
  const lost = went.failed.filter((f) => f.lost && !job.given[f.id]).map((f) => [f.id, unknownWall(f)]);
  return {
    ...job,
    given: { ...job.given, ...Object.fromEntries(lost), ...went.changed },
    failed: [...new Map([...job.failed, ...went.failed].map((f) => [f.id, f])).values()],
    theirs: [...job.theirs, ...went.theirs],
  };
}

/**
 * …and the way back: a press starts its own, 繼續 adds to it, 復原 uses it up. While no song has said that it changed
 * the press before it is kept as well (`undoNow`); one that was refused all along leaves it as it is.
 */
export function undoAfter(before: Undo | null, job: SwitchJob): Undo | null {
  const given = Object.values(job.given);
  if (job.back) {
    // (another window's press may have come in between: its way back is not this one's to use up)
    if (before?.look !== job.back.look) return before;
    const left = Object.entries(before.given).filter(([id]) => isUnknownWall(job.given[id] ?? "@"));
    return left.length ? { look: before.look, given: Object.fromEntries(left) } : null;
  }
  if (!given.length) return before;
  return { look: job.look, given: job.given, ...(before && given.every(isUnknownWall) ? { before } : {}) };
}

/** The way back in the middle of a go, `asking` being the song that is asked now: should the page go away, that one changes all the same. */
export const undoMeanwhile = (before: Undo | null, job: SwitchJob, soFar: SwitchReport, asking: SongAsked): Undo | null =>
  undoAfter(before, jobAfter(job, { ...soFar, failed: [...soFar.failed, { ...asking, why: "", lost: true }] }));

/** The way back as the list has it by now: the last press's, or the one before it where that press changed nothing after all. */
export function undoNow(songs: readonly ProjectSummary[], undo: Undo | null): Undo | null {
  if (!undo?.before) return undo;
  const { before, look, given } = undo;
  return givenSongs(songs, undo).length ? { look, given } : before;
}

const UNDO_KEY = "livelyrics:look-undo";
/** (where the browser keeps nothing, a private window: until the page is loaded again) */
let kept: string | null = null;

/** The last run's way back, kept in this browser: it is still there after a reload, or tomorrow. */
export function readUndo(): Undo | null {
  let text = kept;
  try {
    text = window.localStorage.getItem(UNDO_KEY);
  } catch {
    /* the copy above */
  }
  try {
    return asUndo(JSON.parse(text ?? "null"));
  } catch {
    return null;
  }
}

/** A usable way back from what the browser kept. */
function asUndo(raw: unknown): Undo | null {
  const { look, given, before } = (raw ?? {}) as Partial<Undo>;
  if ((look !== "poster" && look !== "cinema") || !given || typeof given !== "object" || !Object.values(given).every((x) => typeof x === "string")) return null;
  const older = asUndo(before);
  return { look, given, ...(older ? { before: older } : {}) };
}

export function writeUndo(undo: Undo | null): void {
  kept = undo && JSON.stringify(undo);
  try {
    if (kept) window.localStorage.setItem(UNDO_KEY, kept);
    else window.localStorage.removeItem(UNDO_KEY);
  } catch {
    /* the copy above */
  }
}

/** This many songs are named for one reason. */
const NAMED = 4;

/** Why songs were refused, a line for each reason: 「〈A〉、〈B〉：…」. */
export function refusalLines(failed: readonly { title: string; why: string }[]): string[] {
  const songs = new Map<string, string[]>();
  for (const { title, why } of failed) songs.set(why, [...(songs.get(why) ?? []), `〈${title}〉`]);
  return [...songs].map(([why, names]) => `${names.slice(0, NAMED).join("、")}${names.length > NAMED ? `等 ${names.length} 首` : ""}：${why}`);
}

/** What a job came to so far, in one or two sentences: `n` songs have the look, `missing` do not. */
export function reportText({ look, back }: Pick<SwitchJob, "look" | "back">, n: number, missing: number, gaveUp = false): string {
  // (never 「6 首都」: that is a capital city)
  const why = gaveUp ? `連續 ${GIVE_UP_AFTER} 首歌都沒有成功，先停下來。` : "";
  if (!n) return `${back ? "沒有換回來" : "一首歌都沒有換"}。${why}`;
  if (!missing) return `${n} 首歌${n > 1 ? "都" : ""}${back ? "換回原本的畫面" : `換成${LOOK_NAME[look]}`}了。`;
  return `${back ? "換回" : "換了"} ${n} 首，還有 ${missing} 首沒有${back ? "換回來" : "換"}。${why}`;
}
