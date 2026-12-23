"use client";

// 整批換風格 (round 44): a button in the header of a list of songs (作品庫, a band's 作品) and its sheet. Every
// designed song goes over to 音樂祭看板, or back to 電影感, one after the other: the sheet shows them all as small
// pictures that turn as their turn comes, and their cards follow. 停止 (or Esc) ends the run after the song it is
// at; 復原 takes back exactly the songs of the last run. The designs are not touched, there is no Claude and no
// charge. Open consoles of this browser hear of it as they do of a pick on the overview.

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InsetGroup, ListRow, ProgressBar, SegmentedControl, Sheet, cx } from "@/components/ui";
import { SwatchesIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { announcePlan } from "@/lib/console/link";
import type { Look } from "@/lib/poster/spec";
import { wallPicks } from "@/lib/poster/worn";
import type { ProjectSummary } from "@/lib/types";
import { countLooks, givenSongs, isStill, jobAfter, LOOK_NAME, lookOfSong, newJob, otherLook, readUndo, refusalLines, reportText, songsToSwitch, StillMemory, switchSongs, undoAfter, undoMeanwhile, undoNow, writeUndo, type SwitchJob, type SwitchReport, type Undo } from "./look-switch";
import { ProjectArt } from "./ProjectArt";
import { wantStill } from "./thumb-backfill";

const LOOKS = [
  { value: "poster", label: "音樂祭看板", caption: "平塗的底色、撐滿牆面的大字。每首歌照它的歌詞和曲風選一張，排在附近的歌盡量不重複；選過看板的歌拿回原本那張。" },
  { value: "cinema", label: "電影感", caption: "照每首歌的設計方案：有光影和空間的畫面，歌詞排在留白裡。看板會留著，之後換回來還是同一張。" },
] as const satisfies readonly { value: Look; label: string; caption: string }[];

/** The stills the cards have shown, and the songs that changed, while the site is open: a song may be looked at in between. */
const stills = new StillMemory();
const changedHere = new Set<string>();

/** A run is through: every page that shows a list reads it again (the one that began it may be gone by then). */
export const LOOKS_CHANGED = "livelyrics:looks-changed";

type Phase = { kind: "choose" } | { kind: "running"; job: SwitchJob; at: number; song: ProjectSummary; stopping: boolean } | { kind: "done"; job: SwitchJob; report: SwitchReport };

export interface LookRuns {
  /** a run is going through the page's songs */
  running: boolean;
  /** the songs that changed since the site was opened: each needs a new still, however many they are */
  changed: ReadonlySet<string>;
  /** ask before reading the list: null = not now, else whether its answer may still be shown (no run began meanwhile) */
  mayLoad: () => (() => boolean) | null;
  turn: (running: boolean) => void;
  note: (song: ProjectSummary) => void;
}

/** What a page with a LookSwitch keeps: the list it reads must not undo what a run has just shown. */
export function useLookRuns(): LookRuns {
  const [running, setRunning] = useState(false);
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set(changedHere));
  /** counts the beginnings and the ends: odd while a run goes on */
  const turns = useRef(0);
  const mayLoad = useCallback(() => {
    const at = turns.current;
    return at % 2 ? null : () => turns.current === at;
  }, []);
  const turn = useCallback((on: boolean) => {
    turns.current += 1;
    setRunning(on);
  }, []);
  const note = useCallback((song: ProjectSummary) => {
    changedHere.add(song.id);
    wantStill(song);
    setChanged(new Set(changedHere));
  }, []);
  return { running, changed, mayLoad, turn, note };
}

/** The songs of a run, small: those that have the look by now, the one that is getting it, and the rest behind a veil. */
function ContactSheet({ songs, look, at }: { songs: readonly ProjectSummary[]; look: Look; at?: string }) {
  const [columns, corner] = songs.length > 24 ? ["grid-cols-8", "rounded-[4px]"] : songs.length > 8 ? ["grid-cols-6", "rounded-[6px]"] : ["grid-cols-4", "rounded-md"];
  return (
    <ul aria-hidden="true" className={cx("grid gap-1.5", columns)} data-testid="look-switch-songs">
      {songs.map((p) => {
        const there = lookOfSong(p) === look;
        return (
          <li
            key={p.id}
            data-there={there || undefined}
            className={cx("min-w-0 bg-fill-3 outline-2 outline-offset-1 transition-opacity duration-300 motion-reduce:transition-none", corner, p.id === at ? "outline-tint" : "outline-transparent", !there && p.id !== at && "opacity-35")}
          >
            {/* (keyed by the look: the new picture fades in) */}
            <ProjectArt key={there ? "new" : "old"} id={p.id} palette={p.palette} thumb={p.thumb} placeholderIconSize={0} className={cx("aspect-video transition-opacity duration-300 motion-reduce:transition-none starting:opacity-0", corner)} />
          </li>
        );
      })}
    </ul>
  );
}

