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
// Server contract: src/lib/ai-background.ts; copy and the loop: ./ai-backgrounds-model.ts.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, ProgressBar, Select, Spinner, Switch, cx } from "@/components/ui";
import { FilmStripIcon, SparkleIcon, TrashIcon, WarningCircleIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { AI_REFERENCE_KIND_LABEL, isAiMotion, isTitleMaterial, motionClipOf, type AiBackgroundResponse, type AiBackgroundStatus } from "@/lib/ai-background";
import { aiStills, errorText } from "@/lib/console/ai-backgrounds";
import type { Asset, DesignPlan, Project } from "@/lib/types";
import {
  BackgroundRequestError,
  connectionError,
  consentLine,
  countsLine,
  generateStills,
  pickable,
  progressLine,
  readBackgroundResponse,
  readReferencesPref,
  referenceNote,
  referenceOutcome,
  sentLine,
  verifiedLine,
  writeReferencesPref,
  type ReferenceThumb,
} from "./ai-backgrounds-model";
import { motionCardState, motionConsent, motionCountsLine, motionLoopWord, waitedLine, type MotionCardState } from "./ai-motion-model";
import { useAiMotion } from "./useAiMotion";
import { DesignerPick, PickCardNote } from "./DesignerPick";
import { TitleMaterialPanel } from "./TitleMaterialPanel";

const POLL_MS = 3000;
const NEEDS_PASSWORD = "雲端部署需要先設定網站密碼（LIVELYRICS_PASSWORD），才能使用 AI 背景圖。";
const NO_KEY = "伺服器沒有設定生圖金鑰，目前不能生成；已存的背景圖照常使用。";

async function request(url: string, init?: RequestInit): Promise<AiBackgroundResponse> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw connectionError();
  }
  return readBackgroundResponse(response);
}

