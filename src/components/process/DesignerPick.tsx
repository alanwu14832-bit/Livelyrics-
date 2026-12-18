"use client";

// 「請設計師挑一張」 inside the AI 背景圖 panel. When the song keeps at least two generated stills and
// Claude is connected, one press sends the kept stills to the designer (one Claude call, no new image)
// and the answer comes back as advice: the recommended still's card gets a badge, every card a short
// note, a summary sits under the button. Nothing is switched on its own; 「只用推薦的這張」 turns
// 用在舞台 off for the other stills with the panel's own switches' PATCH, so it is undone the same way.
//
// The panel owns the state: the server's word arrives in its status (`AiBackgroundStatus.pick`) and
// every answer read here goes back through `onAnswer` (the panel's `apply`). An answer is shown only
// while it is about exactly the stills on the page (`pickView`); after a still is deleted or generated
// it is stale and says so. While a pick runs somewhere else (another tab, a request sent before a
// reload) the state is re-read every few seconds, and after a dropped request it is re-read before the
// button is offered again.
//
// `PickCardNote` is what a still's card shows (AiBackgrounds.tsx passes it as the card's `footer`).
// Copy and decisions: ./designer-pick-model.ts. Server: src/lib/server/ai-background-pick.ts.

import { useEffect, useRef, useState } from "react";
import { Button, Spinner, Tag } from "@/components/ui";
import { CheckCircleIcon, EyeIcon, WarningCircleIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import type { AiBackgroundPickStatus, AiBackgroundResponse } from "@/lib/ai-background";
import { aiStills, errorText } from "@/lib/console/ai-backgrounds";
import type { Asset } from "@/lib/types";
import { BackgroundRequestError, connectionError, readBackgroundResponse } from "./ai-backgrounds-model";
import {
  askBlocked,
  cardVerdict,
  onlyBestChanges,
  onlyBestDone,
  PICK_BUTTON,
  PICK_COST_LINE,
  PICK_ONLY_BUTTON,
  PICK_RUNNING_LINE,
  PICK_STALE_LINE,
  pickView,
  summaryLine,
  VERDICT_LABEL,
} from "./designer-pick-model";

const POLL_MS = 3000;

async function request(url: string, init?: RequestInit): Promise<AiBackgroundResponse> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw connectionError();
  }
  return readBackgroundResponse(response);
}

export interface DesignerPickProps {
  projectId: string;
  /** the page's asset list (the stills the cards show) */
  assets: Asset[];
  /** the server's word, from the panel's status; undefined until it has loaded */
  pick: AiBackgroundPickStatus | undefined;
  /** the panel is generating stills now: the set is about to change */
  generating: boolean;
  /** a fresh answer of an ai-backgrounds route (the panel takes its status and asset list) */
  onAnswer: (answer: AiBackgroundResponse) => unknown;
  /** a new asset list after a stage switch */
  onAssets: (assets: Asset[]) => void;
}

