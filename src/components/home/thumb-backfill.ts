"use client";

// 作品庫 (m7): a designed song without a saved key still (Project.thumb: songs designed before the
// design overview saved one, or never opened there) gets one rendered here, quietly, after the page
// settled — newest first, one at a time (the key still shares the style frames' WebGL queue), a few
// per visit. The renderer is loaded on demand so the home page stays light; the card shows the drawn
// palette artwork, or the server's quick frame, until the still is ready.

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { ProjectSummary } from "@/lib/types";

/** at most this many stills per page visit */
export const BACKFILL_MAX = 4;
const START_DELAY_MS = 1200;

/** No picture, or only the server's quick frame of a new plan: a small PNG without the words (a still is a JPEG). */
const rough = (thumb: string | undefined): boolean => !thumb || thumb.startsWith("data:image/png");

/** A song as its card shows it: with the still that was made on this page, where the stored picture is a rough one. */
export const withStill = (p: ProjectSummary, made: Readonly<Record<string, string>>): ProjectSummary => (made[p.id] && rough(p.thumb) ? { ...p, thumb: made[p.id] } : p);

/** The cards that need a still: designed, settled, no real one yet (newest first). */
export function thumbCandidates(projects: readonly ProjectSummary[], done: ReadonlySet<string>, max = BACKFILL_MAX): string[] {
  return projects
    .filter((p) => p.hasPlan && rough(p.thumb) && p.status === "ready" && !done.has(p.id))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, max)
    .map((p) => p.id);
}

/** tried this session (rendered, or failed: not retried until the next visit) */
const tried = new Set<string>();

/** React: thumbnails rendered on this page, by project id (data URLs). */
export function useThumbBackfill(projects: readonly ProjectSummary[] | null): Record<string, string> {
  const [made, setMade] = useState<Record<string, string>>({});
  const ids = projects ? thumbCandidates(projects, tried).join(",") : "";
  useEffect(() => {
    if (!ids) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { keyStill, saveThumb } = await import("@/components/process/key-still");
      for (const id of ids.split(",")) {
        if (cancelled || document.visibilityState !== "visible") return;
        if (tried.has(id)) continue;
        tried.add(id);
        try {
          const project = await api.getProject(id);
          if (cancelled || !project.plan) continue;
          const still = await keyStill(project);
          if (cancelled || still.program.state === "failed") continue;
          const url = await saveThumb(project, still);
          if (url && !cancelled) setMade((m) => ({ ...m, [id]: url }));
        } catch (err) {
          console.info("[Livelyrics] 作品庫縮圖沒有產生：", err);
        }
      }
    }, START_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ids]);
  return made;
}
