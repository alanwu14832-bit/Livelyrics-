// 音樂祭看板 (round 43): which poster a song gets — its style from the genre, the sound and the words, its
// inks from the song's own colour and heat, what is printed, and the one character that may stand as tall
// as the wall. The library's last songs are weighed down, so a set does not come out as one poster printed
// ten times. Deterministic; the designers (offline and Claude's fallback) and 「換成音樂祭看板」 share it.

import { colourNote } from "@/lib/moodboard";
import { INK_SET_IDS, INK_SETS, type InkSetId } from "@/lib/poster/inks";
import { mayTower } from "@/lib/poster/glyph";
import { isPosterStyle, normalizePoster, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { LIBRARY_IDS } from "@/lib/stage/sculpture/library";
import { sculptureKey, storedSculpture } from "@/lib/stage/sculpture/stored";
import { hash32, hashUnit } from "@/lib/type/rng";
import { hasDarkWord, hasIdeation, touchesDark } from "@/lib/type/sensitive";
import type { DesignPlan } from "@/lib/types";
import { toTraditional } from "@/lib/zh-variants";
import { hexToHsl, hueDistance } from "./color";
import { analyzeFindings, type Findings } from "./findings";
import { findImageryFamilies } from "./lyric-analysis";
import { recentUses, type RecentLook } from "./recent";
import { isBallad, isDarkSong, isShout, songSeed } from "./scene-program";
import { rankSculptures, STRONG } from "./sculpture-choice";
import type { DesignerInput } from "./types";

type PosterPlan = Pick<DesignPlan, "keyVisual" | "sceneProgram">;

export interface PosterInput {
  findings: Findings;
  meta: DesignerInput["meta"];
  lyrics?: DesignerInput["lyrics"] | null;
  songId?: string;
  plan: PosterPlan;
  /** what the library's other songs wear, latest first */
  looks?: readonly RecentLook[];
  /** another suggestion for the same song */
  salt?: number;
  /** 0–1: how loud this look is meant to be (a direction's own energy); absent = the song's */
  energy?: number;
  /** already taken by the directions beside this one */
  taken?: { styles: readonly PosterStyle[]; inks: readonly InkSetId[] };
  /** colours the band itself gave (its visual bible, its mood board): the inks stay in them. [] = black, white and greys */
  given?: readonly string[];
  /** …and the ones a note on the mood board likes best (「喜歡這個顏色」): the first choice, or where the song beside this one wears them, a later one of its directions */
  favourite?: readonly string[];
}

// ---------------------------------------------------------------------------
// what kind of song it is
// ---------------------------------------------------------------------------

type Weights = Partial<Record<PosterStyle, number>>;

const QUIET: Weights = { concrete: 3, print: 2.3, monolith: 1.7, wave: 1.7 };
const SHOUT: Weights = { billboard: 3, labels: 2.5, collage: 2.3, monolith: 1.7 };
const NIGHT: Weights = { matrix: 3, wave: 2.1, print: 1.9 };
const SHOW: Weights = { showtime: 3, wave: 2, labels: 2 };
const INDIE: Weights = { print: 2.8, collage: 2.5, wave: 2, labels: 2 };
const HEAVY: Weights = { monolith: 3, billboard: 2.4, collage: 2 };
const DREAM: Weights = { wave: 3, print: 2.2, collage: 1.7, concrete: 1.5 };

const BY_GENRE: Record<string, Weights> = {
  "post-rock": QUIET,
  ambient: QUIET,
  shoegaze: DREAM,
  "dream-pop": DREAM,
  psychedelic: DREAM,
  "city-pop": NIGHT,
  electronic: NIGHT,
  punk: SHOUT,
  "hip-hop": SHOUT,
  "post-punk": { collage: 2.6, billboard: 2.4, monolith: 2.2, labels: 1.8 },
  metal: HEAVY,
  emo: { collage: 2.8, print: 2.2, billboard: 1.8, monolith: 1.6 },
  "math-rock": { labels: 2.4, billboard: 2.2, matrix: 2.2, print: 2 },
  "alt-rock": { print: 2.6, collage: 2.4, labels: 2.2, billboard: 1.9 },
  "indie-rock": INDIE,
  "indie-pop": INDIE,
  folk: { print: 2.8, collage: 2.3, wave: 2, labels: 1 },
  pop: INDIE,
  rnb: { wave: 2.8, matrix: 2, print: 1.8 },
  jazz: { print: 2.5, wave: 2.3, concrete: 1.6 },
};
/** How loud a genre's posters are printed, whatever this recording's level (0.5 = no opinion). */
const GENRE_HEAT: Record<string, number> = { punk: 0.95, metal: 0.8, "hip-hop": 0.85, "post-punk": 0.65, "math-rock": 0.65, emo: 0.6, electronic: 0.65, "city-pop": 0.65, "alt-rock": 0.65, "indie-rock": 0.6, "indie-pop": 0.55, pop: 0.6, psychedelic: 0.6, folk: 0.4, jazz: 0.45, rnb: 0.5, shoegaze: 0.45, "dream-pop": 0.45, "post-rock": 0.35, ambient: 0.2 };
/** No source names a genre: the sound decides. */
const BY_SOUND: Record<Findings["audio"]["quadrant"], Weights> = {
  release: { print: 2.4, monolith: 2.2, collage: 2.2, billboard: 1.8 },
  "cold-drive": { matrix: 2.3, billboard: 2.3, collage: 2.2, labels: 2 },
  "warm-groove": { wave: 2.4, labels: 2.3, print: 2.2, collage: 2 },
  "dark-slow": QUIET,
  "gentle-float": { wave: 2.4, print: 2.3, concrete: 2.2, collage: 1.6 },
};

/** Styles whose sheets show the printed picture beside or between the words. */
const PICTURE: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["print", "labels", "collage", "showtime", "matrix"]);

