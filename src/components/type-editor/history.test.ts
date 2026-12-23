import { describe, expect, it } from "vitest";
import type { TypeSystem } from "@/lib/types";
import { canRedo, canUndo, historyFrom, historyReducer, type History, type HistoryAction } from "./history";

const sys = (weight: number) => ({ voice: "ink", weight, lines: [] }) as unknown as TypeSystem;
const play = (h: History, ...actions: HistoryAction[]) => actions.reduce(historyReducer, h);
const now = (h: History) => h.edits?.present.weight ?? null;

describe("the 排版 editor's history", () => {
  it("「開始調整」 over none is a step of its own: 復原 takes it away, 重做 brings it back with what was edited", () => {
    let h = play(historyFrom(null), { type: "start", next: sys(600) }, { type: "commit", next: sys(700) });
    expect([now(h), canUndo(h), canRedo(h)]).toEqual([700, true, false]);
    h = play(h, { type: "undo" });
    expect([now(h), canUndo(h), canRedo(h)]).toEqual([600, true, true]);
    h = play(h, { type: "undo" });
    expect([now(h), canUndo(h), canRedo(h)]).toEqual([null, false, true]);
    expect(play(h, { type: "undo" })).toBe(h);
    h = play(h, { type: "redo" }, { type: "redo" });
    expect([now(h), canUndo(h), canRedo(h)]).toEqual([700, true, false]);
  });

  it("a type system the song already had, or one made without a poster, stays: only the edits go back", () => {
    for (const first of [historyFrom(sys(600)), play(historyFrom(null), { type: "commit", next: sys(600) })]) {
      expect(canUndo(first)).toBe(false);
      const h = play(first, { type: "commit", next: sys(700) }, { type: "undo" }, { type: "undo" });
      expect([now(h), canUndo(h), canRedo(h)]).toEqual([600, false, true]);
    }
  });

  it("another window's type system starts over", () => {
    const h = play(historyFrom(null), { type: "start", next: sys(600) }, { type: "reset", system: sys(800) });
    expect([now(h), canUndo(h), canRedo(h)]).toEqual([800, false, false]);
    expect(historyFrom(undefined).edits).toBeNull();
  });
});
