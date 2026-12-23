"use client";

// AI 背景圖 (round 30): the song's generation state, and the run of stills a press buys one request at a
// time. Held by the page, not by the panel: with a 音樂祭看板 on the wall the panel is folded away and comes
// and goes with the look, and what was paid for goes on whichever look is up. A run stops after the still
// being made on 停止, when the page is left, and when a pipeline run starts. The loop and the copy:
// ./ai-backgrounds-model.ts. Server contract: src/lib/ai-background.ts.

import { useCallback, useEffect, useRef, useState } from "react";
import type { AiBackgroundResponse, AiBackgroundStatus } from "@/lib/ai-background";
import { aiStills, errorText } from "@/lib/console/ai-backgrounds";
import type { Asset } from "@/lib/types";
import { BackgroundRequestError, connectionError, generateStills, progressLine, readBackgroundResponse, referenceOutcome, verifiedLine } from "./ai-backgrounds-model";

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

function sameAssets(a: readonly Asset[], b: readonly Asset[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

const stillKey = (list: readonly Asset[]) => aiStills(list).map((a) => a.id).join(",");

export interface StillsRun {
  index: number;
  total: number;
  done: number;
  stopping: boolean;
}

export interface AiStillsController {
  /** null until the first answer */
  status: AiBackgroundStatus | null;
  /** re-reading the status before the button may be offered: the first load, after a dropped request or an error */
  checking: boolean;
  statusError: string;
  run: StillsRun | null;
  /** round 39: a title material is being generated (the same lease and counter as a still) */
  materialRun: boolean;
  setMaterialRun: (running: boolean) => void;
  notice: string;
  error: string;
  setNotice: (text: string) => void;
  setError: (text: string) => void;
  /** buy this many stills, sending these reference pictures along (null: the text only) */
  start: (total: number, references: string[] | null) => Promise<void>;
  /** no further still after the one being made */
  stop: () => void;
  /** take the answer of another request about the song's pictures (字卡質感, 請設計師挑一張) */
  apply: (answer: AiBackgroundResponse) => void;
  /** re-read the status at once (after a failed or dropped request) */
  recheck: () => void;
}

/** `active`: the song has the feature on the page now (not while it loads, nor during a pipeline run). */
export function useAiStills({ projectId, assets, active: offered, onAssets }: { projectId: string; assets: Asset[]; active: boolean; onAssets: (assets: Asset[]) => void }): AiStillsController {
  const url = `/api/projects/${encodeURIComponent(projectId)}/ai-backgrounds`;
  const [status, setStatus] = useState<AiBackgroundStatus | null>(null);
  const [checking, setChecking] = useState(true);
  // bumped to re-read the status at once
  const [again, setAgain] = useState(0);
  const [statusError, setStatusError] = useState("");
  const [run, setRun] = useState<StillsRun | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [materialRun, setMaterial] = useState(false);
  const [was, setWas] = useState(offered);
  if (offered !== was) {
    setWas(offered);
    if (!offered) setRun((r) => (r ? { ...r, stopping: true } : r));
    else {
      // back on the page (a pipeline run ended): what the server has is read again
      setChecking(true);
      if (!run) {
        setNotice("");
        setError("");
      }
    }
  }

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
      mounted.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      // the page is left, or a pipeline run starts: the still being made finishes, no further one is asked for
      stopRef.current = true;
    },
    [offered],
  );

  /**
   * Take a server answer; false when it is dropped. `sentAt`: the epoch a GET was sent in (an answer
   * older than a local change or a POST is stale; a POST's own answer is always current).
   */
  const take = useCallback((answer: AiBackgroundResponse, sentAt?: number): boolean => {
    if (!mounted.current || (sentAt !== undefined && sentAt !== epoch.current)) return false;
    const { assets: list, ...rest } = answer;
    delete (rest as { created?: string }).created;
    setStatus(rest);
    serverKey.current = stillKey(list);
    if (!sameAssets(assetsRef.current, list)) onAssetsRef.current(list);
    return true;
  }, []);
  const apply = useCallback((answer: AiBackgroundResponse) => void take(answer), [take]);
  const setMaterialRun = useCallback((running: boolean) => {
    // a GET sent before the request, or before its answer, is stale
    epoch.current++;
    setMaterial(running);
  }, []);
  const recheck = useCallback(() => {
    setChecking(true);
    setAgain((n) => n + 1);
  }, []);

  const generating = run != null;
  const polling = offered && (checking || generating || materialRun || status?.running === true);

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
        if (!take(answer, sentAt)) {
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
  }, [polling, again, url, take]);

  // the stills changed elsewhere on the page (deleted in 素材): the counts and the reason follow them
  const localKey = stillKey(assets);
  useEffect(() => {
    if (!offered || polling || serverKey.current === null || serverKey.current === localKey) return;
    let active = true;
    const sentAt = epoch.current;
    request(url)
      .then((answer) => {
        if (active) take(answer, sentAt);
      })
      .catch(() => {
        /* the next press re-reads it anyway */
      });
    return () => {
      active = false;
    };
  }, [localKey, offered, polling, url, take]);

  const start = useCallback(
    async (total: number, references: string[] | null) => {
      if (!status || run) return;
      stopRef.current = false;
      setError("");
      setNotice(progressLine(1, total));
      setRun({ index: 1, total, done: 0, stopping: false });
      let last = { calls: status.calls, kept: status.kept };
      let withPictures = 0;
      const outcome = await generateStills({
        total,
        expectCalls: status.calls,
        post: async (expectCalls) => {
          epoch.current++;
          try {
            return await request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectCalls, ...(references ? { references } : {}) }) });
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
          take(answer);
          if (mounted.current) setRun((r) => (r ? { ...r, done: index } : r));
        },
        stopped: () => stopRef.current,
      });
      if (!mounted.current) return;
      setRun(null);
      const { done } = outcome;
      const made = done > 0 ? `這次生成了 ${done} 張。${references ? referenceOutcome(done, withPictures) : ""}` : "";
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
        recheck();
        return;
      }
      if (outcome.blocked) setNotice(`${made}${outcome.blocked}`);
      else if (outcome.stopped) setNotice(done > 0 ? `已停止。${made}` : "已停止，沒有生成新的圖片。");
      else setNotice(`已生成 ${done} 張，顯示在下方。${references ? referenceOutcome(done, withPictures) : ""}`);
    },
    [status, run, url, take, recheck],
  );

  const stop = useCallback(() => {
    stopRef.current = true;
    setRun((r) => (r ? { ...r, stopping: true } : r));
  }, []);

  return { status, checking, statusError, run, materialRun, setMaterialRun, notice, error, setNotice, setError, start, stop, apply, recheck };
}
