// 專屬畫面 (phase 7), the offline path: a layered generative composer. Without Claude a song still
// gets its own program, assembled from hand-written GLSL modules along four axes —
//
//   form × texture × composition × motion
//
// form: the one dominant image of the song (a disc over a horizon, standing pillars, orbits,
//   receding strata, printed bars, a brush stroke, silk ribbons, falling threads), each with its
//   own parameter space (horizon height, disc size and banding, pillar count, ring tilt, layer
//   count and roughness, bar angle and rhythm, stroke shape, ribbon count, thread density);
// texture: the surface it is printed on (film grain, halftone, paper fibre, scan lines);
// composition: where the form stands (opposite the words), how high the horizon sits, how large;
// motion: how the world moves (drift, breathe, rise, orbit, sweep) and how fast.
//
// The form is chosen from the song's findings (imagery, genre, audio mood), the rest from its seed,
// so two songs differ in structure, not only in colour. The same section semantics as the example
// programs: uMode 0 sparse (verses), 1 building, 2 open (choruses), 3 the rule changes (bridge);
// uParams = (openness, density, light, motion). Pure and deterministic: the same input gives the
// same program text.

import type { SceneProgram, SceneProgramSection, SectionKind, TypeRelation, TypeVoiceId, Zone } from "../../types";
import { KIND_DEFAULTS } from "./model";
import { SPATIAL_FORM_IDS, spatialFormGlsl } from "./spatial-forms";
import { KO_GAPS, KO_MASK } from "../scenes/words-mask";

export const FORM_IDS = ["horizon", "pillars", "orbits", "strata", "bars", "brush", "ribbons", "threads", "beams", "crowd", "skyline", "dust", "burst", ...SPATIAL_FORM_IDS] as const;
export type FormId = (typeof FORM_IDS)[number];
export const TEXTURE_IDS = ["film", "halftone", "paper", "scan"] as const;
export type TextureId = (typeof TEXTURE_IDS)[number];
export const MOTION_IDS = ["drift", "breathe", "rise", "orbit", "sweep"] as const;
export type MotionId = (typeof MOTION_IDS)[number];

export const FORM_LABELS: Record<FormId, string> = {
  horizon: "地平線上的圓",
  pillars: "佇立的碑",
  orbits: "軌道",
  strata: "層疊的山脈",
  bars: "印刷的斜線",
  brush: "一筆墨",
  ribbons: "絲帶",
  threads: "落下的光絲",
  beams: "探照燈的光束",
  crowd: "人群的剪影",
  skyline: "城市的天際線",
  dust: "漂浮的塵",
  burst: "放射的光芒",
  hall: "燈柱的長廊",
  gate: "光之門",
  spheres: "懸浮的球體",
  blocks: "升起的方塊",
};
/** Round 23 (N5): an instrumental's picture builds up over the song; its name says so. */
export const INSTRUMENTAL_TITLES: Record<FormId, string> = {
  horizon: "慢慢升起的地平線",
  pillars: "一座座立起的碑",
  orbits: "越轉越多的軌道",
  strata: "一層層亮起的山",
  bars: "越疊越密的斜線",
  brush: "一圈圈的墨",
  ribbons: "一條條展開的光帶",
  threads: "越下越密的光絲",
  beams: "一道道亮起的光束",
  crowd: "越站越滿的人群",
  skyline: "一棟棟亮起的城市",
  dust: "越聚越濃的塵",
  burst: "一道道放射的光",
  hall: "一盞盞亮起的長廊",
  gate: "一座座打開的光之門",
  spheres: "一顆顆亮起的球體",
  blocks: "一塊塊升起的方塊",
};
export const TEXTURE_LABELS: Record<TextureId, string> = { film: "底片顆粒", halftone: "網點", paper: "紙纖維", scan: "掃描線" };
export const MOTION_LABELS: Record<MotionId, string> = { drift: "漂移", breathe: "呼吸", rise: "上升", orbit: "繞行", sweep: "掃過" };

export interface ComposerSection {
  id: string;
  kind: SectionKind;
  energy: number;
}

/** A form + texture pair another song already wears (the band's previous song: never the same picture twice in a row). */
export interface ComposerPair {
  form: FormId;
  texture: TextureId;
}

export interface ComposerInput {
  /** a stable hash of the song (title | artist) */
  seed: number;
  /** forms that suit the song, best first (the designer derives them from its findings) */
  forms: readonly FormId[];
  /**
   * Round 12: weights over the forms (genre family × imagery families × energy shape). When given,
   * the form is a weighted draw seeded by the song (two indie-rock songs differ), ordered so a salt
   * (「重新產生畫面」) walks the weighted order; `forms` is then only the fallback.
   */
  weights?: Partial<Record<FormId, number>>;
  /**
   * Round 25 (N3): the forms that fit the song's genre. The salt (「重新產生畫面」) and the band's
   * worn pairs walk these first; the forms outside come only after every fitting one.
   */
  fit?: readonly FormId[];
  /** form + texture pairs the band's other songs wear, most recent first: the first is never repeated */
  avoid?: readonly ComposerPair[];
  /** texture weights the song suggests (the type voice, the genre's surface, the imagery) */
  surface?: Partial<Record<TextureId, number>>;
  /** motion weights the imagery suggests (rain falls, a river flows, a planet orbits) */
  motionBias?: Partial<Record<MotionId, number>>;
  /** round 27 (m1): the genre's own motion — when given, it is the song's motion whatever the form */
  motionLead?: MotionId | null;
  /** false for an instrumental: the picture itself must breathe (no words will) */
  lyrics?: boolean;
  sections: readonly ComposerSection[];
  voice?: TypeVoiceId | null;
  temperature?: "warm" | "cool" | "neutral";
  /** 0..1 how driving the music is (audio mood arousal) */
  arousal?: number;
  /** the song title and a short reason (the concept sentence) */
  title?: string;
  world?: string;
  /** a salt for 「重新產生畫面」 without Claude: another draw of the same song */
  salt?: number;
  /**
   * Round 27 (N1): a dark song (its lyric speaks of blood, death, ending one's life — type/sensitive.ts):
   * the type is set quiet, so the picture's chorus may not go to its loudest — it spreads, but keeps
   * close to the verse's light.
   */
  dark?: boolean;
  /**
   * Round 28 (N3): the self-check's knobs (self-check.ts) — the form's scale, and how strongly the verses
   * (verse, intro, outro, bridge…) and the choruses are driven. 1 = as composed.
   */
  tune?: ComposerTune;
  /** round 28: another draw of the form's own parameters (the same form, texture and motion) */
  reroll?: number;
  /** round 29: force a verse composition (0–3); by default the song's seed picks one */
  layout?: number;
}

export interface ComposerTune {
  scale?: number;
  verse?: number;
  chorus?: number;
  /** the brightest any channel may go (1 = no cap): the no-white lever */
  cap?: number;
}

export interface ComposerChoice {
  form: FormId;
  texture: TextureId;
  motion: MotionId;
  /** 0..1 the focal form's horizontal position away from the words */
  focalX: number;
  /** 0..1 horizon / focal height */
  focalY: number;
  scale: number;
  speed: number;
  /**
   * Round 29: the verse composition (0 opposite the words, as before; 1 anchored to the far bottom edge;
   * 2 high in a corner; 3 a wide band / close to the middle) — chosen by the song's seed, so the verse is
   * not always one small object on black. The chorus opens every layout into the same grand picture.
   */
  layout: number;
}

