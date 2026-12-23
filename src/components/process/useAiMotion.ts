"use client";

// AI 背景圖's motion clips (round 33): the panel's state for them. A clip takes minutes, so a press
// only starts it (POST /ai-motion); while the song has a clip pending, this hook asks the server
// every few seconds whether it has arrived (POST /ai-motion/check, which also stores it), also after
// a reload or from another tab. Held by the page, not by the panel: with a 音樂祭看板 on the wall the
// panel is folded away, and a clip nobody asks for is given up after half an hour, paid as it is.
// Server contract: src/lib/ai-background.ts.

import { useCallback, useEffect, useRef, useState } from "react";
import { isAiMotion, motionClipOf, type AiMotionResponse, type AiMotionStatus } from "@/lib/ai-background";
import { aiStills, errorText } from "@/lib/console/ai-backgrounds";
import type { Asset } from "@/lib/types";
import { BackgroundRequestError, connectionError } from "./ai-backgrounds-model";
import { motionVerifiedLine, readMotionResponse } from "./ai-motion-model";

const CHECK_MS = 8000;

async function request(url: string, init?: RequestInit): Promise<AiMotionResponse> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw connectionError();
  }
  return readMotionResponse(response);
}

const clipKey = (list: readonly Asset[]) => list.filter(isAiMotion).map((a) => `${a.id}:${a.motionOf}`).join(",");

export interface AiMotionController {
  /** null until the first answer */
  status: AiMotionStatus | null;
  /** the still a start request is out for */
  starting: string | null;
  notice: string;
  error: string;
  start: (stillId: string) => Promise<void>;
  clearMessages: () => void;
}

/** `active`: the song has the feature on the page now (not while it loads, nor during a pipeline run). */
export function useAiMotion({ projectId, assets, active: offered, onAssets }: { projectId: string; assets: Asset[]; active: boolean; onAssets: (assets: Asset[]) => void }): AiMotionController {
  const url = `/api/projects/${encodeURIComponent(projectId)}/ai-motion`;
  const [status, setStatus] = useState<AiMotionStatus | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [was, setWas] = useState(offered);
  if (offered !== was) {
    setWas(offered);
    if (offered) {
      setNotice("");
      setError("");
    }
  }

  const mounted = useRef(true);
  const assetsRef = useRef(assets);
  const onAssetsRef = useRef(onAssets);
  // the failure already told to the operator (a status keeps it until the next press)
  const toldFailure = useRef<string | null>(null);
  useEffect(() => {
    assetsRef.current = assets;
    onAssetsRef.current = onAssets;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Take an answer. The asset list is taken only when this answer stored a clip (`created`) or `withAssets` says so. */
  const apply = useCallback((answer: AiMotionResponse, withAssets = false): void => {
    if (!mounted.current) return;
    const { assets: list, created, ...rest } = answer;
    setStatus(rest);
    if ((created || withAssets) && clipKey(list) !== clipKey(assetsRef.current)) onAssetsRef.current(list);
    if (created) {
      setError("");
      setNotice("動態背景做好了，舞台會用它取代這張靜態背景圖；不想用可以關掉「動態」。");
    } else if (rest.failed && !rest.pending) {
      const key = `${rest.failed.still}@${rest.failed.at}`;
      if (toldFailure.current !== key) {
        toldFailure.current = key;
        setNotice("");
        setError(rest.failed.message);
      }
    }
  }, []);

  // the first read, and again when the stills change (a deleted still takes its pending clip with it)
  const stillKey = aiStills(assets).map((a) => a.id).join(",");
  useEffect(() => {
    if (!offered) return;
    let active = true;
    request(url)
      .then((answer) => {
        if (!active) return;
        // a failure from an earlier visit is shown on its card's next press, not announced on arrival
        if (answer.failed && !answer.pending && toldFailure.current === null) toldFailure.current = `${answer.failed.still}@${answer.failed.at}`;
        apply(answer);
      })
      .catch(() => {
        /* the panel's own status line reports a server that cannot be reached */
      });
    return () => {
      active = false;
    };
  }, [url, offered, stillKey, apply]);

  // while a clip is pending: ask whether it has arrived
  const pendingStill = status?.pending?.still ?? null;
  useEffect(() => {
    if (!offered || !pendingStill) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let failed = 0;
    const tick = async () => {
      try {
        const answer = await request(`${url}/check`, { method: "POST" });
        if (!active) return;
        failed = 0;
        apply(answer);
      } catch {
        if (!active) return;
        failed++;
      }
      if (active) timer = setTimeout(tick, failed ? Math.min(60_000, CHECK_MS * 2 ** failed) : CHECK_MS);
    };
    timer = setTimeout(tick, CHECK_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [offered, pendingStill, url, apply]);

  const start = useCallback(
    async (stillId: string) => {
      if (!status || starting) return;
      const before = status.calls;
      setStarting(stillId);
      setError("");
      setNotice("正在把這張背景圖送去製作動態背景…");
      try {
        const answer = await request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ still: stillId, expectCalls: before }) });
        if (!mounted.current) return;
        toldFailure.current = null;
        apply(answer, true);
        if (!answer.created) setNotice(answer.pending ? "已開始製作，通常要等幾分鐘。可以離開這個頁面，回來時會自動取回。" : "");
      } catch (err) {
        if (!mounted.current) return;
        if (err instanceof BackgroundRequestError && err.uncertain) {
          // nothing is known about the request: read what the server has before saying anything
          setNotice(`${err.message}正在確認剛才的請求…`);
          try {
            const answer = await request(url);
            if (!mounted.current) return;
            apply(answer, true);
            setNotice(motionVerifiedLine(before, answer, !!motionClipOf(answer.assets, stillId) && !answer.pending));
          } catch {
            if (mounted.current) setNotice("目前無法確認剛才的請求，請稍後重新整理頁面。");
          }
        } else {
          setNotice("");
          setError(errorText(err, "動態背景沒有開始製作，請稍後再試。"));
          request(url)
            .then((answer) => {
              if (!mounted.current) return;
              if (answer.failed) toldFailure.current = `${answer.failed.still}@${answer.failed.at}`;
              apply(answer, true);
            })
            .catch(() => {});
        }
      } finally {
        if (mounted.current) setStarting(null);
      }
    },
    [status, starting, url, apply],
  );

  const clearMessages = useCallback(() => {
    setNotice("");
    setError("");
  }, []);

  return { status, starting, notice, error, start, clearMessages };
}
