// 音樂祭看板: one frame of the picture beside the words, as numbers for the poster pass. Printed things do
// not glide: the picture moves on twelfths of a second, takes a new angle when the sheet changes, and a
// new section comes over the old one in hard strips. It is always at full strength: beside the words, or
// alone and larger than the wall — never a tint behind them. Pure: the live stage and the export share it.

import { parseHex, type RGB } from "../stage/color";
import { standing, type Groove, type GrooveLevel, type LiveCount } from "../stage/groove";
import { HALF_AT, TORN, type PaperEdge } from "../stage/poster/edge";
import type { Sculpture } from "../stage/sculpture/spec";
import { QUIET_FLOOR, QUIET_FLOOR_TALL } from "../type/poster";
import { hash32, mixUnit } from "../type/rng";
import { lineIndexAt, sectionIndexAt, type SectionRange } from "../timeline";
import { BOTTOM_BAND } from "../type/frame";
import type { DesignPlan, LyricSafeArea } from "../types";
import { modelBounds } from "../stage/sculpture/baked/store";
import type { Bars } from "../audio/bars";
import { apart, contrast, inksFor, luminance, printsOn, type Pair } from "./inks";
import { movesOf, type Moves } from "./moves";
import { giantDress, HOME, NEAR, paceOf, plateOn, WHOLE, WIDE, type Crop, type Plate, type PlateInks } from "./plates";
import { BREATH, type PosterStyle } from "./spec";
import { hasSheet, lineShown, posterLookAt, sheetEnd, sheetLine, type AloneSpan, type PosterLook } from "./state";
import type { PosterView } from "./view";

/** Pictures a second of the printed things. */
export const PRINT_FPS = 12;
/** How long a new section takes to cover the old one (s). */
export const WIPE_SECONDS = 0.32;
/** The dots of the print, as a fraction of the height: large enough to be seen as dots from the back. */
export const DOT_PITCH = 1 / 52;
/** Where the flat field of a quiet sheet begins (of the height, from the top): right under the words. */
export const FIELD_TOP = QUIET_FLOOR + 0.03;
export const FIELD_TOP_TALL = QUIET_FLOOR_TALL + 0.03;
/** …in heights from the middle of a wall of this shape, y up (as `fieldTop` in stage/poster/shader.ts has it). */
export const fieldFoot = (aspect: number): number => 0.5 - (aspect < 0.8 ? FIELD_TOP_TALL : FIELD_TOP);

type Room = [number, number, number, number];

export interface PosterDraw {
  style: PosterStyle;
  ground: RGB;
  /** the ground this section covers, and how far it has (1 = done) */
  from: RGB;
  wipe: number;
  ink: RGB;
  /** the picture's paper and its dots */
  light: RGB;
  dark: RGB;
  accent: RGB;
  /** a logo is printed in the ink; one of light and dark parts takes this as its second */
  mark: RGB;
  /** the plain shape behind the picture: 0 none, 1 a disc, 2 a half of the wall, 3 the same on a diagonal */
  shape: RGB;
  shapeKind: number;
  /** the diagonal's edge: x = lean[0] · y + lean[1] from where the halves meet (heights, y up) */
  lean: [number, number];
  /** the flat colour of a quiet sheet's lower third (null = none) */
  field: RGB | null;
  /** a line round the picture in its paper's colour, where its shadows would sink into the ground (of the height; 0 = none) */
  rim: number;
  /** -1 the words on the left, 1 on the right, 0 across the wall */
  side: number;
  /** where the words' half ends (uv): across a wide wall, up a tall one (see `splitOf`) */
  split: [number, number];
  /** what the picture is told the words take (uv, y up) */
  zone: Room;
  /** alone: how far its outline may fill the wall (of its width and height; over 1 = the wall crops it), or its third of it; null = beside the words, or on its board */
  fill: [number, number] | null;
  /** beside words: where a model's accompaniment ends (the rails a tram stands on, its wire): in the edge of the paper it is printed on, else with the picture's half of the wall (uv, y up); null = it runs across the wall */
  aside: PaperEdge | Room | null;
  /** words on the wall */
  words: boolean;
  /** nothing is sung: the picture has the wall to itself */
  alone: boolean;
  /** the sheet has room for a picture: a photograph of the band is printed on it as well */
  pictured: boolean;
  /** the picture stands this many times side by side (a slender one alone: three times, on three grounds) */
  copies: number;
  /** 街頭招牌, alone: how much of the wall's width the picture's board takes */
  sign: number;
  /** …and the boards hang the other way round, the picture's on the right: every second plate */
  flip: boolean;
  vary: [number, number, number, number];
  /** the screen's pitch as a fraction of the height */
  pitch: number;
  /** the lamps' pitch as a fraction of the height: the board the words are set on (type/poster.ts) */
  lamp: number;
  time: number;
  beat: number;
  beatIndex: number;
  subject: Sculpture | null;
  /** print the song's AI 背景圖 instead */
  still: boolean;
  /** the model's section state */
  open: number;
  songProgress: number;
  glyph: string;
  /** how the giant character lies on the wall (plates.ts) */
  crop: Crop;
  /** nothing sung: which plate of the section's picture this is (plates.ts; 0 = its first, and wherever the wall has words) */
  plate: number;
  /** what the music's hits do to it now (moves.ts), and the ink of the prints they throw out behind the picture */
  moves: Moves;
  trail: RGB;
  master: number;
}

