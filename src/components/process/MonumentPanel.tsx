"use client";

// 雕塑畫面 (round 42) on the design overview: the lit 3D piece that is the song's whole picture. The row
// says which one it is; the sheet picks its form, its material, its light and its side. Every pick is laid
// on the plan at once — no Claude call, no charge. The picture it replaces travels with the program, so
// 「換回原本的畫面」 brings it back exactly; without one (the song was designed with a piece) it is drawn again.

import { useId, useState } from "react";
import { Button, InsetGroup, ListRow, SegmentedControl, Sheet } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api } from "@/lib/api-client";
import { hashString } from "@/lib/stage/motif";
import { composeMonumentProgram } from "@/lib/stage/monument/compose";
import { FORMS, FORM_IDS, type FormId } from "@/lib/stage/monument/forms";
import { MATERIAL_IDS, MATERIAL_LABEL, type MaterialId, type ToneId } from "@/lib/stage/monument/light";
import { monumentName, storedMonument, type StoredMonument } from "@/lib/stage/monument/spec";
import type { Project, SceneProgram } from "@/lib/types";

export const NO_PIECE_INSTRUCTION = "不要雕塑，主角用畫的";

export interface PiecePick {
  form?: FormId;
  material?: MaterialId;
  tone?: ToneId;
  mirror?: boolean;
  /** another variation of the same form */
  pose?: number;
}

/** A piece this panel (or the offline designer) put there: not a picture to come back to. */
const picked = (p: SceneProgram) => p.engine === "offline" && !!p.monument;

/** The program with this piece in it; the picture it replaces travels along. */
export function withPiece(project: Project, pick: PiecePick): SceneProgram | null {
  const plan = project.plan;
  if (!plan) return null;
  const now = plan.sceneProgram ?? null;
  const worn = storedMonument(now?.monument);
  const next = composeMonumentProgram({
    form: pick.form ?? worn?.form ?? "ribbon",
    material: pick.material ?? worn?.material ?? "silver",
    tone: pick.tone ?? worn?.tone ?? "song",
    mirror: pick.mirror ?? worn?.mirror,
    sections: plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy })),
    seed: hashString(project.id),
    salt: pick.pose ?? 0,
    lyrics: (project.lyrics?.lines ?? []).some((l) => l.text?.trim()),
  });
  // the pose stays when only the material, the light or the side changes
  const keep = worn && pick.pose == null && (pick.form ?? worn.form) === worn.form;
  const monument: StoredMonument = { ...(next.monument as StoredMonument), ...(keep ? { vary: [...worn.vary] } : {}) };
  const before = now?.replaced ?? (now && !picked(now) ? { ...now, replaced: undefined } : undefined);
  // choosing a piece shows it, also where the song's own picture was switched off
  return { ...next, monument, enabled: pick.form ? true : now?.enabled !== false, ...(before ? { replaced: before } : {}) };
}

/** The picture the piece replaced, exactly as it was (a program switched off since then stays off). */
export function withoutPiece(program: SceneProgram | null | undefined): SceneProgram | null {
  const before = program?.replaced as SceneProgram | undefined;
  if (!program || !before) return null;
  return { ...before, enabled: program.enabled === false ? false : before.enabled };
}

export interface MonumentPanelProps {
  project: Project;
  disabled?: boolean;
  /** no Claude for this song: drawing it again is the offline composer's, and free */
  offline?: boolean;
  onProject?: (project: Project) => void;
  onRegenerate?: (instruction: string) => void;
}

