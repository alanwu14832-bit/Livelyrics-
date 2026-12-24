// 律動 on a printed wall (round 46): which part of a picture answers which of the music's hits (stage/groove.ts), and
// how far it goes. (What answers under the words is poster/strips.ts: the letters themselves are read, and stand.)
//
// Every hit sets one more print out behind the picture — the same figure, flat, in another ink of the song — each a
// step further than the last, so that a bar is counted on the wall: one, two, three, four. The first hit of the next
// one begins again: the picture has turned (a photograph is cut anew, a large character leans the other way), its
// plates lie another way out of register, dots and torn edges are those of another print, and the prints go out to
// the other side. Before a louder section the count goes past its end; where the song is loud the picture is larger
// and its dots are heavier.
//
// That shape is what the LED flash rules leave (stage/safety.ts). There a change counts when the wall turns from
// lighter to darker or back, over a quarter of a small field, and all the fields along an outline turn together as
// soon as it has moved a few pixels: nothing large may go out and come back with every hit, however softly. So what is
// thrown out stays out, and all of it goes one way — lighter than everything it covers, or darker, and beside words
// the way of their ink — until the bar begins, when everything changes at once; and what does come back goes only as
// far as no field changes by a tenth of the light. Pure.

import { amountOf, type Groove, type GrooveLevel, type Stand } from "../stage/groove";
import { gridSize } from "../stage/safety";
import { mixUnit } from "../type/rng";
import { mixRgb, parseHex, toHex } from "../stage/color";
import { apart, luminance, type Pair } from "./inks";
import { beatsOf, marched, type Beats } from "./signs";
import type { PosterStyle } from "./spec";

export interface Moves {
  /** the picture, about its pivot: 1 at rest */
  zoom: number;
  /** a photograph cannot turn: every pose is another cut of it — this much nearer, and how far aside and up of what that leaves free (-1…1) */
  cut: [near: number, x: number, y: number];
  /** a board of lamps cannot come nearer: its picture hops by whole lamps (right, up) */
  hop: [number, number];
  /** how far the picture's paper lies beside its ink (of the height; right, up) */
  slip: [number, number];
  /** the prints set out behind the picture: from each to the next (of the height; right, up), how many there are (the last may lie nearer), and their ink (null = none would be seen) */
  trail: [number, number];
  out: number;
  trailInk: string | null;
  /** the plain shape behind the picture: a disc's radius, 1 as it is drawn without music */
  disc: number;
  /** the picture's angle, from its plate's own: to the side, up, and leaning (degrees) */
  pose: [yaw: number, pitch: number, roll: number];
  /** one large character: how far it leans (degrees) */
  tilt: number;
  /** which print of the sheet this is: its dots, its torn edges and its stickers lie a little differently in each */
  print: number;
  /** what waves have gone on by with the hits so far (cycles), how much higher they stand (of the height), and how much broader their stripes are (of one) */
  drive: number;
  swell: number;
  broad: number;
  /** how much heavier the dots of the print are: they swell where the song is loud, and a little with every low hit (0 = as they are drawn) */
  dots: number;
  /** street signs: how far the dashes of their lines have come (of the way from one to the next; null = the lines stand), and how heavy the four beats are on the one without words */
  march: number | null;
  beats: Beats;
}

/** A wall that hears nothing, and one that stands for a section (a thumbnail). */
export const AT_REST: Moves = { zoom: 1, cut: [1, 0, 0], hop: [0, 0], slip: [0, 0], trail: [0, 0], out: 0, trailInk: null, disc: 1, pose: [0, 0, 0], tilt: 0, print: 0, drive: 0, swell: 0, broad: 0, dots: 0, march: null, beats: [0, 0, 0, 0] };

/** How far each goes in full: a chorus, a hard hit, a designer who asks for it. */
export const REACH = {
  /** from one of the prints behind the picture to the next (of the height): alone on the wall, beside words that are being read, behind one character */
  trail: { alone: 0.045, beside: 0.028, letter: 0.045 },
  /** …how many there are when all the hits of a pose have fallen, and how many more by the end of the bar before a louder section */
  prints: { full: 4, lift: 1 },
  /** every second pose has the picture this much nearer… */
  near: { alone: 0.07, beside: 0.055, letter: 0.03 },
  /** …and the loudest music, from the quietest of the song… */
  loud: 0.09,
  /** …but it is never larger than this beside words */
  most: 1.2,
  /** a low hit presses it: a picture half as high as the wall has its rim moved by less than a tenth of a field (of a field) */
  press: 0.18,
  /** the plain shape behind it, over a whole pose */
  disc: 0.12,
  /** its plates out of register (of the height): in a pose, and at most on a high hit — a field changes by `light` of it (reachOf) */
  slip: { pose: 0.012, hit: 0.02, light: 0.09 },
  /** the picture's angle: at least, at most (degrees) */
  yaw: [9, 20],
  pitch: 5,
  roll: 5,
  /** a photograph's cuts: the near ones and the wide ones */
  cut: { near: [1.16, 1.26], wide: [1.04, 1.09] },
  /** a large character leans (degrees) */
  tilt: [2, 4],
  /** the threshold of the screen, between the quietest and the loudest of the song, and on a hit: together less than a tenth of the light in a field of it */
  dots: { loud: 0.05, hit: 0.025 },
  /** waves: how far a full hit moves them on (cycles), how much higher they stand in every second pose (of the height), how much broader their stripes are over a whole one (of one) */
  wave: 0.045,
  swell: 0.02,
  broad: 0.16,
} as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The inks of a sheet a second plate may be printed in. */
export type Inks = Pick<Pair, "ground" | "ink" | "accent" | "light" | "dark">;

