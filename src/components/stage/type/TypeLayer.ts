// The stage's type layer (字體藝術): which lines are on screen (the current one entering or
// holding, the previous ones still leaving — lines overlap briefly for continuity), their
// compositions (cached per layout key), the clock of each (entrances land on the line start,
// snapped to the beat for voices that cut on it; live-cued untimed lines play from the cue),
// painting them into the plates canvas and the TypeDraw for the GL type pass. Without WebGL it
// paints real colours into a canvas of its own in the DOM.
//
// The same class runs in the live StageEngine (now = performance.now()) and in the export's
// OfflineStage (now = song time), so a frame depends only on what the clock says.
//
// The type is pixels, so the current line's text is also kept in a visually hidden element of the
// stage (screen readers, and a test reading the page): data-recipe / data-voice say how it is set.

import { barAt, barsOf } from "@/lib/audio/bars";
import { beatAt, beatStarts } from "@/lib/stage/media/model";
import { parseHex, type RGB } from "@/lib/stage/color";
import type { TypeDraw } from "@/lib/stage/gl/renderer";
import { isTimed, type StageState } from "@/lib/stage/protocol";
import { changeElapsed } from "@/lib/stage/change";
import { resolveLineDesign, type StageLook } from "@/lib/stage/resolve";
import { transformHex, type ActiveSafety } from "@/lib/stage/safety";
import { lineSpan } from "@/lib/timeline";
import { normalizeOutput } from "@/lib/output";
import { titleLayoutKey } from "@/lib/title-material";
import { compositionUniforms, mergeUniforms, type TypeClock } from "@/lib/type/animate";
import { ORNAMENT_CHARS } from "@/lib/type/compose";
import { EMPTY_BOX, pieceBox, unionBox, type Box, type CanvasSpec, type Composition } from "@/lib/type/model";
import { sheetEnd } from "@/lib/poster/state";
import { posterViewOf } from "@/lib/poster/view";
import { fieldFoot } from "@/lib/poster/frame";
import { beatsOf, signsOf } from "@/lib/poster/signs";
import { lanesOf, stripColor, stripsOf } from "@/lib/poster/strips";
import { amountOf, shareOf, type Groove } from "@/lib/stage/groove";
import { BOIL_FPS, boiled, boils, coveredRows, holdSheet, partAt, partsUp, posterEdges, type SheetClock, type SheetHeld } from "@/lib/type/poster";
import { composeProjectLine } from "@/lib/type/prepare";
import { hasTypeSystem, resolveSystem } from "@/lib/type/resolve";
import { aheadOf, lightsKey, lightsOf, litByVoice, type Lights } from "@/lib/type/sung";
import { SEAL_COLOR } from "@/lib/type/vocab";
import type { AudioAnalysis, Project, ProjectOutput } from "@/lib/types";
import { TITLE_CARD_INDEX, TITLE_CARD_SCALES, titleCardEnabled, titleCardLine, titleCardShowing, titleCardText, titleCardWindow } from "@/lib/type/title-card";
import { loadFaces, resolveFamilies, type TypeFamilies } from "./fonts";
import { TypePainter, type PaintItem } from "./TypePainter";

export interface TypeLayerFrame {
  project: Project;
  state: StageState;
  /** song time, seconds */
  t: number;
  /** …and the time the state was read at, which is what says whether the title card is up (live: a little before `t`; default `t`) */
  read?: number;
  /** Date.now() (live) or song time in ms (export) */
  nowEpoch: number;
  /** performance.now() (live) or song time in ms (export) */
  now: number;
  look: StageLook;
  visible: boolean;
  safety: ActiveSafety;
  /** the live beat when the song has no analysis grid */
  liveBeat?: { phase: number; index: number } | null;
  /** canvas px of the drawing buffer */
  width: number;
  height: number;
  output: ProjectOutput;
  /** compose without the editor's edits (A/B) */
  generated?: boolean;
  /** a still picture is being made (a file, or the layout editor's stopped preview): a 音樂祭看板 sheet is shown complete, whichever of its parts the voice has reached */
  whole?: boolean;
  /** 律動 (round 46): what the music does to the wall now; null = it hears nothing */
  groove?: Groove | null;
  /** …and as much of it (0–1) as the operator leaves (default: the song's setting; the live stage slides from one to the other) */
  share?: number | null;
  /** …and the time now on the clock it is heard with (s), where that is not the song's (`t`): a band's */
  heardAt?: number;
  /**
   * Round 12: the section transition running this frame (the shaders' code, progress 0–1, the
   * section's start in song time and the transition's length), so the words that enter with the
   * section are revealed by the same event; null = none. `arrives` (round 46, change.ts): the new
   * picture lands on the first beat, and the old words go with the old one.
   */
  transition?: { kind: number; progress: number; sectionStart: number; seconds: number; arrives: boolean } | null;
}

/**
 * Whether a line enters with a section boundary (and so should take the section's transition):
 * a timed line that starts at or after the boundary (a beat snap may pull it a little earlier),
 * or a cued line whose cue fell inside the transition.
 */
export function entersWithSection(line: { enterAt: number | null; cueAt: number }, tr: { sectionStart: number; seconds: number }, nowEpoch: number): boolean {
  if (line.enterAt != null) return line.enterAt >= tr.sectionStart - 0.35 && line.enterAt <= tr.sectionStart + tr.seconds;
  return (nowEpoch - line.cueAt) / 1000 <= tr.seconds;
}

interface Active {
  index: number;
  key: string;
  comp: Composition;
  /** the song it was read from: with its words moved (歌詞偏移) it came up at another moment */
  of: Project;
  /** song time of the entrance (timed lines), or null: the cue clock */
  enterAt: number | null;
  cueAt: number;
  exitAt: number | null;
  /** seconds its exit takes (a line in the way of the next one hurries, handOver) */
  exitDur: number;
  /** seconds the entrance waits for an outgoing line it would overlap (M6: no line drawn over another) */
  delay: number;
  /** it came up inside a section change with nothing else on the wall: the change reveals it */
  revealed: boolean;
  /** 音樂祭看板: the sheet that is up (a long line has two); 電影感: the line, for its words that light up with the voice */
  sheet?: SheetHeld;
  /** 電影感: when its words light up, seconds from `start` (worked out once, and again when the song is changed) */
  lights?: { of: Project; start: number; at: Lights | null };
  /** …and how far they were when it was drawn last: it leaves as it stood, or the words nobody had sung yet would flare up on their way out */
  lit?: PaintItem["lights"];
}