// deterministic random stream (mulberry32)
function rng(seed: number) {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A GLSL float literal. */
function f(x: number): string {
  const v = Math.round(x * 10000) / 10000;
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

const TEXTURE_FOR_VOICE: Record<TypeVoiceId, Partial<Record<TextureId, number>>> = {
  "mv-card": { film: 2, paper: 1, scan: 0.4, halftone: 0.3 },
  "title-sequence": { halftone: 1.4, film: 1, scan: 1, paper: 0.3 },
  ink: { paper: 2, film: 1, halftone: 0.3, scan: 0.15 },
  glitch: { scan: 2, halftone: 1, film: 0.4, paper: 0.15 },
};

const MOTION_FOR_FORM: Record<FormId, Partial<Record<MotionId, number>>> = {
  horizon: { rise: 1.2, drift: 1, breathe: 1 },
  pillars: { breathe: 1.2, rise: 1, drift: 0.8 },
  orbits: { orbit: 2, breathe: 0.8, drift: 0.3 },
  strata: { drift: 1.2, rise: 1, breathe: 0.8 },
  bars: { sweep: 1.6, drift: 1, breathe: 0.3 },
  brush: { sweep: 1.2, breathe: 1, drift: 0.8 },
  ribbons: { drift: 1.2, sweep: 1, breathe: 0.8, orbit: 0.3 },
  threads: { drift: 1.2, sweep: 0.8, rise: 1 },
  beams: { sweep: 1.8, breathe: 0.8, drift: 0.5 },
  crowd: { breathe: 1.6, drift: 0.6, rise: 0.4 },
  skyline: { drift: 1.2, breathe: 1, rise: 0.8 },
  dust: { drift: 1.8, orbit: 1, rise: 0.8, breathe: 0.5 },
  burst: { breathe: 1.4, orbit: 1.2, sweep: 0.6 },
  hall: { drift: 1.4, breathe: 1, sweep: 0.6 },
  gate: { breathe: 1.4, drift: 1, rise: 0.6 },
  spheres: { orbit: 1.8, breathe: 1, drift: 0.6 },
  blocks: { breathe: 1.2, rise: 1.2, drift: 0.8 },
};

/**
 * A weighted order of keys: sampling without replacement with the stream `r`, so index 0 is the
 * weighted draw and the next indices are the next-most-likely choices (what a salt walks).
 */
export function weightedOrder<K extends string>(weights: Partial<Record<K, number>>, r: () => number): K[] {
  const pool = (Object.entries(weights) as Array<[K, number | undefined]>).filter((e): e is [K, number] => typeof e[1] === "number" && e[1] > 0);
  const out: K[] = [];
  while (pool.length) {
    const total = pool.reduce((a, [, w]) => a + w, 0);
    let u = r() * total;
    let k = 0;
    for (; k < pool.length - 1; k++) {
      u -= pool[k][1];
      if (u < 0) break;
    }
    out.push(pool[k][0]);
    pool.splice(k, 1);
  }
  return out;
}

/** How much the form weights are sharpened before the draw (1 = proportional; higher = the top form wins more often). */
export const FORM_SHARPEN = 1.15;
/** Two forms within this fraction of the top weight are a tie the seed settles. */
export const TIE_BAND = 0.2;
/** Round 25: how much the song's surface weights are sharpened against the type voice's textures. */
export const SURFACE_SHARPEN = 1.5;

/** How many verse compositions a form has (round 29). */
export const LAYOUTS = 4;
export const LAYOUT_LABELS = ["字的另一側", "貼著下緣的一角", "高處的一角", "橫跨的一帶"] as const;

/** The composer's choices for a song (exported for the UI label and the tests). */
export function chooseComposition(input: ComposerInput): ComposerChoice {
  const r = rng((input.seed ^ Math.imul(input.salt ?? 0, 0x2c1b3c6d)) >>> 0);
  const forms = input.forms.length ? input.forms : FORM_IDS;
  const salt = Math.max(0, Math.floor(input.salt ?? 0));
  const hasWeights = input.weights && Object.values(input.weights).some((w) => typeof w === "number" && w > 0);
  let form: FormId;
  if (hasWeights) {
    // the best-fitting form leads (a near tie — within TIE_BAND — is settled by the song's seed, so
    // two songs with the same evidence can differ), then a weighted order of the rest for the salt
    // (「重新產生畫面」 walks it and never lands on the same form twice in a row); the weights are
    // what the designer's evidence says, nudged by what the band and the library just wore
    const ranked = (Object.entries(input.weights!) as Array<[FormId, number]>).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);
    const top = ranked[0];
    const tied = ranked.filter(([, w]) => w >= top[1] * (1 - TIE_BAND));
    const lead = tied[Math.floor(rng(input.seed >>> 0)() * tied.length)][0];
    const rest = Object.fromEntries(ranked.filter(([k]) => k !== lead).map(([k, w]) => [k, Math.pow(w, FORM_SHARPEN)])) as Partial<Record<FormId, number>>;
    const drawn: FormId[] = [lead, ...weightedOrder(rest, rng((input.seed ^ 0x51ed270b) >>> 0))];
    const fit = input.fit?.length ? input.fit : null;
    // round 29: a form the library has used up (weight at its floor, 0.02: the designer's set rotation) goes last whatever the fit
    const live = (f: FormId) => (input.weights![f] ?? 0) > 0.021;
    const order: FormId[] = fit ? [...drawn.filter((f) => fit.includes(f) && live(f)), ...drawn.filter((f) => !fit.includes(f) && live(f)), ...drawn.filter((f) => !live(f))] : [...drawn.filter(live), ...drawn.filter((f) => !live(f))];
    form = order[salt % order.length] ?? forms[0] ?? "horizon";
    // the band's previous song wears this form with every texture it could: another form
    const worn = (input.avoid ?? []).filter((a) => a.form === form).map((a) => a.texture);
    if (worn.length >= TEXTURE_IDS.length - 1 && order.length > 1) form = order[(salt + 1) % order.length];
  } else {
    const pick = r();
    // the best-fitting form; a salt (「重新產生畫面」) draws among the three that fit best
    form = (salt ? forms[(Math.floor(pick * Math.min(3, forms.length)) + (salt % 3)) % Math.min(3, forms.length)] : forms[0]) ?? "horizon";
  }
  // texture: the voice's surfaces, weighted by what the song suggests; never the band's previous pair
  const texW: Partial<Record<TextureId, number>> = {};
  const voiceTex = TEXTURE_FOR_VOICE[input.voice ?? "mv-card"] ?? TEXTURE_FOR_VOICE["mv-card"];
  // round 25 (N3): the song's surface (its genre, its images) counts more than the voice's habit
  for (const t of TEXTURE_IDS) texW[t] = (voiceTex[t] ?? 0.2) * Math.pow(input.surface?.[t] ?? 1, SURFACE_SHARPEN);
  const banned = input.avoid?.[0]?.form === form ? input.avoid[0].texture : null;
  if (banned) texW[banned] = 0;
  const texOrder = weightedOrder(texW, r);
  const texture = texOrder[0] ?? "film";
  // motion: the form's own ways of moving, bent by the imagery
  const motW: Partial<Record<MotionId, number>> = {};
  for (const [m, w] of Object.entries(MOTION_FOR_FORM[form]) as Array<[MotionId, number]>) motW[m] = w * (input.motionBias?.[m] ?? 1);
  const drawnMotion = weightedOrder(motW, r)[0] ?? "drift";
  const motion = input.motionLead && (MOTION_IDS as readonly string[]).includes(input.motionLead) ? input.motionLead : drawnMotion;
  const arousal = Math.min(1, Math.max(0, input.arousal ?? 0.5));
  return {
    form,
    texture,
    motion,
    focalX: 0.64 + r() * 0.12,
    focalY: 0.3 + r() * 0.16,
    scale: 0.85 + r() * 0.35,
    speed: 0.5 + arousal * 0.9 + r() * 0.2,
    layout: Math.min(LAYOUTS - 1, Math.max(0, Math.floor(input.layout ?? rng((input.seed ^ 0x7a3b19c5) >>> 0)() * LAYOUTS))),
  };
}

// ---------------------------------------------------------------------------
// GLSL modules
// ---------------------------------------------------------------------------

const INK_OF = `
// round 28 (N2): a colour at full value — the same pigment, brighter, never toward white. Highlights and
// strokes use this instead of mix(c, vec3(1.0), k), so the subject keeps the palette's hue
vec3 inkOf(vec3 c) { return c / max(max(c.r, max(c.g, c.b)), 0.02) * 0.92; }
`;

const COMMON = (c: ComposerChoice, dark = false) => `${INK_OF}
const float K_DARK = ${dark ? "1.0" : "0.0"};
const float K_FX = ${f(c.focalX)};
const float K_FY = ${f(c.focalY)};
const float K_SCALE = ${f(c.scale)};
const float K_SPEED = ${f(c.speed)};
const float K_LAY = ${f(c.layout)};

vec2 toP(vec2 q) { return (q * uRes - 0.5 * uRes) / min(uRes.x, uRes.y); }
// round 29: how far the chorus (or the build into it) has opened the verse's composition into the grand one
float layT() { return max(smoothstep(1.5, 2.0, uMode) * (1.0 - step(2.5, uMode)), step(0.5, uMode) * (1.0 - step(1.5, uMode)) * smoothstep(0.0, 1.0, uSectionProgress)); }
// the form stands opposite the words: the other side on a wide frame, the other half on a tall one
vec2 focalUv() {
  vec2 z = zoneCenter();
  if (aspect() < 0.8) return vec2(0.5, z.y > 0.5 ? 0.3 : 0.68);
  // at least a fifth of the frame away from the words' block
  float fx = z.x < 0.5 ? max(K_FX, uZone.z + 0.2) : min(1.0 - K_FX, uZone.x - 0.2);
  vec2 std = vec2(clamp(fx, 0.18, 0.82), K_FY + 0.18);
  if (K_LAY < 0.5) return std;
  // round 29: the verse's other compositions: an edge, a high corner, close to the middle line (always the words' far side)
  float side = z.x < 0.5 ? 1.0 : 0.0;
  vec2 alt = K_LAY < 1.5 ? vec2(mix(0.1, 0.9, side), 0.26) : K_LAY < 2.5 ? vec2(mix(0.16, 0.84, side), 0.76) : vec2(mix(0.4, 0.6, side), 0.3);
  return mix(alt, std, layT());
}
float horizonY() {
  if (aspect() < 0.8) return zoneCenter().y > 0.5 ? 0.26 : 0.56;
  if (K_LAY < 0.5) return K_FY;
  float h = K_LAY < 1.5 ? 0.18 : K_LAY < 2.5 ? 0.44 : 0.3;
  return mix(h, K_FY, layT());
}
float T() { return uTime * K_SPEED; }
// round 23: a sung song's form does not build up over the song (its choruses do); words share the frame
float SONG() { return 0.0; }
float WORDS() { return 1.0; }
// round 27 (N6): the knockout around the line on screen
${KO_MASK}
`;

/**
 * Round 18 (m6): an instrumental reserves no text zone. The form owns the whole frame and travels
 * across it with the song (uSongProgress: continuous, so a section change never jumps it), and the
 * zone helpers the forms read answer "no words anywhere" (a zone off the frame, a centred anchor).
 */
const INSTRUMENTAL_COMMON = (c: ComposerChoice) => `${INK_OF}
const float K_FX = ${f(c.focalX)};
const float K_FY = ${f(c.focalY)};
const float K_SCALE = ${f(c.scale)};
const float K_SPEED = ${f(c.speed)};
const float K_LAY = 0.0;
float layT() { return 1.0; }
const float K_PH = ${f(c.focalX * 9.0)};

vec2 toP(vec2 q) { return (q * uRes - 0.5 * uRes) / min(uRes.x, uRes.y); }
vec2 zc() { return vec2(0.5, 0.5); }
vec4 zn() { return vec4(2.0, 2.0, 2.4, 2.4); }
// no words: the form drifts a little across the frame over the song (round 23: it builds up —
// SONG() adds layers, height and light — rather than sliding one shape from side to side)
vec2 focalUv() {
  float s = sin(uSongProgress * 4.4 + K_PH);
  if (aspect() < 0.8) return vec2(0.5, 0.44 + 0.08 * s);
  return vec2(0.5 + 0.12 * s, K_FY + 0.18 + 0.04 * cos(uSongProgress * 3.1 + K_PH));
}
float horizonY() {
  if (aspect() < 0.8) return 0.42;
  return K_FY + 0.05 * sin(uSongProgress * 2.7 + K_PH);
}
float T() { return uTime * K_SPEED; }
// round 23 (N5): how far the song has built (0 at the start, 1 near the end, continuous)
float SONG() { return smoothstep(0.02, 0.92, uSongProgress); }
float WORDS() { return 0.0; }
float koMask(vec2 uv) { return 0.0; }
const float K_DARK = 0.0;
`;

/**
 * Round 23 (N2): how far the form grows when a chorus opens it — the subject passes the frame edge
 * instead of staying one small object that only gets brighter. Per form, because a disc doubling is
 * a sun filling the sky while a slab doubling leaves the frame.
 */
export const CHORUS_GROW: Record<FormId, number> = {
  horizon: 2.1,
  pillars: 1.7,
  orbits: 2.3,
  strata: 1.6,
  bars: 1.6,
  brush: 1.7,
  ribbons: 1.2,
  threads: 1.6,
  beams: 1.5,
  crowd: 1.6,
  skyline: 1.5,
  dust: 1.7,
  burst: 1.5,
  hall: 1.8,
  gate: 1.9,
  spheres: 1.8,
  blocks: 1.7,
};
/** How much more the last of several choruses grows than the first (on top of CHORUS_GROW − 1). */
export const CHORUS_ESCALATE = 0.2;

/**
 * The section grammar every form reads (round 23): OPEN() is the chorus (mode 2), BUILD() the build
 * state (mode 1: a pre-chorus, or the verse that leads into a chorus) rising through the section,
 * ESC() which chorus this is (0 the first … 1 the last, from the composer's section list; past the
 * list, the song's progress), and SC() the form's scale — K_SCALE in a verse, × CHORUS_GROW in a
 * chorus, a little more each later chorus, halfway there by the end of a build. (A section change
 * takes a build straight up into its release: between.ts reads these lines, and puts what lies
 * between the two into them as the stage reads the picture. Change one, change the other.)
 */
function stageGrammar(form: FormId, sections: readonly ComposerSection[], chorusTune = 1): string {
  const choruses = sections.map((s, i) => ({ s, i })).filter((x) => x.s.kind === "chorus");
  const lines = choruses.length > 1 ? choruses.map((c, n) => `  if (abs(uSection - ${f(c.i)}) < 0.5) return ${f(n / (choruses.length - 1))};`) : [];
  return `
const float K_GROW = ${f(1 + (CHORUS_GROW[form] - 1) * chorusTune)};
float OPEN() { return smoothstep(1.5, 2.0, uMode) * (1.0 - step(2.5, uMode)); }
float BUILD() { return step(0.5, uMode) * (1.0 - step(1.5, uMode)) * smoothstep(0.0, 1.0, uSectionProgress); }
float ESC() {
${lines.join("\n")}${lines.length ? "\n" : ""}  return ${sections.length ? `step(${f(sections.length - 0.5)}, uSection) * sat(uSongProgress * 1.4 - 0.4)` : "sat(uSongProgress * 1.4 - 0.4)"};
}
float GROW() { return (1.0 + (K_GROW - 1.0) * (OPEN() * (1.0 + ${f(CHORUS_ESCALATE)} * ESC()) + 0.45 * BUILD())) * (1.0 + 0.3 * SONG() * (1.0 - 0.8 * OPEN())); }
float SC() { return K_SCALE * GROW(); }
`;
}

/** An instrumental's form reads the zone helpers instead of the (unreserved) text zone. */
const fullFrame = (code: string) => code.replace(/zoneCenter\(\)/g, "zc()").replace(/\buZone\b/g, "zn()");

function motionGlsl(m: MotionId): string {
  // mo(): a small offset of the form in p units; br(): a breathing scale
  switch (m) {
    case "drift":
      return `vec2 mo() { return vec2(sin(T() * 0.05), cos(T() * 0.037)) * 0.02 * (0.4 + uParams.w); }\nfloat br() { return 1.0; }`;
    case "breathe":
      return `vec2 mo() { return vec2(0.0); }\nfloat br() { return 1.0 + 0.025 * sin(T() * 0.25) * (0.4 + uParams.w) + 0.02 * kick(); }`;
    case "rise":
      return `vec2 mo() { return vec2(0.0, (uSectionProgress - 0.5) * 0.04 * (0.3 + uParams.w)); }\nfloat br() { return 1.0; }`;
    case "orbit":
      return `vec2 mo() { float a = T() * 0.06; return vec2(cos(a), sin(a)) * 0.015 * (0.4 + uParams.w); }\nfloat br() { return 1.0; }`;
    default:
      return `vec2 mo() { return vec2(sin(T() * 0.09) * 0.03 * (0.3 + uParams.w), 0.0); }\nfloat br() { return 1.0; }`;
  }
}

function textureGlsl(t: TextureId, amount: number): string {
  switch (t) {
    case "halftone":
      return `vec3 surface(vec3 col, vec2 fc, vec2 uv) {
  vec2 g = fc / (min(uRes.x, uRes.y) * 0.009);
  vec2 cf = fract(rot(0.785) * g) - 0.5;
  float l = luma(col);
  float dotm = 1.0 - smoothstep(0.0, 0.1, length(cf) - 0.52 * sqrt(sat(l * 1.6)));
  col = mix(col * ${f(0.55 + (1 - amount) * 0.3)}, col * 1.08, dotm);
  return col + grain(fc, 0.03) * (0.3 + l);
}`;
    case "paper":
      return `vec3 surface(vec3 col, vec2 fc, vec2 uv) {
  float fib = vnoise(vec2(fc.x * 0.012, fc.y * 0.28)) * vnoise(vec2(fc.x * 0.28, fc.y * 0.012));
  col *= 0.94 + 0.12 * vnoise(fc * 0.004);
  col += uInk * fib * ${f(0.02 + amount * 0.03)};
  return col + grain(fc, 0.045) * (0.3 + luma(col));
}`;
    case "scan":
      return `vec3 surface(vec3 col, vec2 fc, vec2 uv) {
  col *= 0.9 + 0.1 * sin(fc.y * 1.7);
  float band = exp(-abs(uv.y - fract(1.0 - uTime * 0.035)) * 50.0);
  col += uAcc * band * ${f(0.03 + amount * 0.05)};
  return col + grain(fc, 0.06) * (0.4 + luma(col));
}`;
    default:
      return `vec3 surface(vec3 col, vec2 fc, vec2 uv) {
  return col + grain(fc, ${f(0.03 + amount * 0.03)}) * (0.35 + luma(col));
}`;
  }
}

/**
 * An instrumental has no words to carry the sparse sections, so the picture itself breathes with
 * the music: slow motes rising through the frame in every mode but the open chorus, and every 8 s
 * a soft band of light crossing the frame, as strong as the energy of the moment (never a flash:
 * an 8 s period is far under the flicker limits, and the band is a few percent of the luminance).
 */
const QUIET_LAYER = `
vec3 quiet(vec2 fc, vec2 uv, vec3 col) {
  float sparse = 1.0 - smoothstep(1.5, 2.0, uMode) * (1.0 - step(2.5, uMode));
  vec2 g = fc / min(uRes.x, uRes.y) * 22.0 + vec2(0.0, -T() * 0.1);
  vec2 cell = floor(g);
  vec2 o = (hash22(cell) - 0.5) * 0.7;
  float mote = smoothstep(0.07, 0.0, length(fract(g) - 0.5 - o) - 0.008) * step(0.84, hash12(cell + 7.0));
  col += mix(uPri, uAcc, 0.5) * mote * (0.16 + 0.26 * uEnergy) * (0.35 + 0.65 * sparse);
  float ph = fract(uSongTime / 8.0);
  float sweep = exp(-abs(uv.x * aspect() - ph * (aspect() + 0.8) + 0.4) * 2.2) * sin(ph * PI);
  col += mix(uPri, uAcc, 0.35) * sweep * (0.035 + 0.09 * uEnergy);
  return col;
}
`;

function formGlsl(form: FormId, r: () => number): { code: string; recipe: string } {
  switch (form) {
    case "horizon": {
      const bands = r() < 0.5 ? 0 : 3 + Math.floor(r() * 5);
      const refl = r() < 0.75 ? 1 : 0;
      const city = r() < 0.4 ? 1 : 0;
      const rad = 0.1 + r() * 0.1;
      return {
        recipe: `${bands ? `${bands} 道切線的` : ""}${city ? "城市前的" : ""}圓${refl ? "與水面倒影" : ""}`,
        code: `
const float K_R = ${f(rad)};
const float K_BANDS = ${f(bands)};
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float hz = horizonY();
  float light = uParams.z;
  vec2 fu = vec2(focalUv().x, hz);
  // the chorus sun is setting: it sits low on the horizon, so its size fills the sky without the sky lifting
  vec2 c = toP(fu) + mo() + vec2(0.0, K_R * SC() * (uParams.x * 1.3 - 0.45 + 0.6 * SONG()) * (1.0 - 0.75 * OPEN()));
  float r = K_R * SC() * br() * (aspect() < 0.8 ? 1.3 : 1.0);
  vec2 q = p - c;
  float d = length(q);
  float up = sat((uv.y - hz) / (1.0 - hz));
  float lift = 0.42 + 0.3 * BUILD() + 0.45 * SONG();
  vec3 col = mix(mix(uBg, uPri, (0.2 + 0.25 * light) * lift), uBg * 0.5, pow(up, 0.65));
  // round 25: everything the sun adds — its glow, its rings, the disc, its reflection, the horizon
  // line — gives way under the line on screen (0.85, like the other forms; nothing without a line)
  float away = 1.0 - 0.85 * wordsMask(uv, 0.04);
  vec2 sp = fc / min(uRes.x, uRes.y) * 160.0;
  col += vec3(0.85) * step(0.993, hash12(floor(sp))) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5)) * up * (1.0 - light) * 0.7;
  col += mix(uPri, uAcc, 0.5) * exp(-d * (6.0 - 2.5 * light) / (1.0 + 0.4 * OPEN())) * (0.12 + 0.4 * light) / (1.0 + 0.5 * OPEN()) * away;
  vec3 disc = mix(mix(uPri, uAcc, 0.3), mix(mix(uPri, uAcc, 0.15), inkOf(mix(uPri, uAcc, 0.15)), 0.6), smoothstep(-1.0, 1.0, q.y / r));
  float ny = q.y / r;
  float cut = K_BANDS > 0.5 ? step(fract((0.3 - ny) * K_BANDS * 0.5 + T() * 0.02), sat((0.15 - ny) * 0.5)) * step(ny, 0.15) : 0.0;
  // round 23: the chorus sun fills the sky and passes the frame's edge; rings of its light spread
  // around it, one more ring each later chorus (the second layer)
  float rings = OPEN() * (1.0 + ESC()) + 2.0 * SONG() * (1.0 - OPEN());
  float rr = fract((d - r) / (r * 0.22));
  float ringN = floor((d - r) / (r * 0.22));
  col += mix(uPri, uAcc, 0.4) * step(0.0, d - r) * step(ringN, rings - 0.5) * smoothstep(0.5, 0.0, abs(rr - 0.5) - 0.18) * (0.3 + 0.25 * SONG() - 0.06 * ringN) * (0.55 + 0.45 * light) * step(hz, uv.y) * away;
  if (uMode > 2.5) {
    col = mix(col, uBg * 0.3, fill(d - r));
    col += mix(uAcc, inkOf(uAcc), 0.5) * (stroke(d - r, 0.004) + exp(-abs(d - r) * 50.0) * 0.5);
  } else {
    // round 23: the chorus sun is large enough to stand behind the words: it gives way under the line
    // on screen (dims, never cut); round 25: as far as the other forms (the last chorus' grown sun
    // behind a poster line read 4.2:1 at half), in every section
    col = mix(col, disc * (0.7 + 0.45 * light) * (1.0 - 0.15 * OPEN()) * away, fill(d - r) * (1.0 - cut) * step(hz, uv.y));
  }
  ${
    city
      ? `float cells = 110.0 * max(aspect(), 1.0);
  float cx = floor(uv.x * cells);
  float bh = hz + pow(hash11(cx * 1.7 + 3.0), 2.4) * 0.07 * step(0.4, hash11(cx * 2.9)) * smoothstep(0.3, 0.05, abs(uv.x - fu.x));
  float bld = step(uv.y, bh) * step(hz, uv.y);
  col = mix(col, uBg * 0.25 + uAcc * step(0.9, hash12(floor(fc / 5.0))) * 0.4 * step(uv.y, bh - 0.006), bld);`
      : ""
  }
  if (uv.y < hz) {
    float depth = sat((hz - uv.y) / max(hz, 0.05));
    // the ground plane is never black: the sky's light falls on it and the disc lies on it as a
    // reflection (a full one on water, a faint sheen on a road or a floor)
    vec3 ground = mix(uBg * 1.1 + uPri * 0.18 * lift, uBg * 0.55 + uPri * 0.06, pow(depth, 0.6));
    ground += mix(uPri, uAcc, 0.4) * exp(-depth * 3.0) * (0.1 + 0.2 * light) * away;
    float lanes = pow(depth, 0.45) * 80.0;
    float rip = fract(lanes - T() * 0.3 + vnoise(vec2(uv.x * 26.0, lanes * 0.4)) * 0.6);
    float wid = r * (0.5 + uParams.x) * (1.0 + depth * 0.6);
    float rf = (1.0 - smoothstep(wid * 0.55, wid, abs(p.x - c.x))) * step(0.5, rip) * (1.0 - depth * 0.8);
    ground += disc * rf * (${refl ? "0.2 + 0.55 * light" : "0.12 + 0.3 * light"}) * (uMode > 2.5 ? 0.25 : 1.0) * away;
    ${refl ? "" : "ground *= 0.92 + 0.08 * vnoise(vec2(uv.x * 40.0, depth * 90.0));"}
    col = ground;
  }
  col += mix(uAcc, inkOf(uAcc), 0.5) * exp(-abs(uv.y - hz) * uRes.y * 0.3) * (0.2 + 0.45 * light) * away;
  return col;
}`,
      };
    }
    case "pillars": {
      const n = 1 + Math.floor(r() * 3);
      const w = 0.05 + r() * 0.04;
      return {
        recipe: `${n} 座背光的碑`,
        code: `
const float K_N = ${f(n)};
const float K_W = ${f(w)};
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float fy = aspect() < 0.8 ? (zoneCenter().y > 0.5 ? 0.1 : 0.42) : 0.18;
  float light = uParams.z;
  float open = smoothstep(1.5, 2.0, uMode) * (1.0 - step(2.5, uMode));
  vec2 base = toP(vec2(focalUv().x, fy)) + vec2(mo().x, 0.0);
  float h = (aspect() < 0.8 ? 0.32 : 0.5) * SC() * br();
  // the sky is dark but never black: a gradient of the background, the primary low in the fog
  vec3 col = mix(uBg * 0.7, uBg * 1.1 + uPri * 0.05, uv.y);
  float fog = smoothstep(fy + 0.22, fy - 0.05, uv.y) * (0.45 + 0.3 * fbm3(vec2(uv.x * 3.0 * aspect() + T() * 0.03, uv.y * 6.0)));
  col = mix(col, mix(uBg, uPri, 0.3 + 0.12 * light), fog);
  // the ground the slabs stand on: a thin line of light at their feet (the verse has this to look at)
  col += mix(uPri, uAcc, 0.3) * exp(-abs(uv.y - fy) * uRes.y * 0.08) * (0.08 + 0.1 * light);
  // the light behind the slabs is the song's accent, never white: a short halo, and in the chorus a
  // fan of rays that reaches a third of the frame at most (the audit's white-out is the thing to avoid)
  vec2 lp = base + vec2(0.0, h * 0.75);
  float r = length(p - lp);
  vec3 lc = mix(uAcc, uPri, 0.2);
  float ang = atan(p.y - lp.y, p.x - lp.x);
  float rays = pow(vnoise(vec2(ang * 6.0 + uSeed, T() * 0.06)), 3.0) * exp(-r * 3.4) * open;
  col += lc * (exp(-r * (8.0 - 3.0 * light)) * (0.14 + 0.42 * light) + rays * (0.55 + 0.25 * kick()));
  // round 23: the chorus opens the wall behind the slabs — a field of the accent light rising from
  // their feet across most of the sky, so they stand as silhouettes against it (not a brighter dot)
  float wall = smoothstep(1.0, 0.0, length((p - base - vec2(0.0, h * 0.3)) * vec2(0.8, 1.1)) / (0.66 + 0.16 * ESC()));
  col = mix(col, mix(lc * 0.95, mix(uPri, uAcc, 0.5) * 0.78, sat((uv.y - fy) * 1.4)), wall * wall * max(OPEN(), 0.55 * SONG()) * (0.7 + 0.3 * light));
  float front = 0.0;
  float rim = 0.0;
  // round 23: the chorus raises two more slabs, one on each side (three more in the last chorus),
  // and the row is symmetric — the middle tallest, the sides stepping down evenly, never a
  // descending bar chart
  float n = K_N + 2.0 * OPEN() * (1.0 + step(0.5, ESC())) + 2.0 * SONG();
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    if (fi >= n) break;
    float from = fi - (n - 1.0) * 0.5;
    float off = from * K_W * 3.2 * (aspect() < 0.8 ? 0.7 : 1.0);
    float spread = step(2.5, uMode) * from * 0.05 * (0.5 + uSectionProgress);
    // (a mirror-symmetric variation: the same hash for the slabs at ±from)
    float hh = h * (1.0 - 0.16 * abs(from) * step(1.5, n)) * (0.88 + 0.24 * hash11(floor(abs(from) + 0.5) + K_N * 7.0));
    vec2 c = base + vec2(off + spread, hh * 0.5);
    float d = sdBox(p - c, vec2(K_W * (aspect() < 0.8 ? 0.65 : 1.0), hh * 0.5));
    front = max(front, fill(d) * sat(n - fi));
    rim = max(rim, exp(-abs(d) * (150.0 - 90.0 * uParams.x)));
  }
  col = mix(col, uBg * 0.16 + vec3(0.01), front);
  col += lc * rim * (1.0 - front * 0.7) * (0.2 + 0.8 * uParams.x) * (0.55 + 0.45 * light);
  gFront = front;
  // dust in the light, rising slowly: the sparse sections keep a little life around the slabs
  vec2 dp = fc / min(uRes.x, uRes.y) * 80.0 + vec2(0.0, -T() * (0.2 + uParams.x));
  col += lc * step(0.984, hash12(floor(dp))) * smoothstep(0.4, 0.0, length(fract(dp) - 0.5)) * exp(-r * 1.4) * (0.22 + 0.4 * uParams.x);
  return col;
}`,
      };
    }
    case "orbits": {
      const rings = 3 + Math.floor(r() * 5);
      const tilt = 0.25 + r() * 0.5;
      const lean = (r() - 0.5) * 0.8;
      return {
        recipe: `${rings} 道傾斜的軌道與一顆星`,
        code: `
const float K_RINGS = ${f(rings)};
const float K_TILT = ${f(tilt)};
const float K_LEAN = ${f(lean)};
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  vec2 c = toP(focalUv()) + mo();
  vec3 col = mix(uBg * 0.6, uBg, uv.y) + uPri * 0.05 * (1.0 - length(p - c));
  vec2 sp = fc / min(uRes.x, uRes.y) * 200.0;
  col += vec3(0.8, 0.85, 1.0) * step(0.991, hash12(floor(sp))) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5)) * 0.6;
  vec2 q = rot(K_LEAN) * (p - c);
  q.y /= K_TILT;
  float d = length(q);
  float pr = 0.06 * SC() * br() * (0.8 + 0.4 * uParams.x);
  // round 23: in the chorus the rings are bands of light (wider each later chorus), not hairlines
  float bandW = OPEN() * (0.012 + 0.005 * ESC()) + 0.007 * SONG() * (1.0 - OPEN());
  vec3 lc = mix(uAcc, inkOf(uAcc), 0.55);
  float lines = 0.0;
  float moons = 0.0;
  float collapse = step(2.5, uMode) * (0.35 + 0.4 * uSectionProgress);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    if (fi >= K_RINGS) break;
    float rr = (pr * 1.8 + fi * 0.055 * SC()) * (1.0 - collapse * (fi / K_RINGS));
    float on = step(fi, K_RINGS * (0.35 + 0.65 * min(1.0, uParams.y + 0.6 * SONG())));
    lines += stroke(d - rr, 0.0012 + 0.0008 * light + bandW * (1.0 - 0.1 * fi)) * on * (0.55 - 0.05 * fi);
    float a = T() * (0.05 + 0.03 * hash11(fi)) * (step(2.5, uMode) > 0.5 ? -1.0 : 1.0) + hash11(fi + 9.0) * TAU;
    vec2 mp = vec2(cos(a), sin(a)) * rr;
    moons += fill(length(q - mp) - 0.006) * on;
  }
  // round 13: the chorus opens the system — every ring carries a coloured halo (uPri → uAcc), the
  // core glows wider; a chorus is never darker than its verse, the giant word stays in front
  float open = smoothstep(1.5, 2.0, uMode) * (1.0 - step(2.5, uMode));
  float halo = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    if (fi >= K_RINGS) break;
    float rr = (pr * 1.8 + fi * 0.055 * SC()) * (1.0 - collapse * (fi / K_RINGS));
    float on = step(fi, K_RINGS * (0.35 + 0.65 * min(1.0, uParams.y + 0.6 * SONG())));
    halo += exp(-abs(d - rr) * 70.0) * on * (1.0 - 0.08 * fi);
  }
  // the orbits give way to the words on screen (and only then: an empty zone shows the rings)
  float clearW = 1.0 - wordsMask(uv, 0.03) * 0.9;
  lines *= clearW;
  halo *= clearW;
  moons *= 1.0 - wordsMask(uv, 0.02);
  // round 28 (N3): the chorus fills the system's disc with the subject's own colour (a soft wash inside the
  // last orbit), so the opening is an area of colour and not only more hairlines
  float field = sat(1.0 - d / (pr * 1.8 + K_RINGS * 0.055 * SC()));
  col += mix(uPri, uAcc, 0.3) * smoothstep(0.0, 0.4, field) * 0.5 * open * (0.7 + 0.3 * light) * clearW;
  col += lc * lines * (0.5 + 0.6 * light) * (1.0 + 1.2 * open);
  col += mix(uPri, uAcc, sat(d * 2.0)) * halo * (0.05 + 0.2 * open) * (0.6 + 0.4 * light);
  col = mix(col, lc, sat(moons));
  vec2 pq = p - c;
  float pd = length(pq);
  vec3 planet = mix(uBg * 0.3, mix(uPri, uAcc, 0.4), smoothstep(-0.6, 0.9, dot(normalize(pq + 1e-4), normalize(vec2(-0.6, 0.7))) * (pd / pr)));
  col += mix(uPri, uAcc, 0.5) * exp(-pd * mix(9.0, 4.0, open)) * (0.1 + 0.4 * light) * (1.0 + 0.6 * open);
  col = mix(col, planet * (0.8 + 0.5 * light), fill(pd - pr));
  // rings pass in front of the planet on their near side
  float nearSide = step(0.0, -q.y) * fill(pd - pr);
  col += lc * lines * nearSide * 0.6;
  return col;
}`,
      };
    }
    case "strata": {
      const layers = 3 + Math.floor(r() * 4);
      const rough = 0.4 + r() * 0.6;
      const disc = r() < 0.6 ? 1 : 0;
      return {
        recipe: `${layers} 層${rough > 0.75 ? "嶙峋的" : "平緩的"}山脈${disc ? "與低低的日" : ""}`,
        code: `
const float K_LAYERS = ${f(layers)};
const float K_ROUGH = ${f(rough)};
const float K_DISC = ${f(disc)};
float ridge(float x, float k) {
  float v = fbm3(vec2(x * (1.4 + k * 0.6) + k * 7.3, k * 3.1 + uSeed * 0.01));
  return v * (0.6 + 0.4 * K_ROUGH) + (1.0 - abs(fract(x * (0.8 + k * 0.3)) * 2.0 - 1.0)) * 0.25 * K_ROUGH;
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  // round 23: an instrumental's range rises and gains ridges as the song builds (SONG())
  float hz = horizonY() + 0.12 + 0.08 * SONG();
  float nL = K_LAYERS + 2.0 * SONG();
  float lift = 0.3 + 0.7 * max(max(OPEN(), BUILD()), 0.6 * SONG());
  vec3 col = mix(mix(uBg, uPri, (0.18 + 0.3 * light) * lift), uBg * 0.55, sat((uv.y - hz) / (1.0 - hz)));
  vec2 fu = focalUv();
  float dy = hz + 0.06 + 0.12 * uParams.x;
  // a tall frame: the disc stays clear of the words' band above it
  if (aspect() < 0.8 && zoneCenter().y > 0.5) dy = min(dy, uZone.y - 0.1);
  vec2 c = toP(vec2(fu.x, dy)) + mo();
  float dr = 0.07 * SC() * br() * (1.0 + 0.6 * OPEN());
  if (K_DISC > 0.5) {
    float d = length(p - c);
    col += mix(uPri, uAcc, 0.5) * exp(-d * 6.0) * (0.12 + 0.35 * light);
    col = mix(col, mix(mix(uPri, uAcc, 0.2), inkOf(mix(uPri, uAcc, 0.2)), 0.55), fill(d - dr));
  }
  float mirror = step(2.5, uMode);
  float y = uv.y;
  if (mirror > 0.5 && y < hz - 0.2) y = 2.0 * (hz - 0.2) - y;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    if (fi >= nL) break;
    float k = fi / max(1.0, nL - 1.0);
    float grow = sat(nL - fi);
    // round 23: outside the chorus the range rises on the form's side and falls away under the
    // words (the words change sides, so the mountains do too); the chorus lifts it across the frame
    float lean = WORDS() * (1.0 - OPEN()) * 0.16 * (smoothstep(0.0, 1.0, abs(uv.x - (fu.x < 0.5 ? 1.0 : 0.0))) - 0.5);
    float top = hz - k * 0.26 - lean + (ridge(uv.x * aspect() + T() * 0.004 * (1.0 + fi), fi) - 0.5) * (0.14 + 0.08 * k) * SC();
    vec3 lc = mix(mix(uBg, uPri, (0.5 - 0.35 * k) * (0.55 + 0.45 * lift)), uBg * (0.25 - 0.1 * k), k);
    float mist = exp(-max(0.0, top - y) * 18.0) * (0.35 - 0.2 * k) * (1.0 - 0.4 * light);
    col = mix(col, lc, step(y, top) * grow);
    col = mix(col, mix(uBg, mix(uPri, uAcc, 0.3), 0.3), mist * step(y, top) * grow);
    // the ridge line catches the light more as the song builds (an instrumental only)
    col += mix(uPri, uAcc, 0.5) * exp(-abs(y - top) * uRes.y * 0.03) * 0.3 * SONG() * (1.0 - 0.6 * k) * grow * step(y, top + 0.2);
  }
  if (mirror > 0.5 && uv.y < hz - 0.2) col = mix(col * 0.55, uBg * 0.3, 0.3) + uAcc * 0.03 * vnoise(vec2(uv.x * 60.0, uv.y * 200.0 + T()));
  return col;
}`,
      };
    }
    case "bars": {
      const ang = 0.35 + r() * 0.75;
      const accentEvery = 3 + Math.floor(r() * 4);
      return {
        recipe: `傾斜 ${Math.round((ang * 180) / Math.PI)} 度的印刷斜線`,
        code: `
const float K_ANG = ${f(ang)};
const float K_ACC = ${f(accentEvery)};
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float upright = step(2.5, uMode);
  float open = step(1.5, uMode) * (1.0 - upright);
  float ang = mix(K_ANG, 1.5708, upright);
  vec2 r = rot(ang) * (p + mo());
  float freq = mix(5.0, 10.0, uParams.y) / SC();
  float s = r.x * freq;
  float id = floor(s);
  float duty = mix(0.26, 0.5, uParams.x) + 0.08 * OPEN() * ESC();
  float present = step(mix(0.5, 0.3, max(OPEN(), BUILD())), hash11(id * 7.13 + uSeed));
  float shift = (hash11(id * 3.7 + floor(uBeatN * 0.5) * 1.3) - 0.5) * 0.5 * uReact * (1.0 - upright);
  float segF = mix(1.1, 2.4, uParams.w);
  float sy = r.y * segF + hash11(id) * 3.0 + shift;
  vec2 cr = vec2((id + duty * 0.5) / freq, (floor(sy) + 0.61 - hash11(id) * 3.0 - shift) / segF);
  vec2 cuv = ((rot(-ang) * cr - mo()) * min(uRes.x, uRes.y) + 0.5 * uRes) / uRes;
  // the words' zone is an attractor the pattern thins towards: a segment is kept with a
  // probability that falls from one well outside the zone to none deep inside it — a density
  // gradient along the bars, never a cut rectangle; the chorus runs the bars right through
  float gap = zoneCenter().x < 0.5 ? cuv.x - uZone.z : uZone.x - cuv.x;
  float density = aspect() < 0.8 ? 1.0 : smoothstep(-0.35, 0.25, gap);
  // round 29: the verse's other compositions — printed near the form's edge, in the upper band, in a low band
  vec2 bfu = focalUv();
  float lprof = K_LAY < 0.5 ? 1.0 : K_LAY < 1.5 ? exp(-pow((cuv.x - bfu.x) * aspect() / 0.3, 2.0)) : K_LAY < 2.5 ? smoothstep(0.45, 0.8, cuv.y) : smoothstep(0.62, 0.3, cuv.y);
  density *= mix(lprof, 1.0, layT());
  float keep = step(1.0 - mix(density, 1.0, open), hash11(id * 5.3 + floor(sy)));
  // under the line on screen the segments give way whole, one by one as it comes in, and come back the same way
  keep *= 1.0 - ${KO_GAPS};
  float bar = step(fract(s), duty) * present * step(0.2, fract(sy)) * keep;
  vec3 col = uBg * 0.92;
  float accent = step(K_ACC - 0.5, mod(id, K_ACC));
  col = mix(col, mix(uPri * (0.8 + 0.25 * uParams.z), uAcc, accent), bar);
  return col;
}`,
      };
    }
    case "brush": {
      const shape = r() < 0.55 ? 0 : 1;
      return {
        recipe: shape === 0 ? "一筆畫成的圓" : "一道橫掃的筆觸",
        code: `
const float K_SHAPE = ${f(shape)};
float brushAt(float t, float off, float w) {
  float edge = (vnoise(vec2(t * 90.0, sign(off) * 5.0)) - 0.5) * w * 0.45;
  float body = 1.0 - smoothstep(w * 0.7, w, abs(off) + edge);
  float across = off / max(w, 1e-4);
  float bristle = vnoise(vec2(t * 26.0, across * 9.0)) * 0.6 + vnoise(vec2(t * 70.0, across * 23.0)) * 0.4;
  float dryness = 0.15 + 0.7 * smoothstep(0.35, 1.0, t) + 0.2 * sat(across);
  return body * smoothstep(dryness - 0.1, dryness + 0.25, bristle + 0.2);
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float closeUp = step(1.5, uMode) * (1.0 - step(2.5, uMode));
  vec2 zc = zoneCenter();
  // the circle closes around the words only when its inner edge clears their block's corners and
  // it still fits the frame; otherwise it closes on the far side
  float zr = 0.5 * length((uZone.zw - uZone.xy) * uRes / min(uRes.x, uRes.y));
  float around = closeUp * (1.0 - K_SHAPE) * step(0.8, aspect()) * step(zr * 1.34 + 0.01, 0.47);
  vec2 c = toP(mix(focalUv(), zc, around)) + mo() * (1.0 - around);
  float R = mix(0.24 * SC(), zr * 1.34 + 0.01, around);
  // round 27 (m1): outside the chorus the whole stroke stays inside the safe area (8 % from the top
  // and bottom, 5 % from the sides) — the verse arc was cut by the frame's top; the chorus still grows past the edge
  float hx = R * (K_SHAPE < 0.5 ? 1.15 : 1.75);
  float hy = R * (K_SHAPE < 0.5 ? 1.15 : 0.55);
  float limX = max(0.5 * aspect() - 0.05 - hx, 0.0);
  float limY = max(0.42 - hy, 0.0);
  c = mix(c, clamp(c, vec2(-limX, -limY), vec2(limX, limY)), (1.0 - OPEN()) * (1.0 - around));
  // the stroke is written across the section; a chorus lands it whole (round 46: it began with an empty sheet,
  // on the beat everything before it had led to)
  float sweep = min(uParams.x, max(0.08 + 0.92 * smoothstep(0.0, 0.7, uSectionProgress), OPEN())) * 0.97;
  vec3 col = uBg * (0.9 + 0.1 * vnoise(fc * 0.02));
  float wash = fbm(uv * vec2(aspect(), 1.0) * 2.0 + vec2(T() * 0.01, 0.0));
  col = mix(col, mix(uBg, mix(uPri, uBg, 0.4), 0.3), smoothstep(0.62, 0.0, length((uv - vec2(zc.x < 0.5 ? 1.0 : 0.0, 0.0)) * vec2(aspect(), 1.0)) - wash * 0.3) * (0.2 + 0.25 * uParams.y));
  float ink = 0.0;
  float inkB = 0.0; // round 28: the chorus' second and third strokes are the accent (a clash, not one colour)
  // (a chorus's stroke is on the wall for the whole of it now, so it is a little thinner than it was: 0.8, not 0.9)
  float w = R * (0.1 + 0.05 * uParams.y) * (1.0 + 0.8 * OPEN() * (1.0 - 0.45 * ESC()));
  if (uMode > 2.5) {
    float d = length(p - c);
    for (int i = 0; i < 4; i++) ink += stroke(d - R * (0.35 + 0.25 * float(i)), 0.0015) * (1.0 - 0.2 * float(i));
    ink *= 0.8;
  } else if (K_SHAPE < 0.5) {
    vec2 q = p - c;
    float t = fract((1.9 - atan(q.y, q.x)) / TAU);
    float press = smoothstep(0.0, 0.04, t) * (0.55 + 0.45 * sin(t * PI * 0.9 + 0.4)) * (1.0 - 0.7 * smoothstep(0.55, 1.0, t));
    ink = brushAt(t, length(q) - R * (1.0 + 0.03 * sin(t * 5.0 + uSeed)), w * (0.3 + 0.9 * press)) * step(t, sweep) * smoothstep(sweep, sweep - 0.02, t);
    // round 23: the chorus draws a second ring inside the first (and the last chorus a third
    // outside it), each started a little later — the circle repeats instead of only brightening
    float t2 = fract(t + 0.37);
    inkB = max(inkB, OPEN() * brushAt(t2, length(q) - R * 0.68, w * 0.7 * (0.3 + 0.9 * press)) * step(t2, sweep * 0.9));
    inkB = max(inkB, OPEN() * step(0.5, ESC()) * brushAt(fract(t + 0.71), length(q) - R * 1.3, w * 0.25 * (0.3 + 0.9 * press)) * step(fract(t + 0.71), sweep * 0.85));
  } else {
    vec2 a = c - vec2(R * 1.6, 0.0);
    float t = sat((p.x - a.x) / (R * 3.2));
    float yy = a.y + sin(t * 3.1 + uSeed * 0.01) * R * 0.25 - t * R * 0.2;
    float press = smoothstep(0.0, 0.05, t) * (1.0 - 0.75 * smoothstep(0.5, 1.0, t));
    ink = brushAt(t, p.y - yy, w * 1.3 * (0.3 + 0.9 * press)) * step(t, sweep) * step(0.0005, t) * step(t, 0.9995);
    // round 23: the chorus sweeps a second stroke under the first (a third above it in the last)
    inkB = max(inkB, OPEN() * brushAt(t, p.y - yy + R * 0.62, w * 1.1 * (0.3 + 0.9 * press)) * step(t, sweep * 0.92) * step(0.0005, t) * step(t, 0.9995));
    inkB = max(inkB, OPEN() * step(0.5, ESC()) * brushAt(t, p.y - yy - R * 0.6, w * 0.3 * (0.3 + 0.9 * press)) * step(t, sweep * 0.85) * step(0.0005, t) * step(t, 0.9995));
  }
  // round 13: in the chorus the paper warms around the stroke (the accent soaked into it)
  col += mix(uPri, uAcc, 0.6) * closeUp * 0.07 * smoothstep(1.0, 0.0, length(p - c) / (R * 1.8)) * (0.6 + 0.4 * uParams.z);
  // the stroke lifts off the paper under the words on screen (never under an empty zone)
  ink *= 1.0 - wordsMask(uv, 0.03) * (1.0 - around);
  inkB *= 1.0 - wordsMask(uv, 0.03) * (1.0 - around);
  // the ink is the palette's (round 27: no stray accent dot beside the stroke — it read as a glitch)
  col = mix(col, mix(uPri, inkOf(uPri), 0.55) * (0.8 + 0.2 * uParams.z), ink);
  col = mix(col, mix(uAcc, inkOf(uAcc), 0.55) * (0.8 + 0.2 * uParams.z), inkB);
  return col;
}`,
      };
    }
    case "ribbons": {
      const n = 2 + Math.floor(r() * 3);
      const freq = 1.2 + r() * 1.6;
      return {
        recipe: `${n} 條交錯的絲帶`,
        code: `
const float K_N = ${f(n)};
const float K_F = ${f(freq)};
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  vec2 fu = focalUv();
  vec3 col = mix(uBg * 0.6, uBg, uv.y);
  col += uPri * 0.08 * exp(-length(p - toP(fu)) * 2.5);
  float tight = step(2.5, uMode);
  // round 13: the chorus lights the ribbons from within (never darker than the verse)
  float open = smoothstep(1.5, 2.0, uMode) * (1.0 - tight);
  // round 23: a verse keeps two thin ribbons; the chorus adds two more and spreads them over the
  // frame's height (a third more in the last chorus) — the silk fills the wall
  float n = mix(min(K_N, 2.0), K_N + 1.0, OPEN()) + 2.0 * SONG() * (1.0 - OPEN());
  float spreadY = 0.18 + OPEN() * (0.14 + 0.06 * ESC());
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    if (fi >= n) break;
    float grow = sat(n - fi);
    float ph = hash11(fi * 3.1 + uSeed) * TAU;
    // each ribbon flows through the focal side of the frame, away from the words
    float cy = mix(fu.y - spreadY, fu.y + spreadY, fi / max(1.0, n - 1.0));
    float amp = (0.08 + 0.05 * uParams.x) * mix(1.0, 0.35, tight);
    float x = uv.x * aspect();
    float yc = cy + sin(x * K_F + ph + T() * 0.15) * amp + sin(x * K_F * 2.3 - T() * 0.1) * amp * 0.3;
    float slope = cos(x * K_F + ph + T() * 0.15) * amp * K_F;
    float wd = (0.022 + 0.05 * (0.5 + 0.5 * sin(x * 1.3 + ph))) * SC() * br() * (0.6 + 0.4 * max(OPEN(), BUILD())) * (1.0 + 0.15 * OPEN() * ESC());
    float d = abs(uv.y - yc);
    float band = 1.0 - smoothstep(wd * 0.8, wd, d);
    float fold = 0.5 + 0.5 * sin(x * K_F * 2.0 + ph * 2.0 + slope * 3.0);
    vec3 rc = mix(mix(uPri, uAcc, fi / max(1.0, n)), mix(uAcc, inkOf(uAcc), 0.5), pow(fold, 3.0) * (0.3 + 0.6 * light));
    // round 23: outside the chorus the silk leaves the words' half of the frame to the words
    float fade = mix(1.0, smoothstep(0.0, mix(0.7, 0.25, OPEN()), abs(uv.x - (fu.x < 0.5 ? 1.0 : 0.0))), WORDS()) * grow;
    // the ribbons thin under the words on screen (they light them: a lit relation)
    float away = 1.0 - wordsMask(uv, 0.05) * 0.9;
    // (an instrumental's chorus has no words to leave room for: the silk is a little sheerer)
    col = mix(col, rc * (0.7 + 0.5 * fold), band * fade * away * (0.8 + 0.2 * uParams.y) * (1.0 - 0.3 * (1.0 - WORDS()) * OPEN()));
    col += rc * exp(-d / max(wd, 1e-3) * 1.5) * (0.06 * light + 0.1 * open) * fade * away;
  }
  return col;
}`,
      };
    }
    case "beams": {
      const n = 2 + Math.floor(r() * 3);
      const fan = 0.14 + r() * 0.12;
      const tw = 0.07 + r() * 0.05;
      return {
        recipe: `${n + 2} 道交叉的探照燈光束`,
        code: `
const float K_N = ${f(n)};
const float K_FAN = ${f(fan)};
const float K_TW = ${f(tw)};
// round 29: searchlights. Verse: two thin beams from the layout's corner; chorus: the rig lights up (two more beams,
// wider, longer) and a haze gathers above the pivots. Beams join with max(), never added up toward white.
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float openT = max(OPEN(), 0.5 * BUILD());
  vec2 fu = focalUv();
  vec2 fp = toP(fu);
  float down = (K_LAY > 1.5 && K_LAY < 2.5) ? -1.0 : 1.0;
  float py = down > 0.0 ? -0.46 : 0.46;
  float lean = K_LAY > 2.5 ? 0.0 : (0.5 - fu.x) * 1.1;
  float nn = 2.0 + (K_N - 2.0 + 2.0 + ESC()) * openT + 2.0 * SONG() * (1.0 - OPEN());
  float span = (K_LAY > 2.5 ? 0.36 : mix(0.07, 0.24, openT)) * max(aspect(), 1.0);
  vec3 bg = mix(uBg * 0.75, uBg * 1.1 + uPri * 0.04, uv.y);
  vec3 lc = inkOf(mix(uPri, uAcc, 0.5));
  vec3 lcHot = mix(inkOf(mix(uPri, uAcc, 0.8)), uPal4, 0.35);
  float beam = 0.0;
  float pool = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    if (fi >= nn) break;
    float grow = sat(nn - fi);
    float k = fi / max(1.0, nn - 1.0) - 0.5;
    vec2 pv = vec2(fp.x + k * 2.0 * span, py);
    float a = lean + k * K_FAN * (1.0 + openT) + sin(T() * 0.13 + hash11(fi * 3.7 + uSeed) * TAU) * (0.1 + 0.16 * uParams.w) * (0.6 + 0.4 * openT);
    vec2 d = vec2(sin(a), down * cos(a));
    vec2 q = p - pv;
    float along = dot(q, d);
    float perp = q.x * d.y - q.y * d.x;
    float hw = 0.006 + K_TW * max(along, 0.0) * SC() * (0.5 + 0.5 * openT);
    float cov = (1.0 - smoothstep(0.5 * hw, hw, abs(perp))) * smoothstep(0.0, 0.04, along) * exp(-max(along, 0.0) * (2.4 - 1.5 * openT));
    beam = max(beam, cov * grow * (0.75 + 0.25 * hash11(fi + 2.0)));
    pool = max(pool, exp(-length(q) * 14.0) * grow);
  }
  float fog = 0.75 + 0.5 * vnoise(vec2(uv.x * 3.0 + T() * 0.02, uv.y * 4.0 - T() * 0.015));
  float away = 1.0 - 0.95 * wordsMask(uv, 0.05);
  float haze = exp(-length((p - fp - vec2(0.0, down * 0.22)) * vec2(0.9, 1.2)) / (0.35 * SC())) * (0.05 + 0.6 * openT);
  vec3 col = bg;
  col = mix(col, mix(uPri, uAcc, 0.3) * 0.7, sat(haze * fog) * away);
  col = mix(col, lc * (0.6 + 0.3 * light + 0.3 * openT), sat(beam * fog * 0.9) * away);
  // the middle of a beam burns in the accent at full value (never white)
  col = mix(col, lcHot, sat((beam - 0.55) * 2.2 * (0.3 + 0.7 * openT)) * away);
  col = mix(col, lcHot, sat(pool * 0.7) * away);
  return col;
}`,
      };
    }
    case "crowd": {
      const arms = 0.35 + r() * 0.4;
      const rows = r() < 0.5 ? 2 : 3;
      return {
        recipe: `${rows} 排舉手的人群剪影`,
        code: `
const float K_ARMS = ${f(arms)};
const float K_ROWS = ${f(rows)};
// round 29: the audience seen from the stage: heads, shoulders and raised arms, dark against the stage light
// behind them. Verse: a few heads along the bottom (the layout's corner, a thin row, or scattered); chorus: the
// whole crowd stands, arms up, the light behind them fills the wall. Every figure stays inside its own cell.
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float openT = max(OPEN(), 0.5 * BUILD());
  vec2 fu = focalUv();
  vec2 fp = toP(fu);
  vec3 bg = mix(uBg * 0.7, uBg * 1.05, uv.y);
  float gr = (0.2 + 0.2 * openT) * SC();
  float g = exp(-pow(length((p - vec2(fp.x, -0.12)) * vec2(0.8, 1.35)) / gr, 2.0));
  float away = 1.0 - 0.95 * wordsMask(uv, 0.05);
  vec3 col = mix(bg, inkOf(mix(uPri, uAcc, 0.35)) * (0.62 + 0.3 * openT), sat(g * (0.55 + 0.35 * light + 0.35 * openT)) * away);
  // a hot core behind the crowd in a chorus (the same pigment at full value, never white)
  float g2 = exp(-pow(length((p - vec2(fp.x, 0.0)) * vec2(0.9, 1.4)) / (0.3 * SC()), 2.0));
  col = mix(col, mix(inkOf(uAcc), uPal4, 0.6), sat(g2 * 1.1 * openT) * away);
  float rim = 0.0;
  float edgeL = 0.5 * max(aspect(), 1.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (fi > K_ROWS - 0.5) break;
    float depth = fi / max(1.0, K_ROWS - 1.0);
    float hr = 0.021 + 0.011 * depth;
    float cw = hr * 4.4;
    float xs = p.x + edgeL + fi * 0.37 * cw;
    float cell = floor(xs / cw);
    float id = cell + fi * 41.0;
    float xc = (cell + 0.5) * cw - edgeL - fi * 0.37 * cw + (hash11(id * 1.3) - 0.5) * 0.3 * hr;
    float dx = abs(uv.x - fu.x) * aspect();
    float occV = K_LAY < 0.5 ? exp(-pow(dx / 0.34, 2.0)) : K_LAY < 1.5 ? exp(-pow(dx / 0.17, 2.0)) : K_LAY < 2.5 ? 0.8 : 0.3;
    float occ = mix(occV * (1.0 - 0.45 * depth), 1.0, openT);
    float here = step(hash11(id * 2.7 + uSeed), occ);
    float yTop = -0.5 + (0.045 + 0.03 * (1.0 - depth) + 0.17 * openT * (1.0 - 0.35 * depth)) * SC() * 0.8 + (hash11(id * 4.1) - 0.5) * 0.025;
    vec2 hc = vec2(xc, yTop - hr);
    float dHead = length(p - hc) - hr;
    float sy = yTop - hr * 2.4;
    float dBody = sdBox(p - vec2(xc, 0.5 * (sy + hr * 0.2 - 0.6)), vec2(hr * 1.85, 0.5 * (sy + hr * 0.2 + 0.6))) - hr * 0.35;
    float d = min(dHead, dBody);
    float armOn = step(1.0 - K_ARMS, hash11(id * 5.9 + 1.0)) * openT;
    float len = hr * (3.0 + 2.5 * hash11(id * 6.3)) * (0.85 + 0.15 * sin(T() * 0.9 + hash11(id) * TAU));
    float side = hash11(id * 7.7) < 0.5 ? -1.0 : 1.0;
    vec2 a0 = vec2(xc + side * hr * 1.35, sy);
    vec2 a1 = a0 + vec2(side * 0.1 * len * sin(T() * 0.7 + id), len);
    float dArm = min(sdSegment(p, a0, a1) - hr * 0.3, length(p - a1) - hr * 0.36);
    d = mix(d, min(d, dArm), armOn);
    float body = fill(d) * here;
    col = mix(col, uBg * (0.14 - 0.05 * depth), body);
    rim = max(rim, exp(-abs(d) * 220.0) * here * (1.0 - body * 0.6));
  }
  col += mix(uPri, uAcc, 0.4) * rim * 0.22 * (0.3 + 0.7 * g) * away;
  col = mix(col, uBg * 0.3, step(p.y, -0.5 + 0.012) * 0.5);
  return col;
}`,
      };
    }
    case "skyline": {
      const cols = 20 + Math.floor(r() * 12);
      const tall = 0.28 + r() * 0.22;
      return {
        recipe: `${tall > 0.42 ? "高聳的" : "低矮的"}城市天際線與點亮的窗`,
        code: `
const float K_COLS = ${f(cols)};
const float K_TALL = ${f(tall)};
// round 29: architecture. Blocks in columns with a lit window grid; a verse keeps a few dark blocks and a handful of
// windows (clustered, a lone tower at the edge, a low wide row, or scattered); the chorus raises every block and
// lights the sky behind them, so the city stands as a silhouette against the song's colour.
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float openT = max(OPEN(), 0.5 * BUILD());
  float floorY = aspect() < 0.8 ? 0.14 : 0.1;
  vec2 fu = focalUv();
  float cols = K_COLS * max(aspect(), 1.0) * 0.55;
  float x = uv.x * cols;
  float id = floor(x);
  float fx = fract(x);
  float dx = abs(uv.x - fu.x) * aspect();
  float profV = K_LAY < 0.5 ? exp(-pow(dx / 0.42, 2.0)) : K_LAY < 1.5 ? exp(-pow(dx / 0.15, 2.0)) : K_LAY < 2.5 ? 0.3 : step(0.72, hash11(id * 3.1 + 1.0));
  float profO = 0.4 + 0.6 * hash11(id * 2.3 + 5.0);
  float prof = mix(profV, profO, openT);
  float hgt = floorY + step(0.05, prof) * (0.035 + K_TALL * SC() * 0.8 * prof * pow(hash11(id * 1.37 + uSeed), 1.2)) * (1.0 + 0.4 * SONG());
  float inB = step(0.07, fx) * step(fx, 0.93) * step(uv.y, hgt) * step(floorY, uv.y);
  vec3 col = mix(uBg * 0.8, uBg * 1.1, uv.y);
  float away = 1.0 - 0.9 * wordsMask(uv, 0.05);
  float glow = smoothstep(1.0, 0.0, (uv.y - floorY) * 1.25) * (0.45 + 0.55 * openT) * (0.75 + 0.25 * light) * mix(0.25 + 0.75 * exp(-pow((uv.x - fu.x) * aspect() / 0.4, 2.0)), 1.0, openT);
  col = mix(col, inkOf(mix(uPri, uAcc, 0.45 + 0.4 * uv.y)) * (0.62 + 0.3 * openT * (1.0 - smoothstep(0.0, 0.5, uv.y - floorY))), sat(glow) * away);
  vec3 body = uBg * 0.22 + uPri * 0.03;
  float wy = (uv.y - floorY) / 0.028;
  float wr = floor(wy);
  float wc = floor(fx * 3.0);
  vec2 wf = vec2(fract(fx * 3.0), fract(wy));
  float win = step(0.22, wf.x) * step(wf.x, 0.78) * step(0.28, wf.y) * step(wf.y, 0.72);
  float on = step(hash12(vec2(id * 3.0 + wc, wr) + uSeed), 0.1 + 0.16 * light + 0.42 * openT);
  vec3 wcol = mix(uAcc, inkOf(uAcc), 0.6) * (0.6 + 0.4 * light);
  col = mix(col, body, inB);
  col = mix(col, wcol, inB * win * on * (1.0 - 0.9 * wordsMask(uv, 0.03)));
  col += mix(uPri, uAcc, 0.4) * exp(-abs(uv.y - hgt) * uRes.y * 0.35) * step(0.07, fx) * step(fx, 0.93) * step(0.05, prof) * 0.14 * (0.4 + 0.6 * openT);
  col = mix(col, uBg * 0.3, step(uv.y, floorY));
  col += mix(uPri, uAcc, 0.5) * exp(-abs(uv.y - floorY) * uRes.y * 0.2) * 0.2 * (0.6 + openT);
  return col;
}`,
      };
    }
    case "dust": {
      const swirl = 0.7 + r() * 0.9;
      const grain = 14 + Math.floor(r() * 12);
      return {
        recipe: `${swirl > 1.2 ? "打著旋" : "緩緩飄"}的一團微塵`,
        code: `
const float K_SWIRL = ${f(swirl)};
const float K_GRAIN = ${f(grain)};
// round 29: a swarm of dust. A cloud (domain-warped noise) with motes inside it: a verse keeps a small drifting
// cloud (at the layout's corner, or a thin band across the frame); the chorus swells it past the frame's edge.
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float openT = max(OPEN(), 0.9 * BUILD());
  vec2 fp = toP(focalUv()) + mo();
  vec2 q = p - fp;
  float R = (0.23 + 0.07 * uParams.x) * SC() * br();
  vec2 w = vec2(fbm3(p * 2.2 + vec2(T() * 0.03, 0.0)), fbm3(p * 2.2 + vec2(5.2, -T() * 0.025))) - 0.5;
  float blob = length(q * vec2(1.0, 1.15)) / R;
  float band = abs(q.y) / (R * 0.42) + abs(q.x) / (R * 9.0);
  float dist = (K_LAY > 2.5 ? mix(band, blob, openT) : blob) + dot(w, vec2(1.0, -1.0)) * K_SWIRL * 0.8;
  float dens = smoothstep(1.3, 0.0, dist + (fbm(p * 3.0 + w * 2.4 + vec2(0.0, T() * 0.02)) - 0.5) * 0.8);
  // (closer round the words than a broad glow: the dust is all the light there is)
  float away = 1.0 - 0.95 * wordsMask(uv, 0.035);
  vec3 col = mix(uBg * 0.7, uBg * 1.05, uv.y);
  vec3 cc = mix(uPri, uAcc, 0.3 + 0.45 * sat(dist * 0.5)) * 0.8;
  col = mix(col, cc, sat(dens * (0.44 + 0.4 * light + 0.5 * openT)) * away);
  col = mix(col, cc * 0.55, 0.16 * openT * away);
  float motes = 0.0;
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 g = p * (K_GRAIN * (1.0 + 0.8 * fi)) + vec2(T() * (0.12 + 0.1 * fi), -T() * 0.07 * (1.0 + fi)) + w * 3.0 * K_SWIRL;
    vec2 cell = floor(g);
    vec2 o = (hash22(cell + fi * 17.0) - 0.5) * 0.6;
    float m = smoothstep(0.17, 0.0, length(fract(g) - 0.5 - o)) * step(0.55, hash12(cell + 3.0 + fi));
    motes = max(motes, m * (0.25 + 0.85 * dens) * (1.0 - 0.3 * fi));
  }
  col = mix(col, inkOf(mix(uPri, uAcc, 0.5)), sat(motes * (0.5 + 0.35 * light)) * away * (0.4 + 0.6 * sat(dens * 2.0)));
  return col;
}`,
      };
    }
    case "burst": {
      const n = 12 + Math.floor(r() * 9);
      const spin = (r() < 0.5 ? -1 : 1) * (0.015 + r() * 0.03);
      return {
        recipe: `${n} 道放射的光芒`,
        code: `
const float K_N = ${f(n)};
const float K_SPIN = ${f(spin)};
// round 29: a radial burst. Rays of unequal width and length leave one point (the layout's corner, the top edge, a
// point below the frame): a few short ones in a verse, the whole fan reaching past the edge in a chorus; a haze
// binds the rays into one shape, the words' box is knocked out.
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float openT = max(OPEN(), 0.5 * BUILD());
  vec2 fu = focalUv();
  vec2 pv = K_LAY > 2.5 ? vec2(toP(fu).x, -0.62) : toP(fu) + mo();
  vec2 q = p - pv;
  float r = length(q);
  float ang = atan(q.y, q.x + 1e-4);
  // round 46 (steady.ts): the fan turns by a tenth of the space between two rays on a hit, and the hit throws the rays
  // outward; they are numbered round the whole circle, so nothing changes where the count meets itself, and the few that
  // stand in a verse stand all round it, so that one of them is always in the picture as the fan turns (where the point
  // lies below the frame, a verse's rays are that much longer: they were slivers along the edge)
  float s = ang / TAU * K_N + T() * K_SPIN * 4.0;
  float id = floor(mod(floor(s) + 0.5, K_N));
  float fr = fract(s);
  float duty = (0.22 + 0.4 * hash11(id * 2.3 + uSeed)) * (0.7 + 0.5 * openT);
  float present = step(1.0 - (0.28 + 0.7 * openT + 0.07 * ESC() * OPEN()), fract(id * 0.618 + 0.87));
  float L = (0.14 + 0.85 * hash11(id * 3.3 + 1.0)) * SC() * (0.55 + 0.85 * openT) * (1.0 + 0.2 * ESC() * OPEN()) * (1.0 + 0.14 * kick()) + (K_LAY > 2.5 ? 0.1 - 0.1 * openT : 0.0);
  float ray = smoothstep(0.0, 0.1, fr) * (1.0 - smoothstep(duty - 0.1, duty, fr)) * present * (1.0 - smoothstep(L * 0.45, L, r)) * smoothstep(0.0, 0.03, r);
  float haze = exp(-r * (7.0 - 4.3 * openT) / SC()) * (0.08 + 0.62 * openT);
  float away = 1.0 - 0.95 * wordsMask(uv, 0.05);
  vec3 col = mix(uBg * 0.7, uBg * 1.05, uv.y);
  vec3 lc = inkOf(mix(uPri, uAcc, 0.4));
  col = mix(col, mix(uPri, uAcc, 0.3) * 0.7, sat(haze) * away);
  col = mix(col, lc * (0.6 + 0.3 * light + 0.25 * openT), sat(ray * 0.85) * away);
  col = mix(col, inkOf(mix(uAcc, uPri, 0.3)) * 0.85, fill(r - 0.018 * SC()) * (K_LAY > 2.5 ? 0.0 : 1.0));
  return col;
}`,
      };
    }
    // round 40: the places (spatial-forms.ts)
    case "hall":
    case "gate":
    case "spheres":
    case "blocks":
      return spatialFormGlsl(form, r);
    default: {
      const density = 0.4 + r() * 0.6;
      return {
        recipe: `${density > 0.7 ? "密集的" : "稀疏的"}落下的光絲`,
        code: `
const float K_D = ${f(density)};
// round 27 (N1): a palette colour at a given luma — the hue kept, the brightest channel held under 0.9
// (light is mixed to a level, never added up toward white)
vec3 atL(vec3 c, float l) {
  vec3 k = c * (l / max(luma(c), 0.03));
  return k / max(1.0, max(k.r, max(k.g, k.b)) / 0.9);
}
vec3 form(vec2 fc, vec2 uv, vec2 p) {
  float light = uParams.z;
  float floorY = aspect() < 0.8 ? 0.12 : 0.16;
  vec3 col = mix(uBg * 0.55, uBg, uv.y);
  float still = step(2.5, uMode);
  // round 27 (N1): a dark song's chorus spreads but keeps near its verse's light (the type whispers)
  float op = OPEN() * (1.0 - 0.65 * K_DARK);
  // round 27 (N1): the chorus pours in one lit band on the form's side, away from the words — not
  // across the whole frame (the audit's full-width white strobe over the lyric); a verse rains thinly
  // everywhere; an instrumental (no words) pours across the frame
  float fx = focalUv().x;
  float hw = 0.33 + 0.04 * ESC() + 0.6 * (1.0 - WORDS());
  float band = aspect() < 0.8 ? 1.0 : 1.0 - smoothstep(hw * 0.55, hw, abs(uv.x - fx));
  float pour = OPEN() * band;
  float cols = mix(60.0, 170.0, K_D * (0.4 + 0.6 * uParams.y)) * max(aspect(), 1.0);
  float x = uv.x * cols;
  float id = floor(x);
  float cx = fract(x);
  float speed = (0.25 + 0.6 * hash11(id)) * (1.0 - still * 0.97) * K_SPEED;
  float len = (0.08 + 0.25 * hash11(id + 3.0)) * (1.0 + 2.4 * pour + 1.4 * SONG() * (1.0 - OPEN()));
  float y = fract(uv.y * 0.6 + T() * speed * 0.2 + hash11(id + 7.0));
  float thread = smoothstep(0.08, 0.0, abs(cx - 0.5) - 0.02 - (0.2 + 0.05 * ESC()) * pour - 0.12 * SONG() * (1.0 - OPEN())) * smoothstep(len, 0.0, y) * smoothstep(0.0, 0.02, y);
  float on = step(mix(0.3, 0.04, pour) - 0.15 * SONG() + 0.25 * OPEN() * (1.0 - band), hash11(id * 1.37 + uSeed));
  // the rain thins around the words on screen (an empty zone rains like the rest of the frame)
  float clear = 1.0 - wordsMask(uv, 0.05) * 0.95;
  // the threads are the palette's light, mixed over the dark (never added up toward white): the
  // primary at their tail, the accent at their head, a little brighter where the chorus pours
  vec3 lc = atL(mix(uPri, uAcc, 0.25 + 0.35 * light + 0.3 * smoothstep(len * 0.6, 0.0, y)), 0.36 + 0.14 * light + 0.12 * op * band);
  // round 29: the verse's other compositions: the rain falls near the form's edge, in its high corner, or in one band across
  float lrain = K_LAY < 0.5 ? 1.0 : K_LAY < 1.5 ? exp(-pow((uv.x - fx) * aspect() / 0.3, 2.0)) : K_LAY < 2.5 ? exp(-pow((uv.x - fx) * aspect() / 0.5, 2.0)) * smoothstep(0.3, 0.75, uv.y) : exp(-pow((uv.y - 0.4) / 0.16, 2.0));
  float a = thread * on * clear * step(floorY, uv.y) * mix(lrain, 1.0, layT()) * (0.5 + 0.25 * uParams.x) * (1.0 + 0.55 * pour * (1.0 - 0.7 * K_DARK));
  // the band's air takes the primary (the light the pouring threads bring), only in the band
  col = mix(col, atL(mix(uPri, uBg, 0.3), 0.29 + 0.03 * ESC()), sat(0.8 * max(OPEN(), 0.75 * SONG()) * band * smoothstep(floorY - 0.1, floorY + 0.45, uv.y)) * clear);
  // where the threads land on the form's side, a small pool of their light: the verse's subject (the
  // words, and so the pool, change sides section to section)
  float pool = exp(-pow((uv.x - fx) * aspect() / 0.2, 2.0)) * exp(-max(0.0, uv.y - floorY) * 14.0) * step(floorY, uv.y) * WORDS();
  col = mix(col, lc, sat(pool * (0.75 + 0.2 * light)) * clear);
  col = mix(col, lc * (0.72 + 0.28 * light), sat(a));
  col += mix(uPri, uAcc, 0.5) * exp(-max(0.0, uv.y - floorY) * 2.4) * (0.03 + 0.12 * op * band) * step(floorY, uv.y) * clear;
  // ripples where the threads land
  vec2 rp = vec2((uv.x - 0.5) * aspect(), (uv.y - floorY) * 4.0);
  vec2 cell = floor(rp * vec2(6.0, 1.0));
  vec2 cc = (cell + 0.5 + (hash22(cell) - 0.5) * 0.6) / vec2(6.0, 1.0);
  float ph = fract(T() * 0.3 + hash12(cell));
  float ring = stroke(length((rp - cc) * vec2(1.0, 2.5)) - ph * 0.14, 0.003) * (1.0 - ph) * step(uv.y, floorY + 0.03);
  col = mix(col, lc, ring * 0.4 * (1.0 - still));
  col = mix(col, uBg * 0.35, step(uv.y, floorY) * 0.6);
  col = mix(col, lc, exp(-abs(uv.y - floorY) * uRes.y * 0.25) * 0.3 * (0.4 + light) * (0.5 + 0.5 * band));
  return col;
}`,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// sections: modes, parameters, zones and relations
// ---------------------------------------------------------------------------

const RELATION_FOR_FORM: Record<FormId, TypeRelation> = {
  horizon: "lit",
  pillars: "behind",
  orbits: "lit",
  strata: "plain",
  bars: "knockout",
  brush: "knockout",
  ribbons: "lit",
  threads: "plain",
  beams: "lit",
  crowd: "lit",
  skyline: "plain",
  dust: "plain",
  burst: "knockout",
  hall: "lit",
  gate: "lit",
  spheres: "lit",
  blocks: "plain",
};

function zoneFor(side: "left" | "right" | "wide", kind: SectionKind, r: () => number): Zone {
  const w = side === "wide" ? 0.62 : 0.38 + r() * 0.08;
  const x = side === "left" ? 0.07 + r() * 0.03 : side === "right" ? 0.93 - w - r() * 0.03 : (1 - w) / 2;
  const quiet = kind === "intro" || kind === "outro" || kind === "breakdown";
  const y = quiet ? 0.3 + r() * 0.1 : 0.12 + r() * 0.08;
  const h = quiet ? 0.36 : 0.5 + r() * 0.08;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, w: Math.round(w * 1000) / 1000, h: Math.round(h * 1000) / 1000 };
}

/** Round 18 (m6): an instrumental's nominal zone, a caption band the program does not avoid. */
export const INSTRUMENTAL_ZONE: Zone = { x: 0.19, y: 0.66, w: 0.62, h: 0.26 };

function instrumentalNote(kind: SectionKind, form: FormId): string {
  const name = FORM_LABELS[form];
  if (kind === "chorus" || kind === "solo") return `沒有字：${name}完全展開，越出畫面，層次隨歌曲一直加上去`;
  if (kind === "bridge" || kind === "breakdown") return `${name}換一個規則，在畫面中間停下來`;
  if (kind === "outro") return `${name}已經疊到最滿，慢慢收回光`;
  return `沒有字：${name}用整個畫面，一層一層慢慢加上去`;
}

/** Round 18: how much denser and livelier the last of several choruses is than the first (uParams.y and .w). */
export const CHORUS_CLIMB = 0.25;

/**
 * Round 23: the verse that leads straight into a chorus (no pre-chorus between them) is a build —
 * mode 1: it starts as the verse and grows towards the chorus over its length (BUILD()).
 */
export function isBuildSection(sections: readonly ComposerSection[], i: number): boolean {
  const s = sections[i];
  const next = sections[i + 1];
  return !!next && next.kind === "chorus" && (s.kind === "verse" || s.kind === "interlude");
}

function sectionStates(input: ComposerInput, choice: ComposerChoice, r: () => number): SceneProgramSection[] {
  const first: "left" | "right" = r() < 0.5 ? "left" : "right";
  const flip = (x: "left" | "right"): "left" | "right" => (x === "left" ? "right" : "left");
  const out: SceneProgramSection[] = [];
  // round 18: the choruses climb — 一次比一次更亮: each one after the first fills in denser and moves
  // more (up to CHORUS_CLIMB), so the second chorus is never the first one's picture again; round 23:
  // and it grows (ESC() in the program: the form's scale, its rings, slabs, strokes)
  const choruses = input.sections.filter((s) => s.kind === "chorus").length;
  let chorusN = 0;
  // round 23 (N2): the words — and so the form, which stands opposite them — change sides at every
  // section (an intro shares the first verse's side, an outro the last section's), so the wall is
  // never the same slide for the whole song
  let side: "left" | "right" = first;
  input.sections.forEach((s, i) => {
    const build = isBuildSection(input.sections, i);
    const d = KIND_DEFAULTS[s.kind] ?? KIND_DEFAULTS.verse;
    const mode = build ? 1 : d.mode;
    const e = Math.min(1, Math.max(0, s.energy ?? 0.5));
    const nth = s.kind === "chorus" ? chorusN++ : 0;
    const climb = s.kind === "chorus" && choruses > 1 ? 1 + CHORUS_CLIMB * (nth / (choruses - 1)) : 1;
    if (i > 0 && s.kind !== "outro" && input.sections[i - 1].kind !== "intro") side = flip(side);
    const gain = (s.kind === "chorus" ? input.tune?.chorus : input.tune?.verse) ?? 1;
    const params = d.params.map((v, k) => Math.round(Math.min(1, Math.max(0, v * (k === 0 || k === 2 ? (0.75 + 0.5 * e) * gain : climb))) * 1000) / 1000);
    // round 29: a dark song's type is a whisper (small, quiet): never let it pass behind a slab (the emo chorus' first
    // column 「鮮血染紅」 was half hidden by a pillar) — the words stay in the open
    const relation: TypeRelation = (s.kind === "chorus" || s.kind === "solo") && !input.dark ? RELATION_FOR_FORM[choice.form] : "plain";
    const grows = nth > 0 ? `，比上一次更大${nth === choruses - 1 ? "、層次最多" : ""}` : "";
    const note =
      s.kind === "chorus"
        ? `${FORM_LABELS[choice.form]}放大到越出畫面${grows}，字${relation === "lit" ? "被光照亮" : relation === "knockout" ? "從形狀裡挖空" : relation === "behind" ? "從形狀後面走過" : "留在空白裡"}`
        : build
          ? "主歌後半慢慢長大，準備在副歌打開"
          : s.kind === "bridge"
            ? `橋段換一個規則：${FORM_LABELS[choice.form]}變形`
            : s.kind === "verse"
              ? "畫面退後，形狀退後、小小地站著"
              : s.kind === "pre-chorus"
                ? "光慢慢打開，形狀開始長大"
                : "只留一點點光";
    // an instrumental reserves no text zone: a caption band low in the frame (where an operator's
    // title would go) that the program ignores
    const zone = input.lyrics === false ? { ...INSTRUMENTAL_ZONE } : zoneFor(side, s.kind, r);
    out.push({ sectionId: s.id, mode, params, zone, relation: input.lyrics === false ? "plain" : relation, note: input.lyrics === false ? instrumentalNote(s.kind, choice.form) : note });
  });
  return out;
}

/** The offline composer's program for a song (deterministic). */
export function composeSceneProgram(input: ComposerInput): SceneProgram {
  const base = chooseComposition(input);
  const choice = input.tune?.scale ? { ...base, scale: base.scale * input.tune.scale } : base;
  const r = rng((input.seed * 2654435761 + (input.salt ?? 0) * 97 + (input.reroll ?? 0) * 7919) >>> 0);
  const form = formGlsl(choice.form, r);
  const textureAmount = 0.3 + r() * 0.5;
  const instrumental = input.lyrics === false;
  const source = `// ${input.title ?? ""} — 離線作曲器：${FORM_LABELS[choice.form]} × ${TEXTURE_LABELS[choice.texture]} × ${MOTION_LABELS[choice.motion]}${instrumental ? "（器樂曲）" : ""}
${instrumental ? INSTRUMENTAL_COMMON(choice) : COMMON(choice, !!input.dark)}
const float K_WASH = ${f(Math.max(0, (input.tune?.chorus ?? 1) - 1) * 0.5)};
const float K_CAP = ${f(input.tune?.cap ?? 1)};
const float K_QUIET = ${f(Math.min(1, input.tune?.verse ?? 1))};
const float K_LOUD = ${f(Math.min(1, input.tune?.chorus ?? 1))};
${stageGrammar(choice.form, input.sections, input.tune?.chorus ?? 1)}
${motionGlsl(choice.motion)}
${instrumental ? fullFrame(form.code) : form.code}
${textureGlsl(choice.texture, textureAmount)}
${instrumental ? QUIET_LAYER : ""}
vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  vec2 p = centered(fc);
  vec3 col = form(fc, uv, p);
  // round 27 (N6): nothing fights the words. Whatever the form does — a sun, rings, a moon, slabs, a
  // stroke grown past the frame's edge in the last chorus — under the line on screen it settles into
  // the background, feathered (most of all where the chorus opens it: OPEN(), the build's end, ESC())
  // the light is capped (the dim air keeps its tone, a disc or a ring sinks to it) and drawn toward the
  // background, so no dark plate is cut out around the words
  // (a chorus' rings run well past 1.0 before the display clips them: bound the light first, or 4 % of
  // it would still cut through the words)
  // round 28 (N3): the self-check's lever — when a form's chorus is not open enough (chorus-open) the chorus
  // gathers a soft field of the subject's colour around the focal point (K_WASH 0 = as composed)
  col += mix(uPri, uAcc, 0.35) * K_WASH * OPEN() * exp(-pow(length(p - ${instrumental ? "vec2(0.0)" : "toP(focalUv())"}) / (0.42 * SC()), 2.0));
  // round 28: one exposure for every palette — a dim palette (a slate) is lifted and a pastel held back, so the
  // lit area of a state follows the composition, not how bright the song's colours happen to be
  col = mix(uBg, col, clamp(0.5 / max(0.12, luma(mix(uPri, uAcc, 0.5))), 0.8, 1.8));
  // the verses' lever (verse-quiet): everything outside a chorus or a build sinks toward the ground
  col = mix(uBg, col, mix(1.0, K_QUIET, (1.0 - OPEN()) * (1.0 - 0.6 * BUILD())));
  // …and the chorus' (chorus-open too wide): the same, from the other side
  col = mix(uBg, col, mix(1.0, K_LOUD, OPEN()));
  col = min(col, vec3(K_CAP));
  float ko = koMask(uv) * WORDS() * (0.72 + 0.24 * max(OPEN(), BUILD()) + 0.04 * ESC());
  vec3 settled = mix(col * min(1.0, 0.16 / max(luma(col), 1e-3)), uBg, 0.2);
  col = mix(col, settled, ko);
  // a lit relation: the image's light gathers behind the words
  if (uRelation > 2.5) col += mix(uPri, uAcc, 0.6) * typeGlow(uv, 0.016) * 0.12;
${instrumental ? "  col = quiet(fc, uv, col);\n" : ""}  vec2 vq = (uv - 0.5) * vec2(aspect(), 1.0);
  col *= mix(0.7, 1.0, smoothstep(1.15, 0.3, length(vq)));
  return surface(col, fc, uv);
}
`;
  const title = instrumental ? INSTRUMENTAL_TITLES[choice.form] : FORM_LABELS[choice.form];
  return {
    version: 1,
    engine: "offline",
    title,
    concept: `${form.recipe}，印在${TEXTURE_LABELS[choice.texture]}上，以${MOTION_LABELS[choice.motion]}的方式移動；${instrumental ? "沒有歌詞，不留文字區：形狀用整個畫面，隨著歌曲一層一層加上去（數量、高度、光）；安靜的段落有緩緩上升的微塵，每八秒一道光慢慢掃過，隨能量變亮；" : "形狀永遠站在字的另一側，"}主歌退後、副歌打開，橋段換一個規則。${input.world ? input.world : ""}`.slice(0, 400),
    source,
    sections: sectionStates(input, choice, r),
    keyMoment: null,
    enabled: true,
    recipe: `${choice.form}/${choice.texture}/${choice.motion}`,
  };
}