export function MonumentPanel({ project, disabled, offline, onProject, onRegenerate }: MonumentPanelProps) {
  const plan = project.plan;
  const program = plan?.sceneProgram ?? null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formsId = useId();
  const materialsId = useId();
  if (!plan) return null;

  const piece = storedMonument(program?.monument);
  const name = monumentName(program?.monument);
  const locked = disabled || !!busy;

  const save = async (next: SceneProgram, what: string): Promise<boolean> => {
    setBusy(what);
    setError(null);
    try {
      onProject?.(await api.updateProject(project.id, { plan: { ...plan, sceneProgram: next } }));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const pick = (p: PiecePick, what: string) => {
    const next = withPiece(project, p);
    if (next) void save(next, what);
  };
  const remove = async () => {
    const before = withoutPiece(program);
    if (before) {
      if (await save(before, "none")) setOpen(false);
    } else {
      setOpen(false);
      onRegenerate?.(NO_PIECE_INSTRUCTION);
    }
  };

  return (
    <div data-testid="piece-panel" data-piece={piece ? `${piece.form}/${piece.material}` : ""}>
      <InsetGroup
        className="mt-5"
        footer={piece ? "一件即時算的 3D 雕塑就是整個畫面：主歌收著、快到副歌時慢慢展開、副歌一次打開，之後退回去。開著它時不會顯示 AI 背景圖。" : "用一件會跟著歌展開的 3D 雕塑當整個畫面，每首歌都能用。現在的畫面會留著，隨時可以換回來。"}
      >
        <ListRow
          title="雕塑畫面"
          subtitle={name || "沒有"}
          accessory={
            <Button variant="tinted" size="sm" disabled={locked} onClick={() => setOpen(true)} data-testid="piece-open">
              {piece ? "調整…" : "使用…"}
            </Button>
          }
        />
      </InsetGroup>
      {error && <p className="mt-2 px-1 text-[13px] text-red-text">{error}</p>}
      <Sheet open={open} onClose={() => setOpen(false)} title="雕塑畫面">
        <div className="space-y-5 p-4">
          <section aria-labelledby={formsId}>
            <h3 id={formsId} className="mb-2 text-[13px] leading-5 text-label-2">
              造型
            </h3>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {FORM_IDS.map((id) => {
                const on = piece?.form === id;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className={cx("press block w-full overflow-hidden rounded-xl bg-fill-3 text-left", on && "outline outline-2 outline-offset-2 outline-tint")}
                      aria-pressed={on}
                      disabled={locked}
                      onClick={() => pick({ form: id }, id)}
                      data-testid={`piece-${id}`}
                      title={FORMS[id].note}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- a static thumbnail of a few KB */}
                      <img src={`/pieces/${id}.webp`} alt="" width={320} height={180} loading="lazy" className={cx("block aspect-video w-full bg-black object-cover", busy === id && "opacity-50")} />
                      <span className="block px-3 py-2 text-[13px] leading-5 text-label">{FORMS[id].name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
          {piece && (
            <>
              <section aria-labelledby={materialsId}>
                <h3 id={materialsId} className="mb-2 text-[13px] leading-5 text-label-2">
                  材質
                </h3>
                <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                  {MATERIAL_IDS.map((id) => {
                    const on = piece.material === id;
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          className={cx("press block w-full overflow-hidden rounded-xl bg-fill-3 text-left", on && "outline outline-2 outline-offset-2 outline-tint")}
                          aria-pressed={on}
                          disabled={locked}
                          onClick={() => pick({ material: id }, id)}
                          data-testid={`material-${id}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- a static swatch of a few KB */}
                          <img src={`/pieces/m-${id}.webp`} alt="" width={160} height={120} loading="lazy" className={cx("block aspect-4/3 w-full bg-black object-cover", busy === id && "opacity-50")} />
                          <span className="block px-2 py-1.5 text-[12px] leading-4 text-label">{MATERIAL_LABEL[id]}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
              <div className="grid gap-4 sm:grid-cols-2">
                <SegmentedControl
                  label="燈光的顏色"
                  fullWidth
                  value={piece.tone}
                  onChange={(tone) => pick({ tone }, "tone")}
                  options={[
                    { value: "song", label: "跟著這首歌" },
                    { value: "ice", label: "冰藍" },
                  ]}
                />
                {FORMS[piece.form].mirrors !== false && (
                  <SegmentedControl
                    label="雕塑站在"
                    fullWidth
                    value={piece.mirror ? "left" : "right"}
                    onChange={(side) => pick({ mirror: side === "left" }, "side")}
                    options={[
                      { value: "right", label: "右邊" },
                      { value: "left", label: "左邊" },
                    ]}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="gray" disabled={locked} onClick={() => pick({ pose: 1 + Math.floor(Math.random() * 9998) }, "pose")} data-testid="piece-pose">
                  換一個姿態
                </Button>
                {(program?.replaced || onRegenerate) && (
                  <Button variant="gray" disabled={locked} onClick={() => void remove()} data-testid="piece-remove">
                    {program?.replaced ? "換回原本的畫面" : offline ? "不用雕塑，重新產生畫面" : "不用雕塑，請 Claude 重畫"}
                  </Button>
                )}
              </div>
            </>
          )}
          {error && <p className="text-[13px] text-red-text">{error}</p>}
        </div>
      </Sheet>
    </div>
  );
}