const lum = (c: RGB) => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;

/**
 * Whether a ground gives way in one direction: everything that comes over it is lighter than it is, or everything is
 * darker (what differs by less than this is no change to the eye, nor to the flash limiter: safety.ts). Strips that
 * bring both would send the wall back and forth with every one of them.
 */
const ONE_WAY = 0.06;
const oneWay = (from: RGB, over: RGB[]): boolean => {
  const by = over.map((c) => lum(c) - lum(from));
  return Math.min(...by) > -ONE_WAY || Math.max(...by) < ONE_WAY;
};

const posed = new WeakMap<object, Map<string, Sculpture>>();
const plain = new WeakMap<Sculpture["parts"], Sculpture["parts"]>();
/** What of a model is printed: the people behind a tram's windows would come out as the icon of a user account. */
function partsOf(s: Sculpture): Sculpture["parts"] {
  let out = plain.get(s.parts);
  if (!out) {
    const kept = s.parts.filter((p) => p.mat !== "person");
    plain.set(s.parts, (out = kept.length && kept.length < s.parts.length ? kept : s.parts));
  }
  return out;
}

/** How far a model is turned from the side its camera was set for, at most, all of both ways (degrees). */
const TURN = 64;
/** …where it is larger than the wall: from straight in front or from the side a tram that near is one flat colour with a few lines in it. */
const TURN_NEAR = 26;

/** The model as it is printed: no floor, turned for this sheet, `scale` times its room (the wall crops it). */
export function printedModel(s: Sculpture, turn: number, scale: number, reach = TURN): Sculpture {
  let held = posed.get(s);
  if (!held) posed.set(s, (held = new Map()));
  const key = `${turn}|${scale}|${reach}`;
  let out = held.get(key);
  if (!out) {
    if (held.size > 64) held.clear();
    const yaw = (mixUnit(`yaw|${turn}`) - 0.5) * reach;
    const lift = (mixUnit(`lift|${turn}`) - 0.5) * 16;
    out = { ...s, parts: partsOf(s), floor: "none", size: s.size * scale, camera: { ...s.camera, yaw: s.camera.yaw + yaw, pitch: s.camera.pitch + lift, bleed: Math.max(1.3, s.camera.bleed) } };
    held.set(key, out);
  }
  return out;
}

const builds = new WeakMap<object, { across: number; side: number }>();
/** How wide a model is for its height: from corner to corner (as wide as any turn can make it), and along its wider side. */
export function buildOf(s: Sculpture): { across: number; side: number } {
  let b = builds.get(s.parts);
  if (!b) {
    const { min, max } = modelBounds(s);
    const [x, high, z] = [0, 1, 2].map((k) => max[k] - min[k]);
    builds.set(s.parts, (b = { across: Math.hypot(x, z) / Math.max(1e-6, high), side: Math.max(x, z) / Math.max(1e-6, high) }));
  }
  return b;
}
/**
 * A thing taller than it is wide, from whichever side (a lantern, a microphone, a guitar): alone, one of it leaves most
 * of a 16:9 wall empty. Three of them share it.
 */
