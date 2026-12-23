"use client";

// 作品庫 (m7): a designed song without a saved key still (Project.thumb: songs designed before the
// design overview saved one, or never opened there) gets one rendered here, quietly, after the page
// settled — newest first, one at a time (the key still shares the style frames' WebGL queue), a few
// per visit. The renderer is loaded on demand so the home page stays light; the card shows the drawn
// palette artwork, or the server's quick frame, until the still is ready.

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import type { ProjectSummary } from "@/lib/types";

/** at most this many stills per page visit */
export const BACKFILL_MAX = 8;
const START_DELAY_MS = 1200;

/** No picture, or only the server's quick frame of a new plan: a small PNG without the words (a still is a JPEG). */
const rough = (thumb: string | undefined): boolean => !thumb || thumb.startsWith("data:image/png");

/** A song as the list has it: once somebody works on it, the still that was made here is another design's. */
const stamp = (p: Pick<ProjectSummary, "id" | "updatedAt">): string => `${p.id}@${p.updatedAt}`;

/** A song as its card shows it: with the still that was made on this page, where the stored picture is a rough one. */
export function withStill(p: ProjectSummary, made: Readonly<Record<string, string>>): ProjectSummary {
  const still = rough(p.thumb) ? made[stamp(p)] : undefined;
  return still ? { ...p, thumb: still } : p;
}

/** The cards that need a still, by `stamp`: designed, settled, no real one yet (newest first). */
export function thumbCandidates(projects: readonly ProjectSummary[], done: ReadonlySet<string>, max = BACKFILL_MAX): string[] {
  return projects
    .filter((p) => p.hasPlan && rough(p.thumb) && p.status === "ready" && !done.has(stamp(p)))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, max)
    .map(stamp);
}

/** tried this session (rendered, or failed: not retried until the next visit) */
const tried = new Set<string>();

/** React: the stills rendered on this page (data URLs), for `withStill`. */
export function useThumbBackfill(projects: readonly ProjectSummary[] | null): Record<string, string> {
  const [made, setMade] = useState<Record<string, string>>({});
  // (of the list as it was loaded: were it asked again after every still, the next song would be dropped half-way)
  const wanted = useMemo(() => (projects ? thumbCandidates(projects, tried).join(",") : ""), [projects]);
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { keyStill, saveThumb } = await import("@/components/process/key-still");
      for (const song of wanted.split(",")) {
        if (cancelled || document.visibilityState !== "visible") return;
        if (tried.has(song)) continue;
        tried.add(song);
        try {
          const project = await api.getProject(song.slice(0, song.indexOf("@")));
          if (!project.plan) continue;
          const still = await keyStill(project, () => !cancelled);
          if (still.program.state === "failed") continue;
          const url = await saveThumb(project, still);
          if (url && !cancelled) setMade((m) => ({ ...m, [song]: url }));
        } catch (err) {
          // left the page before this one's turn came: the next visit makes it
          if (cancelled) tried.delete(song);
          else console.info("[Livelyrics] 作品庫縮圖沒有產生：", err);
        }
      }
    }, START_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [wanted]);
  return made;
}
