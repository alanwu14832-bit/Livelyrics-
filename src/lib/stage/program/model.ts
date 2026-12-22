// 專屬畫面 (phase 7): the scene program as data. Normalization (any stored or generated value → a
// usable program or null), what a section of the song asks of it (mode, parameters, the text zone
// and how the words meet the image), defaults by section kind when a section is missing (a plan
// re-designed after the program was written keeps working), and the key still's moment.
// Pure, shared by the server (normalizePlan, the designers) and the browser (renderer, type engine).

import { SCENE_PROGRAM_ENGINES, SceneProgramCheckSchema, SceneProgramReviewSchema, TYPE_RELATIONS } from "../../schema";
import type { DesignPlan, LyricLine, SceneProgram, SceneProgramSection, SectionDesign, SectionKind, TypeRelation, Zone } from "../../types";
import { hasDarkWord } from "../../type/sensitive";
import { normalizeMonument, storedMonument } from "../monument/spec";
import { normalizeStored, storedSculpture } from "../sculpture/stored";
import { programKey, validateProgram } from "./validate";

const clamp = (x: unknown, lo: number, hi: number, fb: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fb);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Smallest text zone (fractions of the canvas): a line must still fit at a readable size. */
export const MIN_ZONE_W = 0.3;
export const MIN_ZONE_H = 0.24;

/** A section's program state when nothing was written for it (by kind: verse sparse, chorus open…). */
export const KIND_DEFAULTS: Record<SectionKind, { mode: number; params: [number, number, number, number] }> = {
  intro: { mode: 0, params: [0.15, 0.2, 0.3, 0.3] },
  verse: { mode: 0, params: [0.3, 0.35, 0.4, 0.4] },
  "pre-chorus": { mode: 1, params: [0.55, 0.5, 0.55, 0.55] },
  chorus: { mode: 2, params: [0.85, 0.7, 0.8, 0.7] },
  bridge: { mode: 3, params: [0.5, 0.45, 0.5, 0.5] },
  solo: { mode: 2, params: [0.75, 0.8, 0.7, 0.85] },
  breakdown: { mode: 3, params: [0.25, 0.3, 0.3, 0.3] },
  outro: { mode: 0, params: [0.15, 0.25, 0.25, 0.2] },
  interlude: { mode: 1, params: [0.35, 0.4, 0.45, 0.45] },
};

export const DEFAULT_ZONE: Zone = { x: 0.08, y: 0.12, w: 0.44, h: 0.62 };

export function normalizeZone(raw: unknown, fallback: Zone = DEFAULT_ZONE): Zone {
  const z = (raw && typeof raw === "object" ? raw : {}) as Partial<Zone>;
  let w = clamp(z.w, MIN_ZONE_W, 0.92, fallback.w);
  let h = clamp(z.h, MIN_ZONE_H, 0.9, fallback.h);
  const x = clamp(z.x, 0.04, 0.96 - w, fallback.x);
  const y = clamp(z.y, 0.04, 0.94 - h, fallback.y);
  w = Math.min(w, 0.96 - x);
  h = Math.min(h, 0.94 - y);
  return { x: r3(x), y: r3(y), w: r3(w), h: r3(h) };
}

/**
 * The zone on a real canvas. Zones are written for a landscape frame; on a tall canvas (9:16) a
 * side zone becomes a band across the frame — a left zone the upper band, a right zone the lower
 * one — so the words alternate between the top and the bottom of the picture across the song and
 * the program's focal form (placed opposite uZone) takes the other half. Wide zones keep their
 * height and span the frame.
 */
export function canvasZone(zone: Zone, aspect: number): Zone {
  if (!(aspect < 0.8)) return zone;
  const cx = zone.x + zone.w / 2;
  if (zone.w > 0.62) return { x: 0.07, y: zone.y, w: 0.86, h: zone.h };
  if (cx < 0.45) return { x: 0.07, y: 0.1, w: 0.86, h: 0.36 };
  if (cx > 0.55) return { x: 0.07, y: 0.5, w: 0.86, h: 0.34 };
  return { x: 0.07, y: Math.max(0.1, Math.min(0.5, zone.y)), w: 0.86, h: Math.min(0.4, zone.h) };
}

