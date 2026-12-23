"use client";

// 立體主角 (round 41) on the design overview: the 3D model that stands in the song's picture. The row
// says which one it is; the sheet shows the library (a picture and a name each) and swaps it at once —
// no Claude call, no charge. A picture that is replaced this way is kept with the program, so 「拿掉立體
// 主角」 brings it back exactly; without one (the song was designed with a model) the picture is drawn
// again. The size is the model's height beside the words.

import { useEffect, useEffectEvent, useId, useState } from "react";
import { Button, InsetGroup, ListRow, Sheet, Slider } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api } from "@/lib/api-client";
import { withoutPoster } from "@/lib/console/plan-edit";
import { hashString } from "@/lib/stage/motif";
import { composeSculptureProgram, sculptureName } from "@/lib/stage/sculpture/compose";
import { MODELS } from "@/lib/stage/sculpture/library";
import { SIZE_RANGE, type StoredSculpture } from "@/lib/stage/sculpture/stored";
import type { Project, SceneProgram } from "@/lib/types";

export const NO_MODEL_INSTRUCTION = "不要立體主角，主角用畫的";

/** The program with another model in it; the picture it replaces travels along. */
export function withModel(project: Project, id: string): SceneProgram | null {
  const plan = project.plan;
  if (!plan) return null;
  const now = plan.sceneProgram ?? null;
  const next = composeSculptureProgram({
    model: id,
    sections: plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy })),
    seed: hashString(project.id),
    title: project.meta.title,
    lyrics: (project.lyrics?.lines ?? []).some((l) => l.text?.trim()),
  });
  if (!next) return null;
  // the first picture that was not picked here is the one to come back to
  const library = (now?.sculpture as StoredSculpture | null | undefined)?.library;
  const before = now?.replaced ?? (now && !(library && now.engine === "offline") ? { ...now, replaced: undefined } : undefined);
  return { ...next, enabled: now?.enabled !== false, ...(before ? { replaced: before } : {}) };
}

const SAVE_MS = 350;

/**
 * 主角大小: saved a moment after the last change, one save at a time. The slider stays usable meanwhile
 * (arrow keys, 「重設」); what changed during a save goes out with the next one.
 */
function SizeSlider({ stored, disabled, onSave }: { stored: number; disabled?: boolean; onSave: (size: number) => Promise<boolean> }) {
  const [size, setSize] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const send = useEffectEvent(async (v: number) => {
    if (v !== stored) {
      setSaving(true);
      await onSave(v);
      setSaving(false);
    }
    // saved, or refused with a message: the stored size rules again, unless the slider has moved on
    setSize((now) => (now === v ? null : now));
  });
  useEffect(() => {
    if (size == null || saving || disabled) return;
    const t = setTimeout(() => void send(size), SAVE_MS);
    return () => clearTimeout(t);
  }, [size, saving, disabled]);
  return <Slider label="主角大小" value={size ?? stored} min={SIZE_RANGE[0]} max={SIZE_RANGE[1]} step={0.05} onChange={setSize} format={(v) => `${Math.round(v * 100)}%`} resetValue={1} disabled={disabled} />;
}

export function SculpturePanel({ project, disabled, onProject, onRegenerate }: { project: Project; disabled?: boolean; onProject?: (project: Project) => void; onRegenerate?: (instruction: string) => void }) {
  const plan = project.plan;
  const program = plan?.sceneProgram ?? null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const footId = useId();
  if (!plan || !program) return null;

  const stored = program.sculpture as StoredSculpture | null | undefined;
  const name = sculptureName(program);
  const current = stored?.library ?? null;

  const save = async (next: SceneProgram, what: string): Promise<boolean> => {
    setBusy(what);
    setError(null);
    try {
      onProject?.(await api.updateProject(project.id, { plan: { ...withoutPoster(plan), sceneProgram: next } }));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const choose = async (id: string) => {
    const next = withModel(project, id);
    if (next && (await save(next, id))) setOpen(false);
  };
  const remove = async () => {
    if (program.replaced) {
      if (await save({ ...(program.replaced as SceneProgram), enabled: program.enabled }, "none")) setOpen(false);
    } else {
      setOpen(false);
      onRegenerate?.(NO_MODEL_INSTRUCTION);
    }
  };

  return (
    <div data-testid="sculpture-panel" data-sculpture={current ?? (name ? "own" : "")}>
      <InsetGroup className="mt-5" footer={name ? "真正的 3D 模型：舞台替它打光、投影、映出倒影，主歌退後、副歌變大變亮。它永遠站在字的另一側。" : "從模型庫挑一樣東西站進畫面。現在的畫面會留著，隨時可以換回來；不呼叫 Claude，不花錢。"}>
        <ListRow
          title="立體主角"
          subtitle={name || "沒有"}
          accessory={
            <Button variant="tinted" size="sm" disabled={disabled || !!busy} onClick={() => setOpen(true)} data-testid="sculpture-open">
              {name ? "更換…" : "加入…"}
            </Button>
          }
        />
        {name && (
          <div className="px-4 py-3" data-testid="sculpture-size">
            <SizeSlider key={current ?? "own"} stored={stored?.size ?? 1} disabled={disabled || (!!busy && busy !== "size")} onSave={(size) => save({ ...program, sculpture: { ...stored, size } }, "size")} />
          </div>
        )}
      </InsetGroup>
      {error && <p className="mt-2 px-1 text-[13px] text-red-text">{error}</p>}
      <Sheet open={open} onClose={() => setOpen(false)} title="立體主角">
        <div className="space-y-4 p-4">
          <p id={footId} className="text-[13px] leading-5 text-label-2">
            點一個就換上去，顏色跟著這首歌的配色。{program.engine === "claude" && !program.replaced ? "Claude 寫的畫面會留著，拿掉立體主角就會回來。" : ""}
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-describedby={footId}>
            {MODELS.map((m) => {
              const on = m.id === current;
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    className={cx("press block w-full overflow-hidden rounded-xl bg-fill-3 text-left", on && "outline outline-2 outline-offset-2 outline-tint")}
                    aria-pressed={on}
                    disabled={disabled || !!busy}
                    onClick={() => void choose(m.id)}
                    data-testid={`sculpture-${m.id}`}
                    title={m.note}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- a 6 KB static thumbnail */}
                    <img src={`/sculptures/${m.id}.webp`} alt="" width={320} height={180} loading="lazy" className={cx("block aspect-video w-full bg-black object-cover", busy === m.id && "opacity-50")} />
                    <span className="block px-3 py-2 text-[13px] leading-5 text-label">{m.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {name && (program.replaced || onRegenerate) && (
            <Button variant="gray" disabled={disabled || !!busy} onClick={() => void remove()} data-testid="sculpture-remove">
              {program.replaced ? "拿掉立體主角，換回原本的畫面" : "不用立體主角，重新產生畫面"}
            </Button>
          )}
          {error && <p className="text-[13px] text-red-text">{error}</p>}
        </div>
      </Sheet>
    </div>
  );
}
