// 立體主角 (round 47): the library models that were made in Blender, as the site ships them: how large each file and each
// subject is, and the file's version. Nothing else is needed to lay a wall out or to know whether a stored picture
// still shows the subject as it is now, so this stays small enough for every page (store.ts fetches and draws).

import LIST from "./models.json";

export interface BakedLine {
  /** the file's own fingerprint: its address changes when it does */
  v: string;
  bytes: number;
  vertices: number;
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
}

const LINES = LIST as unknown as Record<string, BakedLine | undefined>;
export const bakedLine = (id: string | null | undefined): BakedLine | null => (id && Object.hasOwn(LINES, id) ? LINES[id]! : null);
export const bakedAddress = (id: string): string => `/models/${id}.bin?v=${bakedLine(id)?.v ?? "0"}`;
