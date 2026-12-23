// What every page of a song knows before its client loads: title, artist, colours and the small picture
// beside the title. The header (and its shared-element morph from the library card) is in the first paint.

import { cache } from "react";
import { currentThumb } from "@/lib/plan-hash";
import { songColors } from "@/lib/poster/colors";
import { getProject, isValidProjectId } from "@/lib/server/storage";

const HEX = /^#[0-9a-f]{6}$/i;

export interface SongHeader {
  /** the song's title, or its file name; "" when it has neither */
  title: string;
  artist: string;
  /** up to four colours, the ground first */
  palette: string[];
  /** its wall as a small picture (data URL), while that still shows the current plan */
  thumb?: string;
}

/** One read per request, for the page's title and its header; null when the song is unknown or unreadable (the page reports that itself). */
export const songHeader = cache(async (id: string): Promise<SongHeader | null> => {
  try {
    if (!isValidProjectId(id)) return null;
    const p = await getProject(id);
    if (!p) return null;
    const thumb = currentThumb(p);
    return {
      title: p.meta.title || p.meta.fileName || "",
      artist: p.meta.artist || "",
      palette: songColors(p.plan).filter((c) => HEX.test(c)).slice(0, 4),
      ...(thumb ? { thumb } : {}),
    };
  } catch {
    return null;
  }
});
