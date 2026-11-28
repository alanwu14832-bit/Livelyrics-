// Round 29 (N5): a set, not a song. A VJ runs a dozen songs of one band in one library; the offline designer is what
// every user without a key gets, and it must not hand the audience the same picture twice. This module seeds N songs of
// one band (mixed genres) one after another, each designed with the library as the pipeline would give it — the looks,
// forms and recipes of the songs designed before, most recent first — and returns what each one wears.
// Used by set-variety.test.ts and scripts/set-variety.cjs.

import { hexToOklch } from "@/lib/stage/oklch";
import { FORM_IDS } from "@/lib/stage/program/composer";
import { offlineDesign } from "../offline";
import { hueFamily, lookOfPlan, type RecentLook } from "../recent";
import { hexToHsl } from "../color";
import { AUDIT_SONGS, auditInput, EMO_LRC, type AuditSong } from "./audit-songs";
import { demoAnalysis } from "./fixtures";
import type { DesignerInput } from "../types";

/** The band every song of the set belongs to. */
export const SET_BAND = { id: "band-set-variety", artist: "回聲樂團" };

const lines = (key: string): AuditSong["lines"] => AUDIT_SONGS.find((s) => s.key === key)!.lines;

/** Four songs on top of the eight audit songs, so the set spans every genre family of the offline designer. */
const emoLines = (): AuditSong["lines"] =>
  EMO_LRC.split("\n").map((l) => {
    const m = /^\[(\d+):(\d+\.\d+)\](.*)$/.exec(l)!;
    return [Number(m[1]) * 60 + Number(m[2]), m[3]] as [number, string];
  });

const EXTRA: AuditSong[] = [
  { key: "emo", title: "浴室的燈", artist: "x", tags: ["emo", "screamo"], lines: emoLines() },
  { key: "shoegaze", title: "霧中的燈塔", artist: "x", tags: ["shoegaze", "dream pop"], lines: lines("ballad") },
  { key: "electronic", title: "Signal Bloom", artist: "x", tags: ["electronic", "synthwave"], lines: lines("citypop") },
  { key: "hiphop", title: "街角的節拍", artist: "x", tags: ["hip hop", "rap"], lines: lines("punk") },
  { key: "jazz", title: "午夜小調", artist: "x", tags: ["jazz", "smooth jazz"], lines: lines("longlines") },
];

/** The twelve songs of the set, in running order (genres alternate the way a real set does). */
export const SET_SONGS: AuditSong[] = [
  "demo",
  "ballad",
  "punk",
  "citypop",
  "folk",
  "shoegaze",
  "longlines",
  "electronic",
  "emo",
  "hiphop",
  "instrumental",
  "jazz",
].map((key) => {
  const s = [...AUDIT_SONGS, ...EXTRA].find((x) => x.key === key)!;
  return { ...s, artist: SET_BAND.artist };
});

export interface SetEntry {
  key: string;
  title: string;
  form: string;
  texture: string;
  /** hue family of the primary (recent.ts) */
  family: string;
  /** primary / accent hex */
  primary: string;
  accent: string;
  concept: string;
  recipe: string;
}

/** Design the songs one after another, each with the library the designer would see (songs before it, newest first). */
export function simulateSet(songs: readonly AuditSong[] = SET_SONGS): SetEntry[] {
  const out: SetEntry[] = [];
  const looks: RecentLook[] = [];
  const forms: string[] = [];
  const bandSongs: Array<{ id: string; recipe: string | null; chorusScene: string | null }> = [];
  const titles: string[] = [];
  songs.forEach((song, i) => {
    const base = auditInput(song);
    // a real set has real audio: every song its own tempo and its own loudest moment (the fixture's one 73 s analysis would make every song's facts the same)
    const a = demoAnalysis();
    const shift = (i * 211) % a.energy.length;
    const turn = (xs: number[]) => [...xs.slice(shift), ...xs.slice(0, shift)];
    const analysis = { ...a, bpm: 72 + ((i * 13) % 70), energy: turn(a.energy), onset: turn(a.onset), brightness: turn(a.brightness), bass: turn(a.bass) };
    const input: DesignerInput = { ...base, analysis, songId: `set-${i}`, bandId: SET_BAND.id, recentLooks: [...looks], recentForms: [...forms], bandSongs: [...bandSongs], takenTitles: [...titles] } as DesignerInput;
    const plan = offlineDesign(input);
    const recipe = plan.sceneProgram?.recipe ?? "";
    const [form = "", texture = ""] = recipe.split("#")[0].split("/");
    const look = lookOfPlan(plan);
    looks.unshift(look);
    forms.unshift(form);
    bandSongs.unshift({ id: `set-${i}`, recipe, chorusScene: null });
    titles.push(plan.keyVisual.title);
    out.push({ key: song.key, title: plan.keyVisual.title, form, texture, family: look.palette ?? "neutral", primary: plan.keyVisual.palette[1].hex, accent: plan.keyVisual.palette[2].hex, concept: plan.keyVisual.concept, recipe });
  });
  return out;
}

/** OKLab distance between two hex colours (0 = identical; ≈ 0.02 is a just-noticeable difference, 0.1 clearly another colour). */
export function deltaE(a: string, b: string): number {
  const x = hexToOklch(a);
  const y = hexToOklch(b);
  const ax = x.C * Math.cos((x.H * Math.PI) / 180);
  const ay = x.C * Math.sin((x.H * Math.PI) / 180);
  const bx = y.C * Math.cos((y.H * Math.PI) / 180);
  const by = y.C * Math.sin((y.H * Math.PI) / 180);
  return Math.hypot(x.L - y.L, ax - bx, ay - by);
}

/** Two consecutive palettes look alike when their primaries share a hue family AND lie within this OKLab distance. */
export const PALETTE_DE_MIN = 0.09;

export const sameFamily = (a: string, b: string) => hueFamily(hexToHsl(a).h) === hueFamily(hexToHsl(b).h);

/** The sentences of a concept (split at the full stop), trimmed. */
export const sentences = (concept: string): string[] => concept.split(/[。！？]/).map((s) => s.trim()).filter((s) => s.length > 3);

/** Everything the set test asserts, as a list of violations (empty = a varied set). */
export function setViolations(set: readonly SetEntry[], forms: number = FORM_IDS.length): string[] {
  const out: string[] = [];
  const cap = Math.ceil(set.length / forms) + 1;
  const count = new Map<string, number>();
  set.forEach((s, i) => {
    count.set(s.form, (count.get(s.form) ?? 0) + 1);
    if (i > 0 && set[i - 1].form === s.form) out.push(`form repeats: ${set[i - 1].key} → ${s.key} (${s.form})`);
    if (i > 0) {
      const p = set[i - 1];
      const de = deltaE(p.primary, s.primary);
      if (sameFamily(p.primary, s.primary) && de < PALETTE_DE_MIN) out.push(`palette repeats: ${p.key} → ${s.key} (${p.family}, ΔE ${de.toFixed(3)})`);
    }
  });
  for (const [f, n] of count) if (n > cap) out.push(`form ${f} used ${n} times (cap ${cap})`);
  const seen = new Map<string, string>();
  for (const s of set)
    for (const x of sentences(s.concept)) {
      const at = seen.get(x);
      if (at && at !== s.key) out.push(`concept sentence repeats: ${at} / ${s.key}: ${x.slice(0, 30)}`);
      seen.set(x, s.key);
    }
  return out;
}

