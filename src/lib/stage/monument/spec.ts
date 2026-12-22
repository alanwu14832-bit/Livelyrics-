// 雕塑畫面 (round 42): what a song's scene program stores (`monument`) → the piece the stage draws.
// Everything has a sensible value: a plan written by an older or a newer version never breaks the wall.

import { FORMS, FORM_IDS, type FormId } from "./forms";
import { MATERIAL_IDS, MATERIAL_LABEL, TONE_IDS, type MaterialId, type ToneId } from "./light";

export interface StoredMonument {
  form: FormId;
  material?: MaterialId;
  tone?: ToneId;
  /** the piece on the left, the words on the right */
  mirror?: boolean;
  /** the song's own variation of the form, four numbers -1..1 */
  vary?: number[];
}

export interface Monument {
  form: FormId;
  material: MaterialId;
  tone: ToneId;
  mirror: boolean;
  vary: readonly [number, number, number, number];
}

const one = <T extends string>(v: unknown, of: readonly T[]): T | null => (typeof v === "string" && (of as readonly string[]).includes(v) ? (v as T) : null);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** What a plan may store, or null (no form this version knows). */
export function normalizeMonument(raw: unknown): StoredMonument | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const form = one(r.form, FORM_IDS);
  if (!form) return null;
  const vary = Array.isArray(r.vary) ? [0, 1, 2, 3].map((i) => r2(Math.min(1, Math.max(-1, Number((r.vary as unknown[])[i]) || 0)))) : undefined;
  return {
    form,
    material: one(r.material, MATERIAL_IDS) ?? "silver",
    tone: one(r.tone, TONE_IDS) ?? "song",
    ...(r.mirror === true ? { mirror: true } : {}),
    ...(vary && vary.some((v) => v !== 0) ? { vary } : {}),
  };
}

const parsed = new WeakMap<object, Monument | null>();

/** The piece a program shows, or null. One object per stored value (a plan is read every frame). */
export function storedMonument(raw: unknown): Monument | null {
  if (!raw || typeof raw !== "object") return null;
  const hit = parsed.get(raw);
  if (hit !== undefined) return hit;
  const n = normalizeMonument(raw);
  const v = n?.vary ?? [0, 0, 0, 0];
  const out: Monument | null = n ? { form: n.form, material: n.material ?? "silver", tone: n.tone ?? "song", mirror: !!n.mirror, vary: [v[0], v[1], v[2], v[3]] } : null;
  parsed.set(raw, out);
  return out;
}

/** "" without a piece; two programs with the same key show the same piece. */
export function monumentKey(raw: unknown): string {
  const m = storedMonument(raw);
  return m ? `${m.form}/${m.material}/${m.tone}/${m.mirror ? "l" : "r"}/${m.vary.join(",")}` : "";
}

/** 「液態銀緞帶」 */
export function monumentName(raw: unknown): string {
  const m = storedMonument(raw);
  return m ? `${MATERIAL_LABEL[m.material]}${FORMS[m.form].name}` : "";
}