function relationOf(v: unknown, fallback: TypeRelation = "plain"): TypeRelation {
  return typeof v === "string" && (TYPE_RELATIONS as readonly string[]).includes(v) ? (v as TypeRelation) : fallback;
}

export interface NormalizeProgramOptions {
  /** the plan's sections (ids and kinds); sections of the program for other ids are dropped */
  sections?: readonly Pick<SectionDesign, "id" | "kind">[];
  /** repairs in 繁中 */
  repairs?: string[];
}

/**
 * A usable program from any value, or null (not an object, or code the validator refuses). Missing
 * sections get their kind's defaults; values are clamped; unknown fields are dropped.
 */
export function normalizeSceneProgram(raw: unknown, opts: NormalizeProgramOptions = {}): SceneProgram | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const checked = validateProgram(r.source);
  if (!checked.ok) {
    opts.repairs?.push(`專屬畫面的程式沒有通過檢查，改用內建場景：${checked.errors.slice(0, 3).join("；")}`);
    return null;
  }
  const byId = new Map<string, Record<string, unknown>>();
  for (const s of Array.isArray(r.sections) ? r.sections : []) {
    if (s && typeof s === "object" && typeof (s as { sectionId?: unknown }).sectionId === "string") byId.set((s as { sectionId: string }).sectionId, s as Record<string, unknown>);
  }
  const plan = opts.sections ?? [...byId.keys()].map((id) => ({ id, kind: "verse" as SectionKind }));
  let filled = 0;
  const sections: SceneProgramSection[] = plan.map((ps) => {
    const s = byId.get(ps.id);
    const d = KIND_DEFAULTS[ps.kind] ?? KIND_DEFAULTS.verse;
    if (!s) filled++;
    const params = Array.isArray(s?.params) ? (s!.params as unknown[]) : [];
    return {
      sectionId: ps.id,
      mode: Math.round(clamp(s?.mode, 0, 3, d.mode)),
      params: [0, 1, 2, 3].map((i) => r3(clamp(params[i], 0, 1, d.params[i]))),
      zone: normalizeZone(s?.zone),
      relation: relationOf(s?.relation),
      note: typeof s?.note === "string" ? s.note.slice(0, 200) : "",
    };
  });
  if (filled && opts.sections && byId.size) opts.repairs?.push(`專屬畫面補上 ${filled} 個段落的預設狀態`);
  const engine = typeof r.engine === "string" && (SCENE_PROGRAM_ENGINES as readonly string[]).includes(r.engine) ? (r.engine as SceneProgram["engine"]) : "manual";
  const out: SceneProgram = {
    version: 1,
    engine,
    title: typeof r.title === "string" && r.title.trim() ? r.title.trim().slice(0, 40) : "專屬畫面",
    concept: typeof r.concept === "string" ? r.concept.trim().slice(0, 400) : "",
    source: String(r.source),
    sections,
    keyMoment: typeof r.keyMoment === "number" && Number.isFinite(r.keyMoment) && r.keyMoment >= 0 ? r3(r.keyMoment) : null,
    enabled: r.enabled !== false,
  };
  if (typeof r.model === "string" && r.model) out.model = r.model.slice(0, 80);
  if (typeof r.createdAt === "string") out.createdAt = r.createdAt;
  if (typeof r.instruction === "string" && r.instruction.trim()) out.instruction = r.instruction.trim().slice(0, 500);
  if (typeof r.recipe === "string" && r.recipe) out.recipe = r.recipe.slice(0, 200);
  // round 25: the render self-check travels with the program it measured
  const check = SceneProgramCheckSchema.safeParse(r.check);
  if (check.success) out.check = check.data;
  // round 31: so does the designer's look at its rendered frames
  const review = SceneProgramReviewSchema.safeParse(r.review);
  if (review.success) out.review = { ...review.data, notes: review.data.notes.slice(0, 400) };
  // round 41: the model that stands in the picture
  // round 42: the piece that is the whole picture (it leaves no room for a model beside it)
  const monument = normalizeMonument(r.monument);
  if (monument) out.monument = monument;
  const sculpture = monument ? null : normalizeStored(r.sculpture);
  if (sculpture) out.sculpture = sculpture;
  else if (r.sculpture && !monument) opts.repairs?.push("立體主角的模型沒有通過檢查，已拿掉");
  // the picture that a model picked by hand replaced (one deep: never a chain)
  if ((sculpture || monument) && r.replaced && typeof r.replaced === "object") {
    const before = normalizeSceneProgram({ ...(r.replaced as object), replaced: undefined }, { sections: opts.sections });
    if (before) out.replaced = before;
  }
  return out;
}

