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
  /** its size on the wall, 0.6–1.3 (1 = as framed) */
  size?: number;
}

export const SIZE_RANGE = [0.6, 1.3] as const;
const sizeOf = (r: StoredSculpture) => (typeof r.size === "number" && Number.isFinite(r.size) ? Math.round(Math.min(SIZE_RANGE[1], Math.max(SIZE_RANGE[0], r.size)) * 100) / 100 : 1);

const byText = new Map<string, Sculpture | null>();
const byObject = new WeakMap<object, Sculpture | null>();
const bySize = new Map<string, Sculpture>();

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
  const size = sizeOf(r);
  if (out && size !== 1) {
    // one object per model and size: the renderer compares models by identity
    const key = `${sculptureKey(raw)}`;
    const same = bySize.get(key);
    out = same && same.parts === out.parts ? same : { ...out, size };
    if (bySize.size > 24) bySize.delete(bySize.keys().next().value!);
    bySize.set(key, out);
  }
  byObject.set(raw, out);
  return out;
}

/** Only what is needed is kept, and only when it is usable. */
export function normalizeStored(raw: unknown): StoredSculpture | null {
  if (!storedSculpture(raw)) return null;
  const r = raw as StoredSculpture;
  const size = sizeOf(r);
  return { ...(typeof r.library === "string" ? { library: r.library } : { data: r.data }), ...(size !== 1 ? { size } : {}) };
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
    k = `${r.library ? text : `own:${h.toString(36)}`}@${sizeOf(r)}`;
    keys.set(raw, k);
  }
  return k;
}
