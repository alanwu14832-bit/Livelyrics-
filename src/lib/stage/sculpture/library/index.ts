import { bakedLine } from "../baked/store";
import { parseSculpture, type Sculpture } from "../spec";
import { MODELS, type LibraryEntry } from "./models";

export interface LibraryModel extends Omit<LibraryEntry, "model"> {
  sculpture: Sculpture;
}

const cache = new Map<string, LibraryModel | null>();

export const LIBRARY_IDS: readonly string[] = MODELS.map((m) => m.id);

/** A library model, parsed (once). */
export function libraryModel(id: string): LibraryModel | null {
  let hit = cache.get(id);
  if (hit === undefined) {
    const e = MODELS.find((m) => m.id === id);
    const p = e ? parseSculpture({ ...e.model, id: e.id, name: e.name }) : null;
    hit = e && p?.ok ? { id: e.id, name: e.name, note: e.note, imagery: e.imagery, set: e.set, ...(e.size ? { size: e.size } : {}), sculpture: bakedLine(e.id) ? { ...p.sculpture, baked: e.id } : p.sculpture } : null;
    cache.set(id, hit);
  }
  return hit;
}

export { MODELS };
