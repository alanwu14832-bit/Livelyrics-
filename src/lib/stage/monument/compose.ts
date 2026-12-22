// 雕塑畫面: a piece as a song's scene program — what the offline designer writes and what the panel on
// the design overview writes. The words keep one side for the whole song: it is one object in one room,
// and it is the object that moves. The program's own GLSL is a flat drawing of a folded band; it shows
// only on a machine that cannot draw the piece, or when the piece is too heavy for it.

import type { SceneProgram, SceneProgramSection, SectionKind, Zone } from "../../types";
import { KIND_DEFAULTS } from "../program/model";
import { FORMS, type FormId } from "./forms";
import { MATERIAL_LABEL, type MaterialId, type ToneId } from "./light";
import { monumentName, normalizeMonument, type StoredMonument } from "./spec";

export interface MonumentInput {
  form: FormId;
  material?: MaterialId;
  tone?: ToneId;
  mirror?: boolean;
  sections: readonly { id: string; kind: SectionKind; energy?: number }[];
  /** a stable hash of the song: its own variation of the form and its side */
  seed: number;
  salt?: number;
  /** false for an instrumental */
  lyrics?: boolean;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Four numbers -1..1 from the song (Mulberry32 on the seed). */
export function monumentDraw(seed: number, salt = 0): { vary: [number, number, number, number]; mirror: boolean } {
  let a = ((seed >>> 0) + salt * 7919 + 0x9e37) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const v = [0, 0, 0, 0].map(() => Math.round((next() * 2 - 1) * 100) / 100) as [number, number, number, number];
  // most pieces stand on the right: the words are read first
  return { vary: v, mirror: next() < 0.3 };
}

/** The words' place beside the piece (forms.ts keeps out of it), by how much the section says. */
function zoneOf(kind: SectionKind, mirror: boolean): Zone {
  const quiet = kind === "intro" || kind === "outro" || kind === "breakdown";
  const w = 0.39;
  return { x: r3(mirror ? 0.93 - w : 0.07), y: quiet ? 0.22 : 0.14, w, h: quiet ? 0.34 : 0.42 };
}
const CAPTION: Zone = { x: 0.07, y: 0.62, w: 0.39, h: 0.26 };

function noteFor(kind: SectionKind, name: string, first: boolean): string {
  switch (kind) {
    case "chorus":
      return first ? `${name}一口氣打開，整面亮起來` : `${name}再打開一次，比上一次更寬`;
    case "solo":
      return `${name}開著，光沿著它一段一段跑`;
    case "pre-chorus":
      return `${name}慢慢展開，光開始往前走`;
    case "bridge":
    case "breakdown":
      return `光繞到${name}背後，只剩輪廓和一道邊`;
    case "intro":
      return `暗處只看得到${name}的一道邊`;
    case "outro":
      return `燈一盞一盞收掉，${name}退回暗處`;
    default:
      return `${name}收著，只有一道光擦過它`;
  }
}

export function monumentSections(input: Pick<MonumentInput, "sections" | "lyrics">, name: string, mirror: boolean): SceneProgramSection[] {
  let choruses = 0;
  return input.sections.map((s) => {
    const d = KIND_DEFAULTS[s.kind] ?? KIND_DEFAULTS.verse;
    if (s.kind === "chorus") choruses++;
    const zone = input.lyrics === false ? { ...CAPTION, x: mirror ? 0.54 : 0.07 } : zoneOf(s.kind, mirror);
    return { sectionId: s.id, mode: d.mode, params: [...d.params], zone, relation: "plain" as const, note: noteFor(s.kind, name, choruses < 2) };
  });
}

/** A song's scene program that shows the piece. */
export function composeMonumentProgram(input: MonumentInput): SceneProgram {
  const own = monumentDraw(input.seed, input.salt ?? 0);
  const stored = normalizeMonument({ form: input.form, material: input.material, tone: input.tone, mirror: input.mirror ?? own.mirror, vary: own.vary }) as StoredMonument;
  const name = monumentName(stored);
  const form = FORMS[stored.form];
  return {
    version: 1,
    engine: "offline",
    title: name,
    concept: `${form.note}材質是${MATERIAL_LABEL[stored.material ?? "silver"]}，懸在一個很大的暗房間裡。主歌只有一道光擦過它，快到副歌時慢慢展開，副歌一次打開、整面亮起來，之後慢慢退回去。字站在它旁邊的暗處。`,
    source: FLAT_SOURCE,
    sections: monumentSections(input, form.name, !!stored.mirror),
    keyMoment: null,
    enabled: true,
    recipe: `piece/${stored.form}/${stored.material}/${stored.tone}`,
    monument: stored,
  };
}

/** The flat drawing (GLSL of the scene program contract): two folded bands under the same kind of light. */
export const FLAT_SOURCE = `// 折起來的金屬帶，平面畫法（這台電腦畫不動立體雕塑時才會出現）
float lampAt(float n, float at, float w) { float d = (n - at) / w; return exp(-d * d); }
vec4 band(vec2 p, float lift, float slope, float grow, float turn, float t) {
  float line = lift + slope * p.x + 0.055 * sin(2.6 * p.x + turn + t);
  float w = mix(0.010, grow, smoothstep(-0.35, 0.72, p.x)); // a thread under the words, a band beside them
  float v = (p.y - line) / max(w, 0.004);
  float m = 1.0 - smoothstep(1.0 - 1.6 * px() / max(w, 0.004), 1.0, abs(v));
  float n = sin(1.9 * v + 2.4 * p.x + turn + 0.5 * sin(t + 3.0 * p.x));
  float key = lampAt(n, 0.35, 0.26) + 0.5 * lampAt(n, -0.25, 0.10);
  float side = lampAt(n, -0.72, 0.18);
  float rim = pow(sat(abs(v)), 9.0);
  vec3 c = vec3(0.9) * key + mix(uPri, vec3(1.0), 0.35) * side * 0.55 + mix(uAcc, vec3(1.0), 0.25) * rim * 0.5;
  return vec4(c, m);
}
vec3 scene(vec2 fc) {
  vec2 p = centered(fc);
  float s = zoneCenter().x < 0.5 ? 1.0 : -1.0;
  p.x *= s;
  float open = sat(uParams.x);
  float t = uTime * 0.16;
  vec3 col = uBg * 0.30 + mix(uBg, uPri, 0.4) * 0.10 * exp(-2.2 * length((p - vec2(0.30, 0.14)) * vec2(0.8, 1.2)));
  float lit = 0.42 + 0.58 * open;
  vec4 far = band(p * 1.25 + vec2(0.1, -0.10), 0.10, -0.24, 0.05, 1.3, t * 0.7);
  col = mix(col, col + far.rgb * 0.06 * lit, far.a);
  vec4 near = band(p, -0.11, 0.40, 0.08 + 0.19 * open, 0.4 + 0.9 * open, t);
  col = mix(col, near.rgb * lit * 0.86 + uBg * 0.12, near.a);
  col *= 1.0 - 0.6 * wordsMask(fc / uRes, 0.10);
  return col;
}
`;
