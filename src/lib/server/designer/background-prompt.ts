// AI 背景圖: the image prompt for one still (English: image models follow it best).
//
// Round 36: with `plate` the still is the song's main picture instead of the dim texture described
// below; see plateComposition and the plate's Tone line. The rest of the prompt is shared.
//
// What the compositor does with the still decides what to ask for: it keeps only the still's
// luminance, re-tints it with the section's colorway, caps it far below the lyrics and knocks it out
// under the words (src/lib/stage/scenes/media.ts). So the prompt asks for clear tonal structure — a
// near-black ground and a few soft light shapes — not for colour accuracy, and for an empty, dark
// lyric zone.
//
//   motif     the wall's own form (the scene program's composer form) as the motif family, so the
//             plate belongs to the same world; else the song's strongest imagery category; else a
//             subject from the genre's palette family
//   arc       still 1 / 2 / 3 = a calm establishing plate, a building plate, the peak plate, shaped by
//             the energy of the part of the song it is shown in (the stage shows still k in the k-th
//             third)
//   colour    named in words from the section colorways of that part (role-correct: [ground, primary,
//             accent]), never the lyric ink, never hex or OKLCH numbers
//   shape     the output canvas: 16:9, 9:16 or square, with the composition written for it
//
// Privacy: only controlled imagery categories, genre names, style words and colour words leave the
// server — never a lyric word, the title or the artist.

