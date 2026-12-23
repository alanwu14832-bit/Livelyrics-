"use client";

// 音樂祭看板's picks on the design overview. A pick shows at once (here, on an open console and on its
// projection) and is saved right after: one request at a time, the newest pick next. The page holds them,
// so that a pick made a moment before the page is left, or before a run of the song, is still saved; when
// the page is closed the newest one goes out at once.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { errorText } from "@/lib/console/ai-backgrounds";
import type { Poster } from "@/lib/poster/spec";
import type { Project } from "@/lib/types";
import { savePicks, storedPoster, withPoster } from "./poster-model";

export interface PosterPicks {
  /** lay a change on the song's poster: shown now, saved right after */
  pick: (change: Partial<Poster>) => void;
  /** the song never had a poster: the server chooses its first one */
  suggest: () => void;
  suggesting: boolean;
  /** a pick is on its way to the server */
  saving: boolean;
  /** the last pick is stored */
  saved: boolean;
  error: string | null;
  /** resolves once no pick is on its way: false when the last one was refused */
  settled: () => Promise<boolean>;
  /** show a project another request answered with; a pick that is still on its way stays on top of it */
  adopt: (project: Project) => void;
}

/** `onProject`: a project to show, here and on an open console with its projection. */
export function usePosterPicks(project: Project | null, onProject: (project: Project) => void): PosterPicks {
  const [state, setState] = useState({ suggesting: false, saving: false, saved: false, error: null as string | null });
  // `project` moves on while a pick is being saved
  const latest = useRef(project);
  useEffect(() => {
    latest.current = project;
  }, [project]);
  /** the pick to send next */
  const waiting = useRef<Poster | null>(null);
  /** the newest pick that is not stored yet: the next change is laid on it */
  const newest = useRef<Poster | null>(null);
  const line = useRef<Promise<boolean> | null>(null);

  const save = useCallback(
    async (id: string, before: Poster | null): Promise<boolean> => {
      // what the server holds
      let kept = before;
      const send = (p: Poster) => api.updateProject(id, { poster: p }, { keepalive: true });
      // the page is being closed: the pick that waits for the one before it goes out now
      let early: { pick: Poster; answer: Promise<Project> } | null = null;
      const leaving = () => {
        const p = waiting.current;
        if (!p || early?.pick === p) return;
        early = { pick: p, answer: send(p) };
        early.answer.catch(() => {});
      };
      window.addEventListener("pagehide", leaving);
      const { saved, error } = await savePicks(
        () => {
          const p = waiting.current;
          waiting.current = null;
          return p;
        },
        async (p) => {
          // (the poster alone: this page's copy of the plan may be older than what the console saved)
          const answer = await (early?.pick === p ? early.answer : send(p));
          kept = storedPoster(answer.plan);
          return answer;
        },
      );
      window.removeEventListener("pagehide", leaving);
      line.current = null;
      newest.current = null;
      setState((s) => ({ ...s, saving: false, saved: error == null, error: error == null ? null : `沒有存成功，已經換回原本的樣子：${error}` }));
      const now = error == null ? saved : latest.current && withPoster(latest.current, kept);
      if (now) {
        latest.current = now;
        onProject(now);
      }
      return error == null;
    },
    [onProject],
  );

  const pick = useCallback(
    (change: Partial<Poster>) => {
      const song = latest.current;
      const before = storedPoster(song?.plan);
      const base = newest.current ?? before;
      if (!song || !base) return;
      const next = { ...base, ...change };
      newest.current = next;
      waiting.current = next;
      // shown before it is saved: the preview above, an open console and its projection follow the tap
      latest.current = withPoster(song, next);
      onProject(latest.current);
      setState((s) => ({ ...s, saving: true, saved: false, error: null }));
      line.current ??= save(song.id, before);
    },
    [onProject, save],
  );

  const suggest = useCallback(() => {
    const song = latest.current;
    if (!song) return;
    setState((s) => ({ ...s, suggesting: true, error: null }));
    api.suggestPoster(song.id).then(
      (p) => {
        setState((s) => ({ ...s, suggesting: false }));
        onProject(p);
      },
      (e: unknown) => setState((s) => ({ ...s, suggesting: false, error: errorText(e, "沒有選出看板，請再試一次。") })),
    );
  }, [onProject]);

  const settled = useCallback(() => line.current ?? Promise.resolve(true), []);
  const adopt = useCallback((p: Project) => onProject(newest.current ? withPoster(p, newest.current) : p), [onProject]);

  return { ...state, pick, suggest, settled, adopt };
}