export const slender = (s: Sculpture): boolean => buildOf(s).across < 0.9;
/** Three side by side: each fills its third of the wall across (a little over, where it is widest) or the wall's height, whichever comes first… */
const THIRD: [number, number] = [0.35, 1.05];
/** …and there are three only where they stand at least so tall: in the thirds of a 4:3 screen a guitar would be a small one in an empty panel. */
const THIRD_LEAST = 0.6;

/**
 * Where the two halves of a wall meet (uv, y up): the middle of what may be read, which is the box the
 * type engine halves (type/poster-layouts.ts fieldOf). A venue whose set hides one side of the screen moves it.
 */
export function splitOf(safe: LyricSafeArea): [number, number] {
  const high = 1 - safe.top - safe.bottom;
  return [(safe.left + 1 - safe.right) / 2, 1 - safe.top - (high - Math.min(BOTTOM_BAND, high * 0.2)) / 2];
}

/** Where a sheet's words stand and what they leave for its picture (uv, y up): the wall's two halves, side by side, or over each other on a tall wall. */
export function posterRoom(side: number, aspect: number, split: readonly [number, number] = [0.5, 0.5]): { words: Room; free: Room } {
  const tall = aspect < 0.8;
  // (nobody sings: a sliver at the edge tells the model that the wall is its own, its middle a little to the right)
  if (side === 0) return { words: tall ? [0, -0.1, 1, 0] : [0, 0.4, 0.12, 0.6], free: [0, 0, 1, 1] };
  const [x, y] = split;
  if (tall) return side < 0 ? { words: [0.03, y, 0.97, 0.97], free: [0, 0, 1, y - 0.015] } : { words: [0.03, 0.03, 0.97, y], free: [0, y + 0.015, 1, 1] };
  // (never as wide as the sculpture's idea of a line across the wall: the model would go under it)
  return side < 0 ? { words: [Math.max(0.03, x - 0.58), 0.1, x, 0.9], free: [x + 0.015, 0, 1, 1] } : { words: [x, 0.1, Math.min(0.97, x + 0.58), 0.9], free: [0, 0, x - 0.015, 1] };
}

/**
 * Beside words: the edge of the paper under the picture, where that is another than the words' (a half of the wall, a
 * slant, a torn sheet: poster/shader.ts draws the same line). A sticker's own white edge ends in it too.
 */
function paperEdge(look: PosterLook, kind: number, lean: readonly [number, number], vary: readonly number[], split: readonly [number, number], aspect: number, rim: number, print: number): PaperEdge | null {
  if (look.side === 0) return null;
  const line = (x: number, y: number, distance: number, tear = -1): PaperEdge => {
    const l = Math.hypot(x, y);
    return { side: look.side, split: split[aspect < 0.8 ? 1 : 0], normal: [x / l, y / l], distance: tear < 0 ? distance / l - rim : distance, tear, print: tear < 0 ? 0 : print };
  };
  if (look.style === "collage") return line(-1, TORN.lean * (vary[1] - 0.5), -TORN.at, Math.floor(vary[0] * 91));
  if (kind === 2) return line(-1, 0, -HALF_AT);
  return kind === 3 ? line(-1, lean[0], -lean[1]) : null;
}

/** 街頭招牌, nobody singing: the picture's board is this much of the wall (narrow for what stands on that whole), the others stand beside it. */
export const SIGN_SPLIT = { wide: 0.64, slender: 0.4 } as const;

/** How a photograph lies in its room (uv scale; both shapes as width / height): `whole` 0 fills it and its edges are cut, else all of it is seen, that large a part of the room. */
export function photoFit(room: number, own: number, whole: number): [number, number] {
  const wide = own > room;
  if (!(whole > 0)) return wide ? [room / own, 1] : [1, own / room];
  return wide ? [1 / whole, own / room / whole] : [room / own / whole, 1 / whole];
}

