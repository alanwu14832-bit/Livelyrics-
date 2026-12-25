// 雕塑畫面: how the piece follows the song. One scene in four states — it rests (verse), it gathers (the
// way to a chorus), it opens in one gesture (the chorus, once), it comes back down — as one continuous
// curve over the whole song, so any moment looks the same however it was reached (playing, seeking, the
// export). The big moves belong to the sections; the music's own signals stir the reflections. With the beat (律動,
// stage/camera.ts) the piece swings a few degrees over and back, the light that runs through its metal goes on by a hand's
// width, and with every hit its lamps burn up, its folds open a little and the air around it lights up.

import type { CameraDraw } from "../camera";
import { hashString } from "../motif";
import { LINE_PICKUP_SECONDS } from "../../timeline";
import type { DesignPlan, SectionDesign, SectionKind } from "../../types";

export interface MonumentState {
  /** the slow phase, in turns (everything periodic in the form and the room repeats after one) */
  phase: number;
  /** 0 gathered and dim … 1 open: the chorus */
  open: number;
  /** where the running light is along the piece, in turns */
  wave: number;
  /** the lamps, 0..1 */
  lit: number;
  /** 0..1: the light goes round behind it (bridge, breakdown): an outline and a rim */
  back: number;
  /** 0..1: the air lights up as a chorus opens, and clears again over the next seconds */
  surge: number;
  /** a small swell with the music, 0..1 */
  kick: number;
  /** the large lamp's swing across the piece (it travels as the piece opens) */
  swing: number;
  /** 0..1 how much of the far piece shows */
  far: number;
  /** 0..1: how much the last hit still burns in the lamps and in the light that runs through the metal */
  hit: number;
  /** how far the beat has turned the piece, degrees: to one side with one beat, to the other with the next */
  turn: number;
}

/** What the sections decide (the rest comes from the clocks). */
export interface MonumentPose {
  open: number;
  lit: number;
  back: number;
  surge: number;
}