/** Does this poster print a picture (so a model of the song's own is worth making)? Concrete does when the lyric names a thing. */
export function printsPicture(poster: Pick<Poster, "style" | "subject">): boolean {
  return PICTURE.has(poster.style) || (poster.style === "concrete" && poster.subject !== "none");
}

const NIGHT_IMAGES = new Set(["night", "neon", "road", "city", "train", "signal"]);
// written Taiwanese: words Mandarin lyrics do not use (「阮」「袂」「攏」「啥物」…)
const TAIGI_RE = /阮|恁|袂|佮|毋|攏|佇|啥物|啥人|按怎|查某|查埔|歹勢|甲意|伊人|無閒|遮爾|哪會|目屎|𪜶|咱的|欲去|予人/gu;
const TAIGI_TAG = /hokkien|taiwanese (?:language|folk)|台語|臺語|閩南語/i;
const PARTY_RE = /funk|disco|dance|放克|舞曲|迪斯可|ska/i;

/** Sung in Taiwanese (the sources say so, or the lyric is written in it). */
export function isTaigi(f: Findings, lyrics: PosterInput["lyrics"]): boolean {
  const mb = f.info?.musicbrainz;
  const said = [...(mb?.artist?.genres ?? []), ...(mb?.artist?.tags ?? []), ...(mb?.recording?.tags ?? [])].map((t) => t.name).join("|");
  if (TAIGI_TAG.test(said)) return true;
  const words = (lyrics?.lines ?? []).flatMap((l) => toTraditional(l?.text ?? "").match(TAIGI_RE) ?? []);
  return words.length >= 3 && new Set(words).size >= 2;
}

function isParty(f: Findings): boolean {
  if (f.genres.some((g) => g.evidence.some((e) => PARTY_RE.test(e)))) return true;
  return f.audio.arousal > 0.45 && f.imagery.slice(0, 2).some((h) => h.family.id === "dance") && f.lyrics.emotion.valence > 0;
}

const GRIEF_RE = /過世|去世|離世|逝世|逝去|往生|告別式|葬|墓|守靈|遺照|遺物|遺書|骨灰|訃聞|輓|死亡|亡者|亡靈|安息|\b(?:funeral|passed away|rest in peace|mourn\w*|in loving memory|graves?|died|dying|death|dead)\b/iu;