export function DesignerPick({ projectId, assets, pick, generating, onAnswer, onAssets }: DesignerPickProps) {
  const url = `/api/projects/${encodeURIComponent(projectId)}/ai-backgrounds`;
  const [asking, setAsking] = useState(false);
  // re-reading the state before the button is offered again: after a dropped request (`at`: the answer
  // stored before it, to tell what the request did) or a refused one (quiet: nothing to report)
  const [confirming, setConfirming] = useState<{ at: string | null; quiet: boolean } | null>(null);
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const askButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  const refocus = useRef(false);
  const latest = useRef({ onAnswer, confirming, key: "" });

  // what an answer must still match when it arrives: the page's stills and their switches
  const assetsKey = assets.map((a) => (a.stageOff ? `${a.id}~` : a.id)).join(",");
  useEffect(() => {
    latest.current = { onAnswer, confirming, key: assetsKey };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runningElsewhere = pick?.enabled === true && pick.running && !asking;
  const watching = !asking && !generating && (confirming != null || runningElsewhere);
  const firstDelay = confirming != null ? 0 : POLL_MS;
  useEffect(() => {
    if (!watching) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const sentWith = latest.current.key;
      try {
        const answer = await request(url);
        if (!active) return;
        // an answer older than a change on the page is dropped (the next one is current)
        if (sentWith === latest.current.key) {
          latest.current.onAnswer(answer);
          const waited = latest.current.confirming;
          if (waited && !answer.pick?.running) {
            if (!waited.quiet) setNotice((answer.pick?.result?.at ?? null) !== waited.at ? "已確認：設計師挑好了。" : "已確認：這次沒有挑成，沒有存下建議。");
            setConfirming(null);
          }
        }
      } catch {
        /* the next tick asks again */
      }
      if (active) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, firstDelay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [watching, firstDelay, url]);

  // keyboard focus: back to the button when a press ends, or when 「只用推薦的這張」 is done and gone
  const wasAsking = useRef(false);
  useEffect(() => {
    const ended = wasAsking.current && !asking;
    wasAsking.current = asking;
    if (!ended && !(refocus.current && !applying)) return;
    refocus.current = false;
    const active = document.activeElement;
    if (active == null || active === document.body) askButton.current?.focus({ preventScroll: true });
  }, [asking, applying]);

  if (!pick) return null;
  const stills = aiStills(assets);
  const view = pickView(pick, assets);
  const offer = pick.enabled && stills.length > 0;
  // without Claude there is no button; an answer that still applies is shown all the same
  if (!offer && view.kind !== "current") return null;

  const running = pick.enabled && (asking || pick.running);
  const blocked = askBlocked(pick, stills.length, generating);
  const canAsk = offer && !blocked && !running && !confirming && !applying;
  const changes = onlyBestChanges(view, assets);

  const ask = async () => {
    if (!canAsk) return;
    const before = pick.result?.at ?? null;
    setAsking(true);
    setError("");
    setNotice("");
    try {
      const answer = await request(`${url}/pick`, { method: "POST" });
      if (mounted.current) onAnswer(answer);
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof BackgroundRequestError && err.uncertain) {
        // the server may still be asking Claude: no error yet, and no button until the state is re-read
        setNotice(`${err.message}設計師可能還在挑，正在確認…`);
        setConfirming({ at: before, quiet: false });
      } else {
        setError(errorText(err, "這次沒有挑成，請稍後再試。"));
        setConfirming({ at: before, quiet: true });
      }
    } finally {
      if (mounted.current) setAsking(false);
    }
  };

  const applyOnlyBest = async () => {
    if (!changes.length || applying) return;
    setApplying(true);
    setError("");
    let off = 0;
    try {
      for (const change of changes) {
        const r = await api.setAiBackgroundStage(projectId, change.id, change.on);
        onAssets(r.assets);
        if (!change.on) off++;
      }
      if (mounted.current) setNotice(onlyBestDone(view, off));
    } catch (err) {
      if (mounted.current) setError(errorText(err, "舞台設定沒有存成功，請稍後再試。"));
    } finally {
      refocus.current = true;
      if (mounted.current) setApplying(false);
    }
  };

  return (
    <div className="mt-4 min-w-0 rounded-md bg-fill-4 px-3 py-2.5" data-testid="designer-pick" data-pick-state={running ? "running" : view.kind}>
      {(offer || changes.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {offer && (
            <Button ref={askButton} variant="gray" icon={EyeIcon} loading={asking} disabled={!canAsk} onClick={() => void ask()} className="h-9! max-sm:h-11! max-sm:flex-1" data-pick-ask="">
              {PICK_BUTTON}
            </Button>
          )}
          {changes.length > 0 && (
            <Button variant="gray" loading={applying} disabled={applying || running} onClick={() => void applyOnlyBest()} className="h-9! max-sm:h-11! max-sm:flex-1" data-pick-only="">
              {PICK_ONLY_BUTTON}
            </Button>
          )}
        </div>
      )}
      {offer && (
        <p className="mt-1.5 text-[12px] leading-4 text-label-2" data-pick-cost="">
          {PICK_COST_LINE}
          {blocked && !running && <span data-pick-blocked="">{blocked}</span>}
        </p>
      )}

      {/* the live region stays mounted; only its text changes */}
      <div role="status" aria-live="polite" data-pick-status="">
        {running ? (
          <p className="mt-2 flex items-center gap-2 text-[13px] leading-5 text-label">
            <Spinner size={14} />
            {PICK_RUNNING_LINE}
          </p>
        ) : (
          <>
            {view.kind === "current" && (
              <p className={offer ? "mt-2 text-[13px] leading-5 text-label" : "text-[13px] leading-5 text-label"} data-pick-summary="">
                {summaryLine(view)}
              </p>
            )}
            {view.kind === "stale" && (
              <p className="mt-2 text-[13px] leading-5 text-label-2" data-pick-stale="">
                {PICK_STALE_LINE}
              </p>
            )}
            {notice && <p className="mt-1 text-[13px] leading-5 text-label-2">{notice}</p>}
          </>
        )}
      </div>
      <div role="alert" data-pick-error="">
        {error && (
          <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-red-text">
            <WarningCircleIcon size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0">{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** What a still's card says about the designer's answer: the badge or a short word, and the note. Nothing while there is no current answer. */
export function PickCardNote({ pick, assets, assetId }: { pick: AiBackgroundPickStatus | undefined; assets: readonly Asset[]; assetId: string }) {
  const verdict = cardVerdict(pickView(pick, assets), assetId);
  if (!verdict) return null;
  return (
    <span className="flex min-w-0 flex-col items-start gap-1 border-t border-separator px-3 py-2.5" data-pick-note={verdict.kind}>
      {verdict.kind === "best" ? (
        <Tag tone="tint" icon={CheckCircleIcon}>
          {VERDICT_LABEL.best}
        </Tag>
      ) : (
        <span className="text-[12px] leading-4 text-label-2">{VERDICT_LABEL[verdict.kind]}</span>
      )}
      <span className="min-w-0 text-[13px] leading-5 text-label">{verdict.note}</span>
    </span>
  );
}