/** A player that seeks says for a moment that it stands still: a stop counts once it has lasted this long (ms). */
const STOPPED = 250;

/** Two compositions' drawn bounds overlap (more than a touch). */
export function boundsOverlap(a: Composition, b: Composition): boolean {
  const p = a.bounds;
  const q = b.bounds;
  if (!(p.w > 0 && p.h > 0 && q.w > 0 && q.h > 0)) return false;
  const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
  const h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
  if (w <= 0 || h <= 0) return false;
  return w * h > 0.04 * Math.min(p.w * p.h, q.w * q.h);
}

/**
 * A line in the way of the next one is off the wall within this many seconds, whatever its exit takes on its own. With
 * twice as long it went dark in two steps, a drum's answer lit up between them, and one line taking over from another
 * was four changes of the wall's light: all that the flash limit has for a second.
 */
const HURRY = 0.15;
/** The next one starts when this much of that is over. */
const HAND_OVER = 0.6;

/**
 * One line takes the place of another. Where the two would be drawn over each other the old one hurries off, and the
 * new one, which is being sung now, starts when it is all but gone, a tenth of a second later; lines that do not meet do
 * not wait. (Until round 46 the new one waited for the rest of the old one's exit, up to 0.6 s: the words of a chorus
 * came well after the voice.)
 * `gone`: how much of the old line's exit is over, 0–1.
 */
export function handOver(incoming: Composition, leaving: Composition, gone: number): { exitDur: number; wait: number } {
  if (!boundsOverlap(incoming, leaving)) return { exitDur: leaving.exitDur, wait: 0 };
  const exitDur = Math.min(leaving.exitDur, HURRY);
  const left = (1 - clamp01(gone)) * exitDur;
  return { exitDur, wait: left > 0.06 ? left * HAND_OVER : 0 };
}

/** The picture of a new section is arriving, or has just been cut to: the words of the one before are not kept over it. */
function arriving(f: TypeLayerFrame): boolean {
  if (f.transition) return f.transition.arrives;
  const { change, section, sectionIndex } = f.look;
  const since = isTimed(f.state) && section && sectionIndex ? f.t - section.start : -1;
  return change.seconds === 0 && since >= 0 && since < HURRY;
}

/** …and that is just now. A line the last section's singer holds over the bar is relieved later in the change, off the beat: the light goes from the one to the other as between any two lines. */
const justArrived = (f: TypeLayerFrame): boolean => arriving(f) && (!f.transition || changeElapsed(f.transition.progress, f.transition.seconds, true) < HURRY);

export { beatStarts };

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : Number.isFinite(x) ? x : 0);
const ease = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** The nearest beat to t within the window a card may snap to (a little early rather than late). */
export function snapToBeat(analysis: AudioAnalysis | null, t: number): number {
  const beats = analysis?.beats;
  if (!beats || beats.length < 2) return t;
  let lo = 0;
  let hi = beats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  let best = t;
  let bestD = Infinity;
  for (const k of [lo - 1, lo]) {
    const b = beats[k];
    if (b == null) continue;
    const d = b - t;
    if (d >= -0.14 && d <= 0.08 && Math.abs(d) < bestD) {
      bestD = Math.abs(d);
      best = b;
    }
  }
  return best;
}

/** The box (canvas px) of the display words of these compositions — giant, bled and window pieces — or null. */
export function displayBox(comps: readonly Composition[]): Box | null {
  let b: Box = { ...EMPTY_BOX };
  for (const c of comps) {
    for (const p of c.pieces) {
      if (!p.glyphs.length || p.echo) continue;
      if (p.role !== "giant" && !p.window) continue;
      b = unionBox(b, pieceBox(p));
    }
  }
  return b.w > 0 && b.h > 0 ? b : null;
}

/**
 * AI 背景圖: the box of every word these compositions draw — the readable glyphs and the display words
 * (giant, bled, window) — as fractions of a W × H canvas (x0, y0, x1, y1; y down), or null.
 */