/** A logo's second ink: the sheet's colour that leaves both its ground and its ink most clearly. */
export function markColor(p: Pair): string {
  const seen = (c: string) => Math.min(apart(c, p.ground), apart(c, p.ink));
  return [p.light, p.accent, p.dark].reduce((a, b) => (seen(b) > seen(a) ? b : a));
}

/** The flat colour of a quiet sheet's lower third: the one the hits print in under the words of a loud one (inks.ts `under`), since there it is this field that they lift (strips.ts). */
export const fieldColor = (p: Pair): string => p.under;

/** The paper pictures are cut out of in a collage (shader.ts). */
const CUT_PAPER = "#f9f6f0";

const OPEN: Record<PosterLook["state"], number> = { calm: 0.5, rise: 0.62, loud: 0.85, flip: 0.85 };

/**
 * How far a model alone may fill the wall (frame.ts `fill`): larger than it, and on every second plate whole, with
 * the sheet's second colour round it. (Never from so near that the wall is one flat side of it.)
 */
const FILL = { large: [1.12, 1.26], whole: [0.82, 0.86], lamps: [0.94, 0.94] } as const;

const PARTNER: Record<PosterLook["state"], PosterLook["state"]> = { calm: "rise", rise: "calm", loud: "flip", flip: "loud" };
/** The other inks a section's picture is printed in: those of the state beside its own, where the picture's dark ink is seen on that ground. */
function otherInks(view: PosterView, look: PosterLook): Pair | null {
  const pair = inksFor(view.poster.style, view.poster.inks)[PARTNER[look.state]];
  return pair && (look.style === "matrix" || printsOn(pair)) ? pair : null;
}
/** Ground and ink change places, and the song keeps its colour. Not where the wall would be one white light, nor on a board of lamps. */
function turnedOver(look: PosterLook): Pair | null {
  const p = look.pair;
  return look.style === "matrix" || luminance(p.ink) > 0.62 ? null : { ...p, ground: p.ink, ink: p.ground };
}
/** A second flat colour for one character to stand on: it leaves the ground, and the character is seen on both. */
function secondGround(p: Pair): string | null {
  return [p.light, p.accent].find((c) => apart(c, p.ground) >= 0.15 && apart(c, p.ink) >= 0.25 && contrast(c, p.ink) >= 1.8) ?? null;
}

/** What is printed while nothing is sung, before it is known where: which plate this is, in which inks, the character on it. */
interface Print {
  plate: Plate;
  /** since when it has been up, and until when it stays (song time, s) */
  up: readonly [from: number, to: number];
  pair: Pair;
  /** the giant character is what the wall shows, not a picture */
  giant: boolean;
  glyph: string;
  crop: Crop;
  /** its inks could not be turned over: the ground is parted in two instead */
  parted: boolean;
}
function printOf(view: PosterView, look: PosterLook, span: AloneSpan | undefined, bars: Bars | null | undefined, t: number, photo: boolean): Print {
  const picture = !!view.subject || view.poster.subject === "still" || photo;
  // (street signs give the character a board of its own beside the picture, a board of lamps every second plate)
  const speaks = !!view.glyph && (!picture || (!photo && (look.style === "showtime" || look.style === "matrix")));
  const pace = paceOf(look);
  const { plate, from, to } = span && bars ? plateOn(bars, span, pace, t, speaks ? view.spelt.length : 0) : { plate: HOME, from: span?.from ?? -Infinity, to: span?.to ?? Infinity };
  const giant = !!view.glyph && (!picture || (look.style === "matrix" && !photo && (plate.letter >= 0 || (look.seed + plate.n) % 2 === 1)));
  const dress = giantDress(plate, hash32(`crop|${look.seed}`) % 3, pace);
  const wants: PlateInks = giant && look.style !== "showtime" ? dress.inks : plate.turn ? "other" : "own";
  const pair = (wants === "other" ? (otherInks(view, look) ?? turnedOver(look)) : wants === "swap" ? turnedOver(look) : null) ?? look.pair;
  return { plate, up: [from, to], pair, giant, glyph: plate.letter >= 0 ? view.spelt[plate.letter] : view.glyph, crop: dress.crop, parted: wants !== "own" && pair === look.pair };
}