export function LookSwitch({
  songs,
  where,
  onSong,
  onRunning,
}: {
  /** the list as its cards show it, in its order */
  songs: readonly ProjectSummary[];
  /** whose songs these are, as a sentence begins: 「作品庫」 */
  where: string;
  /** a song changed: what the library says about it now */
  onSong: (song: ProjectSummary) => void;
  onRunning: (running: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [look, setLook] = useState<Look>("poster");
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  /** (read when the sheet opens: another page or an earlier visit may have made it) */
  const [undo, setUndo] = useState<Undo | null>(null);
  const stop = useRef(false);
  const going = useRef(false);
  const main = useRef<HTMLButtonElement>(null);
  // the page was left: the song that is being changed is the last one
  useEffect(() => () => void (stop.current = true), []);
  // a step takes the button away that was pressed (停止, 復原, 繼續): the focus goes to the main one, not to the page behind
  useEffect(() => {
    const dialog = main.current?.closest("dialog");
    if (open && dialog && !dialog.contains(document.activeElement)) main.current?.focus();
  }, [open, phase.kind]);

  const count = countLooks(songs);
  const designed = count.poster + count.cinema;
  if (designed < 2 && !open) return null;

  /** One go at a job: all of it, or with 繼續 the songs that are left. */
  const run = async (list: readonly ProjectSummary[], job: SwitchJob) => {
    if (!list.length || going.current) return;
    going.current = true;
    stop.current = false;
    stills.see(songs);
    onRunning(true);
    const first = job.ids.length - list.length;
    const before = undoNow(songs, readUndo());
    const report = await switchSongs(
      list,
      async (song) => {
        const { changed, summary, plan } = await api.switchLook(song.id, job.look, { still: stills.of(song, job.look), given: job.back?.given[song.id] });
        onSong(summary);
        // (also when it had the look by now: a console may not have heard of it, and one that has changes nothing)
        announcePlan(song.id, plan);
        return { changed, wall: wallPicks(summary), theirs: lookOfSong(summary) !== job.look };
      },
      {
        onSong: (song, i, soFar) => {
          // (kept song by song: somebody in a hurry reloads the page in the middle of it)
          writeUndo(undoMeanwhile(before, job, soFar, song));
          setPhase({ kind: "running", job, at: first + i, song, stopping: false });
        },
        stopped: () => stop.current,
      },
    );
    const now = jobAfter(job, report);
    const next = undoAfter(before, now);
    writeUndo(next);
    setUndo(next);
    setPhase({ kind: "done", job: now, report });
    going.current = false;
    onRunning(false);
    window.dispatchEvent(new Event(LOOKS_CHANGED));
  };

  const running = phase.kind === "running" ? phase : null;
  const done = phase.kind === "done" ? phase : null;
  const todo = songsToSwitch(songs, look);
  const last = undoNow(songs, undo);
  const given = givenSongs(songs, last);
  const takeBack = () => last && void run(given, newJob(given, otherLook(last.look), last));
  // (beside the report of a press that changed nothing the way back would be an earlier one's)
  const itsOwn = done != null && given.length > 0 && last?.given === done.job.given;
  // (counted in the list as it is: a song whose answer got lost may have changed all the same)
  const job = running?.job ?? done?.job;
  const itsSongs = job ? songs.filter((p) => job.ids.includes(p.id) && !job.theirs.some((t) => t.id === p.id)) : [];
  const missing = itsSongs.filter((p) => lookOfSong(p) !== job?.look);
  const refused = done ? done.job.failed.filter((f) => missing.some((p) => p.id === f.id)) : [];
  const spared = done ? done.job.theirs.map(({ title }) => ({ title, why: "之後又挑過看板，留著沒有動。" })) : [];
  const rest = done ? songsToSwitch(missing, done.job.look) : [];
  const halt = () => {
    stop.current = true;
    setPhase((p) => (p.kind === "running" ? { ...p, stopping: true } : p));
  };

  return (
    <>
      <Button
        variant="gray"
        icon={SwatchesIcon}
        className="shrink-0 max-lg:min-h-11"
        data-testid="look-switch-open"
        onClick={() => {
          // (a run whose sheet the browser closed is at its last song)
          if (!going.current) {
            setLook(count.cinema ? "poster" : "cinema");
            setPhase({ kind: "choose" });
            setUndo(readUndo());
          }
          setOpen(true);
        }}
      >
        整批換風格
      </Button>
      <Sheet
        open={open}
        onClose={() => {
          // (a browser may close a dialog on the second Esc, whatever the page says)
          if (running) halt();
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && running) halt();
        }}
        title="整批換畫面風格"
        width={480}
        dismissible={!running}
        cancelLabel={phase.kind === "choose" ? "取消" : null}
        footer={
          <>
            {running && (
              <Button variant="gray" className="max-lg:min-h-11" aria-disabled={running.stopping || undefined} onClick={halt} data-testid="look-switch-stop">
                {running.stopping ? "換完這首就停" : "停止"}
              </Button>
            )}
            {itsOwn && (
              <Button variant="gray" className="max-lg:min-h-11" onClick={takeBack}>
                復原
              </Button>
            )}
            {/* (one button through all three: the focus stays on it, or comes to it) */}
            <Button
              key="main"
              ref={main}
              variant="filled"
              className="max-lg:min-h-11"
              loading={!!running}
              aria-disabled={running ? true : undefined}
              disabled={phase.kind === "choose" && !todo.length}
              data-testid="look-switch-run"
              onClick={() => {
                if (done) setOpen(false);
                else if (!running) void run(todo, newJob(todo, look));
              }}
            >
              {done ? "完成" : running ? "正在換…" : todo.length ? `全部換成${LOOK_NAME[look]}（${todo.length} 首）` : `全部換成${LOOK_NAME[look]}`}
            </Button>
          </>
        }
      >
        <div className="flex min-h-[15rem] flex-col gap-4 pt-1" data-testid="look-switch" data-phase={phase.kind}>
          <p role="status" className={done ? "text-[15px] leading-[22px] text-label" : "sr-only"} data-testid="look-switch-report">
            {done ? reportText(done.job, itsSongs.length - missing.length, missing.length, done.report.gaveUp) : running ? (running.stopping ? "換完這首就停。" : "正在換…") : ""}
          </p>
          {phase.kind === "choose" && (
            <>
              <p className="text-[15px] leading-[22px] text-label">
                {where}有 <span className="tabular">{designed}</span> 首設計好的歌：<span className="tabular">{count.poster}</span> 首是看板，<span className="tabular">{count.cinema}</span> 首是電影感。
              </p>
              <SegmentedControl<Look> touch fullWidth label="換成哪一種畫面風格" value={look} onChange={setLook} options={LOOKS} />
              <div className="space-y-2 text-[13px] leading-5 text-label-2">
                {todo.length ? <p>原本的設計都留著，換完可以復原。不用 Claude，也不花錢。</p> : <p>這些歌都已經是{LOOK_NAME[look]}了。</p>}
                {todo.length > 0 && <p>這個瀏覽器開著的控制台和投影會馬上跟著換，別台電腦上的要重新整理。正在演出時先不要按。</p>}
                {count.busy > 0 && <p>有 {count.busy} 首正在處理，這次不會換。</p>}
              </div>
              {last && given.length > 0 && (
                <InsetGroup>
                  <ListRow
                    title={`上次把 ${given.length} 首換成${LOOK_NAME[last.look]}`}
                    accessory={
                      <Button variant="tinted" size="sm" className="max-lg:min-h-11" onClick={takeBack}>
                        復原
                      </Button>
                    }
                  />
                </InsetGroup>
              )}
            </>
          )}
          {running && (
            <ProgressBar
              value={running.at / running.job.ids.length}
              label={`第 ${running.at + 1} 首，共 ${running.job.ids.length} 首：〈${running.song.title}〉`}
              aria-label="整批換風格的進度"
            />
          )}
          {refused.length + spared.length > 0 && (
            <ul className="space-y-1 text-[13px] leading-5 text-label-2">
              {refusalLines([...refused, ...spared]).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {done && rest.length > 0 && (
            <Button variant="tinted" className="self-start max-lg:min-h-11" onClick={() => void run(rest, done.job)}>
              繼續換剩下的 {rest.length} 首
            </Button>
          )}
          {job && <ContactSheet songs={itsSongs} look={job.look} at={running?.song.id} />}
          {done && itsSongs.some((p) => lookOfSong(p) === done.job.look && !isStill(p.thumb)) && <p className="text-[13px] leading-5 text-label-2">小圖先用色塊代替，真正的畫面會陸續補上。</p>}
        </div>
      </Sheet>
    </>
  );
}