/** The plan's program when it is switched on (the renderer and the type engine follow it). */
export function activeProgram(plan: DesignPlan | null | undefined): SceneProgram | null {
  const p = plan?.sceneProgram;
  if (!p || typeof p !== "object" || p.enabled === false || typeof p.source !== "string" || !Array.isArray(p.sections)) return null;
  return p;
}

/** What one section asks of the program (defaults by kind when the program has no entry). */
export interface ProgramSectionState {
  mode: number;
  params: [number, number, number, number];
  zone: Zone;
  relation: TypeRelation;
}

export function programSection(program: SceneProgram, section: Pick<SectionDesign, "id" | "kind"> | null | undefined, index: number | null): ProgramSectionState {
  const s = (section ? program.sections.find((x) => x?.sectionId === section.id) : undefined) ?? (index != null ? program.sections[index] : undefined);
  const d = KIND_DEFAULTS[section?.kind ?? "verse"] ?? KIND_DEFAULTS.verse;
  const params = Array.isArray(s?.params) ? s!.params : d.params;
  return {
    mode: Math.round(clamp(s?.mode, 0, 3, d.mode)),
    params: [0, 1, 2, 3].map((i) => clamp(params[i], 0, 1, d.params[i])) as [number, number, number, number],
    zone: normalizeZone(s?.zone),
    relation: relationOf(s?.relation),
  };
}

/**
 * The section's state with the 排版 editor's composition override (typeSystem.sections[].zone /
 * .relation: the operator moved the text zone or changed how the words meet the image).
 */
export function planSection(plan: DesignPlan | null | undefined, program: SceneProgram, section: Pick<SectionDesign, "id" | "kind"> | null | undefined, index: number | null): ProgramSectionState {
  const s = programSection(program, section, index);
  const ov = section ? plan?.typeSystem?.sections?.find((x) => x?.sectionId === section.id) : undefined;
  if (!ov) return s;
  return { ...s, ...(ov.zone ? { zone: normalizeZone(ov.zone) } : {}), ...(ov.relation ? { relation: relationOf(ov.relation) } : {}) };
}

/** A section's program state as a key ("" without an active program): two sections with the same key look alike. */
export function programModeKey(plan: DesignPlan | null | undefined, section: Pick<SectionDesign, "id" | "kind"> | null | undefined, index: number | null): string {
  const program = activeProgram(plan);
  if (!program) return "";
  const s = programSection(program, section, index);
  return `${s.mode}:${s.params.map((v) => v.toFixed(2)).join(",")}`;
}

const compiled = new WeakMap<object, { code: string; key: string } | null>();

/** The program's compilable code and its cache key (validated again: it came over a channel), or null. */
export function programCode(program: SceneProgram): { code: string; key: string } | null {
  if (compiled.has(program)) return compiled.get(program) ?? null;
  const v = validateProgram(program.source);
  const out = v.ok ? { code: v.code, key: programKey(v.code) } : null;
  compiled.set(program, out);
  return out;
}