function sameAssets(a: readonly Asset[], b: readonly Asset[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

const stillKey = (list: readonly Asset[]) => aiStills(list).map((a) => a.id).join(",");

interface Run {
  index: number;
  total: number;
  done: number;
  stopping: boolean;
}

export interface AiBackgroundsProps {
  projectId: string;
  /** the page's asset list: the stills shown here come from it */
  assets: Asset[];
  /** why the stage cannot show stills now, and what brings them back (stillsGateNote(project)); null when it can */
  gate: { note: string; until: string } | null;
  /** a new asset list from the server (a still generated, switched or deleted; `plan` after a delete) */
  onAssets: (assets: Asset[], plan?: DesignPlan | null) => void;
  /** round 32: the pictures a generation may send along (referenceCandidates(project), with their addresses) */
  references?: ReferenceThumb[];
  /** round 36: the song's 底紋 / 主畫面 choice (BackdropRole), shown above the kept stills */
  role?: ReactNode;
  /** round 39: 歌名字卡 and its 字卡質感 (TitleMaterialPanel), which share this panel's call counter */
  material?: { project: Project; onProject: (project: Project) => void };
}

export function AiBackgrounds({ projectId, assets, gate, onAssets, references = [], role, material }: AiBackgroundsProps) {
  const url = `/api/projects/${encodeURIComponent(projectId)}/ai-backgrounds`;
  const headingId = useId();
  const countId = useId();
  const refsId = useId();
  const stills = aiStills(assets);
  // the switch is not in the first paint (the status loads first), so reading the saved choice here is safe
  const [useRefs, setUseRefs] = useState(readReferencesPref);
  const [status, setStatus] = useState<AiBackgroundStatus | null>(null);
  // re-reading the status before the button may be offered: the first load, after a dropped request or an error
  const [checking, setChecking] = useState(true);
  // bumped to re-read the status at once (after a failed or dropped press)
  const [recheck, setRecheck] = useState(0);
  const [statusError, setStatusError] = useState("");
  const [run, setRun] = useState<Run | null>(null);
  const [count, setCount] = useState(1);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [askGate, setAskGate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Asset | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // round 33: the still whose motion clip the operator is about to buy
  const [askMotion, setAskMotion] = useState<Asset | null>(null);
  const motion = useAiMotion({ projectId, assets, onAssets });
  // round 39: a title material is being generated (the same lease and counter as a still)
  const [materialRun, setMaterialRun] = useState(false);

  const mounted = useRef(true);
  const stopRef = useRef(false);
  const assetsRef = useRef(assets);
  const onAssetsRef = useRef(onAssets);
  // the stills the server last reported (null until the first answer)
  const serverKey = useRef<string | null>(null);
  // bumped by every local asset change and around every POST: a GET sent before one is stale
  const epoch = useRef(0);
  // the status before a request whose answer never came: what it did is told once the server is idle
  const pending = useRef<{ calls: number; kept: number } | null>(null);
  const genButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    assetsRef.current = assets;
    onAssetsRef.current = onAssets;
  });
  const assetsKey = assets.map((a) => (a.stageOff ? `${a.id}~` : a.id)).join(",");
  useEffect(() => {
    epoch.current++;
  }, [assetsKey]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      // leaving the page: the still being generated finishes on the server, no further one is asked for
      mounted.current = false;
      stopRef.current = true;
    };
  }, []);

  /**
   * Take a server answer; false when it is dropped. `sentAt`: the epoch a GET was sent in (an answer
   * older than a local change or a POST is stale; a POST's own answer is always current).
   */
  const apply = useCallback((answer: AiBackgroundResponse, sentAt?: number): boolean => {
    if (!mounted.current || (sentAt !== undefined && sentAt !== epoch.current)) return false;
    const { assets: list, ...rest } = answer;
    delete (rest as { created?: string }).created;
    setStatus(rest);
    serverKey.current = stillKey(list);
    if (!sameAssets(assetsRef.current, list)) onAssetsRef.current(list);
    return true;
  }, []);

  // round 39 (字卡質感): what TitleMaterialPanel is handed
  const materialRunning = useCallback((running: boolean) => {
    // a GET sent before the request, or before its answer, is stale
    epoch.current++;
    setMaterialRun(running);
  }, []);
  const materialApply = useCallback((answer: AiBackgroundResponse) => void apply(answer), [apply]);
  const materialRecheck = useCallback(() => {
    setChecking(true);
    setRecheck((n) => n + 1);
  }, []);

  const generating = run != null;
  const polling = checking || generating || materialRun || status?.running === true;

  // poll while anything is in flight; back off while the server cannot be reached
  useEffect(() => {
    if (!polling) return;
    let active = true;
    let failed = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const sentAt = epoch.current;
      try {
        const answer = await request(url);
        if (!active) return;
        failed = 0;
        if (!apply(answer, sentAt)) {
          timer = setTimeout(tick, 250);
          return;
        }
        setStatusError("");
        if (pending.current) {
          if (answer.running) setNotice("伺服器仍在生成剛才那張，完成後會出現在下方。");
          else {
            setNotice(verifiedLine(pending.current, answer));
            pending.current = null;
          }
        }
        setChecking(false);
      } catch (err) {
        if (!active) return;
        failed++;
        const reason = err instanceof BackgroundRequestError ? err.message : errorText(err, "伺服器沒有正常回應。");
        setStatusError(`目前無法取得 AI 背景圖的狀態：${reason.replace(/。$/, "")}，稍後會自動再試。`);
      }
      if (active) timer = setTimeout(tick, failed ? Math.min(30_000, POLL_MS * 2 ** failed) : POLL_MS);
    };
    timer = setTimeout(tick, checking && !generating ? 0 : POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // `checking` / `generating` only pick the first delay
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling, recheck, url, apply]);

  // the stills changed elsewhere on the page (deleted in 素材): the counts and the reason follow them
  const localKey = stillKey(assets);
  useEffect(() => {
    if (polling || serverKey.current === null || serverKey.current === localKey) return;
    let active = true;
    const sentAt = epoch.current;
    request(url)
      .then((answer) => {
        if (active) apply(answer, sentAt);
      })
      .catch(() => {
        /* the next press re-reads it anyway */
      });
    return () => {
      active = false;
    };
  }, [localKey, polling, url, apply]);

  // keyboard focus: to 停止 when a press starts, back to the button when it ends
  const wasGenerating = useRef(false);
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
  const busy = generating || checking || materialRun || status?.running === true;
  const canPress = !!status?.enabled && !status.blocked && pick > 0 && !busy;
  // pictures go along only with a provider that takes them, pictures to send, and the switch on
  const canRefer = status?.references === true && references.length > 0;
  const sendRefs = canRefer && useRefs;

  const start = async () => {
    if (!status || !canPress) return;
    const total = n;
    stopRef.current = false;
    setError("");
    setNotice(progressLine(1, total));
    setRun({ index: 1, total, done: 0, stopping: false });
    let last = { calls: status.calls, kept: status.kept };
    const referenceIds = sendRefs ? references.map((r) => r.id) : null;
    let withPictures = 0;
    const outcome = await generateStills({
      total,
      expectCalls: status.calls,
      post: async (expectCalls) => {
        epoch.current++;
        try {
          return await request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectCalls, ...(referenceIds ? { references: referenceIds } : {}) }) });
        } finally {
          epoch.current++;
        }
      },
      onStart: (index) => {
        if (!mounted.current) return;
        setRun((r) => (r ? { ...r, index } : r));
        setNotice(progressLine(index, total));
      },
      onImage: (answer, index) => {
        last = { calls: answer.calls, kept: answer.kept };
        if ((answer.referencesSent ?? 0) > 0) withPictures++;
        apply(answer);
        if (mounted.current) setRun((r) => (r ? { ...r, done: index } : r));
      },
      stopped: () => stopRef.current,
    });
    if (!mounted.current) return;
    setRun(null);
    const { done } = outcome;
    const made = done > 0 ? `這次生成了 ${done} 張。${referenceIds ? referenceOutcome(done, withPictures) : ""}` : "";
    if (outcome.error !== undefined) {
      const err = outcome.error;
      if (err instanceof BackgroundRequestError && err.uncertain) {
        // the server may still be generating: no error yet, and no button until the status is re-read
        pending.current = last;
        setNotice(`${err.message}${made}剛才那張可能仍在生成，正在確認…`);
      } else {
        setError(errorText(err, "這張沒有生成成功，請稍後再試。"));
        setNotice(made);
      }
      setChecking(true);
      setRecheck((n) => n + 1);
      return;
    }
    if (outcome.blocked) setNotice(`${made}${outcome.blocked}`);
    else if (outcome.stopped) setNotice(done > 0 ? `已停止。${made}` : "已停止，沒有生成新的圖片。");
    else setNotice(`已生成 ${done} 張，顯示在下方。${referenceIds ? referenceOutcome(done, withPictures) : ""}`);
  };

  const press = () => {
    if (!canPress) return;
    if (gate) setAskGate(true);
    else void start();
  };

  const stop = () => {
    stopRef.current = true;
    setRun((r) => (r ? { ...r, stopping: true } : r));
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
                <Button ref={stopButton} variant="gray" onClick={stop} disabled={run.stopping} className="h-10! max-sm:h-11!" data-ai-stop="">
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
                  now={motion.now}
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
        <DesignerPick projectId={projectId} assets={assets} pick={status?.pick} generating={generating} onAnswer={apply} onAssets={onAssets} />
        {material && (
          <TitleMaterialPanel
            project={material.project}
            onProject={material.onProject}
            status={status}
            busy={generating || checking || status?.running === true}
            busyId={busyId}
            setRunning={materialRunning}
            apply={materialApply}
            recheck={materialRecheck}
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
        title="LED 安全保護關閉中，仍要生成？"
        message={`${gate?.note ?? ""}生成的圖片會先存進素材，每張照樣付費；${gate?.until ?? ""}`}
        confirmLabel="仍要生成"
        onCancel={() => setAskGate(false)}
        onConfirm={() => {
          setAskGate(false);
          void start();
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
  now: number;
  onMotion: () => void;
  onMotionStage: (clip: Asset, on: boolean) => void;
  onMotionDelete: (clip: Asset) => void;
  /** a last row under the card's controls (「請設計師挑一張」: the designer's note on this still) */
  footer?: React.ReactNode;
}

function StillCard({ projectId, asset, busy, onStage, onDelete, motion, motionBusy, starting, now, onMotion, onMotionStage, onMotionDelete, footer }: StillCardProps) {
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
            <span className="text-label-2 tabular">・{waitedLine(motion.startedAt, now)}</span>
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
