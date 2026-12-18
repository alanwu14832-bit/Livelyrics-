"use client";

// AI 背景圖 (round 36): what the generated stills do on stage for this song. 底紋: the dim texture in
// the look's colours (rounds 30 to 35). 主畫面: the still is the main picture outside the words'
// box. Stored in `output.backdrop` and applied live by the stage; the next still is then asked
// for, and drawn, as a main picture (src/lib/server/ai-background-job.ts).

import { useId, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { backdropIsPlate } from "@/lib/output";
import type { Project } from "@/lib/types";
import { SegmentedControl } from "@/components/ui";

type Role = "texture" | "plate";

const OPTIONS = [
  { value: "texture", label: "底紋" },
  { value: "plate", label: "主畫面" },
] as const;

const EXPLAIN: Record<Role, string> = {
  texture: "背景圖只當很暗的底紋，原本的畫面是主角。",
  plate: "背景圖在歌詞以外的地方當主畫面，原本的圖形疊在上面；歌詞周圍仍然會讓開。",
};

export function BackdropRole({ project, onProject, stills }: { project: Project; onProject: (project: Project) => void; stills: number }) {
  const labelId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const role: Role = backdropIsPlate(project.output) ? "plate" : "texture";

  const choose = (next: Role) => {
    if (next === role || saving) return;
    const ticket = ++latest.current;
    setSaving(true);
    setError(null);
    api
      .updateProject(project.id, { output: { backdrop: next } })
      .then((saved) => {
        if (ticket === latest.current) onProject(saved);
      })
      .catch((err: unknown) => {
        if (ticket === latest.current) setError(err instanceof Error && err.message ? `沒有存成功：${err.message}` : "沒有存成功，請再試一次。");
      })
      .finally(() => {
        if (ticket === latest.current) setSaving(false);
      });
  };

  return (
    <div className="mt-4 rounded-md border border-separator px-3 py-3" data-backdrop-role={role}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span id={labelId} className="text-[14px] font-medium leading-5 text-label">
          背景圖在舞台上的份量
        </span>
        <SegmentedControl<Role> value={role} options={OPTIONS} onChange={choose} label="背景圖在舞台上的份量" disabled={saving} touch />
      </div>
      <p className="mt-2 text-[13px] leading-5 text-label-2" aria-live="polite">
        {EXPLAIN[role]}
      </p>
      {role === "plate" && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-5 text-label-2" data-backdrop-notes="">
          <li>之後生成的圖會照主畫面的需求來畫。使用 Google Gemini 時改用 Nano Banana 3：每張圖的價格相同，輸入與思考的費用略高。</li>
          {stills > 0 && <li>先前當底紋生成的圖幾乎全黑，當主畫面會很空，建議刪掉後重新生成。</li>}
          <li>原本畫面裡深色的部分會透出背景圖。</li>
        </ul>
      )}
      <div role="alert">{error && <p className="mt-2 text-[13px] leading-5 text-red-text">{error}</p>}</div>
    </div>
  );
}