/** A song about death or grief: it may be loud, it is never dressed up. */
export function isGrave(input: Pick<PosterInput, "meta" | "lyrics">): boolean {
  if (isDarkSong({ lyrics: input.lyrics } as DesignerInput)) return true;
  const title = toTraditional(input.meta?.title ?? "");
  if (hasDarkWord(title) || hasIdeation(title)) return true;
  return [title, ...(input.lyrics?.lines ?? []).map((l) => toTraditional(l?.text ?? ""))].some((t) => GRIEF_RE.test(t) || hasIdeation(t));
}

interface Song {
  weights: Weights;
  quiet: boolean;
  grave: boolean;
  /** 0 quiet – 1 loud */
  heat: number;
  /** the lyric's strongest image is a thing the library has */
  named: string | null;
}

function readSong(input: PosterInput): Song {
  const f = input.findings;
  const grave = isGrave(input);
  const ballad = isBallad(f);
  const shout = isShout(f);
  const genre = f.genre?.id ?? "";
  const quiet = !shout && (ballad || genre === "ambient" || genre === "post-rock" || (!genre && f.mood.calm) || (grave && genre !== "metal" && genre !== "punk"));
  const images = f.imagery.slice(0, 3).map((h) => h.family.id);

  let base: Weights;
  if (quiet) base = BY_GENRE[genre] === QUIET || ballad || grave ? QUIET : (BY_GENRE[genre] ?? BY_SOUND[f.audio.quadrant]);
  else if (!grave && (isTaigi(f, input.lyrics) || isParty(f))) base = SHOW;
  else if (shout) base = genre === "metal" || f.genres.some((g) => g.evidence.some((e) => /hardcore|硬蕊/i.test(e))) ? { ...HEAVY, labels: 1.4 } : SHOUT;
  else base = BY_GENRE[genre] ?? BY_SOUND[f.audio.quadrant];
  const weights: Weights = { ...base };
  // a night drive is a board of lamps in whatever genre; a chanted hook is a wall of letters
  if (!quiet && images.filter((id) => NIGHT_IMAGES.has(id)).length >= 2) weights.matrix = Math.max(weights.matrix ?? 0, 2.4);
  if (!quiet && !grave && f.hints.singalong[0]?.chant && f.audio.arousal > 0.55) weights.billboard = Math.max(weights.billboard ?? 0, 2.3);

  const arousal = input.energy ?? f.audio.arousal;
  const heat = Math.min(1, Math.max(0.1, 0.5 * (GENRE_HEAT[genre] ?? 0.5) + 0.1 + 0.5 * arousal - (ballad ? 0.2 : 0) + (shout ? 0.1 : 0) + (base === SHOW ? 0.2 : 0)));
  const top = rankSculptures(f, { ballad, dark: grave })[0];
  return { weights, quiet, grave, heat: quiet ? Math.min(0.5, heat) : heat, named: top && top.score >= STRONG && f.imagery.length ? top.id : null };
}

// ---------------------------------------------------------------------------
// the four choices
// ---------------------------------------------------------------------------

/** What one, two, three uses among the library's last songs leave of a choice. */
const WORN = [1, 0.3, 0.12, 0.05] as const;
const wornFactor = (looks: readonly RecentLook[] | undefined, key: "poster" | "inks", value: string): number =>
  WORN[Math.min(recentUses(looks, key, value), WORN.length - 1)];

/**
 * 1 for what the very latest song wears, and the ones right above and below this one in the library: after everything
 * else that fits, however well it would (round 46: by weight alone, one library in ten of songs whose words name a thing
 * had the same style twice in a row).
 */
function wornBeside(looks: readonly RecentLook[] | undefined, key: "poster" | "inks"): (value: string) => number {
  const worn = new Set((looks ?? []).flatMap((l, i) => (l?.[key] && (i === 0 || l.next) ? [l[key]] : [])));
  return (value) => Number(worn.has(value));
}

/** The styles that fit the song, best first. */
export function rankStyles(input: PosterInput): PosterStyle[] {
  const song = readSong(input);
  return stylesOf(input, song);
}

