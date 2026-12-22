// 立體主角的模型庫: what every library file shares.

import type { SetId } from "../sets";

export interface LibraryEntry {
  id: string;
  /** 繁中 */
  name: string;
  /** one sentence for the operator: what it is and what it does over the song */
  note: string;
  /** imagery families (designer/lexicon/imagery.ts) it answers, the most typical first */
  imagery: readonly string[];
  /** the backdrop it stands in */
  set: SetId;
  /** how much of the usual height it takes (a broad, bright object needs less) */
  size?: number;
  model: Record<string, unknown>;
}

export type P = readonly number[];
export const TAU = Math.PI * 2;
export const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** Points f(t) for t 0–1. */
export const curve = (n: number, f: (t: number) => P): number[][] => Array.from({ length: n + 1 }, (_, i) => f(i / n).map(r3));
/** One flat triangle (folded paper). */
export const tri = (mat: string, group: string | null, a: P, b: P, c: P, more: Record<string, unknown> = {}) => ({ shape: "sheet", mat, ...(group ? { group } : {}), rows: [[a, b].map((p) => [...p]), [a, c].map((p) => [...p])], ...more });
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