/** One turn of the slow phase, in seconds of the scene clock. */
export const PHASE_SECONDS = 22;
/** What the beat and the hits do to the piece: how far it swings (degrees), how much brighter its lamps burn, how far it opens, how much of the air lights up. */
export const STRUCK = { turn: 3, lamps: 0.45, open: 0.04, air: 0.34 } as const;

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const ease = (x: number) => {
  const u = clamp01(x);
  return Math.min(1, u * u * u * (u * (u * 6 - 15) + 10));
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

type Sec = Pick<SectionDesign, "id" | "kind" | "start" | "end" | "energy">;

const isPeak = (k: SectionKind) => k === "chorus" || k === "solo";

/** Where a section settles when nothing around it is known (a cue, live mode). */
export function settledPose(kind: SectionKind, energy = 0.5): MonumentPose {
  const e = clamp01(energy);
  switch (kind) {
    case "chorus":
      return { open: 0.86 + 0.14 * e, lit: 1, back: 0, surge: 0 };
    case "solo":
      return { open: 0.68 + 0.18 * e, lit: 1, back: 0, surge: 0 };
    case "pre-chorus":
      return { open: 0.3 + 0.12 * e, lit: 0.95, back: 0, surge: 0 };
    case "bridge":
      return { open: 0.16 + 0.16 * e, lit: 0.85, back: 0.8, surge: 0 };
    case "breakdown":
      return { open: 0.03, lit: 0.62, back: 1, surge: 0 };
    case "interlude":
      return { open: 0.1 + 0.18 * e, lit: 0.85, back: 0.15, surge: 0 };
    case "intro":
      return { open: 0.03, lit: 0.7, back: 0.35, surge: 0 };
    case "outro":
      return { open: 0.02, lit: 0.6, back: 0.3, surge: 0 };
    default:
      return { open: 0.05 + 0.13 * e, lit: 0.84, back: 0, surge: 0 };
  }
}

interface Leg {
  start: number;
  end: number;
  at(t: number): MonumentPose;
}

/** How long the chorus takes to open, and the fall after it. */
export const RELEASE_SECONDS = [1.3, 2.4] as const;
/** The lit air after the opening: down to a third in this many seconds. */
const CLEAR_SECONDS = 3.4;
export const DECAY_SECONDS = [2.6, 6.5] as const;

export interface MonumentTrack {
  at(t: number): MonumentPose;
  legs: number;
  /** a section that goes round by itself, or null where it has no place in the song's curve */
  round(s: Sec): { at(t: number): MonumentPose } | null;
}

/**
 * The song's curve. Every leg starts where the one before it ended, so there is never a step; a chorus
 * opens once and holds, the last one opens furthest; what leads into a chorus gathers toward it.
 */
export function monumentTrack(sections: readonly Sec[]): MonumentTrack {
  const list = sections.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start);
  const choruses = list.filter((s, i) => s.kind === "chorus" && list[i - 1]?.kind !== "chorus").length;
  // which chorus each section is, or comes after
  let n = 0;
  const nth = list.map((s, i) => (s.kind === "chorus" && list[i - 1]?.kind !== "chorus" ? ++n : n));
  /** How section `i` goes when it begins from `a`, after a section of the kind `before`. */
  const goes = (i: number, a: MonumentPose, before: SectionKind | undefined): ((t: number) => MonumentPose) => {
    const s = list[i];
    const len = s.end - s.start;
    const rest = settledPose(s.kind, s.energy);
    const next = list[i + 1]?.kind;
    if (isPeak(s.kind)) {
      // each chorus opens a little further than the one before; the last is the widest
      const top = s.kind === "chorus" ? (choruses <= 1 ? 1 : lerp(0.86, 1, (nth[i] - 1) / (choruses - 1))) : rest.open;
      const again = before != null && isPeak(before);
      const T = again ? Math.min(len * 0.5, 3) : Math.min(Math.max(len * 0.16, RELEASE_SECONDS[0]), RELEASE_SECONDS[1], len * 0.6);
      return (t) => {
        const u = t - s.start;
        const k = ease(u / T);
        // open, it breathes: slowly, and less than the eye would call a movement of its own
        const breath = u > T ? 0.022 * (1 - Math.cos(((u - T) / 7.5) * Math.PI * 2)) * ease((u - T) / 3) : 0;
        // the air takes the light with the gesture, then clears: the words and the black come back
        const air = (again ? 0.6 : 1) * k * Math.exp(-Math.max(0, u - T) / CLEAR_SECONDS);
        return { open: clamp01(lerp(a.open, top, k) - breath), lit: lerp(a.lit, 1, k), back: lerp(a.back, 0, k), surge: Math.max(air, a.surge * (1 - k)) };
      };
    } else {
      const fell = before != null && isPeak(before);
      const T = fell ? Math.min(Math.max(len * 0.35, DECAY_SECONDS[0]), DECAY_SECONDS[1], len * 0.85) : Math.min(4, len * 0.5);
      const leads = next === "chorus" || next === "solo";
      // a pre-chorus gathers all the way; a verse that runs straight into a chorus only at its end
      const goal = leads ? (s.kind === "pre-chorus" ? 0.46 : 0.33) : s.kind === "pre-chorus" ? rest.open : null;
      const span = goal == null ? 0 : s.kind === "pre-chorus" ? len : Math.min(9, len * 0.4);
      const out = s.kind === "outro" && i === list.length - 1;
      return (t) => {
        const u = t - s.start;
        const k = ease(u / T);
        // the fall is quick at first and long at the end
        const f = fell ? 1 - Math.pow(1 - clamp01(u / T), 2.6) : k;
        const settled = s.kind === "pre-chorus" ? Math.min(rest.open, 0.16) : rest.open;
        let open = lerp(a.open, settled, fell ? lerp(k, f, 0.6) : k);
        if (goal != null && span > 0) {
          const g = clamp01((t - (s.end - span)) / span);
          open = lerp(open, Math.max(goal, settled), g * g * (1.6 - 0.6 * g));
        }
        let lit = lerp(a.lit, leads ? lerp(rest.lit, 0.97, clamp01((t - (s.end - Math.max(span, 0.001))) / Math.max(span, 0.001))) : rest.lit, k);
        if (out) lit *= 1 - 0.55 * ease((t - (s.end - Math.min(8, len * 0.7))) / Math.min(8, len * 0.7));
        return { open: clamp01(open), lit, back: lerp(a.back, rest.back, k), surge: a.surge * Math.exp(-Math.max(0, u) / 1.2) };
      };
    }
  };
  const legs: Leg[] = [];
  let from: MonumentPose = { ...settledPose("intro"), open: 0, lit: 0.45 };
  list.forEach((s, i) => {
    const at = goes(i, from, list[i - 1]?.kind);
    legs.push({ start: s.start, end: s.end, at });
    from = at(s.end);
  });
  const rounds = new Map<Sec, { at(t: number): MonumentPose }>();
  return {
    legs: legs.length,
    round(s) {
      const i = list.indexOf(s);
      if (i < 0) return null;
      let own = rounds.get(s);
      if (!own) {
        // (it comes after itself: it begins as it ended, whatever it had come from)
        const at = goes(i, goes(i, settledPose(s.kind, s.energy), s.kind)(s.end), s.kind);
        own = { at: (t) => at(Math.min(s.end, Math.max(s.start, Number.isFinite(t) ? t : s.end))) };
        rounds.set(s, own);
      }
      return own;
    },
    at(t) {
      if (!legs.length) return settledPose("verse");
      const x = Number.isFinite(t) ? t : 0;
      let leg = legs[0];
      for (const l of legs) {
        if (l.start <= x) leg = l;
        else break;
      }
      return leg.at(Math.min(leg.end, Math.max(leg.start, x)));
    },
  };
}