import type { AiBackgroundShape, AiReferenceKind } from "@/lib/ai-background";
import { MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import { hexToOklch } from "@/lib/stage/oklch";
import { FORM_IDS, type FormId } from "@/lib/stage/program/composer";
import { SETS, type SetId } from "@/lib/stage/sculpture/sets";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import { activeProgram } from "@/lib/stage/program/model";
import type { Project, SectionDesign } from "@/lib/types";
import { analyzeFindings } from "./findings";
import { familyFor, type TargetFamilyId } from "./palette-targets";

// Translate the controlled imagery categories, never the matched words or song title.
const IMAGERY: Record<string, string> = {
  night: "distant city lights at night", stars: "faint stars", universe: "orbital dust", moon: "a dim moon halo",
  light: "a small pool of tinted light", fire: "dying embers", sea: "a dark coastal horizon", rain: "rain on glass",
  tears: "droplets on glass", wind: "windblown haze", sky: "low clouds", snow: "sparse drifting snow",
  flower: "silhouetted petals", spring: "first leaves", summer: "distant heat haze", autumn: "fallen leaves",
  dawn: "a faint dawn horizon", dusk: "the last glow of dusk", city: "a distant skyline", neon: "muted neon reflections",
  road: "a road vanishing into darkness", train: "an empty rail platform", window: "light through frosted glass",
  door: "a shadowed doorway", wall: "layers of weathered plaster", mirror: "a dim reflection",
  dream: "soft double exposure", heart: "two overlapping shadows", wither: "weathered petals",
  metal: "oxidized metal", chains: "interlocking shapes", glass: "fractured glass reflections", dark: "deep soft shadows",
  forest: "a wooded silhouette", river: "a slow river", harbor: "a distant harbor", desert: "wind-shaped dunes",
  storm: "distant storm clouds", wings: "a feather silhouette", freedom: "open horizons", memory: "faded film texture",
  writing: "ink diffusing in water", voice: "soft overlapping waves", dance: "reflected colored light", smoke: "mist",
  ash: "drifting ash", signal: "a distant signal light", screen: "dim CRT glow", eyes: "soft pools of reflected light",
  candle: "warm, indirect candlelight", embrace: "two converging forms", breath: "a trace of vapor",
  heaven: "open layers of cloud", war: "distant dust and empty terrain", youth: "the faded grain of a film photograph",
  lonely: "an isolated silhouette", home: "a single lit window", world: "a layered horizon",
};

/** The wall's composer form as a motif family (the plate is a softer view of the same world). */
const FORM_MOTIF: Record<FormId, string> = {
  horizon: "a low, wide horizon with one soft disc of light resting on it",
  pillars: "a few tall standing stones, dark and backlit by a faint glow",
  orbits: "faint tilted orbital arcs around one small point of light",
  strata: "layered mountain ridges fading into haze, each ridge a shade lighter",
  bars: "broad diagonal bands of soft light, like a printed poster seen in the dark",
  brush: "one broad ink brushstroke dissolving into mist",
  ribbons: "a few soft ribbons of light drifting through the dark",
  threads: "thin threads of light falling slowly through the dark",
  beams: "a few searchlight beams crossing through haze",
  crowd: "hazy stage light rising from below the frame into smoke, no figures",
  skyline: "a low, distant city skyline with a few lit windows",
  dust: "a drifting cloud of fine glowing dust",
  burst: "soft rays of light radiating from one point",
  hall: "a long dark corridor lined with vertical light tubes receding to a far glow over a wet floor",
  gate: "one large glowing frame of light standing in haze, mirrored in a dark wet floor",
  spheres: "a few polished spheres hanging in a dark studio, lit from one side",
  blocks: "a field of dark rectangular blocks seen from above at an angle, lit by one low lamp with long shadows",
};

/** A subject from the genre's palette family, when neither a form nor an imagery category gives one. */
const FAMILY_SUBJECT: Record<TargetFamilyId, string> = {
  punk: "torn poster shapes caught in one harsh light",
  citypop: "reflections of night light on a wet road",
  folk: "a quiet field under a low, warm glow",
  emo: "a single cold light deep in shadow",
  pastel: "soft floating clouds of light",
  steel: "cold haze drifting over distant structures",
  neon: "neon haze and its blurred reflections",
  indie: "a grainy window of light in a dark room",
  forge: "smoke lit from below by embers",
  velvet: "smoky light falling through velvet darkness",
};

/** Style words per palette family (controlled vocabulary). */
const FAMILY_STYLE: Record<TargetFamilyId, string> = {
  punk: "raw photocopied-poster grain, hard edges",
  citypop: "1980s night-drive photograph, airbrushed gradients, fine grain",
  folk: "warm analogue film photograph, soft natural haze",
  emo: "cold, underexposed film still",
  pastel: "dreamy soft focus, gentle bloom",
  steel: "cold industrial haze, muted metal tones",
  neon: "glossy neon-lit haze",
  indie: "grainy 35mm film still",
  forge: "heavy smoke and ember glow, dark metal",
  velvet: "velvet darkness, warm smoky glow",
};

// ---------------------------------------------------------------------------
// colour words (English, from the OKLCH values; the same thresholds as palette-targets colourWord)
// ---------------------------------------------------------------------------

const HUE_WORDS: Array<[number, string]> = [
  [15, "rose"],
  [40, "red"],
  [65, "orange"],
  [80, "amber"],
  [105, "yellow"],
  [135, "yellow-green"],
  [170, "green"],
  [200, "teal"],
  [230, "cyan"],
  [255, "sky blue"],
  [280, "blue"],
  [310, "violet"],
  [345, "magenta"],
  [361, "rose"],
];

const HEX = /^#[0-9a-f]{6}$/i;

/** "deep violet", "vivid magenta", "pale amber", "greyish blue", "near-black"… */
export function colourWordEn(hex: string): string {
  const { L, C, H } = hexToOklch(hex);
  const base = (HUE_WORDS.find(([limit]) => H < limit) ?? HUE_WORDS[0])[1];
  if (C < 0.012) return L < 0.3 ? "near-black" : L > 0.9 ? "near-white" : "grey";
  if (C < 0.05) return `greyish ${base}`;
  if (L < 0.4) return `deep ${base}`;
  if (C >= 0.17) return `vivid ${base}`;
  if (L >= 0.78 && C < 0.11) return `pale ${base}`;
  if (L >= 0.78) return `bright ${base}`;
  return base;
}

// ---------------------------------------------------------------------------
// the part of the song a still is shown in
// ---------------------------------------------------------------------------

interface Window {
  sections: Array<{ section: SectionDesign; weight: number }>;
  energy: number;
}

function songDuration(project: Project): number {
  const fromPlan = project.plan?.sections.at(-1)?.end ?? 0;
  return project.analysis?.duration || project.meta?.duration || fromPlan || 0;
}

/** The sections overlapping the role's third of the song, weighted by overlap. */
function windowOf(project: Project, role: number, fallbackEnergy: number): Window {
  const duration = songDuration(project);
  const sections = project.plan?.sections ?? [];
  if (!(duration > 0) || !sections.length) return { sections: [], energy: fallbackEnergy };
  const from = (role / MAX_AI_BACKGROUNDS) * duration;
  const to = ((role + 1) / MAX_AI_BACKGROUNDS) * duration;
  const out: Window["sections"] = [];
  for (const section of sections) {
    const weight = Math.min(to, section.end) - Math.max(from, section.start);
    if (weight > 0) out.push({ section, weight });
  }
  const total = out.reduce((s, x) => s + x.weight, 0);
  const energy = total > 0 ? out.reduce((s, x) => s + (Number.isFinite(x.section.energy) ? x.section.energy : fallbackEnergy) * x.weight, 0) / total : fallbackEnergy;
  return { sections: out, energy };
}

const lightness = (hex: string) => hexToOklch(hex).L;

/** Ground, subject and accent colours, by role: the window's dominant colorway, else the palette's roles. */
function coloursFor(project: Project, window: Window): { ground: string; primary: string; accent: string } {
  const palette = (project.plan?.keyVisual.palette ?? []).filter((p) => HEX.test(p.hex));
  const lyricInks = new Set<string>([
    ...palette.filter((p) => /歌詞|lyric/i.test(p.role)).map((p) => p.hex.toLowerCase()),
    ...window.sections.map((x) => x.section.lyricColor?.toLowerCase()).filter((h): h is string => !!h),
  ]);
  const usable = (hex: string | undefined): hex is string => !!hex && HEX.test(hex) && !lyricInks.has(hex.toLowerCase()) && lightness(hex) <= 0.85;
  const byRole = (pattern: RegExp) => palette.find((p) => pattern.test(p.role) && usable(p.hex))?.hex;
  const dominant = [...window.sections].sort((a, b) => b.weight - a.weight)[0]?.section.colorway;
  const groundPick = [dominant?.[0], palette.find((p) => /背景|background/i.test(p.role))?.hex, palette[0]?.hex].find((h) => h && HEX.test(h) && lightness(h) < 0.4);
  const primary = [dominant?.[1], byRole(/主色|primary/i), byRole(/點綴|accent/i), byRole(/高光|highlight/i)].find(usable) ?? "#566180";
  const accent = [dominant?.[2], byRole(/點綴|accent/i), byRole(/高光|highlight/i)].find((h) => usable(h) && h.toLowerCase() !== primary.toLowerCase()) ?? primary;
  return { ground: groundPick ?? "#141520", primary, accent };
}

const SHAPE_LEAD: Record<AiBackgroundShape, string> = {
  landscape: "A 16:9 landscape background plate",
  portrait: "A 9:16 portrait background plate",
  square: "A square 1:1 background plate",
};

const ROLE_MOMENT = [
  "the opening of the song: a calm establishing plate, sparse and mostly empty, the motif small and far away",
  "the build: the same world a little closer, the motif larger and a little brighter, gathering",
  "the peak: the motif at its widest and most open, its light at its strongest, still never white",
];

function energyWords(energy: number): string {
  if (energy < 0.35) return "the music here is quiet and restrained";
  if (energy > 0.65) return "the music here is loud and driving";
  return "the music here is steady";
}

/** Where the motif sits and what stays empty for the words. */
function composition(shape: AiBackgroundShape, role: number, window: Window, plate = false): string {
  if (plate) return plateComposition(shape, role, window);
  return textureComposition(shape, role, window);
}

/**
 * Round 36, the still as the main picture: the whole frame is a picture, and the words' part of it
 * is calm and darker instead of empty (the stage takes the plate out of the words' box itself).
 */
function plateComposition(shape: AiBackgroundShape, role: number, window: Window): string {
  const placements = window.sections.map((x) => x.section.lyricPlacement);
  const wordsLeft = placements.some((p) => p === "left" || p === "vertical-left");
  const wordsRight = placements.some((p) => p === "right" || p === "vertical-right");
  const wordsTop = placements.includes("upper-third");
  const side = wordsLeft && !wordsRight ? "right" : wordsRight && !wordsLeft ? "left" : role === 1 ? "right" : "left";
  const calm = "calm, darker and low in detail, with no bright spot or hard edge in it, because the lyrics sit there";
  if (shape === "portrait") return `The focal point sits in the upper part of the frame, toward the ${side}. The lower half is ${calm}.`;
  if (wordsTop) return `The focal point sits toward the ${side} edge, in the middle band. The top band and the lower third are ${calm}.`;
  return `The focal point sits in the upper band, toward the ${side}${role === 2 && !wordsLeft && !wordsRight ? ", and the picture opens out to both edges" : ""}. The centre and the lower third are ${calm}.`;
}

function textureComposition(shape: AiBackgroundShape, role: number, window: Window): string {
  const placements = window.sections.map((x) => x.section.lyricPlacement);
  const wordsLeft = placements.some((p) => p === "left" || p === "vertical-left");
  const wordsRight = placements.some((p) => p === "right" || p === "vertical-right");
  const wordsTop = placements.includes("upper-third");
  const side = wordsLeft && !wordsRight ? "right" : wordsRight && !wordsLeft ? "left" : role === 1 ? "right" : "left";
  if (shape === "portrait") {
    const where = role === 2 ? "spread across the upper half" : `in the upper part of the frame, toward the ${side}`;
    return `Keep the motif ${where}. The whole lower half stays dark, flat and empty for the lyrics.`;
  }
  const empty = shape === "square" ? "The centre and the lower third stay dark, flat and empty for the lyrics." : "The centre and the whole lower third stay dark, flat and empty for the lyrics.";
  if (wordsTop) return `Keep the motif at the far ${side} edge, between the top band and the lower third. ${empty} The top band also stays clear.`;
  const where = role === 2 && !wordsLeft && !wordsRight ? "along the upper band and out to both outer edges" : `in the upper band, toward the ${side} ${shape === "square" ? "corner" : "edge"}`;
  return `Keep the motif ${where}. ${empty}`;
}

/** The wall's composer form, when the scene program was built by the offline composer and is on. */
function wallForm(project: Project): FormId | null {
  const program = activeProgram(project.plan);
  const id = program?.recipe?.split("/")[0];
  return id && (FORM_IDS as readonly string[]).includes(id) ? (id as FormId) : null;
}

/** 立體主角: an empty place in the mood of the model's backdrop. */
const SET_PLACE: Record<SetId, string> = {
  studio: "an empty dark room, one soft pool of light on a bare plaster wall, nothing standing in it",
  night: "a wide open night sky with a few faint stars above a dark, empty horizon",
  mist: "layers of low drifting mist over empty dark ground",
  sea: "a calm, empty sea at dusk with a low horizon and a thin band of last light",
  rays: "shafts of light falling through dusty air into a large empty hall",
  rain: "an empty wet street at night, distant lights blurred by rain",
  bloom: "large soft out-of-focus circles of light in darkness",
  spots: "the bare dark walls of an empty dance hall, scattered with small soft spots of light",
};

function modelPlace(project: Project): string | null {
  const program = activeProgram(project.plan);
  if (!storedSculpture(program?.sculpture)) return null;
  const set = /^model\/[a-z-]+\/([a-z]+)/.exec(program?.recipe ?? "")?.[1];
  return SET_PLACE[(SETS as readonly string[]).includes(set ?? "") ? (set as SetId) : "mist"];
}

/**
 * The prompt for still `index` (0, 1, 2: establishing, building, peak) of a song, for a canvas of
 * `shape`. Deterministic.
 */
export function backgroundPrompt(project: Project, index: number, shape: AiBackgroundShape = "landscape", opts: { references?: readonly AiReferenceKind[]; plate?: boolean } = {}): string {
  const findings = analyzeFindings({
    meta: project.meta,
    analysis: project.analysis,
    lyrics: project.lyrics,
    publicInfo: project.research?.publicInfo,
  });
  const role = Math.max(0, Math.min(MAX_AI_BACKGROUNDS - 1, Math.floor(Number.isFinite(index) ? index : 0)));
  const family = familyFor({ genreId: findings.genre?.id, quadrant: findings.audio.quadrant, emotion: findings.lyrics.emotion?.label });
  const window = windowOf(project, role, findings.audio.energy);
  const colours = coloursFor(project, window);

  const form = wallForm(project);
  const imagery = findings.imagery.filter((m) => m.weight >= 2).map((m) => IMAGERY[m.family.id]).filter(Boolean);
  // round 41: a 3D model stands on the wall — the plate is the place it stands in, with nothing else in it
  const place = modelPlace(project);
  const subject = place ?? (form ? FORM_MOTIF[form] : imagery[0] ?? FAMILY_SUBJECT[family.id]);
  const atmosphere = place ? undefined : form ? imagery[0] : imagery[1];
  const genre = findings.genre ? `, informed by ${findings.genre.id.replaceAll("-", " ")} music` : "";

  return [
    `${SHAPE_LEAD[shape]} for a live concert projection; animated lyrics will be set over it later.`,
    `Motif: ${subject}${atmosphere ? `, with a hint of ${atmosphere}` : ""}.`,
    `Style: ${FAMILY_STYLE[family.id]}${genre}.`,
    `Moment: ${ROLE_MOMENT[role]}; ${energyWords(window.energy)}.`,
    composition(shape, role, window, opts.plate),
    opts.plate
      ? `Tone: a complete picture with depth, atmosphere and a full range of tones, exposed low-key like night or dusk: deep ${colourWordEn(colours.ground)} shadows, the mid-tones in ${colourWordEn(colours.primary)}, and ${colourWordEn(colours.accent)} only in the few brightest details; soft light, gentle contrast, nothing brighter than a soft highlight; a limited palette of those three colours.`
      : `Tone: a near-black ground with a ${colourWordEn(colours.ground)} cast; the motif is a few soft shapes of ${colourWordEn(colours.primary)} light in clear mid-to-light tones that separate cleanly from the deep shadow, with a touch of ${colourWordEn(colours.accent)}; the lit area stays under a quarter of the frame.`,
    ...(opts.references?.length ? [referenceBrief(opts.references)] : []),
    "No text, letters, numbers, signage, logos, watermarks, borders or colour swatches; no people or faces; no pure white, glare or lens flare.",
  ].join(" ");
}

const REFERENCE_WORD: Record<AiReferenceKind, string> = { cover: "an album cover", keyvisual: "a key visual", moodboard: "a mood-board picture" };

/**
 * Round 32: what the attached pictures are for. They lend the plate the band's visual language and
 * nothing else: not their layout, not their lettering or people, not their brightness or colours
 * (the compositor keeps only the still's tones, and the words must stay readable over it).
 */
export function referenceBrief(kinds: readonly AiReferenceKind[]): string {
  const list = kinds.map((k, i) => `image ${i + 1} is ${REFERENCE_WORD[k]}`).join(", ");
  const many = kinds.length > 1;
  return [
    `References: the attached ${many ? "images are" : "image is"} this band's own artwork, given only as ${many ? "style references" : "a style reference"} (${list}).`,
    `Take ${many ? "their" : "its"} visual language, meaning the kind of shapes, the texture and grain, the quality of light and the overall mood, so this plate belongs to the same world.`,
    `Do not copy or redraw ${many ? "their" : "its"} composition or subject, do not reproduce any lettering, logo, person or face from ${many ? "them" : "it"}, and do not take ${many ? "their" : "its"} brightness or colours: the tone and composition rules here decide those.`,
  ].join(" ");
}
