// 整批換風格 (round 44): which songs of a list change their look, going through them one at a time, and
// what is said about it. One at a time because a song's first poster is chosen away from the ones beside it
// in the library, so the songs before it must have theirs. Pure: the page hands in the request.

import { errorText } from "@/lib/error-text";
import type { Look } from "@/lib/poster/spec";
import type { ProjectSummary } from "@/lib/types";

/** This many songs in a row refused: the connection or the server is gone, the rest would fail too. */
export const GIVE_UP_AFTER = 3;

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
const wall = (p: ProjectSummary, look: Look): string => `${p.id}@${p.updatedAt}@${look}`;

/**
 * The stills the cards have shown on this page: a song that gets its look back gets its picture back too
 * (the server alone can only make a rough one).
 */
export class StillMemory {
  private readonly stills = new Map<string, string>();

  /** Keep what the cards show now. (The server's rough frames, PNGs, are not worth keeping.) */
  see(songs: readonly ProjectSummary[]): void {
    for (const p of songs) if (p.thumb?.startsWith("data:image/jpeg")) this.stills.set(wall(p, lookOfSong(p)), p.thumb);
  }

  /** The still of a song in a look it does not wear now. */
  of(song: ProjectSummary, look: Look): string | undefined {
    return this.stills.get(wall(song, look));
  }
}

export interface SwitchReport {
  look: Look;
  /** the songs that changed, by id */
  changed: string[];
  failed: { id: string; title: string; why: string }[];
  /** the songs it did not come to, by id: it was stopped, or gave up */
  left: string[];
  gaveUp: boolean;
}

/** Change the songs one after the other. A refusal is noted and the next song goes on. */
export async function switchSongs(
  songs: readonly ProjectSummary[],
  look: Look,
  send: (song: ProjectSummary) => Promise<unknown>,
  { onSong, stopped }: { onSong?: (song: ProjectSummary, index: number) => void; stopped?: () => boolean } = {},
): Promise<SwitchReport> {
  const report: SwitchReport = { look, changed: [], failed: [], left: [], gaveUp: false };
  let refused = 0;
  for (const [i, song] of songs.entries()) {
    report.gaveUp = refused >= GIVE_UP_AFTER;
    if (report.gaveUp || stopped?.()) return { ...report, left: songs.slice(i).map((p) => p.id) };
    onSong?.(song, i);
    try {
      await send(song);
      report.changed.push(song.id);
      refused = 0;
    } catch (err) {
      report.failed.push({ id: song.id, title: song.title, why: errorText(err, "伺服器沒有正常回應。") });
      refused += 1;
    }
  }
  return report;
}

/** The same job after another go at its rest (繼續): what changed before still counts. */
export const goOn = (before: SwitchReport | undefined, went: SwitchReport): SwitchReport => (before ? { ...went, changed: [...before.changed, ...went.changed] } : went);

/** What a run came to, in one or two sentences. `back`: it was 復原. */
export function reportText({ look, changed, failed, left, gaveUp }: SwitchReport, back = false): string {
  const missing = failed.length + left.length;
  const n = changed.length;
  const why = gaveUp ? `連續 ${GIVE_UP_AFTER} 首都沒有成功，先停下來。` : "";
  if (!n) return `${back ? "沒有換回來" : "一首都沒有換"}。${why}`;
  if (!missing) return back ? `${n} 首都換回原本的畫面了。` : `${n} 首都換成${LOOK_NAME[look]}了。`;
  return `${back ? "換回" : "換了"} ${n} 首，還有 ${missing} 首沒有${back ? "換回來" : "換"}。${why}`;
}