export function wordsBox(comps: readonly Composition[], W: number, H: number): [number, number, number, number] | null {
  let b: Box = { ...EMPTY_BOX };
  for (const c of comps) {
    if (c.readBounds.w > 0 && c.readBounds.h > 0) b = unionBox(b, c.readBounds);
    const d = displayBox([c]);
    if (d) b = unionBox(b, d);
  }
  if (!(b.w > 0 && b.h > 0) || !(W > 0) || !(H > 0)) return null;
  const x0 = Math.max(0, b.x / W);
  const y0 = Math.max(0, b.y / H);
  const x1 = Math.min(1, (b.x + b.w) / W);
  const y1 = Math.min(1, (b.y + b.h) / H);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

export class TypeLayer {
  private painter: TypePainter;
  private current: Active | null = null;
  /** what of the current line is on the wall: all of it, or (音樂祭看板) the sheet of a long line that is up */
  private shown: Composition | null = null;
  /** The picture of a new section has just arrived: the words of the one before are gone with the old picture, and nothing of them fades (`justArrived`). */
  arrives = false;
  private leaving: Active[] = [];
  private cache = new Map<string, Composition>();
  private visibleAmt = 1;
  private lastNow = 0;
  /** when the song was last running (this layer's clock, ms) */
  private playedAt = -Infinity;
  private familiesKey = "";
  private families: TypeFamilies | null = null;
  private fontToken = 0;
  private version = 0;
  private domMode = false;
  private dom: HTMLCanvasElement | null = null;
  private failed = new Set<string>();
  private staticKey = "";
  private liveBeatN = 0;
  private lastLivePhase = 0;
  private charsKey = "";
  /** the current line's text, visually hidden */
  private text: HTMLElement | null = null;
  private textKey = "";
  /** the output canvas the compositions are laid out for (the hidden text's display box is in its fractions) */
  private canvasSize = { width: 1920, height: 1080 };

  constructor(
    private readonly host: HTMLElement,
    private readonly before: Element | null = null,
  ) {
    this.painter = new TypePainter();
    if (typeof document !== "undefined") {
      const el = document.createElement("div");
      el.className = "type-layer-text";
      Object.assign(el.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap", pointerEvents: "none", margin: "-1px", padding: "0", border: "0" });
      el.setAttribute("data-type-layer", "");
      host.append(el);
      this.text = el;
    }
  }

  /** Mirror the current composition's line in the hidden text element. */
  private syncText(project: Project) {
    const el = this.text;
    if (!el) return;
    const cur = this.visibleAmt > 0.02 ? this.current : null;
    // the card's "line" is the title (its index is not a lyric's)
    const cardText = cur && cur.index === TITLE_CARD_INDEX ? titleCardText(project) : null;
    const line = cardText ? { text: cardText.title } : cur ? project.lyrics?.lines?.[cur.index] : undefined;
    const comp = cur ? (this.shown ?? cur.comp) : null;
    const key = cur && comp && line ? `${cur.index}|${comp.recipe}|${comp.voice}|${line.text}|${comp.poster ? comp.key : ""}` : "";
    if (key === this.textKey) return;
    this.textKey = key;
    el.textContent = line?.text ?? "";
    if (cur && comp) {
      el.dataset.recipe = comp.recipe;
      el.dataset.voice = comp.voice;
      el.dataset.line = String(cur.index);
      // the display word's box as fractions of the canvas (x0, y0, x1, y1; y down): the legibility check measures it apart
      const db = displayBox([comp]);
      const W = this.canvasSize.width || 1920;
      const H = this.canvasSize.height || 1080;
      if (db) el.dataset.display = [db.x / W, db.y / H, (db.x + db.w) / W, (db.y + db.h) / H].map((v) => Math.min(1.2, Math.max(-0.2, v)).toFixed(4)).join(",");
      else delete el.dataset.display;
      // …and everything the line draws (the legibility check's picture is measured outside it)
      const b = comp.bounds;
      if (b.w > 0 && b.h > 0) el.dataset.bounds = [b.x / W, b.y / H, (b.x + b.w) / W, (b.y + b.h) / H].map((v) => Math.min(1.2, Math.max(-0.2, v)).toFixed(4)).join(",");
      else delete el.dataset.bounds;
      // round 27: the readable glyphs' box — what the scene program's wordsMask / knockout clears (uTypeBox)
      const rb = comp.readBounds;
      if (rb.w > 0 && rb.h > 0) el.dataset.read = [rb.x / W, rb.y / H, (rb.x + rb.w) / W, (rb.y + rb.h) / H].map((v) => Math.min(1.2, Math.max(-0.2, v)).toFixed(4)).join(",");
      else delete el.dataset.read;
    } else {
      delete el.dataset.recipe;
      delete el.dataset.voice;
      delete el.dataset.line;
      delete el.dataset.display;
      delete el.dataset.bounds;
      delete el.dataset.read;
    }
  }

  /** WebGL is missing or lost: paint real colours into a canvas in the DOM instead. */
  setDomMode(on: boolean) {
    if (on === this.domMode) return;
    this.domMode = on;
    this.staticKey = "";
    if (on && !this.dom) {
      const c = document.createElement("canvas");
      Object.assign(c.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
      c.setAttribute("aria-hidden", "true");
      if (this.before && this.before.parentNode === this.host) this.host.insertBefore(c, this.before);
      else this.host.append(c);
      this.dom = c;
    }
    if (this.dom) this.dom.style.display = on ? "block" : "none";
  }

  /** CSS filter for the DOM fallback (the LED safety cap without the GL pass). */
  setDomFilter(filter: string) {
    if (this.dom) this.dom.style.filter = filter;
  }

  /** Fonts finished loading: measurements and sprites are stale. */
  invalidate() {
    this.cache.clear();
    this.last = null;
    this.glyphs.clear();
    // the card's scale was chosen with the faces' metrics
    this.titleScale = null;
    this.painter.invalidate();
    this.staticKey = "";
    if (this.current) this.current.key = "";
  }

  /** Nothing on screen (another lyric mode took over). */
  clear() {
    this.current = null;
    this.leaving = [];
    this.staticKey = "";
    this.textKey = "";
    if (this.text) {
      this.text.textContent = "";
      delete this.text.dataset.recipe;
      delete this.text.dataset.voice;
      delete this.text.dataset.line;
    }
    if (this.dom) this.dom.getContext("2d")?.clearRect(0, 0, this.dom.width, this.dom.height);
  }

  /** The current line's readable text as fractions of the canvas (x0, y0, x1, y1; y down). */
  textBounds(output: ProjectOutput): [number, number, number, number] | null {
    const c = this.current ? (this.shown ?? this.current.comp) : null;
    if (!c || c.readBounds.w <= 0) return null;
    const W = output.width || 1920;
    const H = output.height || 1080;
    const b = c.readBounds;
    return [Math.max(0, b.x / W), Math.max(0, b.y / H), Math.min(1, (b.x + b.w) / W), Math.min(1, (b.y + b.h) / H)];
  }

  /**
   * AI 背景圖: everything the still must clear for the words on screen — the readable glyphs and the
   * display words (giant, bled, window) of the line entering or holding and of lines still leaving —
   * as fractions of the canvas (x0, y0, x1, y1; y down), or null when no words are on screen.
   * Computed from the compositions (no layout read).
   */
  clearBounds(output: ProjectOutput): [number, number, number, number] | null {
    return wordsBox([...this.leaving.map((a) => a.comp), ...(this.current ? [this.shown ?? this.current.comp] : [])], output.width || 1920, output.height || 1080);
  }

  /** The composition currently entering or holding (diagnostics, the editor). */
  get composition(): Composition | null {
    return this.current?.comp ?? null;
  }

  private syncFonts(project: Project) {
    const ts = project.plan?.typeSystem;
    if (!ts) return;
    const sys = resolveSystem(ts);
    const fam = resolveFamilies(this.host, sys.fonts);
    if (fam.key !== this.familiesKey) {
      this.familiesKey = fam.key;
      this.families = fam;
      this.painter.setFamilies(fam);
      this.cache.clear();
      this.charsKey = "";
    }
    // load the faces for the characters this song shows (once per lyric set and system)
    const chars = new Set<string>();
    for (const l of project.lyrics?.lines ?? []) for (const ch of `${l.text ?? ""}${l.translation ?? ""}`) chars.add(ch);
    for (const ch of `${ts.seal ?? ""}${project.meta?.title ?? ""}${titleCardEnabled(project.output) ? (project.meta?.artist ?? "") : ""}0123456789「」﹁﹂—CHORUSVERSEBRIDGEINTROUTLPEAKDWN${posterViewOf(project.plan)?.glyph ?? ""}`) chars.add(ch);
    // the plan's section labels (副歌一) are drawn as ornaments
    for (const s of project.plan?.sections ?? []) for (const ch of s.label ?? "") chars.add(ch);
    chars.delete(" ");
    const text = [...chars].join("");
    const key = `${fam.key}|${sys.weight}|${text}`;
    if (key === this.charsKey || !this.families) return;
    this.charsKey = key;
    const token = ++this.fontToken;
    const weights = [...new Set([sys.weight, Math.max(500, sys.weight - 100), Math.max(500, sys.weight - 200), 700])];
    this.facesReady = false;
    void loadFaces(this.families, weights, text).then(() => {
      if (token !== this.fontToken) return;
      this.facesReady = true;
      this.invalidate();
    });
  }

  private glyphs = new Map<string, HTMLCanvasElement>();

  /** 音樂祭看板: the song's giant character as a picture for the poster pass (null until its face is loaded, or without one). */
  glyphImage(project: Project, ch: string): { source: HTMLCanvasElement; key: string } | null {
    if (!ch || !project.plan?.typeSystem) return null;
    this.syncFonts(project);
    if (!this.facesReady) return null;
    const sys = resolveSystem(project.plan.typeSystem);
    const key = `${ch}|${sys.weight}|${this.familiesKey}`;
    let c = this.glyphs.get(key);
    if (!c) {
      // (the title's characters take the wall in turn: a few are kept)
      if (this.glyphs.size > 8) this.glyphs.clear();
      this.glyphs.set(key, (c = this.painter.glyphPicture(ch, sys.weight, 1024)));
    }
    return { source: c, key };
  }
  /** the current families' faces are loaded for this song's characters */
  private facesReady = false;

  /** Wait (bounded) for the faces of this project: the export calls it before its first frame. */
  async prepare(project: Project): Promise<boolean> {
    this.syncFonts(project);
    if (!this.families || !project.plan?.typeSystem) return true;
    const sys = resolveSystem(project.plan.typeSystem);
    const chars = new Set<string>();
    for (const l of project.lyrics?.lines ?? []) for (const ch of `${l.text ?? ""}${l.translation ?? ""}`) chars.add(ch);
    for (const ch of `${project.plan.typeSystem.seal ?? ""}${project.meta?.title ?? ""}${titleCardEnabled(project.output) ? (project.meta?.artist ?? "") : ""}${ORNAMENT_CHARS}${posterViewOf(project.plan)?.glyph ?? ""}`) chars.add(ch);
    for (const s of project.plan.sections ?? []) for (const ch of s.label ?? "") chars.add(ch);
    chars.delete(" ");
    const ok = await loadFaces(this.families, [...new Set([sys.weight, Math.max(500, sys.weight - 100), Math.max(500, sys.weight - 200), 700])], [...chars].join(""), 20000);
    this.fontToken++;
    this.facesReady = true;
    this.invalidate();
    return ok;
  }

  /** 歌名字卡: the scale chosen for the current layout (see composeTitleCard). */
  private titleScale: { key: string; scale: number } | null = null;
  /**
   * 字卡質感: the layout key of the card composition `key` (a hash of the composition's own key: the
   * text, the font ids, the type system, the canvas, the scale — not the resolved CSS family names,
   * which change with every build).
   */
  private cardLayout: { key: string; layout: string } | null = null;

  /** 歌名字卡 (round 38): the title's composition while the card is due (src/lib/type/title-card.ts), else null. */
  private composeTitleCard(project: Project, t: number, lineIndex: number | null, canvas: CanvasSpec): { comp: Composition; key: string; window: [number, number] } | null {
    if (!hasTypeSystem(project.plan) || !titleCardShowing(project, t, lineIndex)) return null;
    return this.cardComposition(project, canvas);
  }

  /** The card's composition for this canvas, whatever the clock says (also 字卡質感's picture of the glyphs). */
  private cardComposition(project: Project, canvas: CanvasSpec): { comp: Composition; key: string; window: [number, number] } | null {
    const plan = project.plan;
    if (!hasTypeSystem(plan)) return null;
    const window = titleCardWindow(project);
    const text = titleCardText(project);
    if (!window || !text) return null;
    const duration = project.meta?.duration || project.analysis?.duration || 0;
    // the largest of the card's scales whose drawing stays inside the lyric safe area (found once per layout)
    const safe = canvas.safe;
    const rect = { x0: canvas.width * (safe?.left ?? 0), y0: canvas.height * (safe?.top ?? 0), x1: canvas.width * (1 - (safe?.right ?? 0)), y1: canvas.height * (1 - (safe?.bottom ?? 0)) };
    const scaleKey = `${posterViewOf(plan) ? "poster" : ""}|${this.familiesKey}|${canvas.width}x${canvas.height}|${rect.x0},${rect.y0},${rect.x1},${rect.y1}|${text.title}|${text.artist}|${plan.typeSystem.generation ?? 0}`;
    const composeAt = (scale: number) => composeProjectLine(titleCardLine(plan, text, window, scale).plan, titleCardLine(plan, text, window, scale).lines, 0, canvas, this.painter.measure, { duration, songTitle: "", generated: false });
    if (this.titleScale?.key !== scaleKey) {
      let chosen = 1;
      // (a poster's card fills its part of the wall by itself)
      for (const scale of posterViewOf(plan) ? [1] : TITLE_CARD_SCALES) {
        const b = composeAt(scale)?.comp.bounds;
        if (b && b.x >= rect.x0 - 1 && b.y >= rect.y0 - 1 && b.x + b.w <= rect.x1 + 1 && b.y + b.h <= rect.y1 + 1) {
          chosen = scale;
          break;
        }
      }
      this.titleScale = { key: scaleKey, scale: chosen };
    }
    const r = composeAt(this.titleScale.scale);
    if (!r) return null;
    const key = `title|${r.key}|${this.familiesKey}`;
    if (this.cardLayout?.key !== key) this.cardLayout = { key, layout: titleLayoutKey(r.key) };
    const hit = this.cache.get(key);
    if (hit) return { comp: hit, key, window };
    if (this.cache.size > 96) this.cache.clear();
    this.cache.set(key, r.comp);
    return { comp: r.comp, key, window };
  }

  /**
   * 字卡質感 (round 39): the title card's letters as the model is shown them — the settled layout the
   * stage draws, the ink plate only, white on black, squeezed into `width` × `height` (the shape the
   * model answers in; the stage stretches the answer back over the frame). `key` is the layout key
   * the material is stored under. Call `prepare` first (the faces must be loaded: the layout depends
   * on their metrics). Null when the song has no card.
   */
  titleGlyphs(project: Project, width: number, height: number): { canvas: HTMLCanvasElement; key: string } | null {
    if (typeof document === "undefined") return null;
    this.syncFonts(project);
    const output = normalizeOutput(project.output);
    const canvas: CanvasSpec = { width: output.width || 1920, height: output.height || 1080, safe: output.lyricSafe };
    const card = this.cardComposition(project, canvas);
    if (!card) return null;
    const sys = resolveSystem(project.plan!.typeSystem!);
    // the frame's own shape first (the painter scales uniformly), then squeezed into the model's
    const W = Math.max(1, Math.round(width));
    const fh = Math.max(1, Math.round((W * canvas.height) / canvas.width));
    const clock: TypeClock = { since: card.comp.enterDur + 30, exit: null, t: (card.window[0] + card.window[1]) / 2, beat: { phase: 0, index: 0, known: false }, safe: true, intensity: 0, speed: sys.params.motionSpeed };
    this.painter.resize(W, fh);
    this.painter.paint([{ comp: card.comp, clock, alpha: 1 }], W / canvas.width, "color", { ink: "#ffffff", accent: "#000000", spot: "#000000" });
    const out = document.createElement("canvas");
    out.width = W;
    out.height = Math.max(1, Math.round(height));
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(this.painter.canvas, 0, 0, W, fh, 0, 0, out.width, out.height);
    this.staticKey = "";
    return { canvas: out, key: this.cardLayout?.key === card.key ? this.cardLayout.layout : "" };
  }

  /** the line composed last: the same project, line and canvas give the same composition, so it is not laid out again every frame */
  private last: { project: Project; at: string; out: { comp: Composition; key: string } | null } | null = null;

  private compose(project: Project, index: number, canvas: CanvasSpec, generated: boolean, stage?: { section: number | null; held?: boolean }): { comp: Composition; key: string } | null {
    const plan = project.plan;
    if (!hasTypeSystem(plan)) return null;
    const { safe } = canvas;
    const at = `${index}|${canvas.width}x${canvas.height}|${safe ? `${safe.top},${safe.right},${safe.bottom},${safe.left}` : ""}|${generated ? 1 : 0}|${stage?.section ?? ""}|${stage?.held ? 1 : 0}|${this.familiesKey}`;
    if (this.last?.project === project && this.last.at === at) return this.last.out;
    const lines = project.lyrics?.lines ?? [];
    const duration = project.meta?.duration || project.analysis?.duration || 0;
    const r = composeProjectLine(plan, lines, index, canvas, this.painter.measure, { duration, songTitle: project.meta?.title ?? "", generated, stage });
    let out: { comp: Composition; key: string } | null = null;
    if (r) {
      const key = `${r.key}|${this.familiesKey}`;
      const hit = this.cache.get(key);
      if (!hit) {
        if (this.cache.size > 96) this.cache.clear();
        this.cache.set(key, r.comp);
      }
      out = { comp: hit ?? r.comp, key };
    }
    this.last = { project, at, out };
    return out;
  }

  update(f: TypeLayerFrame): TypeDraw | null {
    this.arrives = false;
    const line = `${f.project.id}|${f.state.lineIndex ?? "-"}`;
    if (this.failed.size > 6 || this.failed.has(line)) return null;
    try {
      return this.frame(f);
    } catch (e) {
      // the output must never go down because of one line: that line is left out, the next one is tried again
      // (after several the layer is what is broken, and stops)
      this.failed.add(line);
      this.current = null;
      this.leaving = [];
      this.arrives = false;
      this.staticKey = "";
      console.error("[Livelyrics] 這一行歌詞排版時發生錯誤，已略過：", e);
      return null;
    }
  }

  /** Seconds since a line came up: on the song's clock, or since its cue. */
  private sinceOf(a: Active, f: TypeLayerFrame): number {
    return (a.enterAt != null ? f.t - a.enterAt : (f.nowEpoch - a.cueAt) / 1000) - a.delay;
  }

  /**
   * 電影感: the line's words light up as they are sung (src/lib/type/sung.ts). Only while the song brings its lines by
   * itself: a line cued by hand, and one that is gone to while the song stands still, is up whole.
   */
  private lightsNow(a: Active, f: TypeLayerFrame): PaintItem["lights"] {
    const { project, state, now } = f;
    const share = shareOf(f.share ?? project.output?.groove);
    if (f.whole || share <= 0 || a.index < 0 || a.enterAt == null || !litByVoice(a.comp)) return undefined;
    if (a.lights?.of !== project) {
      const lines = project.lyrics?.lines ?? [];
      const duration = project.meta?.duration || project.analysis?.duration || 0;
      // (a word a hair before a beat is on it)
      const at = lightsOf(lines, a.index, { duration, beat: (t) => beatAt(project.analysis, t + 0.03)?.start ?? null });
      a.lights = { of: project, start: lineSpan(lines, a.index, duration)?.[0] ?? 0, at };
    }
    const { at, start } = a.lights;
    if (!at) return undefined;
    const t = f.t - start;
    return this.hold(a, a.key, t, isTimed(state), state, now).voice ? { at, t, ahead: aheadOf(share) } : undefined;
  }

  /** The sheet on the wall now (holdSheet). Where lines are cued by hand it is up whole, also the one the song had begun: nobody sings it on. */
  private hold(a: Active, key: string, since: number, byItself: boolean, state: StageState, now: number): SheetHeld {
    const on = holdSheet(a.sheet, key, since, byItself && state.playing, !byItself || now - this.playedAt >= STOPPED);
    return (a.sheet = !byItself && on.voice ? { ...on, voice: false } : on);
  }

  private frame(f: TypeLayerFrame): TypeDraw | null {
    const { project, state, now } = f;
    const plan = project.plan;
    if (!hasTypeSystem(plan)) return null;
    this.syncFonts(project);
    const elapsed = Math.max(0, (now - (this.lastNow || now)) / 1000);
    this.lastNow = now;
    if (state.playing || state.starting) this.playedAt = now;
    const target = f.visible ? 1 : 0;
    const step = elapsed / 0.3;
    this.visibleAmt = target > this.visibleAmt ? Math.min(target, this.visibleAmt + step) : Math.max(target, this.visibleAmt - step);

    const output = f.output;
    const canvas: CanvasSpec = { width: output.width || 1920, height: output.height || 1080, safe: output.lyricSafe };
    this.canvasSize = { width: canvas.width, height: canvas.height };
    const lines = project.lyrics?.lines ?? [];
    const idx = state.lineIndex;
    let valid = typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < lines.length && !!lines[idx]?.text?.trim() ? idx : null;
    if (valid != null && resolveLineDesign(plan, lines[valid].id, f.look.lyricStyle, null).style === "hidden") valid = null;

    // 歌名字卡 (round 38): with no line current, inside the intro's window, the title is the composition
    const card = valid == null ? this.composeTitleCard(project, f.read ?? f.t, idx, canvas) : null;
    // the current line: a new line enters (the old one leaves); a changed layout of the same line swaps in place
    const next = valid != null ? this.compose(project, valid, canvas, !!f.generated, { section: state.sectionIndex ?? null, held: state.sectionHeld === true }) : card;
    const nextIndex = valid != null ? valid : card ? TITLE_CARD_INDEX : null;
    const opensAt = (comp: Composition): number | null => {
      const span = valid != null ? lineSpan(lines, valid, project.meta?.duration || project.analysis?.duration || 0) : (card?.window ?? null);
      return span ? (comp.snap ? snapToBeat(project.analysis, span[0]) : span[0]) : null;
    };
    const cur = this.current;
    const comes = arriving(f);
    this.arrives = justArrived(f);
    if (!next || !cur || cur.index !== nextIndex) {
      // a cut exit is gone at once (never drawn under the incoming line, not even for the one
      // frame a throttled tab renders); the other exits leave over their duration
      if (cur && cur.comp.exit !== "cut") {
        cur.exitAt = now;
        this.leaving.push(cur);
      }
      this.current = null;
      if (comes) this.leaving = [];
      if (next && nextIndex != null) {
        const enterAt = opensAt(next.comp);
        const cueAt = Number.isFinite(state.lineStartedAt) ? state.lineStartedAt : f.nowEpoch;
        // the incoming line waits for an outgoing one it would be drawn over, and that one hurries
        let delay = 0;
        for (const a of this.leaving) {
          if (a.exitAt == null) continue;
          const gone = clamp01((now - a.exitAt) / 1000 / Math.max(0.05, a.exitDur));
          const h = handOver(next.comp, a.comp, gone);
          delay = Math.max(delay, h.wait);
          if (h.exitDur < a.exitDur) {
            a.exitDur = h.exitDur;
            a.exitAt = now - gone * h.exitDur * 1000;
          }
        }
        // (a change that would reveal both would take the old words away and bring them back: it reveals a line that has the wall to itself)
        const revealed = !!f.transition && this.leaving.length === 0 && entersWithSection({ enterAt, cueAt }, f.transition, f.nowEpoch);
        this.current = { index: nextIndex, key: next.key, comp: next.comp, of: project, enterAt, cueAt, exitAt: null, exitDur: next.comp.exitDur, delay, revealed };
      }
    } else {
      if (cur.key !== next.key) {
        cur.key = next.key;
        cur.comp = next.comp;
        cur.exitDur = next.comp.exitDur;
      }
      if (cur.of !== project) {
        cur.of = project;
        if (cur.enterAt != null) cur.enterAt = opensAt(next.comp) ?? cur.enterAt;
      }
    }
    if (comes) this.leaving = [];
    this.shown = this.current ? partAt(this.current.comp, this.sinceOf(this.current, f)).comp : null;
    // at most three lines leaving (fast cueing)
    while (this.leaving.length > 3) this.leaving.shift();
    this.syncText(project);

    const beatInfo = beatAt(project.analysis, f.t);
    let beat: TypeClock["beat"];
    if (beatInfo) beat = { phase: beatInfo.phase, index: beatInfo.index, known: true };
    else if (f.liveBeat) {
      if (f.liveBeat.phase < this.lastLivePhase - 0.5) this.liveBeatN++;
      this.lastLivePhase = f.liveBeat.phase;
      beat = { phase: f.liveBeat.phase, index: this.liveBeatN, known: true };
    } else beat = { phase: 0, index: 0, known: false };

    const sys = resolveSystem(plan.typeSystem);
    const share = shareOf(f.share ?? project.output?.groove);
    const items: PaintItem[] = [];
    const uniforms = [];
    const clockOf = (a: Active, leaving: boolean): TypeClock => {
      let since = this.sinceOf(a, f);
      // a leaving line has entered, whatever the clock did since (a seek back must not hide it)
      if (leaving) since = Math.max(since, a.comp.enterDur + 0.6);
      const exit = a.exitAt != null ? clamp01((now - a.exitAt) / 1000 / Math.max(0.05, a.exitDur)) : null;
      return { since, exit, t: f.t, beat, safe: f.safety.on, intensity: a.comp.motionAmount, speed: sys.params.motionSpeed, groove: share };
    };
    this.leaving = this.leaving.filter((a) => a.exitAt == null || (now - a.exitAt) / 1000 < a.exitDur + 0.02);
    for (const a of this.leaving) {
      const clock = clockOf(a, true);
      items.push({ comp: a.comp, clock, alpha: ease(this.visibleAmt), lights: a.lit });
      uniforms.push(compositionUniforms(a.comp, clock, sys.params.texture, sys.color === "overprint"));
    }
    // 音樂祭看板: a long line is two sheets, and the words of a sheet are there or not there
    let sheetClock: SheetClock | null = null;
    if (this.current) {
      const a = this.current;
      let { comp } = a;
      let clock = clockOf(a, false);
      let alpha = ease(this.visibleAmt);
      let parts: number | undefined;
      if (comp.poster) {
        const timed = a.enterAt != null && a.index >= 0;
        const view = timed ? posterViewOf(plan) : null;
        // (as the song has it, whatever goes round before its next line: rows that no longer grow because the sheet is about
        // to leave must not do so after all, in the middle of a bar, because 循環段落 was pressed)
        const gone = view ? (sheetEnd(view.table, view.lines, view.duration, a.index, state.sectionHeld === true) ?? Infinity) - f.t : Infinity;
        const part = partAt(comp, clock.since);
        comp = part.comp;
        clock = { ...clock, since: part.since };
        // its parts come with the voice where the song brings its lines by itself: a line cued by hand, and one of a
        // song that stands still, is there at once
        const byItself = a.enterAt != null && isTimed(state);
        const held = this.hold(a, comp.key, part.since, byItself, state, now);
        // (the song's own grid, and only while its clock runs with the line's: a live level or a cue has no bars)
        const mark = comp.poster ?? null;
        const starts = a.enterAt != null && (mark?.rows || mark?.arrive) ? beatStarts(project.analysis) : null;
        const bars = starts ? barsOf(project.analysis, plan.sections) : null;
        const one = bars ? beatAt(project.analysis, bars.starts[barAt(bars, f.t)] + 0.02)?.index : undefined;
        sheetClock = { since: part.since, left: Math.min(part.left, gone), t: f.t, grid: starts && beatInfo ? { index: beatInfo.index, start: starts, one } : null, voice: held.voice, whole: !!f.whole, up: held.up, calm: share <= 0 };
        // (labels, boards, columns: a part is on the wall or it is not; rows are uncovered by the type pass)
        if (mark && !mark.rows && mark.arrive) held.up = parts = partsUp(mark, sheetClock);
        alpha = f.visible ? 1 : 0;
      }
      a.lit = this.lightsNow(a, f);
      items.push({ comp, clock, alpha, parts, lights: a.lit });
      uniforms.push(compositionUniforms(comp, clock, sys.params.texture, sys.color === "overprint"));
    }

    const W = Math.max(1, Math.round(f.width));
    const H = Math.max(1, Math.round(f.height));
    const scale = W / canvas.width;
    const look = f.look;
    // LED 安全模式 in the DOM fallback only: in GL the safety pass caps the composited type
    const T = (hex: string) => (this.domMode && f.safety.on ? transformHex(hex, f.safety) : hex);
    if (this.domMode && this.dom) {
      if (this.dom.width !== W || this.dom.height !== H) {
        this.dom.width = W;
        this.dom.height = H;
      }
      this.painter.resize(W, H);
      const own = items[items.length - 1]?.comp.poster?.colors;
      this.painter.paint(items, scale, "color", { ink: T(own?.ink ?? look.lyricColor), accent: T(own?.accent ?? look.accentColor), spot: T(own?.spot ?? SEAL_COLOR) });
      const ctx = this.dom.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(this.painter.canvas, 0, 0);
      }
      return null;
    }
    if (!items.length) {
      this.staticKey = "";
      return null;
    }
    // 音樂祭看板: stickers and cut-out letters lie a little differently a few times a second (stop motion)
    for (const it of items) if (boils(it.comp)) it.comp = boiled(it.comp, Math.floor(f.t * BOIL_FPS));
    const last = items[items.length - 1];
    const shown = last.comp;
    const sheet = shown.poster ?? null;
    // its rows' edges as they are now (the letters of the rows that have not begun are not on the wall yet)
    const edges = sheet && sheetClock ? posterEdges(shown, sheetClock) : null;
    if (edges) last.covered = coveredRows(edges);
    const staticKey = this.isStatic(items) ? `${items.map((i) => `${i.comp.key}${i.parts != null ? `+${i.parts}` : ""}${i.covered ? `-${i.covered[0]}` : ""}${i.lights ? `*${lightsKey(i.lights.at, i.lights.t, i.lights.ahead)}` : ""}`).join(",")}|${W}x${H}|${this.visibleAmt.toFixed(3)}` : "";
    if (!staticKey || staticKey !== this.staticKey) {
      this.painter.resize(W, H);
      this.painter.paint(items, scale, "plates");
      this.version++;
    }
    this.staticKey = staticKey;
    const u = mergeUniforms(uniforms);
    const rgb = (hex: string): RGB => parseHex(hex);
    // 音樂祭看板: the sheet's own inks, its rows, the board's pitch in these pixels
    // (a row that is all uncovered stays: the operator may move the sheet's end while it is up)
    if (edges && this.current?.sheet) {
      let full = 0;
      while (full < edges.open.length && edges.open[full] >= 1) full++;
      this.current.sheet.up = Math.max(this.current.sheet.up, full);
    }
    // 律動: the letters are read and stand still; what the hits throw in lies behind them, on the sheet's own ground (on
    // a live stage the ear's clock counts, not the song's)
    const groove = f.whole || !f.visible ? null : (f.groove ?? null);
    const heard = f.heardAt ?? f.t;
    const lanes = sheet && sheetClock && groove ? lanesOf(shown, edges, sheetClock, canvas, fieldFoot(canvas.width / canvas.height)) : [];
    const hits =
      sheetClock && groove
        ? { recent: groove.recent, now: heard, start: heard - sheetClock.since, amount: amountOf(plan.sections?.[state.sectionIndex ?? -1]?.sceneParams?.audioReactivity, share), lift: groove.lift }
        : null;
    const strips = hits ? stripsOf({ lanes, ...hits }) : [];
    const poster = sheet
      ? {
          under: rgb(sheet.colors.under),
          signs: sheet.signs && groove && hits && hits.amount > 0 ? signsOf(sheet.signs, canvas, groove.drive, beatsOf(hits)) : null,
          bars: strips.length
            ? {
                strips,
                color: rgb(stripColor(sheet, lanes)),
                wave: (edges ? [edges.wave[0] / canvas.height, edges.wave[1], edges.wave[2]] : [0, 0, 0]) as [number, number, number],
                box: (edges ? [edges.x0 / canvas.width, edges.x1 / canvas.width] : [0, 1]) as [number, number],
              }
            : null,
          dots: (sheet.dots / canvas.height) * H,
          print: sheet.small ? ([sheet.small.x / canvas.width - 0.01, 1 - (sheet.small.y + sheet.small.h * 1.2) / canvas.height, (sheet.small.x + sheet.small.w) / canvas.width + 0.01, 1 - (sheet.small.y - sheet.small.h * 0.12) / canvas.height] as [number, number, number, number]) : null,
          warp: edges
            ? {
                base: edges.base.map((y) => 1 - y / canvas.height),
                shown: edges.shown.map((y) => 1 - y / canvas.height),
                // a hair past the edge once it is all uncovered
                open: edges.open.map((x) => (x >= 1 ? 2 : x)),
                box: [edges.x0 / canvas.width, edges.x1 / canvas.width] as [number, number],
                wave: [edges.wave[0] / canvas.height, edges.wave[1], edges.wave[2]] as [number, number, number],
              }
            : null,
        }
      : null;
    // where the type can be this frame (GL uv, y up), padded for motion, echoes and glitch slices:
    // the legibility guarantee's taps run only there
    let x0 = 1;
    let y0 = 1;
    let x1 = 0;
    let y1 = 0;
    for (const it of items) {
      const b = it.comp.bounds;
      if (!(b.w > 0 && b.h > 0)) continue;
      x0 = Math.min(x0, b.x / canvas.width);
      x1 = Math.max(x1, (b.x + b.w) / canvas.width);
      y0 = Math.min(y0, 1 - (b.y + b.h) / canvas.height);
      y1 = Math.max(y1, 1 - b.y / canvas.height);
    }
    const pad = 0.08;
    const area: [number, number, number, number] = x1 > x0 ? [x0 - pad, y0 - pad * (W / H), x1 + pad, y1 + pad * (W / H)] : [0, 0, 1, 1];
    // the display words on screen (B3): the full ink colour and the higher contrast target there
    const db = displayBox(items.map((it) => it.comp));
    const dpad = 0.02;
    const display: [number, number, number, number] | null = db ? [db.x / canvas.width - dpad, 1 - (db.y + db.h) / canvas.height - dpad * (W / H), (db.x + db.w) / canvas.width + dpad, 1 - db.y / canvas.height + dpad * (W / H)] : null;
    // the section transition reaches the words only when the line on screen entered with the section
    const tr = f.transition;
    const transition = tr && this.current?.revealed && entersWithSection(this.current, tr, f.nowEpoch) ? { kind: tr.kind, progress: tr.progress } : null;
    // 字卡質感: the card's layout key while the card is all the type on screen (entering, held or leaving)
    const actives = [...this.leaving, ...(this.current ? [this.current] : [])];
    const cardKey = actives.length > 0 && actives.every((a) => a.index === TITLE_CARD_INDEX && a.key === actives[0].key) && this.cardLayout?.key === actives[0].key ? this.cardLayout.layout : null;
    return {
      area,
      display,
      transition,
      card: cardKey,
      source: this.painter.canvas,
      version: this.version,
      width: W,
      height: H,
      ink: rgb(sheet?.colors.ink ?? look.lyricColor),
      accent: rgb(sheet?.colors.accent ?? look.accentColor),
      spot: rgb(sheet?.colors.spot ?? SEAL_COLOR),
      fill: rgb(sheet?.colors.ground ?? look.colorway[0]),
      alpha: 1,
      ...u,
      poster,
      // round 17: the window fill follows the words' visibility (the glyph plates already do): a hidden
      // or fading line never leaves its fill over the picture (the demo's chorus went near-black with
      // the lyrics switched off)
      windowFill: u.windowFill * ease(this.visibleAmt),
      halo: 0.62,
      ahead: last.lights?.ahead,
      px: scale,
      time: f.t,
    };
  }

  /** Nothing moves: the painted texture can be reused (no hold motion, no entrance or exit running). */
  private isStatic(items: readonly PaintItem[]): boolean {
    return items.every((it) => {
      const c = it.clock;
      const comp = it.comp;
      // 音樂祭看板: painted once its last label is up (the rows move in the type pass)
      if (comp.poster) return c.exit == null && c.since > Math.max(0, ...comp.pieces.map((p) => p.delay));
      if (c.exit != null || comp.voice === "glitch" || comp.motion !== "still") return false;
      const settle = comp.enterDur + Math.max(0, ...comp.pieces.map((p) => p.delay)) * 2 + (comp.enter === "write" ? 6 : 1.2);
      return c.since > settle;
    });
  }

  destroy() {
    this.current = null;
    this.leaving = [];
    this.cache.clear();
    this.dom?.remove();
    this.dom = null;
    this.text?.remove();
    this.text = null;
  }
}
