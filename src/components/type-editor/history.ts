// The 排版 editor's undo history. The steps themselves are src/lib/type/edit.ts; this adds the one before
// the first: 「開始調整」 on a 音樂祭看板 gives a design from before 字體藝術 a type system, which changes its
// 電影感 too, so 復原 can take it away again.

import * as E from "@/lib/type/edit";
import type { TypeSystem } from "@/lib/types";

export interface History {
  /** null = the song has no type system */
  edits: E.EditorHistory | null;
  /** the type system was made here, over none */
  started: boolean;
  /** …and taken away again: 重做 brings it back */
  undone: E.EditorHistory | null;
}

export type HistoryAction =
  | { type: "commit"; next: TypeSystem; merge?: string | null }
  /** a first type system that 復原 takes away again */
  | { type: "start"; next: TypeSystem }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "reset"; system: TypeSystem | null };

export const historyFrom = (system: TypeSystem | null | undefined): History => ({ edits: system ? E.historyOf(system) : null, started: false, undone: null });

export const canUndo = (h: History): boolean => !!h.edits && (h.edits.past.length > 0 || h.started);
export const canRedo = (h: History): boolean => (h.edits ? h.edits.future.length > 0 : h.undone != null);

export function historyReducer(h: History, a: HistoryAction): History {
  switch (a.type) {
    case "commit":
      return h.edits ? { ...h, edits: E.commit(h.edits, a.next, a.merge ?? null) } : historyFrom(a.next);
    case "start":
      return { ...historyFrom(a.next), started: true };
    case "undo":
      if (!canUndo(h) || !h.edits) return h;
      return h.edits.past.length ? { ...h, edits: E.undo(h.edits) } : { edits: null, started: false, undone: h.edits };
    case "redo":
      if (h.edits) return { ...h, edits: E.redo(h.edits) };
      return h.undone ? { edits: h.undone, started: true, undone: null } : h;
    case "reset":
      return historyFrom(a.system);
  }
}