function stylesOf(input: PosterInput, song: Song): PosterStyle[] {
  const f = input.findings;
  const texts = (input.lyrics?.lines ?? []).map((l) => l?.text ?? "").filter((t) => t.trim());
  const han = texts.filter((t) => /\p{Script=Han}/u.test(t)).length;
  const sung = texts.length > 0;
  const seed = songSeed(input);
  const taken = new Set(input.taken?.styles ?? []);
  const score = (s: PosterStyle, w: number) => {
    let x = w;
    if (song.named) x *= PICTURE.has(s) || s === "concrete" ? 1.35 : 0.8;
    // upright columns and one character as tall as the wall want Chinese
    if (sung && !han) x *= s === "concrete" ? 0.4 : s === "monolith" ? 0.55 : 1;
    // nothing sung: the picture carries the wall, not letters
    if (!sung) x *= s === "billboard" || s === "labels" ? 0.2 : 1.1;
    if (s === "billboard" || s === "labels" || s === "showtime") x *= 0.65 + 0.7 * song.heat;
    // words of blood or loss are not shouted from a billboard or stuck up as stickers
    if (song.grave && (s === "billboard" || s === "labels" || s === "showtime")) x *= 0.35;
    if (s === "concrete" && f.audio.arousal > 0.65) x *= 0.7;
    if (input.energy != null) x *= s === "concrete" || s === "wave" ? 1.5 - input.energy : s === "print" || s === "monolith" ? 1 : 0.5 + input.energy;
    return x * wornFactor(input.looks, "poster", s) * (0.8 + 0.4 * hashUnit(`poster|${seed}|${s}`));
  };
  const beside = wornBeside(input.looks, "poster");
  const best = (styles: Array<[PosterStyle, number]>) =>
    styles
      .filter(([s]) => !taken.has(s))
      .map(([s, w]) => ({ s, x: score(s, w) }))
      .sort((a, b) => beside(a.s) - beside(b.s) || b.x - a.x)
      .map((o) => o.s);
  const own = best(Object.entries(song.weights) as Array<[PosterStyle, number]>);
  // (every fitting style is another direction's: the next best of the rest)
  return own.length ? own : best(POSTER_STYLES.map((s) => [s, 1]));
}

/** Sets a song about death may wear: no pinks, no yellow, no show. */
export const SOBER: readonly InkSetId[] = ["concrete", "mono", "cobalt", "teal", "lavender", "moss", "night"];
/** …and styles it is not put up in. */
export const FESTIVE: ReadonlySet<PosterStyle> = new Set<PosterStyle>(["showtime", "labels"]);
const CALM_INKS: ReadonlySet<InkSetId> = new Set<InkSetId>(["concrete", "mono", "cobalt", "teal", "lavender"]);

/** What reads as a colour from the back of a field: a tinted black or a cream paper does not. */
const coloured = (hex: string): boolean => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return Math.max(...c) - Math.min(...c) >= 0.2;
};

/**
 * The song's own colours: the palette's main one, then the others it has, the strongest first (what a mood board
 * brought, an accent). Empty = a grey palette, also one with a single accent: 黑白極簡 is not a pink poster.
 */
