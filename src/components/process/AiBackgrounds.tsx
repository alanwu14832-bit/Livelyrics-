"use client";

import { useEffect, useState } from "react";
import { Button, Panel } from "@/components/ui";
import type { AiBackgroundStatus } from "@/lib/ai-background";
import type { Asset } from "@/lib/types";

type BackgroundResponse = AiBackgroundStatus & { assets: Asset[] };

async function readResponse(response: Response): Promise<BackgroundResponse> {
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "無法取得 AI 背景圖狀態。");
  return body;
}

export function AiBackgrounds({ id, onAssets }: { id: string; onAssets: (assets: Asset[]) => void }) {
  const url = `/api/projects/${encodeURIComponent(id)}/ai-backgrounds`;
  const [status, setStatus] = useState<AiBackgroundStatus | null>(null);
  const [count, setCount] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (submitting) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const result = await readResponse(await fetch(url, { cache: "no-store" }));
        if (!active) return;
        setStatus(result);
        onAssets(result.assets);
        if (result.running) timer = setTimeout(check, 3000);
      } catch {
        if (active) setError("目前無法取得 AI 背景圖狀態，請重新整理。");
      }
    }
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [onAssets, submitting, url]);

  const remaining = status?.remaining ?? 0;
  const next = Math.min(count, remaining);
  const running = submitting || status?.running === true;
  async function generate() {
    if (!status || running || !next) return;
    setSubmitting(true);
    setError("");
    setMessage("");
    try {
      const result = await readResponse(await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: status.used + next }),
      }));
      setStatus(result);
      onAssets(result.assets);
      setMessage(`這首歌已儲存 ${result.saved} 張 AI 背景圖。`);
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : "無法連線，請稍後再試。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Panel title="AI 背景圖">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {running ? <p role="status">正在生成背景圖，已完成的圖片會保留。</p> : remaining > 0 ? (
          <>
            <label className="flex items-center gap-2 text-sm">
              生成張數
              <select
                value={next}
                onChange={(event) => setCount(Number(event.target.value))}
                className="rounded-lg border border-separator bg-bg px-2 py-1"
              >
                {Array.from({ length: remaining }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} 張</option>)}
              </select>
            </label>
            <p className="text-sm text-label-2">這首歌會生成 {next} 張圖。</p>
            <Button type="button" size="sm" variant="secondary" onClick={generate}>生成背景圖</Button>
          </>
        ) : status ? <p className="text-sm text-label-2">這首歌已達生成上限。</p> : null}
      </div>
      {status && !message && status.saved > 0 && <p className="mt-2 text-sm text-label-2">已儲存 {status.saved} 張，舞台會重複使用。</p>}
      {message && <p role="status" className="mt-2 text-sm text-label-2">{message}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-label">{error}</p>}
    </Panel>
  );
}