/** Whether `c` is lighter (1) or darker (-1) than `b` on the wall; 0 where no field would tell (a tenth of the light is a change to the flash rules). */
export function lit(c: string, b: string): -1 | 0 | 1 {
  const d = luminance(c) - luminance(b);
  return d > 0.06 ? 1 : d < -0.06 ? -1 : 0;
}

/** Which way every field changes that `c` comes over (`behind`): lighter, darker; 0 where none would tell, null where some do one and some the other. */
function wayOn(c: string, behind: readonly string[]): -1 | 0 | 1 | null {
  const all = new Set(behind.map((b) => lit(c, b)));
  return all.has(1) && all.has(-1) ? null : all.has(1) ? 1 : all.has(-1) ? -1 : 0;
}

/**
 * The ink of the prints behind the picture. It is seen on everything they cover (`behind`), and it is lighter than all
 * of that or darker than all of it: thrown out, every field they cross changes the same way. `lean`: the side the
 * words beside it are on (1 = lighter than their ground), and then never the other one: a row that comes and a hit
 * must not pull the wall two ways. `letter`: the picture is one flat character in the ink `paper`, which prints in
 * that ink would swallow.
 */
export function trailOf(p: Inks, behind: readonly string[], paper: string, lean: -1 | 0 | 1 = 0, letter = false): string | null {
  const over = behind.length ? behind : [p.ground];
  const goes = (c: string) => {
    const way = wayOn(c, over);
    return way != null && !(lean && way === -lean);
  };
  const clear = (c: string) => Math.min(...over.map((b) => apart(c, b)));
  const fits = (c: string) => goes(c) && clear(c) >= 0.15;
  // (its colour first, black last; the paper's own does as well — a line parts them — but another one is better)
  const worth = (c: string) => clear(c) * (c === p.accent ? 1.3 : c === p.dark ? 0.9 : 1) * (apart(c, paper) < 0.12 ? (letter ? 0.25 : 0.7) : 1);
  const some = [p.accent, p.light, p.ink, p.dark].filter(fits);
  if (some.length) return some.reduce((a, b) => (worth(b) > worth(a) ? b : a));
  // nothing the sheet is printed with: a shade of its ground
  const shade = toHex(mixRgb(parseHex(p.ground), parseHex(p.ink), 0.35));
  return goes(shade) && clear(shade) >= 0.08 ? shade : null;
}

/**
 * How far lines may go whose two sides are these inks (of the height), so that few fields of the wall change by a tenth
 * of the light: `most` where they hardly differ, `at` of it where one is black and the other white.
 */
export const reachOf = (most: number, a: string, b: string, at: number): number => Math.min(most, at / Math.max(0.05, Math.abs(luminance(a) - luminance(b))));

/** The four ways the prints go out alone on the wall… */
const WAYS = [[0.8, 0.6], [-0.8, 0.6], [0.8, -0.6], [-0.8, -0.6]] as const;

/** …in turn, never twice the same; beside words along their edge and a little away from them; three figures, each in its own strip, up and down. */
function wayOf(n: number, seed: number, { side = 0, tall = false, copies = 1 }: Pick<MovesInput, "side" | "tall" | "copies">): readonly [number, number] {
  const at = n + Math.floor(mixUnit(`way|${seed}`) * 4);
  const up = at % 2 ? -1 : 1;
  if (copies > 1) return [0, up];
  if (side === 0) return WAYS[[0, 3, 1, 2][at % 4]];
  const away = side < 0 ? 1 : -1;
  return tall ? [0.94 * up, -0.34 * away] : [0.34 * away, 0.94 * up];
}