function ownHues(plan: PosterPlan): number[] {
  const palette = (plan.keyVisual?.palette ?? []).filter((p) => typeof p?.hex === "string" && /^#[0-9a-f]{6}$/i.test(p.hex));
  const lead = palette.find((p) => p.role?.includes("主色")) ?? palette[1];
  const main = lead && hexToHsl(lead.hex);
  const others = palette.filter((p) => coloured(p.hex)).map((p) => hexToHsl(p.hex)).sort((a, b) => b.s - a.s).map((c) => c.h);
  if (main && main.s >= 0.15 && main.l > 0.08 && main.l < 0.92) return [main.h, ...others];
  return others.length > 1 ? others : [];
}
/** How near a ground is to them (0–1): the main one counts most. */
const nearHue = (hues: readonly number[], h: number) => Math.max(...hues.map((own, i) => (i ? 0.75 : 1) * Math.exp(-((hueDistance(own, h) / 40) ** 2))));

/**
 * What the band itself gave: its visual bible's colours, else its mood board's (a colour that fills a tenth of a
 * picture, unless a note turns it down). Not the design's palette, which adds highlights of its own to them. Nothing =
 * nothing was given.
 */
function bandColours(req: Pick<DesignerInput, "bible" | "moodboard">): Pick<PosterInput, "given" | "favourite"> {
  const valid = (list: readonly unknown[]) => list.filter((hex): hex is string => typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex));
  const board = (liked: 0 | 1) => valid((req.moodboard ?? []).filter((m) => colourNote(m.note) >= liked).flatMap((m) => (m.stats?.palette ?? []).filter((_, i) => (m.stats?.weights?.[i] ?? 1) >= 0.1)));
  const bible = valid((req.bible?.palette ?? []).map((c) => c?.hex));
  const own = bible.length ? bible : board(0);
  const favourite = board(1).filter(coloured);
  return { ...(own.length ? { given: own.filter(coloured) } : {}), ...(favourite.length ? { favourite } : {}) };
}

/** How close the band's colours are kept (degrees): red-orange may be an orange wall, not a pink one. */
const IN_COLOUR = 25;
/** The band's colours are black, white and greys: these sets, and 水泥 (whose chorus is orange) before any other. */
const COLOURLESS: ReadonlySet<InkSetId> = new Set<InkSetId>(["mono", "night"]);

/**
 * The sets that stand in the colours the band gave: their chorus does (黑白珊瑚 goes by its accent), or all their other
 * walls are that very colour (紫與檸檬 for a purple band, not for a blue one). Each colour has a set, the nearest where
 * none is that colour (a leaf green, a violet red), and the band two at least: its songs need not look the same.
 * Null = nothing was given.
 */
export function givenInks(input: Pick<PosterInput, "given">): ReadonlySet<InkSetId> | null {
  if (!input.given) return null;
  if (!input.given.length) return COLOURLESS;
  const far = input.given.map((hex) => fromHue(hexToHsl(hex).h));
  const own = new Set(far.flatMap((list) => list.filter((f) => f.by <= Math.max(IN_COLOUR, list[0].by)).map((f) => f.id)));
  // (as good as the second is good enough)
  if (own.size < 2) for (const f of far[0]) if (f.by <= far[0][1].by + 5) own.add(f.id);
  return own;
}

/** How far each ink set stands from a hue (degrees), the nearest first. */
function fromHue(hue: number): Array<{ id: InkSetId; by: number }> {
  const off = (hex: string) => hueDistance(hue, hexToHsl(hex).h);
  return INK_SET_IDS.map((id) => {
    const { calm, rise, loud, flip } = INK_SETS[id];
    const others = [calm.ground, rise.ground, flip.ground].filter(coloured).map(off);
    const chorus = off(coloured(loud.ground) ? loud.ground : loud.accent);
    if (others.length < 2) return { id, by: chorus };
    // (紫與檸檬's lemon is no way to be yellow or green: where the other walls are another colour altogether, the
    // chorus has to be that very one)
    const next = Math.min(...others);
    return { id, by: Math.min(chorus <= (next > 90 ? 10 : IN_COLOUR) ? chorus : Math.max(chorus, next), Math.max(...others) + 15) };
  }).sort((a, b) => a.by - b.by);
}

/** The ink sets that fit the song in this style, best first. */
export function rankInks(input: PosterInput, style: PosterStyle): InkSetId[] {
  return inksOf(input, readSong(input), style);
}