const tracks = new WeakMap<object, MonumentTrack>();

/**
 * How long before its bar line a section may be on, and how long after its end: its first line may be sung that early
 * (`LINE_PICKUP_SECONDS`), and one that is cued by hand brings its section with it. The song is there all the same: the
 * piece gathers through the pickup and opens with the bar.
 */
const EARLY = LINE_PICKUP_SECONDS + 0.1;
const LATE = 0.75;

/**
 * The pose for this moment. `index` is the section on stage: when song time is not in it (a cue, live
 * mode without the track) the piece takes that section's settled pose and the stage's own section
 * transition carries it there. `kept`: the operator has it go round (循環段落) or holds it there (保持段落). It
 * comes after itself then, so that it does not fall shut at every seam of a loop, and wherever else the
 * song's clock runs in the meantime, the piece stays as the section left it.
 */
export function monumentPose(plan: Pick<DesignPlan, "sections">, index: number | null, t: number, kept = false): MonumentPose {
  const sections = plan.sections ?? [];
  const s = index != null ? sections[index] : undefined;
  let track = tracks.get(sections);
  if (!track) {
    track = monumentTrack(sections);
    tracks.set(sections, track);
  }
  if (s && kept) return (track.round(s) ?? { at: () => settledPose(s.kind, s.energy) }).at(t);
  if (s && (t < s.start - EARLY || t > s.end + LATE)) return settledPose(s.kind, s.energy);
  return track.at(t);
}

/** The beats as something struck goes through them: most of the way in the first third of each, then it waits for the next. */
export function stepped(beats: number): number {
  const whole = Math.floor(beats);
  const left = 1 - (beats - whole);
  return whole + 1 - left * left * left;
}

