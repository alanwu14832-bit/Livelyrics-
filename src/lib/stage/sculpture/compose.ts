// 立體主角: a model and its backdrop as a scene program — what the offline designer writes, and what
// 「換立體主角」 on the design overview writes. The model stands beside the words; it keeps its side from
// a verse through its chorus (it grows, opens and is lit there) and changes sides after each chorus,
// so the wall is not one slide for the whole song.

import type { SceneProgram, SceneProgramSection, SectionKind, Zone } from "../../types";
import { KIND_DEFAULTS } from "../program/model";
import { draw } from "./math";
import { libraryModel } from "./library";
import { SETS, SET_LABEL, setSource, type SetId } from "./sets";
import { storedSculpture } from "./stored";

export interface SculptureInput {
  /** a library model's id */
  model: string;
  /** another backdrop than the model's own */
  set?: SetId;
  sections: readonly { id: string; kind: SectionKind; energy?: number }[];
  /** a stable hash of the song */
  seed: number;
  salt?: number;
  title?: string;
  /** false for an instrumental: no words to stand beside */
  lyrics?: boolean;
  size?: number;
  /** the self-check's knobs (self-check.ts) */
  tune?: { scale?: number; verse?: number; chorus?: number };
  reroll?: number;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** The words' zone: beside the model; a caption band under it when nobody sings. */
function zoneOf(side: "left" | "right", kind: SectionKind, r: () => number): Zone {
  const w = 0.39 + r() * 0.06;
  const quiet = kind === "intro" || kind === "outro" || kind === "breakdown";
  const x = side === "left" ? 0.07 + r() * 0.02 : 0.93 - w - r() * 0.02;
  return { x: round(x), y: round(quiet ? 0.32 + r() * 0.06 : 0.16 + r() * 0.06), w: round(w), h: round(quiet ? 0.36 : 0.52 + r() * 0.06) };
}
const CAPTION: Zone = { x: 0.19, y: 0.7, w: 0.62, h: 0.24 };

function noteFor(kind: SectionKind, name: string, first: boolean, lyrics: boolean): string {
  switch (kind) {
    case "chorus":
    case "solo":
      return first ? `光整個打開，${name}站到最前面${lyrics ? "，字在它旁邊的留白裡" : ""}` : `${name}比上一次更大、更亮`;
    case "pre-chorus":
      return `光慢慢靠近，${name}開始長大`;
    case "bridge":
    case "breakdown":
      return `光繞到${name}背後，只剩它的輪廓`;
    case "outro":
      return `光收回去，${name}退回暗處`;
    case "intro":
      return `只看得出${name}的輪廓和一點光`;
    default:
      return `${name}退在一側，光壓得很低`;
  }
}

/** Every section's state (zones that keep a side per verse-and-chorus; parameters by kind and energy). */
export function sculptureSections(input: Pick<SculptureInput, "sections" | "seed" | "salt" | "lyrics" | "reroll">, name: string): SceneProgramSection[] {
  const r = draw((input.seed >>> 0) + (input.salt ?? 0) * 97 + (input.reroll ?? 0) * 7919);
  let side: "left" | "right" = r() < 0.5 ? "left" : "right";
  let zones = new Map<string, Zone>();
  const lyrics = input.lyrics !== false;
  let choruses = 0;
  return input.sections.map((s, i) => {
    const d = KIND_DEFAULTS[s.kind] ?? KIND_DEFAULTS.verse;
    const e = Math.min(1, Math.max(0, s.energy ?? 0.5));
    const before = input.sections[i - 1]?.kind;
    // a new chapter: the words cross over after a chorus (two choruses in a row stay)
    if ((before === "chorus" || before === "solo") && s.kind !== "chorus" && s.kind !== "outro") {
      side = side === "left" ? "right" : "left";
      zones = new Map();
    }
    const shape = s.kind === "intro" || s.kind === "outro" || s.kind === "breakdown" ? "quiet" : "full";
    let zone = zones.get(shape);
    if (!zone) {
      zone = lyrics ? zoneOf(side, s.kind, r) : { ...CAPTION };
      zones.set(shape, zone);
    }
    if (s.kind === "chorus") choruses++;
    const params = d.params.map((v, k) => round(Math.min(1, Math.max(0, k === 0 || k === 2 ? v * (0.78 + 0.44 * e) : v))));
    // a verse that runs straight into a chorus already leans toward it
    if (s.kind === "verse" && input.sections[i + 1]?.kind === "chorus") params[0] = round(Math.min(0.5, params[0] + 0.12));
    return { sectionId: s.id, mode: d.mode, params, zone, relation: "plain" as const, note: noteFor(s.kind, name, s.kind !== "chorus" || choruses < 2, lyrics) };
  });
}

/** The program: the model on its backdrop. Null for a model the library does not have. */
export function composeSculptureProgram(input: SculptureInput): SceneProgram | null {
  const model = libraryModel(input.model);
  if (!model) return null;
  const set = input.set && (SETS as readonly string[]).includes(input.set) ? input.set : model.set;
  const size = round((input.size ?? model.size ?? 1) * (input.tune?.scale ?? 1));
  return {
    version: 1,
    engine: "offline",
    title: model.name,
    concept: `${model.note}背景是${SET_LABEL[set]}；它站在字的另一側，主歌退在暗處、副歌整個亮起來，每過一次副歌就換到另一邊。`,
    source: setSource(set, { verse: input.tune?.verse, chorus: input.tune?.chorus }),
    sections: sculptureSections(input, model.name),
    keyMoment: null,
    enabled: true,
    recipe: `model/${model.id}/${set}`,
    sculpture: { library: model.id, ...(size !== 1 ? { size } : {}) },
  };
}

/** The name of the model a program stands in its picture ("" = none). */
export function sculptureName(program: Pick<SceneProgram, "sculpture"> | null | undefined): string {
  return storedSculpture(program?.sculpture)?.name ?? "";
}
