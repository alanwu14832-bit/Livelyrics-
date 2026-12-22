// 雕塑畫面 (round 42): what a pick in the panel lays on the plan. Pure: no request, no Claude, no charge.

import { hashString } from "@/lib/stage/motif";
import { composeMonumentProgram } from "@/lib/stage/monument/compose";
import type { FormId } from "@/lib/stage/monument/forms";
import type { MaterialId, ToneId } from "@/lib/stage/monument/light";
import { storedMonument, type StoredMonument } from "@/lib/stage/monument/spec";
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
export function withPiece(project: Pick<Project, "id" | "plan" | "lyrics">, pick: PiecePick): SceneProgram | null {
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
  // choosing a form shows it, also where the song's own picture was switched off
  return { ...next, monument, enabled: pick.form ? true : now?.enabled !== false, ...(before ? { replaced: before } : {}) };
}

/** The picture the piece replaced, exactly as it was (a program switched off since then stays off). */
export function withoutPiece(program: SceneProgram | null | undefined): SceneProgram | null {
  const before = program?.replaced as SceneProgram | undefined;
  if (!program || !before) return null;
  return { ...before, enabled: program.enabled === false ? false : before.enabled };
}
