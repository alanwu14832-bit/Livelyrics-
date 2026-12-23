"use client";

// AI 背景圖 on the design overview. The operator buys stills one paid call at a time: the panel says
// which service is paid and how many places / calls the song has left, posts one still per request
// with the song's current call count (`expectCalls`, so a stale tab or a double press is refused by
// the server instead of buying twice), shows each still as soon as it is saved, and stops after the
// current still on 停止 or when the page is left. While a still is being generated (this tab, another
// tab, or a request sent before a reload) the status is polled every 3 s; after a dropped request the
// status is re-read before the button is offered again. Stored stills can be switched off the stage
// or deleted, also when the server has no image key.
//
// Round 32: with Google Gemini and pictures to offer (the album cover, the mood board, a key visual:
// `referenceCandidates`), a switch sends exactly the pictures shown under it along as style references.
// Off until the operator turns it on once; the choice is remembered on this computer.
//
// Round 33: with Google Gemini and a 16:9 or 9:16 canvas, each still can be turned into a short looping
// clip (「讓它動起來」). A clip costs far more than a still and takes minutes, so the press is confirmed
// with its price in plain words, and the card shows the wait; the clip then plays behind the song in
// place of its still and has its own 「動態」 switch and delete (./useAiMotion.ts, ./ai-motion-model.ts).
//
// The stills shown here are the page's own asset list (`assets`), so this panel and 素材 below agree.
// What is being generated is held by the page (./useAiStills.ts, ./useAiMotion.ts) and only shown here: the
// panel moves into 「電影感的設定」 and folds away while a 音樂祭看板 is on the wall.
// Server contract: src/lib/ai-background.ts; copy and the loop: ./ai-backgrounds-model.ts.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, ProgressBar, Select, Spinner, Switch, cx } from "@/components/ui";
import { FilmStripIcon, SparkleIcon, TrashIcon, WarningCircleIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { AI_REFERENCE_KIND_LABEL, isAiMotion, isTitleMaterial, motionClipOf } from "@/lib/ai-background";
import { aiStills, errorText, type StillsGateNote } from "@/lib/console/ai-backgrounds";
import type { Asset, DesignPlan, Project } from "@/lib/types";
import { consentLine, countsLine, pickable, readReferencesPref, referenceNote, sentLine, writeReferencesPref, type ReferenceThumb } from "./ai-backgrounds-model";
import { motionCardState, motionConsent, motionCountsLine, motionLoopWord, waitedLine, type MotionCardState } from "./ai-motion-model";
import type { AiMotionController } from "./useAiMotion";
import type { AiStillsController } from "./useAiStills";
import { DesignerPick, PickCardNote } from "./DesignerPick";
import { TitleMaterialPanel } from "./TitleMaterialPanel";

const NEEDS_PASSWORD = "雲端部署需要先設定網站密碼（LIVELYRICS_PASSWORD），才能使用 AI 背景圖。";
const NO_KEY = "伺服器沒有設定生圖金鑰，目前不能生成；已存的背景圖照常使用。";

export interface AiBackgroundsProps {
  projectId: string;
  /** the page's asset list: the stills shown here come from it */
  assets: Asset[];
  /** the song's generation state and the run of stills (useAiStills) */
  job: AiStillsController;
  /** the stills' motion clips (useAiMotion) */
  motion: AiMotionController;
  /** why the stage cannot show stills now, and what brings them back (stillsGateNote(project)); null when it can */
  gate: StillsGateNote | null;
  /** a new asset list from the server (a still generated, switched or deleted; `plan` after a delete) */
  onAssets: (assets: Asset[], plan?: DesignPlan | null) => void;
  /** round 32: the pictures a generation may send along (referenceCandidates(project), with their addresses) */
  references?: ReferenceThumb[];
  /** round 36: the song's 底紋 / 主畫面 choice (BackdropRole), shown above the kept stills */
  role?: ReactNode;
  /** round 39: 歌名字卡 and its 字卡質感 (TitleMaterialPanel), which share this panel's call counter */
  material?: { project: Project; onProject: (project: Project) => void };
}

export function AiBackgrounds({ projectId, assets, job, motion, gate, onAssets, references = [], role, material }: AiBackgroundsProps) {
  const { status, checking, statusError, run, notice, error, setNotice, setError } = job;
  const headingId = useId();
  const countId = useId();
  const refsId = useId();
  const stills = aiStills(assets);
  // the switch is not in the first paint (the status loads first), so reading the saved choice here is safe
  const [useRefs, setUseRefs] = useState(readReferencesPref);
  const [count, setCount] = useState(1);
  const [askGate, setAskGate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Asset | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // round 33: the still whose motion clip the operator is about to buy
  const [askMotion, setAskMotion] = useState<Asset | null>(null);
  const genButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const generating = run != null;

  // the panel moves with the look: what the server did meanwhile (設計師挑好了) is read when it is shown again
  const { recheck } = job;
  useEffect(() => recheck(), [recheck]);

  // keyboard focus: to 停止 when a press starts, back to the button when it ends
  const wasGenerating = useRef(generating);
  useEffect(() => {
    if (wasGenerating.current === generating) return;
    wasGenerating.current = generating;
    const active = document.activeElement;
    const lost = active == null || active === document.body;
    if (generating && (lost || active === genButton.current)) stopButton.current?.focus();
    if (!generating && (lost || active === stopButton.current)) genButton.current?.focus({ preventScroll: true });
  }, [generating]);

  const kept = stills.length;
  const pick = status ? pickable(status, kept) : 0;
  const n = Math.min(Math.max(1, count), Math.max(1, pick));
  const busy = generating || checking || job.materialRun || status?.running === true;
  const canPress = !!status?.enabled && !status.blocked && pick > 0 && !busy;
  // pictures go along only with a provider that takes them, pictures to send, and the switch on
  const canRefer = status?.references === true && references.length > 0;
  const sendRefs = canRefer && useRefs;

  const start = () => {
    if (canPress) void job.start(n, sendRefs ? references.map((r) => r.id) : null);
  };

  const press = () => {
    if (!canPress) return;
    if (gate) setAskGate(true);
    else start();
  };

  const setStage = async (asset: Asset, on: boolean) => {
    setBusyId(asset.id);
    setError("");
    try {
      const r = await api.setAiBackgroundStage(projectId, asset.id, on);
      onAssets(r.assets);
    } catch (err) {
      setError(errorText(err, "舞台設定沒有存成功，請稍後再試。"));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    const a = confirmDelete;
    if (!a) return;
    setBusyId(a.id);
    setDeleteError("");
    try {
      const r = await api.deleteOwnedAsset({ kind: "project", id: projectId }, a.id);
      onAssets(r.assets, r.plan);
      setConfirmDelete(null);
      if (isAiMotion(a)) motion.clearMessages();
      setNotice(isAiMotion(a) ? "已刪除動態背景，舞台改回這張背景圖的靜態畫面。" : `已刪除「${a.name}」。`);
    } catch (err) {
      setDeleteError(errorText(err, "刪除失敗，請稍後再試。"));
    } finally {
      setBusyId(null);
    }
  };

  const enabled = status?.enabled === true;
  const disabledReason = status && !status.enabled ? (status.disabledReason === "needs-password" ? NEEDS_PASSWORD : NO_KEY) : null;
  const othersRunning = status?.running === true && !generating;
  const showGateNote = gate != null && (kept > 0 || enabled);

  const statusRegion = (
    <div role="status" aria-live="polite" data-ai-status="">
      {notice && <p className="mt-3 text-[13px] leading-5 text-label">{notice}</p>}
    </div>
  );

  return (
    <section aria-labelledby={headingId} className="min-w-0" data-testid="ai-backgrounds">
      <h2 id={headingId} className="mb-1.5 px-4 text-[13px] leading-5 text-label-2">
        AI 背景圖
      </h2>
      <div className="rounded-lg bg-surface p-4">
        <p className="text-[13px] leading-5 text-label">用這首歌的配色與意象生成舞台背景，鋪在動畫底下；歌詞周圍會自動壓暗。</p>

        {status == null ? (
          <p className="mt-3 flex items-center gap-2 text-[13px] leading-5 text-label-2">
            <Spinner size={14} />
            讀取中…
          </p>
        ) : disabledReason ? (
          <>
            <p className="mt-3 text-[13px] leading-5 text-label-2" data-ai-disabled={status.disabledReason ?? "no-key"}>
              {disabledReason}
            </p>
            {statusRegion}
          </>
        ) : (
          <>
            <p className="mt-3 text-[13px] leading-5 text-label">
              {consentLine(status.provider)}
              <span className="text-label-2" data-ai-sent="">
                {sentLine(sendRefs ? references.length : 0)}
              </span>
            </p>
            <p className="mt-1 text-[13px] leading-5 text-label-2 tabular" data-ai-counts="">
              {countsLine(status, kept)}
            </p>
            {othersRunning ? (
              <p className="mt-1 flex items-center gap-2 text-[13px] leading-5 text-label">
                <Spinner size={14} />
                正在生成一張背景圖，完成後會出現在下方；這段時間不能再按生成。
              </p>
            ) : (
              status.blocked && !generating && !checking && <p className="mt-1 text-[13px] leading-5 text-label">{status.blocked}</p>
            )}

            {canRefer && (
              <div className="mt-3 rounded-md bg-fill-4 px-3 py-2.5" data-ai-references={useRefs ? "on" : "off"}>
                <div className="flex items-center gap-3">
                  <span id={refsId} className="min-w-0 flex-1 text-[13px] leading-5 text-label">
                    參考樂團的圖片（{references.length} 張）
                  </span>
                  <Switch
                    checked={useRefs}
                    disabled={busy}
                    onChange={(on) => {
                      setUseRefs(on);
                      writeReferencesPref(on);
                    }}
                    aria-labelledby={refsId}
                    data-ai-references-toggle=""
                  />
                </div>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-2" aria-label="會送出的參考圖">
                  {references.map((r) => (
                    <li key={r.id} className={cx("flex min-w-0 items-center gap-2", !useRefs && "opacity-60")}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a stored picture served by this app */}
                      <img src={r.url} alt={r.name} loading="lazy" decoding="async" className="size-10 shrink-0 rounded-sm bg-fill-3 object-cover" />
                      <span className="text-[12px] leading-4 text-label-2">{AI_REFERENCE_KIND_LABEL[r.kind]}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[12px] leading-4 text-label-2" data-ai-references-note="">
                  {referenceNote(useRefs, references.length, status.provider)}
                </p>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-end gap-2">
              {pick > 1 && (
                <label htmlFor={countId} className="flex flex-col gap-1">
                  <span className="text-[12px] leading-4 text-label-2">張數</span>
                  <Select id={countId} size="lg" value={n} disabled={busy} onChange={(e) => setCount(Number(e.target.value))} className="max-sm:[&_select]:h-11">
                    {Array.from({ length: pick }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1} 張
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              <Button
                ref={genButton}
                variant="tinted"
                icon={SparkleIcon}
                loading={generating}
                disabled={!canPress}
                onClick={press}
                className="h-10! max-sm:h-11! max-sm:flex-1"
                data-ai-generate=""
              >
                生成 {n} 張
              </Button>
              {generating && (
                <Button ref={stopButton} variant="gray" onClick={job.stop} disabled={run.stopping} className="h-10! max-sm:h-11!" data-ai-stop="">
                  {run.stopping ? "這張完成後停止" : "停止"}
                </Button>
              )}
            </div>

            {/* the live regions stay mounted; only their text changes */}
            {statusRegion}

            {generating && (
              <div className="mt-2">
                {run.total > 1 && <ProgressBar value={run.done / run.total} aria-label={`已完成 ${run.done}／${run.total} 張`} />}
                <p className="mt-1.5 text-[12px] leading-4 text-label-2">
                  每張約需半分鐘到兩分鐘。可以離開這個頁面：正在生成的這張會照常完成並存進素材，後面的不會再生成。
                </p>
              </div>
            )}
          </>
        )}

        {showGateNote && (
          <p className="mt-3 flex items-start gap-2 rounded-md bg-orange-soft px-3 py-2.5 text-[13px] leading-5 text-label" data-ai-gate="closed">
            <WarningCircleIcon size={16} className="mt-0.5 shrink-0 text-orange" />
            {gate?.note}
          </p>
        )}

        <div role="alert" data-ai-error="">
          {(error || statusError) && (
            <p className="mt-3 flex items-start gap-2 text-[13px] leading-5 text-red-text">
              <WarningCircleIcon size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                {error}
                {error && statusError ? " " : ""}
                {statusError}
              </span>
            </p>
          )}
        </div>

        {role}

        {stills.length > 0 && (
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="已保留的 AI 背景圖">
            {stills.map((asset) => {
              const card = motionCardState(motion.status, assets, asset.id);
              return (
                <StillCard
                  key={asset.id}
                  projectId={projectId}
                  asset={asset}
                  busy={busyId === asset.id}
                  onStage={(on) => void setStage(asset, on)}
                  onDelete={() => {
                    setDeleteError("");
                    setConfirmDelete(asset);
                  }}
                  motion={card}
                  motionBusy={motion.starting != null || (card.kind === "clip" && busyId === card.clip.id)}
                  starting={motion.starting === asset.id}
                  onMotion={() => setAskMotion(asset)}
                  onMotionStage={(clip, on) => void setStage(clip, on)}
                  onMotionDelete={(clip) => {
                    setDeleteError("");
                    setConfirmDelete(clip);
                  }}
                  footer={<PickCardNote pick={status?.pick} assets={assets} assetId={asset.id} />}
                />
              );
            })}
          </ul>
        )}

        {stills.length > 0 && motion.status && (motion.status.supported || motion.status.calls > 0) && (
          <p className="mt-3 text-[13px] leading-5 text-label-2 tabular" data-ai-motion-counts="">
            {motionCountsLine(motion.status)}
            {motion.status.supported && motion.status.blocked && !motion.status.pending ? `・${motion.status.blocked}` : ""}
          </p>
        )}
        <div role="status" aria-live="polite" data-ai-motion-status="">
          {motion.notice && <p className="mt-2 text-[13px] leading-5 text-label">{motion.notice}</p>}
        </div>
        <div role="alert" data-ai-motion-error="">
          {motion.error && (
            <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-red-text">
              <WarningCircleIcon size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{motion.error}</span>
            </p>
          )}
        </div>
        <DesignerPick projectId={projectId} assets={assets} pick={status?.pick} generating={generating} onAnswer={job.apply} onAssets={onAssets} />
        {material && (
          <TitleMaterialPanel
            project={material.project}
            onProject={material.onProject}
            status={status}
            busy={busy}
            busyId={busyId}
            setRunning={job.setMaterialRun}
            apply={job.apply}
            recheck={recheck}
            setStage={(asset, on) => void setStage(asset, on)}
            askDelete={(asset) => {
              setDeleteError("");
              setConfirmDelete(asset);
            }}
          />
        )}
      </div>

      <Alert
        open={askMotion != null}
        title={`讓「${askMotion?.name ?? ""}」動起來？`}
        message={
          <>
            {motion.status ? motionConsent(motion.status) : ""}
            {askMotion && motionClipOf(assets, askMotion.id) ? "做好後會取代現在這段動態背景。" : ""}
            {gate && <span className="mt-1 block">{gate.note}</span>}
          </>
        }
        confirmLabel="開始製作"
        onCancel={() => setAskMotion(null)}
        onConfirm={() => {
          const still = askMotion;
          setAskMotion(null);
          if (still) void motion.start(still.id);
        }}
      />

      <Alert
        open={askGate}
        title={gate?.title ?? ""}
        message={`${gate?.note ?? ""}生成的圖片會先存進素材，每張照樣付費；${gate?.until ?? ""}`}
        confirmLabel="仍要生成"
        onCancel={() => setAskGate(false)}
        onConfirm={() => {
          setAskGate(false);
          start();
        }}
      />
      <Alert
        open={confirmDelete != null}
        title={confirmDelete && isAiMotion(confirmDelete) ? "刪除這段動態背景？" : `刪除「${confirmDelete?.name ?? ""}」？`}
        message={
          confirmDelete && isTitleMaterial(confirmDelete) ? (
            <>
              刪除後歌名字卡改回原本的歌詞顏色。已用掉的生成次數不會退回
              {status ? `（這首歌已用 ${status.calls}／${status.maxCalls} 次）` : ""}。只想暫時不用，可以關閉「用在舞台」。
              {deleteError && <span className="mt-1 block text-red-text">{deleteError}</span>}
            </>
          ) : confirmDelete && isAiMotion(confirmDelete) ? (
            <>
              舞台會改回這張背景圖的靜態畫面。已用掉的動態背景生成次數不會退回
              {motion.status ? `（這首歌已用 ${motion.status.calls}／${motion.status.maxCalls} 次）` : ""}。只想暫時不用，可以關閉「動態」。
              {deleteError && <span className="mt-1 block text-red-text">{deleteError}</span>}
            </>
          ) : (
            <>
              刪除後會空出一個保留位置，但已用掉的生成次數不會退回
              {status ? `（這首歌已用 ${status.calls}／${status.maxCalls} 次）` : ""}。只想暫時不用，可以關閉「用在舞台」。
              {confirmDelete && motionClipOf(assets, confirmDelete.id) ? "這張圖的動態背景也會一起刪除。" : ""}
              {confirmDelete && motion.status?.pending?.still === confirmDelete.id ? "正在製作的動態背景會被放棄，那一次仍然計入生成次數。" : ""}
              {deleteError && <span className="mt-1 block text-red-text">{deleteError}</span>}
            </>
          )
        }
        confirmLabel="刪除"
        destructive
        busy={confirmDelete != null && busyId === confirmDelete.id}
        onCancel={() => {
          setConfirmDelete(null);
          setDeleteError("");
        }}
        onConfirm={() => void remove()}
      />
    </section>
  );
}

/** 「・已等 1 分 20 秒」: its own clock, so nothing but this line is drawn again every second. */
function Waited({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="text-label-2 tabular">・{waitedLine(since, now)}</span>;
}

interface StillCardProps {
  projectId: string;
  asset: Asset;
  busy: boolean;
  onStage: (on: boolean) => void;
  onDelete: () => void;
  /** round 33: what this still's motion row shows */
  motion: MotionCardState;
  /** a motion request is out (any card), or this card's clip is being switched / deleted */
  motionBusy: boolean;
  /** this card's start request is out */
  starting: boolean;
  onMotion: () => void;
  onMotionStage: (clip: Asset, on: boolean) => void;
  onMotionDelete: (clip: Asset) => void;
  /** a last row under the card's controls (「請設計師挑一張」: the designer's note on this still) */
  footer?: React.ReactNode;
}

function StillCard({ projectId, asset, busy, onStage, onDelete, motion, motionBusy, starting, onMotion, onMotionStage, onMotionDelete, footer }: StillCardProps) {
  const switchId = useId();
  const motionId = useId();
  const [failed, setFailed] = useState(false);
  const on = asset.stageOff !== true;
  const clip = motion.kind === "clip" ? motion.clip : null;
  // the preview moves only when the clip is really used, and never for someone who asked for less motion
  const playing = clip != null && motion.kind === "clip" && motion.on && on;
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (playing && !calm) void v.play().catch(() => {});
    else v.pause();
  }, [playing, clip?.id]);
  return (
    <li
      className="flex min-w-0 flex-col overflow-hidden rounded-md bg-surface-2"
      data-ai-still={asset.id}
      data-stage={on ? "on" : "off"}
      data-ai-motion={motion.kind === "clip" ? (motion.on ? "on" : "off") : motion.kind}
    >
      <span className="relative block aspect-video w-full overflow-hidden bg-black">
        {failed ? (
          <span className="absolute inset-0 flex items-center justify-center bg-fill-3 text-label-2">
            <WarningCircleIcon size={20} aria-label="無法顯示縮圖" />
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- stored file (cloud: redirect to Blob), no optimizer
          <img
            src={api.assetUrl(projectId, asset.id)}
            crossOrigin="anonymous"
            alt={asset.name}
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
            className={cx("absolute inset-0 size-full object-cover", !on && "opacity-50")}
          />
        )}
        {clip && (
          <video
            ref={video}
            src={api.assetUrl(projectId, clip.id)}
            muted
            loop
            playsInline
            preload="metadata"
            aria-label={`「${asset.name}」的動態背景預覽`}
            className={cx("absolute inset-0 size-full object-cover", !playing && "hidden")}
            data-ai-motion-preview=""
          />
        )}
        <span className="absolute top-1.5 left-1.5 rounded-xs bg-black/65 px-1.5 py-0.5 text-[12px] leading-none font-medium text-white">{asset.name}</span>
        {!on && <span className="absolute top-1.5 right-1.5 rounded-xs bg-black/65 px-1.5 py-0.5 text-[12px] leading-none font-medium text-white">未上舞台</span>}
      </span>
      <span className="flex min-w-0 items-center gap-1 py-0.5 pr-0.5 pl-3">
        <label htmlFor={switchId} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center text-[13px] leading-5 text-label">
          用在舞台
        </label>
        <Switch id={switchId} checked={on} disabled={busy} onChange={onStage} aria-label={`「${asset.name}」用在舞台`} />
        <Button variant="destructive" size="icon" icon={TrashIcon} onClick={onDelete} disabled={busy} aria-label={`刪除「${asset.name}」`} className="ml-1 size-11!" />
      </span>
      {motion.kind === "clip" && (
        <span className="flex min-w-0 items-center gap-1 border-t border-separator py-0.5 pr-0.5 pl-3">
          <label htmlFor={motionId} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-[13px] leading-5 text-label" data-ai-motion-loop={motion.clip.motionLoop === true ? "yes" : "no"}>
            動態
            {/* round 37: how the clip repeats (a clip made before it, or by a model that took one frame only, dissolves through its still) */}
            <span className="min-w-0 truncate text-label-2">{motionLoopWord(motion.clip)}</span>
          </label>
          <Switch id={motionId} checked={motion.on} disabled={motionBusy} onChange={(v) => onMotionStage(motion.clip, v)} aria-label={`「${asset.name}」使用動態背景`} />
          <Button
            variant="destructive"
            size="icon"
            icon={TrashIcon}
            onClick={() => onMotionDelete(motion.clip)}
            disabled={motionBusy}
            aria-label={`刪除「${asset.name}」的動態背景`}
            className="ml-1 size-11!"
          />
        </span>
      )}
      {motion.kind === "pending" && (
        <span className="flex min-h-11 min-w-0 items-center gap-2 border-t border-separator px-3 text-[13px] leading-5 text-label" data-ai-motion-wait="">
          <Spinner size={14} />
          <span className="min-w-0">
            製作動態中
            <Waited since={motion.startedAt} />
          </span>
        </span>
      )}
      {motion.kind === "offer" && (
        <span className="flex min-w-0 border-t border-separator p-1.5">
          <Button
            variant="gray"
            icon={FilmStripIcon}
            loading={starting}
            disabled={motionBusy || !!motion.blocked}
            onClick={onMotion}
            className="h-9! w-full max-sm:h-11!"
            data-ai-motion-start=""
          >
            讓它動起來
          </Button>
        </span>
      )}
      {footer}
    </li>
  );
}