function inksOf(input: PosterInput, song: Song, style: PosterStyle): InkSetId[] {
  const hues = ownHues(input.plan);
  const seed = songSeed(input);
  const taken = new Set(input.taken?.inks ?? []);
  const own = givenInks(input);
  // (a colour somebody likes leads one direction, not all of them)
  const liked = input.favourite?.length ? givenInks({ given: input.favourite }) : null;
  const leads = liked && ![...taken].some((id) => liked.has(id)) ? liked : null;
  /** the band's own colours first, other directions' sets last */
  const rank = (id: InkSetId) => (taken.has(id) ? 3 : !own || own.has(id) ? 0 : own === COLOURLESS && id === "concrete" ? 1 : 2);
  const beside = wornBeside(input.looks, "inks");
  /**
   * The liked one before the band's others: after what the songs beside this one wear, or a whole library is in it. Of a
   * song's directions the first may be another one, but the liked one is always among them.
   */
  const fond = (id: InkSetId) => (leads?.has(id) ? 0 : 1);
  const later = taken.size > 0;
  const pool = INK_SET_IDS.filter((id) => !song.grave || SOBER.includes(id));
  const ranked = pool
    .map((id) => {
      const set = INK_SETS[id];
      const loud = hexToHsl(set.loud.ground);
      const grey = loud.s < 0.15;
      const near = !hues.length ? (grey ? 1 : 0.35) : grey ? 0.3 : nearHue(hues, loud.h);
      const warm = Math.exp(-(((set.heat - song.heat) / 0.3) ** 2));
      let x = 0.12 + 0.5 * near + 0.45 * warm;
      if (id === "show") x *= style === "showtime" ? 2 : 0.45;
      if (id === "night") x *= style === "matrix" ? 1.7 : 0.7;
      if (id === "concrete") x *= style === "concrete" ? 1.35 : 0.9;
      if (song.quiet) x *= CALM_INKS.has(id) ? 1.4 : set.heat > 0.6 ? 0.45 : 1;
      return { id, x: x * wornFactor(input.looks, "inks", id) * (0.93 + 0.14 * hashUnit(`inks|${seed}|${id}`)) };
    })
    .sort((a, b) => rank(a.id) - rank(b.id) || (later ? fond(a.id) - fond(b.id) : 0) || beside(a.id) - beside(b.id) || fond(a.id) - fond(b.id) || b.x - a.x);
  return ranked.map((r) => r.id);
}

/**
 * The character set as tall as the wall: from the title, else from the hook, the one that carries the
 * song's image. Never a function word or part of a dark word; "" for a title without Han characters.
 */
export function chooseGlyph(input: Pick<PosterInput, "findings" | "meta">): string {
  const title = input.meta?.title ?? "";
  if (!/\p{Script=Han}/u.test(title)) return "";
  const usable = mayTower;
  const image = (text: string): string => {
    // the images of these very words, the song's strongest first
    const rank = (id: string) => ((i) => (i < 0 ? 99 : i))(input.findings.imagery.findIndex((h) => h.family.id === id));
    for (const h of findImageryFamilies([text]).sort((a, b) => rank(a.family.id) - rank(b.family.id))) {
      const single = new Set(h.family.words.filter((w) => [...w].length === 1));
      for (const word of [...h.surfaces].sort((a, b) => [...b].length - [...a].length)) {
        if (!word || !text.includes(word) || touchesDark(word, text)) continue;
        const chars = [...word].filter((c) => usable(c, text));
        // 「夜雨」 is the family's own character when it has one, else the word's head noun (its last)
        const hit = chars.find((c) => single.has(toTraditional(c))) ?? chars[chars.length - 1];
        if (hit) return hit;
      }
    }
    return "";
  };
  const own = image(title);
  if (own) return own;
  const plain = [...title].filter((c) => usable(c, title));
  // two characters or fewer to choose from say less than the hook's image does
  if (plain.length >= 2) return plain[plain.length - 1];
  for (const p of input.findings.hints.singalong) {
    const hit = image(p.text);
    if (hit) return hit;
  }
  return plain[plain.length - 1] ?? "";
}

