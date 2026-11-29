import type { Project } from "@/lib/types";
import { hexToOklch } from "@/lib/stage/oklch";
import { analyzeFindings } from "./findings";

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

function describeColor(hex: string): string {
  const { L, C, H } = hexToOklch(hex);
  return `${hex} (OKLCH ${L.toFixed(2)} ${C.toFixed(2)} ${Math.round(H)})`;
}

export function backgroundPrompt(project: Project, index: number): string {
  const findings = analyzeFindings({
    meta: project.meta,
    analysis: project.analysis,
    lyrics: project.lyrics,
    publicInfo: project.research?.publicInfo,
  });
  const images = findings.imagery.map(({ family }) => IMAGERY[family.id]).filter(Boolean).slice(0, 3);
  const palette = project.plan?.keyVisual.palette.map(({ hex }) => /^#[0-9a-f]{6}$/i.test(hex) ? hex : undefined) ?? [];
  const [ground = "#141520", primary = "#566180", accent = primary] = palette;
  const composition = [
    "a wide establishing composition, with the focal subject on the left third",
    "a closer composition with one silhouette on the right third",
    "a distant atmospheric composition with one subject at the upper left",
  ];
  const feel = {
    release: "restrained, gathering energy",
    "cold-drive": "cool, forward-moving",
    "warm-groove": "warm, gently rhythmic",
    "dark-slow": "slow, somber",
    "gentle-float": "airy, delicate",
  }[findings.audio.quadrant];
  return [
    "Create one 16:9 landscape still for the background of a live music projection.",
    `Visual atmosphere: ${feel}${findings.genre ? `, informed by ${findings.genre.id.replaceAll("-", " ")} music` : ""}. Motifs: ${images.join(", ") || "one abstract silhouette in a soft atmospheric haze"}.`,
    `Use only the song's pigments: dark ground ${describeColor(ground)}, dominant subject color ${describeColor(primary)}, and restrained accent ${describeColor(accent)}.`,
    `Use ${composition[index % composition.length]}. Keep the center and entire lower third dark, clean, and free of detail for lyrics added later.`,
    "Use low contrast, soft texture and a dark background throughout. No pure white, bright glare, text, letters, lettering, signs, logos, or close-up faces.",
  ].join(" ");
}
