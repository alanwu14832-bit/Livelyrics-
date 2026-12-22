// 立體主角: what a scene program stores (`sculpture`) → the parsed model. A library model is stored by
// its id; one made for the song as its own data. Parsed once per distinct value: a plan is copied
// between windows on every edit, and the renderer keeps a mesh per model object.

import { libraryModel } from "./library";
import { parseSculpture, type Sculpture } from "./spec";

export interface StoredSculpture {
  /** a library model's id */
  library?: string;
  /** a model made for this song (spec.ts) */
  data?: unknown;
}

const byText = new Map<string, Sculpture | null>();
const byObject = new WeakMap<object, Sculpture | null>();

/** The model a program stands in its picture, or null (none, or data that is refused). */
export function storedSculpture(raw: unknown): Sculpture | null {
  if (!raw || typeof raw !== "object") return null;
  const hit = byObject.get(raw);
  if (hit !== undefined) return hit;
  const r = raw as StoredSculpture;
  let out: Sculpture | null = null;
  if (typeof r.library === "string") out = libraryModel(r.library)?.sculpture ?? null;
  else if (r.data && typeof r.data === "object") {
    const text = JSON.stringify(r.data);
    const same = byText.get(text);
    if (same !== undefined) out = same;
    else {
      const p = parseSculpture(text);
      out = p.ok ? p.sculpture : null;
      if (byText.size > 12) byText.delete(byText.keys().next().value!);
      byText.set(text, out);
    }
  }
  byObject.set(raw, out);
  return out;
}

/** Only what is needed is kept, and only when it is usable. */
export function normalizeStored(raw: unknown): StoredSculpture | null {
  if (!storedSculpture(raw)) return null;
  const r = raw as StoredSculpture;
  return typeof r.library === "string" ? { library: r.library } : { data: r.data };
}

const keys = new WeakMap<object, string>();

/** A short key of a stored model ("" = none): changes when the model does. */
export function sculptureKey(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  let k = keys.get(raw);
  if (k === undefined) {
    const r = raw as StoredSculpture;
    const text = r.library ? `lib:${r.library}` : JSON.stringify(r.data ?? null);
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    k = r.library ? text : `own:${h.toString(36)}`;
    keys.set(raw, k);
  }
  return k;
}