function subjectOf(input: PosterInput, song: Song, style: PosterStyle): string {
  const program = input.plan.sceneProgram;
  const own = !!storedSculpture(program?.sculpture);
  // letters and bars alone: a picture under them would be another style
  if (style === "billboard" || style === "monolith") return "none";
  // the model Claude built for this very song
  if (own && program?.engine === "claude") return "own";
  // upright on concrete, or under the wave, only a thing the lyric names (the composer also picks by genre)
  if (!PICTURE.has(style)) return song.named ?? "none";
  if (own) return "own";
  if (song.named) return song.named;
  // what the last posters printed counts like what the last pictures showed
  const looks = (input.looks ?? []).map((l): RecentLook => (l.printed ? { ...l, form: "model", texture: l.printed } : l));
  const top = rankSculptures(input.findings, { looks, ballad: isBallad(input.findings), dark: song.grave })[0];
  return top && top.score > 0 ? top.id : "none";
}

/** The poster of a song. Pure: the same song, plan and library give the same one; `salt` walks to the next. */
export function choosePoster(input: PosterInput): Poster {
  const song = readSong(input);
  const salt = Math.max(0, Math.floor(input.salt ?? 0));
  const styles = stylesOf(input, song);
  const style = styles[salt % styles.length];
  const inks = inksOf(input, song, style);
  // another suggestion walks through the best six, or through the band's own colours
  const own = givenInks(input);
  const choices = (own && inks.filter((id) => own.has(id)).length) || Math.min(6, inks.length);
  return {
    on: true,
    style,
    // (a second round over the styles must not bring the same pairs back)
    inks: inks[(salt + Math.floor(salt / styles.length)) % choices],
    subject: subjectOf(input, song, style),
    glyph: chooseGlyph(input),
    vary: hash32(`vary|${songSeed(input)}|${salt}`) % 1000,
  };
}

// ---------------------------------------------------------------------------
// on a plan
// ---------------------------------------------------------------------------

const PICKS = ["style", "inks", "subject", "glyph", "vary"] as const;

/** The picks of `to` that are not `from`'s. (Whether a poster shows is no pick: it is the operator's switch.) */
export function posterChanges(from: Poster, to: Poster): Partial<Omit<Poster, "on">> {
  return Object.fromEntries(PICKS.flatMap((k) => (from[k] === to[k] ? [] : [[k, to[k]]])));
}

type DesignedInput = DesignerInput & { previous?: DesignPlan | null };

/** LIVELYRICS_POSTER=off (0 / false / no): new designs show the design itself (電影感); the poster is kept, switched off. */
export function postersOn(env: Record<string, string | undefined> = process.env): boolean {
  return !/^(?:off|0|false|no)$/i.test(env.LIVELYRICS_POSTER?.trim() ?? "");
}

/** Whether a new poster shows: as the song's last one did (a run never turns it on or off), else as the server starts them. */
function startsOn(req: DesignedInput): boolean {
  return normalizePoster(req.previous?.poster)?.on ?? postersOn();
}

/** The same model, whatever its size. */
const sameModel = (a: object, b: object): boolean => sculptureKey({ ...a, size: undefined }) === sculptureKey({ ...b, size: undefined });

/**
 * What a kept poster prints. "own" is the song's own model: when the design made under it does not have that one any
 * more, a library model is printed by its id (the wall stays what it was), and without one the song's other choice —
 * never nothing.
 */
function keptSubject(poster: Poster, previous: DesignPlan | null | undefined, plan: DesignPlan, chosen: Poster): string {
  if (poster.subject !== "own") return poster.subject;
  const was = previous?.sceneProgram?.sculpture;
  const has = storedSculpture(plan.sceneProgram?.sculpture) ? plan.sceneProgram!.sculpture! : null;
  if (has && (!was || sameModel(was, has))) return "own";
  return was?.library && LIBRARY_IDS.includes(was.library) ? was.library : has ? "own" : chosen.subject;
}

export function posterInput(req: DesignerInput, plan: PosterPlan, over: Partial<Pick<PosterInput, "salt" | "energy" | "taken" | "looks" | "findings">> = {}): PosterInput {
  return { findings: over.findings ?? analyzeFindings(req), meta: req.meta, lyrics: req.lyrics, songId: req.songId, plan, looks: req.recentLooks, ...bandColours(req), ...over };
}

/** An id as a designer writes one (claude.ai answers have no enforced schema: 「Print」, "library:umbrella"). */
export const draftId = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase().replace(/^library:\s*/, "") : "");

