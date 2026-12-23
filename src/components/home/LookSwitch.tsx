"use client";

// 整批換風格 (round 44): a button in the header of a list of songs (作品庫, a band's 作品) and its sheet. Every
// designed song goes over to 音樂祭看板, or back to 電影感, one after the other: the sheet shows them all as small
// pictures that turn as their turn comes, and their cards follow. 停止 ends the run after the song it is at;
// 復原 takes back exactly the songs that changed. The designs are not touched, there is no Claude and no charge.
// Open consoles hear of it as they do of a pick on the overview.

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InsetGroup, ListRow, ProgressBar, SegmentedControl, Sheet, cx } from "@/components/ui";
import { SwatchesIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { announcePlan } from "@/lib/console/link";
import type { Look } from "@/lib/poster/spec";
import type { ProjectSummary } from "@/lib/types";
import { countLooks, goOn, LOOK_NAME, lookOfSong, otherLook, reportText, songsToSwitch, StillMemory, switchSongs, type SwitchReport } from "./look-switch";
import { ProjectArt } from "./ProjectArt";

const LOOKS = [
  { value: "poster", label: "音樂祭看板", caption: "平塗的底色、撐滿牆面的大字。每首歌照它的歌詞和曲風選一張，排在附近的歌盡量不重複；選過看板的歌拿回原本那張。" },
  { value: "cinema", label: "電影感", caption: "照每首歌的設計方案：有光影和空間的畫面，歌詞排在留白裡。看板會留著，之後換回來還是同一張。" },
] as const satisfies readonly { value: Look; label: string; caption: string }[];

/** This many reasons are listed one by one. */
const REASONS = 4;

/** The songs 復原 takes back: they still wear the look they were given. */
interface Undo {
  look: Look;
  ids: readonly string[];
}
/** Kept while the site is open: a song may be looked at, or another page, before 復原 is pressed. */
const memory: { undo: Undo | null; stills: StillMemory } = { undo: null, stills: new StillMemory() };

/** One press of the button, until its last song: where to, whether it is 復原, and its songs in the list's order. */
interface Job {
  look: Look;
  back: boolean;
  ids: readonly string[];
}
type Phase = { kind: "choose" } | { kind: "running"; job: Job; at: number; song: ProjectSummary; stopping: boolean } | { kind: "done"; job: Job; report: SwitchReport };

/** …after a run: the songs it changed join those of the runs before it in the same direction; 復原 takes them out again. */
function undoAfter(before: Undo | null, { look, back }: Job, changed: readonly string[]): Undo | null {
  const given = back ? otherLook(look) : look;
  const kept = before?.look === given ? before.ids.filter((id) => !changed.includes(id)) : [];
  const ids = back ? kept : [...kept, ...changed];
  return ids.length ? { look: given, ids } : null;
}

export interface LookRuns {
  /** a run is going through the page's songs */
  running: boolean;
  /** the songs that changed on this page: each needs a new still, however many they are */
  changed: ReadonlySet<string>;
  /** ask before reading the list: null = not now, else whether its answer may still be shown (no run began meanwhile) */
  mayLoad: () => (() => boolean) | null;
  turn: (running: boolean) => void;
  note: (id: string) => void;
}

/** What a page with a LookSwitch keeps: the list it reads must not undo what a run has just shown. */
export function useLookRuns(): LookRuns {
  const [running, setRunning] = useState(false);
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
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
  const note = useCallback((id: string) => setChanged((ids) => new Set(ids).add(id)), []);
  return { running, changed, mayLoad, turn, note };
}

/** The songs of a run, small: those that have the look by now, the one that is getting it, and the rest behind a veil. */
function ContactSheet({ songs, look, at }: { songs: readonly ProjectSummary[]; look: Look; at?: string }) {
  return (
    <ul aria-hidden="true" className={cx("grid gap-1.5", songs.length > 24 ? "grid-cols-8" : songs.length > 8 ? "grid-cols-6" : "grid-cols-4")} data-testid="look-switch-songs">
      {songs.map((p) => {
        const there = lookOfSong(p) === look;
        return (
          <li key={p.id} data-there={there || undefined} className={cx("min-w-0 rounded-md outline-2 outline-offset-1 transition-opacity duration-300 motion-reduce:transition-none", p.id === at ? "outline-tint" : "outline-transparent", !there && p.id !== at && "opacity-35")}>
            {/* (keyed by the look: the new picture fades in) */}
            <ProjectArt key={there ? "new" : "old"} id={p.id} palette={p.palette} thumb={p.thumb} placeholderIconSize={0} className="aspect-[16/10] rounded-md transition-opacity duration-300 motion-reduce:transition-none starting:opacity-0" />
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
  const [undo, setUndo] = useState(memory.undo);
  const stop = useRef(false);
  const going = useRef(false);
  // the page was left: the song that is being changed is the last one
  useEffect(() => () => void (stop.current = true), []);

  const count = countLooks(songs);
  if (count.poster + count.cinema + count.busy < 2) return null;

  /** `before`: what an earlier go at the same job came to, for 繼續. */
  const run = async (list: readonly ProjectSummary[], job: Job, before?: SwitchReport) => {
    if (!list.length || going.current) return;
    going.current = true;
    stop.current = false;
    memory.stills.see(songs);
    onRunning(true);
    const first = before?.changed.length ?? 0;
    const went = await switchSongs(
      list,
      job.look,
      async (song) => {
        const { summary, plan } = await api.switchLook(song.id, job.look, memory.stills.of(song, job.look));
        onSong(summary);
        announcePlan(song.id, plan);
      },
      {
        onSong: (song, i) => setPhase({ kind: "running", job, at: first + i, song, stopping: false }),
        stopped: () => stop.current,
      },
    );
    memory.undo = undoAfter(memory.undo, job, went.changed);
    setUndo(memory.undo);
    setPhase({ kind: "done", job, report: goOn(before, went) });
    going.current = false;
    onRunning(false);
  };

  const running = phase.kind === "running" ? phase : null;
  const done = phase.kind === "done" ? phase : null;
  const todo = songsToSwitch(songs, look);
  const changed = songs.filter((p) => undo?.ids.includes(p.id) && lookOfSong(p) === undo.look);
  const takeBack = () => undo && void run(changed, { look: otherLook(undo.look), back: true, ids: changed.map((p) => p.id) });
  const job = running?.job ?? done?.job;
  const itsSongs = job ? songs.filter((p) => job.ids.includes(p.id)) : [];
  const rest = done ? itsSongs.filter((p) => lookOfSong(p) !== done.job.look) : [];

  return (
    <>
      <Button
        variant="gray"
        icon={SwatchesIcon}
        className="shrink-0 max-lg:min-h-11"
        data-testid="look-switch-open"
        onClick={() => {
          setLook(count.cinema ? "poster" : "cinema");
          setPhase({ kind: "choose" });
          setOpen(true);
        }}
      >
        整批換風格
      </Button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="整批換畫面風格"
        width={480}
        dismissible={!running}
        cancelLabel={phase.kind === "choose" ? "取消" : null}
        footer={
          <>
            {running && (
              <Button
                variant="gray"
                className="max-lg:min-h-11"
                disabled={running.stopping}
                onClick={() => {
                  stop.current = true;
                  setPhase({ ...running, stopping: true });
                }}
              >
                {running.stopping ? "換完這首就停" : "停止"}
              </Button>
            )}
            {done && !done.job.back && changed.length > 0 && (
              <Button variant="gray" className="max-lg:min-h-11" onClick={takeBack}>
                復原
              </Button>
            )}
            {/* (one button through all three: the focus stays on it) */}
            <Button
              key="main"
              variant="filled"
              className="max-lg:min-h-11"
              loading={!!running}
              aria-disabled={running ? true : undefined}
              disabled={phase.kind === "choose" && !todo.length}
              data-testid="look-switch-run"
              onClick={() => {
                if (done) setOpen(false);
                else if (!running) void run(todo, { look, back: false, ids: todo.map((p) => p.id) });
              }}
            >
              {done ? "完成" : running ? "正在換…" : todo.length ? `全部換成${LOOK_NAME[look]}（${todo.length} 首）` : `全部換成${LOOK_NAME[look]}`}
            </Button>
          </>
        }
      >
        <div className="flex min-h-[15rem] flex-col gap-4 pt-1" data-testid="look-switch" data-phase={phase.kind}>
          <p role="status" className={done ? "text-[15px] leading-[22px] text-label" : "sr-only"} data-testid="look-switch-report">
            {done ? reportText(done.report, done.job.back) : running ? "正在換…" : ""}
          </p>
          {phase.kind === "choose" && (
            <>
              <p className="text-[15px] leading-[22px] text-label">
                {where}有 <span className="tabular">{count.poster + count.cinema}</span> 首設計好的歌：<span className="tabular">{count.poster}</span> 首是看板，<span className="tabular">{count.cinema}</span> 首是電影感。
              </p>
              <SegmentedControl<Look> touch fullWidth label="換成哪一種畫面風格" value={look} onChange={setLook} options={LOOKS} />
              <div className="space-y-2 text-[13px] leading-5 text-label-2">
                {todo.length ? <p>原本的設計都留著，隨時可以換回來。不用 Claude，也不花錢。</p> : <p>這些歌都已經是{LOOK_NAME[look]}了。</p>}
                {todo.length > 0 && <p>開著的控制台和投影會馬上跟著換，正在演出時先不要按。</p>}
                {count.busy > 0 && <p>有 {count.busy} 首正在處理，這次不會換。</p>}
              </div>
              {undo && changed.length > 0 && (
                <InsetGroup>
                  <ListRow
                    title={`上次把 ${changed.length} 首換成${LOOK_NAME[undo.look]}`}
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
          {done && done.report.failed.length > 0 && (
            <ul className="space-y-1 text-[13px] leading-5 text-label-2">
              {done.report.failed.slice(0, REASONS).map((f) => (
                <li key={f.id}>
                  〈{f.title}〉：{f.why}
                </li>
              ))}
              {done.report.failed.length > REASONS && <li>還有 {done.report.failed.length - REASONS} 首也沒有換。</li>}
            </ul>
          )}
          {done && rest.length > 0 && (
            <Button variant="tinted" className="self-start max-lg:min-h-11" onClick={() => void run(rest, done.job, done.report)}>
              繼續換剩下的 {rest.length} 首
            </Button>
          )}
          {job && <ContactSheet songs={itsSongs} look={job.look} at={running?.song.id} />}
        </div>
      </Sheet>
    </>
  );
}