/** A tall wall is narrower than the character: it lies nearer the middle there, and smaller; one that has to be seen whole is as wide as the wall. */
const laid = (c: Crop, aspect: number): Crop => (c === WHOLE ? [c[0], c[1], Math.min(c[2], c[2] * aspect)] : aspect < 0.8 ? [c[0] * 0.6, c[1] * 0.6, c[2] * 0.7] : c);

export interface PosterFrameInput {
  view: PosterView;
  plan: DesignPlan;
  sectionIndex: number | null;
  /** the line that is seen now: null between lines, and while the words are switched off */
  lineIndex: number | null;
  /** the operator holds this section (保持段落) */
  held?: boolean;
  /** the operator switched the words off: the picture has the wall all through */
  muted?: boolean;
  /** the only sections whose lines are part of what is played (循環段落, a section somebody went to; null = all) */
  among?: SectionRange | null;
  /** the song has just played from the section before into this one: only then is that one's sheet still being covered (not after a jump, in a loop, or while the song stands still) */
  crossed?: boolean;
  /** song time (s) */
  t: number;
  /** …and the time at which the line and the section above were read, where a live stage draws a little later than that (default `t`) */
  read?: number;
  /** the song brings its lines by itself now (default); false while it stands still, and while lines are cued by hand */
  running?: boolean;
  /** the picture's own clock (s) where it is not the song's: a frozen stage, a song that waits for a cue */
  clock?: number;
  beat: number;
  beatIndex: number;
  /** the song's bars, where the wall follows its clock (null = it does not, or the song has none: the picture then turns with the stage's own count of beats) */
  bars?: Bars | null;
  /** …and the song time its picture has (default `t`; a frozen stage holds it) */
  picked?: number;
  /** one picture that stands for the section (a thumbnail, a cover): its first plate */
  still?: boolean;
  /** what the music does at this moment (stage/groove.ts; null = nothing is heard), and how much of it the operator left */
  groove?: Groove | null;
  level?: GrooveLevel | number | null;
  /**
   * A live stage, where no sheet's time is known in advance: since when this one has been up, and the time now, on the
   * clock the groove is heard with (s); and the bars that have been counted there (null = none). With `bars`, a song
   * that stands still while a band plays: its picture stays on the plate where it stopped, and the band moves that one.
   */
  up?: { at: number; now: number; count?: LiveCount | null } | null;
  master: number;
  /** the song's title card is what is on the wall */
  title?: boolean;
  color?: (hex: string) => RGB;
}

