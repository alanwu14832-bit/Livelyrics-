"use client";

// 作品庫 (m7): a designed song without a saved key still (Project.thumb: songs designed before the
// design overview saved one, or never opened there) gets one rendered here, quietly, after the page
// settled — newest first, one at a time (the key still shares the style frames' WebGL queue), a few
// at a time, but every song whose look 整批換風格 just changed (round 44). Then, a few per visit, the songs
// whose picture shows a 立體主角 that has been made anew since (round 47). The renderer is loaded on demand so
// the home page stays light; the card shows the drawn palette artwork, the server's quick frame, or the old
// picture, until the still is ready.

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { Unreached, unreached } from "@/lib/error-text";
import type { Project, ProjectSummary, ProjectThumb } from "@/lib/types";
import { wallName } from "@/lib/poster/worn";
import { bakedLine } from "@/lib/stage/sculpture/baked/list";

/** At most this many stills are asked for at a time, and at most so many old pictures are made anew each time the page is opened. */
export const BACKFILL_MAX = 8;
const START_DELAY_MS = 1200;
/** without a connection: again after this long, then after twice as long, up to the last */
const AWAY_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

/** No picture, or only the server's quick frame of a new plan: a small PNG without the words (a still is a JPEG). */
const rough = (thumb: string | undefined): boolean => !thumb || thumb.startsWith("data:image/png");

/** The picture shows the song's 立體主角 as it was before its file was made (anew). */
function outdated(p: Pick<ProjectSummary, "wallModel" | "thumbModel">): boolean {
  const line = bakedLine(p.wallModel);
  return !!line && p.thumbModel !== line.v;
}
const wanting = (p: ProjectSummary): boolean => rough(p.thumb) || outdated(p);
/** Its picture can wait: there is a real one, and nobody has just given the song another look. */
const patient = (p: ProjectSummary, changed: ReadonlySet<string>): boolean => !rough(p.thumb) && !changed.has(p.id);

/**
 * A song as the list has it: once somebody works on it, or its wall goes over to the other look (which leaves
 * its date alone), the still that was made here is another picture's.
 */
const stamp = (p: Pick<ProjectSummary, "id" | "updatedAt" | "look">): string => `${p.id}@${p.updatedAt}@${wallName(p)}`;
const idOf = (stamped: string): string => stamped.slice(0, stamped.indexOf("@"));

/** The stamp the list gives a song that stands as `project` does. */
export function stampOf({ id, updatedAt, plan }: Pick<Project, "id" | "updatedAt" | "plan">): string {
  const poster = plan?.poster?.on ? plan.poster : null;
  return stamp({ id, updatedAt, look: poster ? { poster: poster.style, inks: poster.inks } : undefined });
}

/** The stills made on this page, by `stamp`. */
export type MadeStills = Readonly<Record<string, Pick<ProjectThumb, "url" | "model">>>;

/** A song as its card shows it: with the still that was made on this page, where the stored picture is a rough or an old one. */
export function withStill(p: ProjectSummary, made: MadeStills): ProjectSummary {
  const still = wanting(p) ? made[stamp(p)] : undefined;
  return still ? { ...p, thumb: still.url, thumbModel: still.model } : p;
}

/**
 * The cards that need a still, by `stamp`: designed, not in the middle of a run, no real one yet, then those with an
 * old one (newest first). All of `changed`, and `max` of the others; but of the old ones only what the `renewed` on
 * this visit leave of `max`, so that a list that is read again and again does not go through the whole library.
 */
export function thumbCandidates(projects: readonly ProjectSummary[], done: ReadonlySet<string>, changed: ReadonlySet<string> = new Set(), max = BACKFILL_MAX, renewed = 0): string[] {
  let room = max;
  let old = max - renewed;
  return projects
    .filter((p) => p.hasPlan && wanting(p) && p.status !== "processing" && !done.has(stamp(p)))
    .sort((a, b) => Number(rough(b.thumb)) - Number(rough(a.thumb)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .filter((p) => changed.has(p.id) || ((!patient(p, changed) || old-- > 0) && room-- > 0))
    .map(stamp);
}

/** tried this session (rendered, or failed: not retried until the next visit) */
const tried = new Set<string>();
const NONE: ReadonlySet<string> = new Set();

/** A song got another look, and the server has only its rough frame of it: it needs a still, also where one was made before. */
export function wantStill(song: ProjectSummary): void {
  if (wanting(song)) tried.delete(stamp(song));
}

/**
 * React: the stills rendered on this page, for `withStill`. The list may change while they are being
 * made (整批換風格 changes one song after the other): the loop that is going takes the new one up.
 */
export function useThumbBackfill(projects: readonly ProjectSummary[] | null, changed: ReadonlySet<string> = NONE, max = BACKFILL_MAX): MadeStills {
  const [made, setMade] = useState<MadeStills>({});
  /** the list as it is by now: the stills to make, the songs whose picture is only an old one, and every song as it stands */
  const list = useRef<{ wanted: string[]; old: ReadonlySet<string>; songs: ReadonlySet<string> }>({ wanted: [], old: NONE, songs: NONE });
  const work = useRef<{ stopped: boolean } | null>(null);
  /** the old pictures made anew since the page was opened */
  const renewed = useRef(0);

  useEffect(() => {
    list.current = {
      wanted: thumbCandidates(projects ?? [], tried, changed, max, renewed.current),
      old: new Set(projects?.filter((p) => patient(p, changed)).map(stamp)),
      songs: new Set(projects?.map(stamp)),
    };
    if (!list.current.wanted.length || work.current) return;
    const me = { stopped: false };
    work.current = me;
    const rest = () => {
      if (work.current === me) work.current = null;
    };
    const next = () => (me.stopped || document.visibilityState !== "visible" ? undefined : list.current.wanted.find((song) => !tried.has(song)));
    const make = async () => {
      await new Promise((r) => window.setTimeout(r, START_DELAY_MS));
      const { keyStill, sendThumb, stillHelps } = await import("@/components/process/key-still");
      let away = 0;
      for (let song = next(); song; song = next()) {
        const it = song;
        // the page was left, or the song wears another look by now: this picture can wait
        const waits = () => me.stopped || !list.current.songs.has(it);
        tried.add(it);
        try {
          const project = await api.getProject(idOf(it)).catch(unreached);
          away = 0;
          // (it changed a moment ago, here or in another window: the list will say how it stands now)
          if (stampOf(project) !== it) throw new Error("這首歌剛剛改過");
          if (!project.plan || !(await stillHelps(project))) continue;
          if (list.current.old.has(it)) renewed.current++;
          const still = await keyStill(project, () => !waits());
          if (still.program.state === "failed") continue;
          const picture = await sendThumb(project, still);
          if (picture && !me.stopped) setMade((m) => ({ ...m, [it]: picture }));
        } catch (err) {
          const offline = err instanceof Unreached;
          if (offline || waits()) tried.delete(it);
          else console.info("[Livelyrics] 作品庫縮圖沒有產生：", err);
          if (offline) await new Promise((r) => window.setTimeout(r, AWAY_MS[Math.min(away++, AWAY_MS.length - 1)]));
        }
      }
      rest();
    };
    void make().catch((err: unknown) => {
      rest();
      console.info("[Livelyrics] 作品庫縮圖沒有產生：", err);
    });
  }, [projects, changed, max]);

  // the page is left
  useEffect(
    () => () => {
      if (work.current) work.current.stopped = true;
      work.current = null;
    },
    [],
  );
  return made;
}
