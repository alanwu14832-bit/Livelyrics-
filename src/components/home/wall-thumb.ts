"use client";

// The small picture beside a song's title: its wall, as the library card shows it. A page starts with the
// still the server had; the design overview replaces it the moment it saves a new one. A still made in
// other colours is another look, so the drawn artwork stands in until the next still.

import { useSyncExternalStore } from "react";
import { validPalette } from "./ProjectArt";

export interface HeadingStill {
  palette: readonly string[];
  thumb?: string;
}

/** Stills saved since this page was loaded, by project id. */
const saved = new Map<string, { palette: string[]; thumb: string }>();
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** The design overview saved a new still of this song, whose colours are `palette`. */
export function noteWallThumb(id: string, thumb: string, palette: readonly string[]): void {
  saved.set(id, { palette: validPalette(palette), thumb });
  for (const l of listeners) l();
}

const sameColours = (a: readonly string[], b: readonly string[]): boolean => {
  const [x, y] = [validPalette(a), validPalette(b)];
  return x.length === y.length && x.every((c, i) => c.toLowerCase() === y[i].toLowerCase());
};

/** The still to show for a song in these colours: the one just saved, else the server's; undefined = draw the artwork. */
export function pickWallThumb(latest: HeadingStill | undefined, initial: HeadingStill | null | undefined, palette: readonly string[]): string | undefined {
  return [latest, initial].find((s) => s?.thumb && sameColours(s.palette, palette))?.thumb;
}

export function useWallThumb(id: string, initial: HeadingStill | null | undefined, palette: readonly string[]): string | undefined {
  const latest = useSyncExternalStore(subscribe, () => saved.get(id), () => undefined);
  return pickWallThumb(latest, initial, palette);
}