/**
 * What a designer proposed ({ style, inks, subject, glyph, vary? }) as a usable poster: every field that
 * is missing or unknown is `fallback`'s, and so is a subject the plan cannot print ("own" without a model;
 * with `awaiting` the scene step builds it next, for a style that prints a picture).
 * `subjectFor`: what the song itself would print in a style the proposal changed to.
 * `grave`: a song about death or grief is not dressed up, whoever proposes it.
 */
export function posterFromDraft(raw: unknown, fallback: Poster, plan: Pick<DesignPlan, "sceneProgram">, title = "", opts: { awaiting?: boolean; grave?: boolean; subjectFor?: (style: PosterStyle) => string } = {}): Poster {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const id = draftId;
  const subject = id(r.subject);
  const glyph = typeof r.glyph === "string" ? ([...r.glyph.trim()].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? "") : null;
  const badGlyph = glyph == null || (glyph !== "" && (/^\p{Script=Han}$/u.test(glyph) ? !mayTower(glyph, title.includes(glyph) ? title : glyph) : touchesDark(glyph)));
  const style = id(r.style);
  const inks = id(r.inks);
  const worn = isPosterStyle(style) && !(opts.grave && FESTIVE.has(style)) ? style : fallback.style;
  const own = !!storedSculpture(plan.sceneProgram?.sculpture) || (!!opts.awaiting && printsPicture({ style: worn, subject: "own" }));
  return {
    on: fallback.on,
    style: worn,
    inks: (INK_SET_IDS as readonly string[]).includes(inks) && !(opts.grave && !SOBER.includes(inks as InkSetId)) ? (inks as InkSetId) : fallback.inks,
    subject: subject === "none" || LIBRARY_IDS.includes(subject) || (subject === "own" && own) ? subject : worn !== fallback.style && opts.subjectFor ? opts.subjectFor(worn) : fallback.subject,
    glyph: badGlyph ? fallback.glyph : glyph,
    vary: typeof r.vary === "number" && Number.isFinite(r.vary) ? Math.abs(Math.round(r.vary)) % 1000 : fallback.vary,
  };
}

/** A proposal that names a poster (a style that exists); anything else says nothing about one. */
export const proposesPoster = (raw: unknown): boolean => !!raw && typeof raw === "object" && isPosterStyle(draftId((raw as { style?: unknown }).style));

/**
 * The plan with its poster: a new one (what the designer proposed, else the song's own choice), or with
 * `keep` the previous design's, every pick of it (an edit, a re-research that keeps the world). A design from before
 * there were posters keeps its own look through an edit: 「副歌再亮一點」 must not put another picture on the wall.
 * `asked` is what the operator's words or an arc make of it; a proposal is read over that.
 */
export function withPoster(
  req: DesignedInput,
  plan: DesignPlan,
  opts: { proposed?: unknown; keep?: boolean; awaiting?: boolean; asked?: (poster: Poster, song: PosterInput) => Poster } & Partial<Pick<PosterInput, "salt" | "energy" | "taken" | "looks" | "findings">> = {},
): DesignPlan {
  const { proposed, keep, awaiting, asked, ...over } = opts;
  const before = keep ? normalizePoster(req.previous?.poster) : null;
  if (keep && !before) return { ...plan, poster: undefined };
  const input = posterInput(req, plan, over);
  const chosen = choosePoster(input);
  const start = before ? { ...before, subject: keptSubject(before, req.previous, plan, chosen) } : chosen;
  const subjectFor = (style: PosterStyle) => subjectOf(input, readSong(input), style);
  let base = asked ? asked(start, input) : start;
  // (a new poster in the style that was asked for prints what the song would print in it)
  if (!before && base.style !== start.style && base.subject === start.subject) base = { ...base, subject: subjectFor(base.style) };
  return { ...plan, poster: { ...posterFromDraft(proposed, base, plan, req.meta?.title, { awaiting, grave: isGrave(input), ...(before ? {} : { subjectFor }) }), on: before ? before.on : startsOn(req) } };
}