/** The whole state of a frame: the pose, the scene clock, the beats, and what the music stirs. `hits`: how hard the last ones still press, how far they have turned the light and which way the beat has sent the piece. */
export function monumentState(pose: MonumentPose, c: { clock: number; beats: number; energy: number; bass: number; seed: number; hits?: Pick<CameraDraw, "low" | "high" | "share" | "turn" | "sway"> | null }): MonumentState {
  const low = clamp01(c.hits?.low ?? 0);
  const high = clamp01(c.hits?.high ?? 0);
  const hit = Math.max(low, 0.7 * high);
  const share = clamp01(c.hits?.share ?? 0);
  const phase = (c.clock / PHASE_SECONDS) % 1;
  const now = clamp01(pose.open);
  // the far piece is there now and then: it comes and goes over about a minute
  const drift = 0.5 + 0.5 * Math.sin(((c.clock / (PHASE_SECONDS * 2.6)) % 1) * Math.PI * 2 + (c.seed % 628) / 100);
  return {
    phase: phase < 0 ? phase + 1 : phase,
    // (between the hits it stands a little less open than its section has it, so that there is somewhere to go)
    open: now * (1 - share * STRUCK.open * (1 - hit)),
    // one run of light every two bars, arriving with the beat, and where the music is answered going on with every one of them
    wave: ((((c.beats + share * (stepped(c.beats) - c.beats)) / 8) % 1) + 1) % 1,
    lit: pose.lit,
    back: pose.back,
    surge: clamp01(pose.surge + STRUCK.air * hit),
    kick: clamp01(clamp01(0.55 * c.energy + 0.45 * c.bass) * 0.8 + 0.3 * low),
    swing: lerp(-0.13, 0.13, now) + 0.012 * (c.hits?.turn[0] ?? 0),
    far: (0.18 + 0.62 * now) * (0.35 + 0.65 * drift),
    hit,
    turn: STRUCK.turn * Math.min(1.2, Math.max(-1.2, c.hits?.sway ?? 0)),
  };
}

/** A seamless loop of `seconds`: one turn of the phase, whole runs of light, and a curve that returns. */
export type LoopKind = "quiet" | "chorus" | "phrase";
export function loopPose(kind: LoopKind, u: number): MonumentPose {
  const x = ((u % 1) + 1) % 1;
  if (kind === "quiet") return { open: 0.08 + 0.03 * Math.sin(x * Math.PI * 2), lit: 0.86, back: 0, surge: 0 };
  if (kind === "chorus") return { open: 0.95 + 0.03 * Math.sin(x * Math.PI * 2), lit: 1, back: 0, surge: 0 };
  const build = 0.46 * ease((x - 0.22) / 0.32);
  const release = 0.54 * ease((x - 0.54) / 0.13);
  const down = 1 - ease((x - 0.74) / 0.25);
  const air = ease((x - 0.54) / 0.13) * Math.exp(-Math.max(0, x - 0.67) / 0.14) * down;
  return { open: clamp01(0.03 + 0.97 * (build + release) * down), lit: 0.86 + 0.14 * clamp01((build + release) * down), back: 0, surge: air };
}

/** The state of a loop file at u (0..1): one turn of everything slow, `waves` whole runs of light, no music in it. */
export function loopState(kind: LoopKind, u: number, waves: number): MonumentState {
  const x = ((u % 1) + 1) % 1;
  const pose = loopPose(kind, x);
  return {
    phase: x,
    open: pose.open,
    wave: (x * Math.max(1, Math.round(waves))) % 1,
    lit: pose.lit,
    back: pose.back,
    surge: pose.surge,
    kick: 0.15,
    swing: lerp(-0.13, 0.13, pose.open),
    far: (0.18 + 0.62 * pose.open) * (0.68 + 0.32 * Math.sin(x * Math.PI * 2)),
    hit: 0,
    turn: 0,
  };
}

/** How long a loop file can be: whole bars of the song (four beats), the ones nearest to 8–12 s first. */
export function loopLengths(bpm: number | null | undefined): { bars: number; seconds: number }[] {
  const beat = 60 / (typeof bpm === "number" && bpm > 30 && bpm < 300 ? bpm : 96);
  const all = [2, 4, 8, 16].map((bars) => ({ bars, seconds: Math.round(bars * 4 * beat * 1000) / 1000 })).filter((l) => l.seconds >= 4 && l.seconds <= 34);
  return all.sort((a, b) => Math.abs(Math.log(a.seconds / 10)) - Math.abs(Math.log(b.seconds / 10)));
}

export const monumentSeed = (id: string) => hashString(id) % 100000;