export function posterFrame(f: PosterFrameInput): PosterDraw | null {
  const { view, t } = f;
  const at = posterLookAt(view.table, view.lines, view.duration, f.sectionIndex, f.lineIndex, f.read ?? t, { held: f.held, muted: f.muted, running: f.running, timed: f.running !== false || !!f.bars, card: view.card, among: f.among });
  const carded = !!f.title && at.line == null && !!view.title;
  const look = carded ? view.title : at.look;
  if (!look) return null;
  const color = f.color ?? parseHex;
  const alone = look.layout === "none";
  const section = f.sectionIndex != null ? f.plan.sections[f.sectionIndex] : null;
  const photo = !!section?.media?.assetId;
  // nothing sung: the wall goes through the section's plates (plates.ts), on the song's bars; on a live stage on the
  // ones that are counted there, from when the sheet came up. Without either it keeps to the first, and its picture
  // turns with the stage's own count of beats
  const told = f.up?.count;
  const played = f.bars && at.alone ? { bars: f.bars, span: at.alone, t: f.picked ?? t } : f.up && told ? { bars: told.bars, span: { opens: f.up.at, from: f.up.at, to: Infinity, closes: Infinity }, t: told.at } : null;
  const counted = alone && !carded && !!played && !f.still;
  const print = printOf(view, look, counted ? played?.span : undefined, played?.bars, played?.t ?? f.picked ?? t, photo);
  const n = alone ? print.plate.n : 0;
  const p = alone ? print.pair : look.pair;
  const words = carded || at.line != null;
  const ground = color(p.ground);
  const ink = color(p.ink);

  // the section before this one: its strips are still being covered
  const since = section ? t - section.start : Infinity;
  let from = ground;
  let wipe = 1;
  // (words that enter with the section get a plain cut, and so do words that come within a breath of it: covered
  // twice in a moment, the wall would flicker)
  const soon = () => view.lines.some((l, i) => l?.start != null && !!view.table.lines[i] && lineShown(view.table, i) && l.start >= section!.start && l.start < section!.start + BREATH);
  // (nor where street signs fill the wall: its bare ground, which the strips leave, was never on it)
  const aspect = view.aspect > 0 ? view.aspect : 16 / 9;
  const signs = look.style === "showtime" && alone && aspect >= 0.8;
  if (f.crossed !== false && !words && !signs && !f.held && section && f.sectionIndex! > 0 && since >= 0 && since < WIPE_SECONDS && (f.muted || !soon())) {
    const t0 = section.start - 0.05;
    const last = sectionIndexAt(f.plan, t0);
    const line = sheetLine(view.table, view.lines, view.duration, { section: last }, lineIndexAt({ lines: view.lines as never } as never, t0, view.duration), t0);
    const seen = f.muted || (line != null && !lineShown(view.table, line)) ? null : line;
    const before = posterLookAt(view.table, view.lines, view.duration, last, seen, t0, { muted: f.muted, card: view.card });
    // (a sheet whose words were still up goes with them, at once: words that vanish and a ground that is then
    // covered strip by strip are four changes of the wall within a moment, which the flash limiter steps in on)
    // (where the title's card was up there are no strips either: the ground they would leave was never on the wall)
    const carded0 = !f.muted && !!view.card && t0 >= view.card[0] && t0 < view.card[1];
    if (seen == null && !carded0 && before.look) {
      // (what is covered is the plate that section went out with, in the inks that one had)
      const was = before.look.layout === "none" ? printOf(view, before.look, f.still ? undefined : before.alone, f.bars, t0, !!f.plan.sections[last ?? -1]?.media?.assetId).pair : before.look.pair;
      if (was.ground !== p.ground) {
        from = color(was.ground);
        wipe = since / WIPE_SECONDS;
      }
    }
  }

  // a sheet that gave the wall, or the towering character, to its words prints nothing else, with them or after them
  const pictured = alone || (look.side !== 0 && look.layout !== "giant");
  const hasPicture = !!view.subject || view.poster.subject === "still";
  // (every plate is another print: its torn edges, its boards, which of three stands on which ground)
  const seed = look.seed + n * 131;
  const step = Math.floor((f.clock ?? t) * PRINT_FPS) / PRINT_FPS;
  // (a board of lamps shows the song's character as well as its picture: in turn, section by section and plate by plate)
  const letter = look.style === "matrix" && alone && print.giant;
  const model = pictured && !letter ? view.subject : null;
  // (a lantern turned, or the title's one letter again, is the same street as before: the next plate hangs its signs the other way round)
  const flip = signs && n % 2 === 1;
  // alone it fills more than the wall; on every second plate all of it is seen, on the sheet's second colour. Three of
  // a slender one share the wall, and on every second plate one of them has it
  const second = n % 2 === 1;
  const thin = !!model && slender(model);
  const inThirds = thin && aspect >= 0.8 && (THIRD[0] * aspect) / buildOf(model).side >= THIRD_LEAST;
  const copies = alone && inThirds && !signs && !second && look.style !== "matrix" && look.style !== "wave" && look.style !== "collage" ? 3 : 1;
  const giant = alone && !model && !photo && !!print.glyph;
  // (behind one character as tall as the wall only a cut of the whole ground reads: a disc shows through its strokes.
  // Turned over it stands on the one flat colour)
  let shapeKind = !pictured || (!hasPicture && look.shape === 1) ? 0 : look.shape;
  if (alone && n > 0) {
    const turnedNow = p !== look.pair;
    if (giant) shapeKind = print.parted ? 2 + (n % 2) : turnedNow ? 0 : shapeKind;
    else if (!hasPicture) shapeKind = 2 + (n % 2);
    else shapeKind = second || !printsOn(p) ? 1 + ((look.shape + n) % 3) : (look.shape + n) % 4;
    // (a slender thing alone on the wall leaves it empty without a half of it in the other colour)
    if (thin && second && shapeKind === 1) shapeKind = 2;
  }
  const behind = giant && shapeKind > 1 ? secondGround(p) : null;
  if (giant && shapeKind > 1 && !behind) shapeKind = 0;
  // behind the picture a shape takes its colour, and the picture the paper of whichever of the sheet's inks is
  // lighter (torn paper is always behind it, and one of three copies). Where a set writes in that very colour the
  // two would be one: there the shape is the accent, or else the paper the ground
  let paper = p.light;
  let back = behind ?? p.light;
  if (!behind && (shapeKind > 0 || look.style === "collage" || copies > 1)) {
    paper = lum(ink) > lum(ground) ? p.ink : p.ground;
    if (apart(paper, back) < 0.15) {
      if (apart(p.accent, paper) >= 0.15 && apart(p.accent, p.ground) >= 0.15 && printsOn({ ...p, ground: p.accent })) back = p.accent;
      else paper = p.ground;
    }
  }
  // (strips only where all of the new sheet is lighter than the ground it covers, or all of it darker: else a plain cut)
  if (wipe < 1) {
    const over = [p.ground, p.ink, p.dark, p.accent, markColor(p), paper, back, ...(look.field ? [fieldColor(p)] : [])].map((c) => color(c));
    // (a photograph has light and dark of its own)
    if (photo || view.poster.subject === "still") over.push([0, 0, 0], [1, 1, 1]);
    if (!oneWay(from, over)) {
      from = ground;
      wipe = 1;
    }
  }
  // (the narrow board only for what stands on it whole, as tall as the wall: half a guitar would hang off its edge)
  const sign = model && buildOf(model).side < 0.93 * SIGN_SPLIT.slender * aspect ? SIGN_SPLIT.slender : SIGN_SPLIT.wide;
  const scale = !alone ? 1.24 : copies > 1 ? 1.16 : 1.3;
  // (a board of lamps has few of them: there the whole outline is what is recognized)
  const near = alone && copies < 2 && !signs && look.style !== "matrix" && !(second && !thin);
  const fill: PosterDraw["fill"] = !alone || signs ? null : copies > 1 ? [...THIRD] : near ? [...FILL.large] : look.style === "matrix" ? [...FILL.lamps] : [...FILL.whole];
  // (a section's first line comes onto a sheet that has been up since the section began: it is one sheet, with one
  // count of what the hits have thrown out. By the line's own section, not the one on the wall: sung on into the next
  // one, it is still that sheet)
  const sheetUp = (i: number): readonly [number, number] => {
    const start = view.lines[i]?.start ?? -Infinity;
    const own = view.table.sectionOf[i];
    const opens = view.table.spans[own ?? -1]?.[0] ?? start;
    let b = i - 1;
    while (b >= 0 && !hasSheet(view.table, view.lines, b, f.among)) b--;
    const early = start > opens && start - opens < BREATH && (b < 0 || view.table.sectionOf[b] !== own);
    const from = early ? Math.min(start, Math.max(opens, b < 0 ? opens : (sheetEnd(view.table, view.lines, view.duration, b, f.held, f.among) ?? opens))) : start;
    // (its poses are counted by the end it was planned with, whether a loop keeps the next line off the wall or not:
    // pressing 循環段落 must not turn it)
    return [from, sheetEnd(view.table, view.lines, view.duration, i, f.held) ?? Infinity];
  };
  const coming = view.lines.findIndex((l, i) => hasSheet(view.table, view.lines, i, f.among) && (l.start as number) > (f.read ?? t));
  // 律動: what the music does to it. This sheet, or this plate, takes the poses that are struck well inside its own time
  const up: readonly [number, number] = f.up
    ? counted && !f.bars
      ? print.up
      : [f.up.at, Infinity]
    : carded
      ? (view.card ?? [-Infinity, Infinity])
      : at.line != null
        ? sheetUp(at.line)
        : counted
          ? print.up
          : at.alone
            ? [at.alone.from, at.alone.to]
            : // (an empty sheet, just before its words)
              coming >= 0
              ? sheetUp(coming)
              : [section?.start ?? -Infinity, (section?.start ?? -Infinity) + BREATH];
  // (one picture stands for its section: nothing is struck in it)
  const groove = f.still ? null : f.groove;
  const heard = f.up?.now ?? f.picked ?? t;
  const stand = standing(groove, heard, up[0], up[1]);
  // what the prints behind the picture go over
  const striped = look.style === "wave" && alone;
  const over = signs ? [back] : [p.ground, ...(shapeKind > 0 || copies > 1 || striped || look.style === "collage" ? [back] : []), ...(copies > 1 || look.style === "collage" ? [p.accent] : []), ...(look.field ? [fieldColor(p)] : [])];
  const moves = movesOf({
    groove,
    stand,
    now: heard,
    from: up[0],
    reactivity: section?.sceneParams?.audioReactivity,
    level: f.level,
    style: look.style,
    pair: p,
    alone,
    letter: letter || giant,
    behind: over,
    paper: look.style === "collage" ? CUT_PAPER : paper,
    shape: shapeKind > 0 || striped ? back : null,
    side: look.side,
    tall: aspect < 0.8,
    copies,
    aspect,
    seed,
  });
  // (without the song's bars the picture turns with its poses, or with the stage's own count of beats)
  const turns = groove ? Math.floor(stand.n / 4) : Math.floor(f.beatIndex / 8);
  const zone = signs ? ((flip ? [1 - sign - 0.55, 0.1, 1 - sign, 0.9] : [sign, 0.1, sign + 0.55, 0.9]) as Room) : copies > 1 ? ([-0.05, 0.4, -0.01, 0.6] as Room) : posterRoom(look.side, aspect, view.split).words;
  const vary = [0, 1, 2, 3].map((i) => mixUnit(`v|${view.poster.vary}|${seed}|${i}`)) as PosterDraw["vary"];
  // it passes the lower end of the words with a little air, and leans in under them where they end high
  const lean: PosterDraw["lean"] = look.side === 0 ? [0.42, 0.06] : look.tall >= 0.95 ? [0.2, 0.108] : look.tall >= 0.9 ? [0.3, 0.108] : [0.42, 0.095];
  // (a half or a diagonal lies under all of the picture; on a disc, or on nothing, its dark side needs an edge)
  const rim = look.style === "labels" ? 0.009 : !printsOn(p) && shapeKind < 2 && look.style !== "matrix" ? 0.005 : 0;
  return {
    style: look.style,
    ground,
    from,
    wipe,
    ink,
    light: color(paper),
    dark: color(p.dark),
    accent: color(p.accent),
    mark: color(markColor(p)),
    shape: color(back),
    shapeKind,
    lean,
    field: look.field ? color(fieldColor(p)) : null,
    rim,
    side: look.side,
    split: view.split,
    zone,
    fill,
    words,
    alone,
    pictured,
    copies,
    sign,
    flip,
    vary,
    pitch: DOT_PITCH,
    lamp: view.lamp,
    time: step,
    beat: f.beat,
    beatIndex: f.beatIndex,
    subject: model ? printedModel(model, look.turn + (alone ? (counted || f.still ? n : turns) : 0), scale, near ? TURN_NEAR : TURN) : null,
    aside: look.side === 0 ? null : (paperEdge(look, shapeKind, lean, vary, view.split, aspect, rim, moves.print) ?? posterRoom(look.side, aspect, view.split).free),
    still: pictured && !letter && view.poster.subject === "still",
    open: alone ? 1 : OPEN[look.state],
    songProgress: view.duration > 0 ? Math.min(1, Math.max(0, t / view.duration)) : 0,
    // (the character stands alone, or on the board beside the picture; never as the leftover of a sheet of words)
    glyph: alone ? print.glyph : "",
    // (with the plate; where there are none, every second bar: a whole wall of black and white must not change more often)
    crop: laid(counted || f.still ? print.crop : [...WIDE, ...NEAR][hash32(`crop|${look.seed}|${turns}`) % 6], aspect),
    plate: n,
    moves,
    trail: moves.trailInk ? color(moves.trailInk) : ground,
    master: f.master,
  };
}