export interface MovesInput {
  groove: Groove | null | undefined;
  /** how this sheet stands (groove.ts `standing`) */
  stand: Stand;
  /** the time now and since when this sheet has been up, on the clock the hits are heard with (s) */
  now?: number;
  from?: number;
  /** the section's `audioReactivity`, and as much of it as the operator left */
  reactivity?: number | null;
  level?: GrooveLevel | number | null;
  style: PosterStyle;
  pair: Inks;
  /** the picture has the wall to itself: nothing is sung */
  alone: boolean;
  /** one character is the picture */
  letter?: boolean;
  /** everything the prints behind the picture cover, and the picture's paper */
  behind?: readonly string[];
  paper?: string;
  /** the plain shape behind it (null = none) */
  shape?: string | null;
  /** where the words are: -1 left (over the picture on a tall wall), 1 right, 0 none beside it */
  side?: number;
  tall?: boolean;
  copies?: number;
  /** the wall's: the fields of the flash rules are as large as its longer side makes them */
  aspect?: number;
  /** changes with every sheet */
  seed: number;
}

/** Everything of the picture that moves with the music on this sheet, now. */
export function movesOf(m: MovesInput): Moves {
  const g = m.groove;
  const k = amountOf(m.reactivity, m.level);
  if (!g || k <= 0) return AT_REST;
  const s = m.stand;
  const press = clamp(g.press, 0, 1) * k;
  const knock = clamp(g.knock, -1, 1) * k;
  const lift = clamp(g.lift, 0, 1) * k;
  const out = clamp(s.out, 0, 1) * k;
  // (from the middle of the song's own range: smaller where it is quiet, larger where it is loud; the same as long as a pose stands)
  const loud = (clamp(s.loud, 0, 1) - 0.5) * k;
  const lamps = m.style === "matrix";
  // (each time to the other side, never twice the same)
  const n = s.n;
  const side = n % 2 ? 1 : -1;
  const at = (what: string) => mixUnit(`${what}|${m.seed}|${n}`);
  const swing = n > 0 ? clamp(s.swing, 0, 1) * k : 0;
  const near = side > 0 ? swing : 0;
  const p = m.pair;
  const kind = m.letter ? "letter" : m.alone ? "alone" : "beside";

  // what is thrown out from behind the picture, and with it the shape behind it: all of it one way
  const lean = m.side ? lit(p.ink, p.ground) : 0;
  const behind = m.behind?.length ? m.behind : [p.ground];
  const paper = m.letter ? p.ink : (m.paper ?? p.light);
  const trailInk = lamps ? p.light : trailOf(p, behind, paper, lean, m.letter);
  const step = trailInk ? REACH.trail[kind] : 0;
  const way = wayOf(n, m.seed, m);
  const goes = (trailInk ? wayOn(trailInk, behind) : 0) || lean;
  const more = m.shape && goes && lit(m.shape, p.ground) === -goes ? -1 : 1;
  const grown = more * (out + (REACH.prints.lift / REACH.prints.full) * lift);

  const field = 1 / gridSize(m.aspect ?? 16 / 9).rows;
  const zoom = 1 + REACH.near[kind] * near + REACH.loud * (m.letter ? 0.4 : 1) * loud + REACH.press * field * (m.letter ? 0.5 : 1) * press;
  const nearer = (r: readonly [number, number]) => lerp(1, lerp(r[0], r[1], at("near")), swing);
  const aside = reachOf(REACH.slip.hit, paper, p.ground, REACH.slip.light * field) * knock;
  const off = side * REACH.slip.pose * swing;
  return {
    zoom: lamps ? 1 : m.alone ? zoom : Math.min(zoom, REACH.most),
    cut: swing > 0 ? [nearer(side > 0 ? REACH.cut.near : REACH.cut.wide), at("aside") * 2 - 1, at("above") * 2 - 1] : [1, 0, 0],
    // (a picture of lamps has nothing between two of them)
    hop: lamps && swing > 0 ? [side, 0] : [0, 0],
    slip: lamps ? [0, 0] : [off + aside, -0.6 * (Math.abs(off) + Math.abs(aside))],
    trail: [way[0] * step, way[1] * step],
    out: step > 0 ? REACH.prints.full * out + REACH.prints.lift * lift : 0,
    trailInk,
    disc: 1 + REACH.disc * grown + 0.08 * loud,
    pose: swing > 0 ? [side * lerp(REACH.yaw[0], REACH.yaw[1], at("yaw")) * swing, (at("pitch") * 2 - 1) * REACH.pitch * swing, -side * (0.4 + 0.6 * at("roll")) * REACH.roll * swing] : [0, 0, 0],
    tilt: swing > 0 ? side * lerp(REACH.tilt[0], REACH.tilt[1], at("tilt")) * swing : 0,
    print: n,
    // (the phase the hits have added up to: times a share that changes, it would run through half a wave at once)
    drive: REACH.wave * g.drive,
    swell: REACH.swell * near,
    broad: m.shape ? REACH.broad * grown : 0,
    dots: lamps ? 0 : REACH.dots.loud * loud + REACH.dots.hit * press,
    march: marched(g.drive),
    beats: beatsOf({ recent: g.recent, now: m.now ?? 0, start: m.from ?? -Infinity, amount: k, lift: g.lift }),
  };
}
