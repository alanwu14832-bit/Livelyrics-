"use client";

// 歌名字卡 and its 字卡質感 (round 39) on the design overview, inside the AI 背景圖 panel (they share
// the song's image call counter and its one-request-at-a-time rule).
//
// The switch turns the card on for this song (the same `output.titleCard` as the console's). With
// Google Gemini the operator can then buy a material for the letters: the browser renders the card's
// real glyphs (./title-glyphs.ts), the press is confirmed with what is sent (a picture that shows
// the song's title and artist, no lyric) and what it costs, and the answer is shown here seen only
// through the letters, the way the stage uses it. The material belongs to one layout of the card:
// when the layout has changed since, the panel says the stage no longer shows it. A 音樂祭看板 prints the
// title flat, in its own layout: with one on the wall no material is sold, and the panel says why.

import { useEffect, useId, useRef, useState } from "react";
import { Alert, Button, Select, Spinner, Switch } from "@/components/ui";
import { SparkleIcon, TrashIcon, WarningCircleIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { AI_BACKGROUND_PROVIDER_LABEL, type AiBackgroundResponse, type AiBackgroundStatus } from "@/lib/ai-background";
import { errorText } from "@/lib/console/ai-backgrounds";
import { TITLE_MATERIALS, titleMaterialOf, type TitleMaterialRequest } from "@/lib/title-material";
import { activePoster } from "@/lib/poster/view";
import { titleCardEnabled } from "@/lib/type/title-card";
import type { Asset, Project } from "@/lib/types";
import { BackgroundRequestError, connectionError, readBackgroundResponse } from "./ai-backgrounds-model";
import { cardNote } from "./poster-model";
import { glyphsBase64, previewMaterial, renderTitleGlyphs, type TitleGlyphs } from "./title-glyphs";

export interface TitleMaterialContext {
  /** the AI 背景圖 status (its `calls`, `running` and `material`) */
  status: AiBackgroundStatus | null;
  /** the panel is generating or re-reading its status */
  busy: boolean;
  /** an asset is being switched or deleted */
  busyId: string | null;
  /** a request is about to go out / has ended (the stills' button waits meanwhile) */
  setRunning: (running: boolean) => void;
  /** take the POST's answer (status + assets) */
  apply: (answer: AiBackgroundResponse) => void;
  /** re-read the status (after a failed or dropped request) */
  recheck: () => void;
  setStage: (asset: Asset, on: boolean) => void;
  askDelete: (asset: Asset) => void;
}

/** What the confirmation says before a material is bought (繁中). */
export function materialConsent(status: Pick<AiBackgroundStatus, "calls" | "maxCalls" | "provider">, label: string, replacing: boolean): string {
  const service = status.provider ? AI_BACKGROUND_PROVIDER_LABEL[status.provider] : "生圖服務";
  return [
    `會把一張黑底白字的圖片送到 ${service}，圖上只有這首歌的歌名與團名，請它把字的表面改畫成「${label}」。歌詞不會送出。`,
    `按一次向 ${service} 付費一次，價格和一張 AI 背景圖相同，並計入這首歌的生成次數（目前 ${status.calls}／${status.maxCalls} 次）。`,
    "舞台上的字仍然是字型排出來的，模型畫的圖只當字裡面的材質，所以不會出現錯字。",
    replacing ? "做好後會取代現在這張質感。" : "",
  ]
    .filter(Boolean)
    .join("");
}

/** The inputs of the card's layout: the glyphs are rendered again when any of them changes. */
function layoutInputs(project: Project): string {
  const o = project.output;
  return JSON.stringify([project.meta?.title ?? "", project.meta?.artist ?? "", project.plan?.typeSystem ?? null, o?.width, o?.height, o?.lyricSafe, titleCardEnabled(o), project.lyrics?.lines?.find((l) => l.text?.trim())?.start ?? null]);
}

export function TitleMaterialPanel({ project, onProject, ...ctx }: { project: Project; onProject: (project: Project) => void } & TitleMaterialContext) {
  const switchId = useId();
  const selectId = useId();
  const stageId = useId();
  const { status, busy } = ctx;
  const on = titleCardEnabled(project.output);
  const poster = activePoster(project.plan) != null;
  const material = titleMaterialOf(project.assets);
  const [saving, setSaving] = useState(false);
  const [choice, setChoice] = useState(TITLE_MATERIALS[0].id);
  const [ask, setAsk] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // the glyphs rendered for one set of layout inputs (null glyphs: the song has no card to draw)
  const [rendered, setRendered] = useState<{ inputs: string; glyphs: TitleGlyphs | null } | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // the card's glyphs and layout key, with the stage's own type layer
  const inputs = layoutInputs(project);
  const projectRef = useRef(project);
  useEffect(() => {
    projectRef.current = project;
  });
  useEffect(() => {
    if (!on) return;
    let active = true;
    renderTitleGlyphs(projectRef.current)
      .then((g) => {
        if (active) setRendered({ inputs, glyphs: g });
      })
      .catch(() => {
        if (active) setRendered({ inputs, glyphs: null });
      });
    return () => {
      active = false;
    };
  }, [inputs, on]);
  const current = on && rendered?.inputs === inputs;
  const glyphs = current ? rendered.glyphs : null;
  const rendering = on && !current;

  // the material as the stage shows it: seen only through the letters
  const stale = !!material && !!glyphs && material.titleCard !== glyphs.layout;
  const materialFile = material ? `${material.id}/${material.file}` : "";
  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !material || !glyphs || stale) return;
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      try {
        previewMaterial(glyphs.canvas, img, canvas);
        setPreviewFailed(false);
      } catch {
        setPreviewFailed(true);
      }
    };
    img.onerror = () => {
      if (active) setPreviewFailed(true);
    };
    img.src = api.assetUrl(project.id, material.id);
    return () => {
      active = false;
    };
    // the asset's id and file identify the picture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materialFile, glyphs, stale, project.id]);

  const toggle = (next: boolean) => {
    if (saving) return;
    setSaving(true);
    setError("");
    api
      .updateProject(project.id, { output: { titleCard: next } })
      .then((saved) => {
        if (!mounted.current) return;
        onProject(saved);
        // whether a material may be bought depends on the card being on: read it again
        ctx.recheck();
      })
      .catch((err: unknown) => {
        if (mounted.current) setError(errorText(err, "沒有存成功，請再試一次。"));
      })
      .finally(() => {
        if (mounted.current) setSaving(false);
      });
  };

  const supported = status?.material?.supported === true;
  const blocked = status?.material?.blocked;
  const chosen = TITLE_MATERIALS.find((m) => m.id === choice) ?? TITLE_MATERIALS[0];
  const canPress = on && !poster && supported && !blocked && !busy && !running && !rendering && !!glyphs && !!status;

  const start = async () => {
    setAsk(false);
    if (!status || !glyphs || !canPress) return;
    setRunning(true);
    ctx.setRunning(true);
    setError("");
    setNotice(`正在替字卡上「${chosen.label}」質感，大約需要半分鐘…`);
    try {
      const body: TitleMaterialRequest = { glyphs: glyphsBase64(glyphs.canvas), layout: glyphs.layout, material: chosen.id, expectCalls: status.calls };
      let response: Response;
      try {
        response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/title-card`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      } catch {
        throw connectionError();
      }
      const answer = await readBackgroundResponse(response);
      ctx.apply(answer);
      if (mounted.current) setNotice(`已替字卡上「${chosen.label}」質感，前奏的歌名會用它顯示。`);
    } catch (err) {
      if (!mounted.current) return;
      setNotice("");
      const unknown = err instanceof BackgroundRequestError && err.uncertain;
      setError(unknown ? `${err.message.replace(/。$/, "")}，不確定這次有沒有生成；正在向伺服器確認。` : errorText(err, "上質感失敗，請稍後再試。"));
      ctx.recheck();
    } finally {
      ctx.setRunning(false);
      if (mounted.current) setRunning(false);
    }
  };

  const hasTypeSystem = !!project.plan?.typeSystem;
  if (!hasTypeSystem) return null;

  return (
    <div className="mt-4 rounded-md border border-separator px-3 py-3" data-title-material={material ? (stale ? "stale" : material.stageOff === true ? "off" : "on") : "none"}>
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={switchId} className="text-[14px] font-medium leading-5 text-label">
          歌名字卡
        </label>
        <Switch id={switchId} checked={on} onChange={toggle} disabled={saving || running} data-title-card-switch="" />
      </div>
      <p className="mt-2 text-[13px] leading-5 text-label-2" data-title-card-note="">
        {cardNote(project)}
      </p>

      {on && (
        <div className="mt-3 border-t border-separator pt-3">
          <p className="text-[14px] font-medium leading-5 text-label">字卡質感</p>
          <p className="mt-1 text-[13px] leading-5 text-label-2">
            請 AI 替歌名的字加上材質。字本身仍然是字型排出來的，AI 畫的圖只用在字裡面，所以不會出現錯字。
          </p>
          {poster && (
            <p className="mt-1 text-[13px] leading-5 text-label" data-title-material-poster="">
              看板的歌名只用墨色印，不會有質感。畫面風格切回電影感，才能上質感。
            </p>
          )}

          {material && (
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start" data-title-material-card="">
              <div className="w-full overflow-hidden rounded-md bg-black sm:w-64 sm:shrink-0">
                {stale || previewFailed || !glyphs ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={api.assetUrl(project.id, material.id)} alt="" className="block h-auto w-full opacity-60" />
                ) : (
                  <canvas ref={preview} className="block h-auto w-full" role="img" aria-label={`歌名字卡加上質感後的樣子：${material.name}`} data-title-material-preview="" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium leading-5 text-label">{material.name}</p>
                {stale ? (
                  <p className="mt-1 flex items-start gap-2 text-[13px] leading-5 text-label" data-title-material-stale="">
                    <WarningCircleIcon size={16} className="mt-0.5 shrink-0 text-orange-text" />
                    <span className="min-w-0">字卡的版面（歌名、團名、字型或輸出尺寸）在這張質感做好之後改過，舞台現在顯示原本的字卡。要用質感請重新上一次。</span>
                  </p>
                ) : (
                  <p className="mt-1 text-[13px] leading-5 text-label-2">
                    {material.stageOff === true
                      ? "已關閉，舞台顯示原本的字卡。"
                      : poster
                        ? "只在電影感顯示，現在牆上的看板不會用到它。"
                        : "舞台和匯出的影片會用它顯示歌名。亮度會維持在看得清楚的範圍，所以材質的暗部比這裡淡。"}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="flex items-center gap-2">
                    <Switch id={stageId} checked={material.stageOff !== true} onChange={(v) => ctx.setStage(material, v)} disabled={ctx.busyId === material.id || running} data-title-material-stage="" />
                    <label htmlFor={stageId} className="text-[13px] leading-5 text-label">
                      用在舞台
                    </label>
                  </span>
                  <Button variant="plain" size="sm" onClick={() => ctx.askDelete(material)} disabled={ctx.busyId === material.id || running} data-title-material-delete="">
                    <TrashIcon size={16} />
                    刪除
                  </Button>
                </div>
              </div>
            </div>
          )}

          {supported ? (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label htmlFor={selectId} className="flex flex-col gap-1 text-[13px] leading-5 text-label-2">
                質感
                <Select id={selectId} size="lg" value={choice} disabled={running || busy} onChange={(e) => setChoice(e.target.value)} className="max-sm:[&_select]:h-11" data-title-material-choice="">
                  {TITLE_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </label>
              <Button variant="tinted" size="lg" onClick={() => setAsk(true)} disabled={!canPress} loading={running} className="max-sm:h-11" data-title-material-start="">
                <SparkleIcon size={16} />
                {material ? "重新上質感" : "上質感"}
              </Button>
              {rendering && (
                <span className="flex items-center gap-2 text-[13px] leading-5 text-label-2">
                  <Spinner size={14} />
                  正在準備字卡的字形…
                </span>
              )}
            </div>
          ) : (
            status && (
              <p className="mt-3 text-[13px] leading-5 text-label-2" data-title-material-unsupported="">
                {status.enabled ? "上質感需要 Google Gemini 的生圖金鑰（目前設定的服務不能依圖片改畫）。" : "伺服器設定生圖金鑰（Google Gemini）後才能上質感。"}
                {material && !poster ? "已存的質感照常使用。" : ""}
              </p>
            )
          )}
          {supported && blocked && !running && (
            <p className="mt-2 text-[13px] leading-5 text-label-2" data-title-material-blocked="">
              {blocked}
            </p>
          )}
          {supported && !blocked && !rendering && !glyphs && (
            <p className="mt-2 text-[13px] leading-5 text-label-2">這首歌目前排不出字卡，沒有字形可以上質感。</p>
          )}
          {supported && glyphs && !glyphs.fontsReady && <p className="mt-2 text-[13px] leading-5 text-label-2">字型沒有全部載入完成，字形可能不是這首歌的字型；連上網路重新整理後再上質感比較準確。</p>}
        </div>
      )}

      <div role="status" aria-live="polite" data-title-material-status="">
        {notice && <p className="mt-3 text-[13px] leading-5 text-label">{notice}</p>}
      </div>
      <div role="alert" data-title-material-error="">
        {error && (
          <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-red-text">
            <WarningCircleIcon size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0">{error}</span>
          </p>
        )}
      </div>

      <Alert
        open={ask}
        title={`替歌名字卡上「${chosen.label}」質感？`}
        message={status ? materialConsent(status, chosen.label, !!material) : ""}
        confirmLabel="送出並生成"
        onCancel={() => setAsk(false)}
        onConfirm={() => void start()}
      />
    </div>
  );
}
