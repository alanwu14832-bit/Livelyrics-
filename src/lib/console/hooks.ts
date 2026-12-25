"use client";

// React bindings for the ConsoleController and the StageStore.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { movedBy, offsetIn } from "@/lib/shift";
import { songState, type StageState, type StageStore } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { ConsoleController, type ConsoleSnapshot } from "./controller";

/** One controller per mounted console; attach/detach follow the component lifecycle. */
export function useConsoleController(id: string): ConsoleController {
  const [controller] = useState(() => new ConsoleController(id));
  useEffect(() => {
    controller.attach();
    return () => controller.detach();
  }, [controller]);
  return controller;
}

export function useConsoleSnapshot(controller: ConsoleController): ConsoleSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}

/** getSnapshot for useSyncExternalStore that returns the previous value while it is still equal. */
function cachedSelector<T>(store: StageStore, select: (s: StageState) => T, isEqual: (a: T, b: T) => boolean): () => T {
  let has = false;
  let last: T;
  return () => {
    const next = select(store.get());
    if (has && isEqual(last, next)) return last;
    has = true;
    last = next;
    return next;
  };
}

/**
 * Subscribe to a derived value of the stage state; re-renders only when the selected
 * value changes (per `isEqual`). `select` should be stable (module level or memoized).
 */
export function useStageValue<T>(store: StageStore, select: (s: StageState) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  const getSnapshot = useMemo(() => cachedSelector(store, select, isEqual), [store, select, isEqual]);
  const subscribe = useMemo(
    () => (onChange: () => void) => {
      const off = store.subscribe(() => onChange());
      return () => {
        off();
      };
    },
    [store],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * The song as the console shows it along `songTime()`: its words, and what goes with them, where 歌詞偏移 has them now
 * (shift.ts). For showing only: the project itself is what is edited and saved, and what a stage is given (it moves
 * the words itself).
 */
export function projectInTime(snap: Pick<ConsoleSnapshot, "mode" | "offset">, project: Project): Project {
  return movedBy(project, offsetIn(snap.mode, snap.offset));
}

export const selectLineIndex = (s: StageState) => s.lineIndex;
export const selectSectionIndex = (s: StageState) => s.sectionIndex;
/** 手動切換, but a timecode brings the lines */
export const selectTimed = (s: StageState) => s.mode === "live" && s.timed === true;
export const selectOverrides = (s: StageState) => s.overrides;
/** the song's own time, rounded to 0.1 s (for UI that does not need every frame) */
export const selectTimeDecis = (s: StageState) => Math.floor(songState(s).t * 10) / 10;