/**
 * The text zone and relation of section `index` for the type engine (null without an active
 * program: the type uses the whole readable area, as before).
 */
export function sectionComposition(plan: DesignPlan | null | undefined, index: number | null, aspect = 16 / 9): { zone: Zone; relation: TypeRelation; solid: boolean } | null {
  const program = activeProgram(plan);
  if (!program || index == null) return null;
  const section = plan?.sections?.[index];
  if (!section) return null;
  const s = planSection(plan, program, section, index);
  return { zone: canvasZone(s.zone, aspect), relation: s.relation, solid: !!storedSculpture(program.sculpture) || !!storedMonument(program.monument) };
}

/** Round 20 (m7): the key still waits this long after a line starts (its entrance and the previous line's exit are done). */
export const KEY_SETTLE_SECONDS = 0.8;

/**
 * The song time of the key still (主視覺): the program's own keyMoment, else 60 % into the first
 * chorus (the loudest section without one). Round 17: never a moment whose sung line carries a dark
 * word (blood, a weapon, death…) — the still and the library card show the song's picture, not its
 * threat: other points of that section, then the other choruses, then any section, then a moment
 * between lines. Round 20: never in the first KEY_SETTLE_SECONDS of a line.
 */
export function keyMomentOf(plan: DesignPlan, duration: number, lines: readonly Pick<LyricLine, "text" | "start" | "end">[] = []): number {
  const timed = lines.filter((l) => typeof l?.start === "number" && Number.isFinite(l.start) && typeof l.text === "string" && l.text.trim()).sort((a, b) => (a.start as number) - (b.start as number));
  const lineAt = (t: number) => {
    let hit: (typeof timed)[number] | null = null;
    for (let i = 0; i < timed.length; i++) {
      const l = timed[i];
      const end = typeof l.end === "number" && l.end > (l.start as number) ? l.end : (timed[i + 1]?.start ?? Infinity);
      if ((l.start as number) <= t && t < end) hit = l;
    }
    return hit;
  };
  const clean = (t: number) => {
    const l = lineAt(t);
    return !l || !hasDarkWord(l.text);
  };
  const own = plan.sceneProgram?.keyMoment;
  if (typeof own === "number" && Number.isFinite(own) && own >= 0 && (!duration || own <= duration) && clean(own)) return own;
  // round 20 (m7): a moment just after a line starts catches the previous line mid-exit and this one
  // mid-entrance (a 3 s clip's still showed both, cut by their wipes): wait until the line has settled
  const settled = (t: number, limit: number) => {
    const l = lineAt(t);
    if (!l || t - (l.start as number) >= KEY_SETTLE_SECONDS) return t;
    const later = Math.min((l.start as number) + KEY_SETTLE_SECONDS, limit - 0.05, duration > 0 ? duration - 0.05 : Infinity);
    return later > t && clean(later) ? later : t;
  };
  const sections = plan.sections ?? [];
  let s = sections.find((x) => x.kind === "chorus");
  if (!s) s = [...sections].sort((a, b) => b.energy - a.energy)[0];
  if (!s) return Math.max(0, duration * 0.4);
  const first = s.start + (s.end - s.start) * 0.6;
  if (!timed.length) return first;
  if (clean(first)) return settled(first, s.end);
  const order = [s, ...sections.filter((x) => x !== s && x.kind === "chorus"), ...[...sections].filter((x) => x !== s && x.kind !== "chorus").sort((a, b) => b.energy - a.energy)];
  for (const sec of order) {
    for (const f of [0.6, 0.4, 0.8, 0.25, 0.9, 0.1]) {
      const t = sec.start + (sec.end - sec.start) * f;
      if (clean(t)) return settled(t, sec.end);
    }
  }
  // every point is sung with a dark word: the breath before the first line
  const lead = (timed[0].start as number) - 0.4;
  return lead > 0.5 ? lead : first;
}
