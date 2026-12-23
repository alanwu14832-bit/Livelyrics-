// 整批換風格 (round 44): which songs of a list change their look, going through them one at a time, what 復原
// takes back, and what is said about it. One at a time because a song's first poster is chosen away from the
// ones beside it in the library, so the songs before it must have theirs. The page hands in the request.

import { errorText, saidNo } from "@/lib/error-text";
import type { Look } from "@/lib/poster/spec";
import type { ProjectSummary } from "@/lib/types";

/** This many songs in a row refused: the connection or the server is gone, the rest would fail too. */
export const GIVE_UP_AFTER = 3;
/** An answer that got lost is asked for once more, after this long. */
const AGAIN_MS = 500;

export const LOOK_NAME: Record<Look, string> = { poster: "看板", cinema: "電影感" };
export const otherLook = (look: Look): Look => (look === "poster" ? "cinema" : "poster");

/** What a song's wall shows, as the library knows it. */
export const lookOfSong = (p: Pick<ProjectSummary, "look">): Look => (p.look?.poster ? "poster" : "cinema");

/** …by name: the poster's style and inks (「print/ember」), or 「cinema」. */
export const wallName = ({ look }: Pick<ProjectSummary, "look">): string => (look?.poster ? `${look.poster}/${look.inks}` : "cinema");

/** …with every other pick of that poster: what a song was given, and still wears while nobody has picked anything else. */
export const wallPicks = (p: Pick<ProjectSummary, "look">): string => [wallName(p), ...(p.look?.poster && p.look.picks ? [p.look.picks] : [])].join("/");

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
  private readonly stills = new Map<string, string>();

  /** Keep what the cards show now, but for the server's rough frames. */
  see(songs: readonly ProjectSummary[]): void {
    for (const p of songs) if (isStill(p.thumb)) this.stills.set(inLook(p, lookOfSong(p)), p.thumb);
  }

  /** The still of a song in a look it does not wear now, with the date of the song it is of. */
  of(song: ProjectSummary, look: Look): { url: string; updatedAt: string } | undefined {
    const url = this.stills.get(inLook(song, look));
    return url ? { url, updatedAt: song.updatedAt } : undefined;
  }
}

/** One press of the button, until its last song. */
export interface SwitchJob {
  look: Look;
  /** it is 復原 */
  back: boolean;
  /** its songs, in the list's order */
  ids: readonly string[];
  /** what the songs were given so far, over several goes (繼續), by id: `wallPicks`, or `unanswered` */
  given: Readonly<Record<string, string>>;
}

type SongAsked = Pick<ProjectSummary, "id" | "title" | "updatedAt">;

/** What a song was given whose answer got lost is not known: it counts while nobody works on the song (a run leaves its date alone). */
const unanswered = (song: Pick<ProjectSummary, "updatedAt">): string => `@${song.updatedAt}`;

export interface SwitchReport {
  /** what the songs that changed wear now (`wallPicks`), by id */
  changed: Record<string, string>;
  /** `lost`: there was no answer, so it may have changed all the same */
  failed: (SongAsked & { why: string; lost: boolean })[];
  /** the songs after GIVE_UP_AFTER refusals in a row were not asked for */
  gaveUp: boolean;
}

/**
 * Change the songs one after the other; `send` answers with what a song wears now, and whether it changed (it may
 * have had the look already: another window was first). Where the answer got lost the change perhaps did not: the
 * song is asked once more and says how it stands. A refusal is noted and the next song goes on. `onSong` hears of
 * each song before it is asked, and what came of the ones before it.
 */
export async function switchSongs(
  songs: readonly ProjectSummary[],
  send: (song: ProjectSummary) => Promise<{ changed: boolean; wall: string }>,
  { onSong, stopped, againMs = AGAIN_MS }: { onSong?: (song: ProjectSummary, index: number, soFar: SwitchReport) => void; stopped?: () => boolean; againMs?: number } = {},
): Promise<SwitchReport> {
  const ask = async (song: ProjectSummary) => {
    try {
      return await send(song);
    } catch (err) {
      if (saidNo(err)) throw err;
      await new Promise((r) => setTimeout(r, againMs));
      return { ...(await send(song)), changed: true };
    }
  };
  const report: SwitchReport = { changed: {}, failed: [], gaveUp: false };
  let refused = 0;
  for (const [i, song] of songs.entries()) {
    if (stopped?.()) return report;
    if (refused >= GIVE_UP_AFTER) return { ...report, gaveUp: true };
    onSong?.(song, i, report);
    try {
      const { changed, wall } = await ask(song);
      if (changed) report.changed[song.id] = wall;
      refused = 0;
    } catch (err) {
      const { id, title, updatedAt } = song;
      report.failed.push({ id, title, updatedAt, why: errorText(err, "伺服器沒有正常回應。"), lost: !saidNo(err) });
      refused += 1;
    }
  }
  return report;
}

/** What the last press of the button gave to which songs. */
export interface Undo {
  look: Look;
  given: Readonly<Record<string, string>>;
}

/** The songs 復原 takes back: those that still wear what they were given. A poster somebody has picked since is theirs. */
export const givenSongs = (songs: readonly ProjectSummary[], undo: Undo | null): ProjectSummary[] =>
  undo ? songs.filter((p) => lookOfSong(p) === undo.look && [wallPicks(p), unanswered(p)].includes(undo.given[p.id])) : [];

/** The job after a go at it: a song without an answer may have changed all the same, so it counts as given something. */
export function jobAfter(job: SwitchJob, went: SwitchReport): SwitchJob {
  const lost = went.failed.filter((f) => f.lost && !job.given[f.id]).map((f) => [f.id, unanswered(f)]);
  return { ...job, given: { ...job.given, ...Object.fromEntries(lost), ...went.changed } };
}

/** …and the way back: a press starts its own, 繼續 adds to it, 復原 uses it up; a go that changed nothing leaves the last one. */
export function undoAfter(before: Undo | null, job: SwitchJob, went: SwitchReport): Undo | null {
  if (!Object.keys(went.changed).length) return before;
  const given = job.back ? Object.fromEntries(Object.entries(before?.given ?? {}).filter(([id]) => !Object.hasOwn(went.changed, id))) : job.given;
  return Object.keys(given).length ? { look: job.back ? otherLook(job.look) : job.look, given } : null;
}

/** The way back in the middle of a go, `asking` being the song that is asked now: should the page go away, that one changes all the same. */
export function undoMeanwhile(before: Undo | null, job: SwitchJob, soFar: SwitchReport, asking: SongAsked): Undo | null {
  if (job.back) return undoAfter(before, job, soFar);
  return { look: job.look, given: jobAfter(job, { ...soFar, failed: [...soFar.failed, { ...asking, why: "", lost: true }] }).given };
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
    const { look, given } = JSON.parse(text ?? "null") as Partial<Undo>;
    return (look === "poster" || look === "cinema") && !!given && typeof given === "object" && Object.values(given).every((x) => typeof x === "string") ? { look, given } : null;
  } catch {
    return null;
  }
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
