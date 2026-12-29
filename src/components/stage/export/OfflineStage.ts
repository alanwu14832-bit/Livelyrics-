// Offline, deterministic stage renderer for the video export: renders the frame at an arbitrary
// song time t into canvases of exactly output.width × output.height, with no requestAnimationFrame
// and no wall clock. It drives the same pieces as the live StageEngine:
//
// - scene: StageRenderer (same shaders, transitions, media compositor) with the scene clock,
//   section transitions and beat index derived from song time (src/lib/stage/offline.ts);
//   audio uniforms come from the analysis envelopes through the live AudioFeatureMixer, stepped
//   at the export frame rate;
// - band media: the same media model and draw helper, with images decoded up front and videos
//   seeked to the exact frame time (ExactMedia);
// - lyrics: the live LyricLayer, laid out in a hidden host at the export size and stepped with
//   now = song time, then painted into a canvas by LyricPainter (coloured, or as a luma matte).
//   A plan with a type system (字體藝術) instead runs the live TypeLayer: its plates go through the
//   same GL type pass as the projection, so the full frame carries the type before the LED safety
//   pass; the background variant is a second render without the type on its own safety chain, and
//   the lyric layer is the type pass rendered alone over transparent.
//
// Stateful parts (the audio mixer's smoothing, lyric enter / exit animations, the stack style's
// drift) are advanced frame by frame; a jump (the first frame of a range, a single-frame preview,
// going backwards) re-runs the preceding PREROLL_SECONDS at the frame rate first, so a frame
// looks the same however the export reached it.

import { stageAssets } from "@/lib/asset-scope";
import { transitionLook } from "@/lib/stage/transition-look";
import { SCENE_IDS } from "@/lib/schema";
import { parseHex, type RGB } from "@/lib/stage/color";
import type { SceneSlot } from "@/lib/stage/director";
import { AudioFeatureMixer, type StageAudioFrame } from "@/lib/stage/features";
import { cameraOf, clearOf, OneShot, pictureOf, punchOf, surged, type CameraDraw } from "@/lib/stage/camera";
import { grooveAt, shareOf, type Groove } from "@/lib/stage/groove";
import { StageRenderer, type MediaDraw, type MediaLayerDraw, type ProgramDraw, type SceneDraw, type TypeDraw } from "@/lib/stage/gl/renderer";
import { FlashLimiter, LYRIC_INK, gridSize, projectSafety, transformRgb, type ActiveSafety, type LyricEstimate } from "@/lib/stage/safety";
import { mediaLayerDraw, mediaLyricBox, mediaVideoTime, printedTime } from "@/lib/stage/media/draw";
import { NO_CLEARANCE, backgroundDraw, backgroundsCanShow, initialBackground, motionDuration, motionSeam, motionTime, shouldMeasure, shownBackground, stageBackgrounds, stepBackground, type BackgroundState, type Box } from "@/lib/stage/media/background";
import { titleMaterialOf } from "@/lib/title-material";
import { stageMotionOf } from "@/lib/ai-background";
import { finishBetween, finishEnabled, streamsFrom } from "@/lib/stage/finish";
import { MotionBlend } from "../MotionBlend";
import { TREATMENT_CODE, beatAt, resolveMediaFrame, type BeatInfo } from "@/lib/stage/media/model";
import { hashString, rasterizeMotif } from "@/lib/stage/motif";
import { beatIndexAt, buildSceneClock, offlineSceneFrame, type OfflineSceneFrame, type SceneClock } from "@/lib/stage/offline";
import { TRANSITION_CODE } from "@/lib/stage/scenes/composite";
import { clampWeight } from "@/lib/stage/lyrics/layout";
import { resolveLineDesign } from "@/lib/stage/resolve";
import { resolveTypography, type StageTypography } from "@/lib/stage/typography";
import { FONTS } from "@/lib/font-meta";
import { hasTypeSystem } from "@/lib/type/resolve";
import { activeProgram, programCode } from "@/lib/stage/program/model";
import { storedMonument } from "@/lib/stage/monument/spec";
import { loopState, type LoopKind } from "@/lib/stage/monument/state";
import { allOf, loadBaked } from "@/lib/stage/sculpture/baked/store";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import { programFrame } from "@/lib/stage/program/runtime";
import { posterProject, posterViewOf } from "@/lib/poster/view";
import type { StageLook } from "@/lib/stage/resolve";
import { backdropIsPlate, DEFAULT_OUTPUT, outputAspect } from "@/lib/output";
import { titleCardShowing } from "@/lib/type/title-card";
import { handOver, NO_PLACE, NO_WORDS, stepAmount, stepPlace, stepWords, uvBox, type WordsHeld, type WordsPlace } from "@/lib/stage/words-place";
import type { Asset, Project, ProjectOutput, SceneId } from "@/lib/types";
import { LyricLayer } from "../lyrics/LyricLayer";
import { TypeLayer } from "../type/TypeLayer";
import { ExactMedia } from "./ExactMedia";
import { LyricPainter } from "./LyricPainter";

/** Seconds re-run before a jump so smoothing and lyric animations are settled. */
export const PREROLL_SECONDS = 3;

/** The single-frame preview was cancelled. */
export class RenderCanceled extends Error {
  constructor() {
    super("已取消");
    this.name = "AbortError";
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new RenderCanceled();
}

/** One macrotask (input, paint) between heavy frames; throws once the signal is aborted. */
function yieldToMain(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    setTimeout(() => (signal.aborted ? reject(new RenderCanceled()) : resolve()), 0);
  });
}

/** Round 20 (M7): a cancellable render gives the page the main thread back at least this often. */
export const PACE_MS = 40;

/**
 * Paces a cancellable render (the single-frame preview, the key still): `tick()` checks the signal
 * and yields once PACE_MS of work went by since the last yield; the GPU work itself is waited for
 * off the main thread (renderer.settle).
 */
class Pacer {
  private last = performance.now();
  constructor(readonly signal: AbortSignal) {}
  async tick(): Promise<void> {
    throwIfAborted(this.signal);
    if (performance.now() - this.last < PACE_MS) return;
    await yieldToMain(this.signal);
    this.last = performance.now();
  }
  async settle(r: StageRenderer | null): Promise<void> {
    throwIfAborted(this.signal);
    if (r) await r.settle(this.signal).catch(() => throwIfAborted(this.signal));
    throwIfAborted(this.signal);
    this.last = performance.now();
  }
}
/**
 * LED 安全模式: the last part of the pre-roll also renders the scene through the flash limiter, so
 * its one-second history and the low-pass are settled (covers the detection window and the hold).
 */
export const LIMITER_PREROLL_SECONDS = 1.5;

export interface OfflineFrameRequest {
  /** the complete frame (scene, media and lyrics): read it with `drawFull` */
  scene: boolean;
  /**
   * the background-only picture (scene + media, no lyrics) in `sceneCanvas`; default = `scene`.
   * Legacy plans render one picture for both; a plan with a type system renders the background
   * separately (its full frame carries the type).
   */
  background?: boolean;
  /** paint the coloured lyric layer into `lyricCanvas` */
  lyrics: boolean;
  /** paint the white luma matte into `matteCanvas` */
  matte: boolean;
}

export interface PrepareReport {
  /** Traditional-Chinese notes for the operator (fonts that did not load, broken media) */
  warnings: string[];
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function uniqueChars(project: Project): string {
  const set = new Set<string>();
  for (const l of project.lyrics?.lines ?? []) {
    for (const ch of `${l.text ?? ""}${l.translation ?? ""}`) set.add(ch);
  }
  set.delete(" ");
  return [...set].join("") || "永";
}

/** The resolved font-family of the plan's CJK font (its CSS variable, as the lyric layer uses it). */
function resolveCjkFamily(project: Project, host: HTMLElement): string | null {
  const id = project.plan?.keyVisual?.typography?.cjkFont ?? "noto-sans-tc";
  const info = FONTS[id] ?? FONTS["noto-sans-tc"];
  const f = info.cjk ? info : FONTS["noto-sans-tc"];
  const probe = document.createElement("span");
  probe.style.fontFamily = `var(${f.cssVar}), ${f.generic}`;
  host.append(probe);
  const family = getComputedStyle(probe).fontFamily;
  probe.remove();
  return family || null;
}

/** How long a picture waits for 立體主角's file, from when this window first asked for it, and a video, from its start (ms); then the model is drawn from its parts. */
export const STILL_WAIT_MS = 20_000;
const VIDEO_WAIT_MS = 60_000;

export class OfflineStage {
  readonly width: number;
  readonly height: number;
  readonly output: ProjectOutput;
  /** WebGL scene + media (opaque) */
  readonly sceneCanvas: HTMLCanvasElement;
  /** coloured lyric layer on transparent */
  readonly lyricCanvas: HTMLCanvasElement;
  /** white-on-transparent lyric matte */
  readonly matteCanvas: HTMLCanvasElement;
  /** 字體藝術: the complete frame (scene, media and the type pass); legacy plans compose it in drawFull */
  readonly fullCanvas: HTMLCanvasElement;

  private renderer: StageRenderer | null;
  private wrap: HTMLDivElement;
  private host: HTMLDivElement;
  private lyrics: LyricLayer;
  private painter: LyricPainter | null = null;
  /** 字體藝術: the type layer (plans with a type system) */
  private type: TypeLayer;
  private readonly typeMode: boolean;
  private typeDraw: TypeDraw | null = null;
  /** the background chain's own limiter (type mode: the background is a second picture) */
  private bgLimiter: FlashLimiter | null = null;
  private wantBackground = false;
  private media: ExactMedia;
  private mixer = new AudioFeatureMixer();
  /** 律動 (round 46): what the music does to the wall on this frame */
  private groove: Groove | null = null;
  /** …the camera, stepped once for a frame however often that is drawn, and where the music was heard in the last one (as live) */
  private shot = new OneShot();
  private camera: CameraDraw | null = null;
  private heardIn: { section: number | null; held: boolean; reactivity: number } | null = null;
  private clock: SceneClock;
  private typography: StageTypography;
  private assetMap: Map<string, Asset>;
  /** AI 背景圖: the generated stills, and whether this export's LED safety settings let them show */
  private backgrounds: Asset[];
  private readonly backgroundsOpen: boolean;
  /** the still's fade and the words' clearance (the same steps as the live stage) */
  private bg: BackgroundState = initialBackground();
  /** round 33: each still's motion clip (still id → clip) */
  private motions = new Map<string, Asset>();
  /** 字卡質感 (round 39): the title card's material, when it is on the stage */
  private material: Asset | null = null;
  private motionBlend = new MotionBlend();
  private bgLegacyBox: Box | null = null;
  private bgLegacyAt: { at: number; line: number | null } | null = null;
  private colorCache = new Map<string, RGB>();
  private seed: number;
  private lastT: number | null = null;
  private lyricAmt = 0;
  /** where the light makes way for the words (words-place.ts) */
  private place: WordsPlace = NO_PLACE;
  /** …and where a photograph does (it dissolves over a whole change, with the last words' place in it), and what a picture that leaves had of them */
  private inPhoto: WordsHeld = NO_WORDS;
  private last: WordsHeld = NO_WORDS;
  private destroyed = false;
  private rendererError: string | null = null;
  /** the running cancellable render's pacer (renderFrame with a signal), null for the export */
  private pacer: Pacer | null = null;
  private cjkFamily: string | null = null;
  /** LED 安全模式 of this export (the project's output settings; the export page may turn it off) */
  readonly safety: ActiveSafety;
  private limiter: FlashLimiter | null = null;
  private grid: { cols: number; rows: number };
  private gridBuf: Float32Array;
  /** damping episodes during the export (for the operator note) */
  limiterEngaged = 0;

  /** what is drawn: the song with its poster laid over the design (音樂祭看板) */
  private readonly project: Project;

  /** a still picture is being made: a 音樂祭看板 sheet is shown complete */
  private readonly whole: boolean;

  /**
   * `design`: the design itself, without its poster (循環檔: the song's 雕塑 alone). `whole`: the frames are still
   * pictures (a card, a thumbnail, what Claude is shown): a sheet whose parts come with the voice is all there.
   */
  constructor(given: Project, opts: { design?: boolean; whole?: boolean } = {}) {
    const project = opts.design ? given : posterProject(given);
    this.project = project;
    this.whole = !!opts.whole;
    const out = project.output && project.output.width > 0 && project.output.height > 0 ? project.output : DEFAULT_OUTPUT;
    this.output = out;
    this.width = out.width;
    this.height = out.height;
    this.sceneCanvas = makeCanvas(this.width, this.height);
    this.lyricCanvas = makeCanvas(this.width, this.height);
    this.matteCanvas = makeCanvas(this.width, this.height);
    this.fullCanvas = makeCanvas(this.width, this.height);
    this.renderer = StageRenderer.create(this.sceneCanvas, {
      preserveDrawingBuffer: true,
      steady: true,
      onError: (m) => {
        this.rendererError = m;
        console.error(`[Livelyrics] ${m}`);
      },
    });
    this.renderer?.setSize(this.width, this.height);

    // hidden host at the export size (1 CSS px = 1 output px): the lyric DOM is laid out exactly as
    // it would be in a projection window of that size, but clipped away by a 0 × 0 wrapper
    this.wrap = document.createElement("div");
    Object.assign(this.wrap.style, { position: "fixed", left: "0", top: "0", width: "0", height: "0", overflow: "hidden", pointerEvents: "none", zIndex: "-1" });
    this.wrap.setAttribute("aria-hidden", "true");
    this.host = document.createElement("div");
    Object.assign(this.host.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: `${this.width}px`,
      height: `${this.height}px`,
      overflow: "hidden",
      containerType: "size",
      isolation: "isolate",
      background: "transparent",
    });
    this.wrap.append(this.host);
    document.body.append(this.wrap);
    this.lyrics = new LyricLayer(this.host);
    this.type = new TypeLayer(this.host);
    this.typeMode = hasTypeSystem(project.plan);
    this.typography = resolveTypography(project.plan);
    this.cjkFamily = resolveCjkFamily(project, this.host);
    this.painter = new LyricPainter(this.lyrics.root, this.cjkFamily);

    this.assetMap = new Map(stageAssets(project).map((a) => [a.id, a]));
    this.backgrounds = stageBackgrounds(project);
    this.seed = (hashString(project.id || "stage") % 1000) / 37;
    this.clock = buildSceneClock(project);
    let maxTex = 4096;
    try {
      const gl = this.sceneCanvas.getContext("webgl2") ?? this.sceneCanvas.getContext("webgl");
      if (gl) maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    } catch {
      /* keep the default */
    }
    this.media = new ExactMedia(maxTex);
    this.safety = projectSafety(project);
    this.backgroundsOpen = backgroundsCanShow(this.safety);
    this.grid = gridSize(outputAspect(out));
    this.gridBuf = new Float32Array(this.grid.cols * this.grid.rows * 3);
    this.resetLimiter();
  }

  private resetLimiter() {
    const s = this.safety;
    const make = () => (s.on && (s.flashLimit || s.redProtect) ? new FlashLimiter({ ...this.grid, flashLimit: s.flashLimit, redProtect: s.redProtect, gain: s.gain }) : null);
    this.limiter = make();
    this.bgLimiter = this.typeMode ? make() : null;
    this.renderer?.resetSafetyFeedback();
  }

  get webgl(): boolean {
    return !!this.renderer && !this.renderer.lost;
  }

  get error(): string | null {
    return this.rendererError;
  }

  /** What 立體主角 was drawn from in the last frame: its file made in Blender, or its parts; "none": that frame has no model, "missing": it is not in the picture although it should be. */
  get modelFrom(): "blender" | "parts" | "none" | "missing" {
    const r = this.renderer;
    return !r || r.sculptureState === "none" ? "none" : r.sculptureFrom || "missing";
  }

  /**
   * The last frame lacks something that this computer could not draw, or not in time: 立體主角, the song's 雕塑, or one of
   * the passes (the sheet of 音樂祭看板, the words, the finish…). The song's own program is told by `program`.
   */
  get partial(): boolean {
    const r = this.renderer;
    const piece = storedMonument(activeProgram(this.project.plan)?.monument);
    return !!r && (this.modelFrom === "missing" || (!!piece && !r.canDrawMonument(piece)) || r.unready().some((pass) => !pass.startsWith("program:")));
  }

  /**
   * 專屬畫面: the song's program on this renderer after prepare(): "none" (the plan has none or it is
   * switched off), "ready", or "failed" with the compiler's log (the built-in scenes are drawn).
   */
  get program(): { state: "none" | "ready" | "failed"; log?: string } {
    const program = activeProgram(this.project.plan);
    const code = program ? programCode(program) : null;
    if (!program) return { state: "none" };
    if (!code) return { state: "failed", log: "程式沒有通過檢查" };
    const st = this.renderer?.programState(code.key);
    if (st?.state === "ready") return { state: "ready" };
    return { state: "failed", ...(st?.log ? { log: st.log } : {}) };
  }

  /** 音樂祭看板: the words that are on the wall — the line unless its section hides it, or the title card. */
  private wordsOf(frame: Pick<OfflineSceneFrame, "state" | "lyricLook">, t: number): { line: number | null; title: boolean } {
    const idx = frame.state.lineIndex ?? null;
    const line = idx != null ? this.project.lyrics?.lines?.[idx] : undefined;
    const seen = !!line?.text?.trim() && resolveLineDesign(this.project.plan, line.id, frame.lyricLook.lyricStyle, null).style !== "hidden";
    return { line: seen ? idx : null, title: !seen && titleCardShowing(this.project, t, idx) };
  }

  /** The program's draw for a look at song time t (null = the built-in scene); `leaving`: the one that goes in a change. */
  private programDraw(look: StageLook | null | undefined, t: number, audio: StageAudioFrame, beatIndex: number, words: { line: number | null; title: boolean } | null, leaving = false): ProgramDraw | null {
    if (!look) return null;
    // (a picture that leaves goes with the words it had, as on the live stage, where it is drawn as it was)
    const { place, amount } = !this.typeMode || !words ? NO_WORDS : leaving ? this.last : { place: this.place, amount: this.lyricAmt };
    const draw = programFrame({
      project: this.project,
      look,
      t,
      beat: audio.beat,
      beatIndex,
      master: 1,
      place,
      typeAmt: amount,
      color: (hex) => this.color(hex),
      lineIndex: words?.line ?? null,
      title: words?.title ?? false,
      // (the export runs on the song's clock throughout, as a stage that plays the track does; a still stands for its section)
      songAt: t,
      still: this.whole,
      leaving,
      groove: this.groove,
    });
    // 音樂祭看板: the song's character, alone on the wall or on a board of its own
    if (draw?.poster) draw.poster.glyphImage = this.type.glyphImage(this.project, draw.poster.glyph);
    return draw;
  }

  /**
   * Fonts, motif texture, every shader the plan uses and the band media. `single`: one frame is wanted, and somebody is
   * waiting for it. `signal`: nobody wants it any more; it ends early then, and what it reports means nothing.
   */
  async prepare({ signal, single = this.whole }: { signal?: AbortSignal; single?: boolean } = {}): Promise<PrepareReport> {
    const warnings: string[] = [];
    const project = this.project;
    if (!this.renderer) warnings.push("這台電腦無法使用 WebGL，無法算出場景畫面。");

    // fonts: every weight the lyric styles use, for the characters actually sung
    const probe = document.createElement("span");
    probe.style.fontFamily = this.typography.family;
    this.host.append(probe);
    const family = getComputedStyle(probe).fontFamily;
    probe.remove();
    const text = uniqueChars(project);
    const weights = new Set<number>();
    for (const d of [-300, -200, -100, 0, 100, 200, 300]) weights.add(clampWeight(this.typography.weight + d));
    // the web fonts of the stack, one by one (next/font's "… Fallback" faces are local() metric
    // shims, generic families have no files)
    const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+)$/i;
    const families = family
      .split(",")
      .map((f) => f.trim().replace(/^["']|["']$/g, ""))
      .filter((f) => f && !GENERIC.test(f) && !/ Fallback$/.test(f));
    const loads: Promise<unknown>[] = [];
    for (const f of families) for (const w of weights) loads.push(document.fonts.load(`${w} 64px "${f}"`, text).catch(() => []));
    await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 20000))]);
    const missing = families.filter((f) => ![...weights].every((w) => document.fonts.check(`${w} 64px "${f}"`, text)));
    if (missing.length) warnings.push(`字型「${missing.join("、")}」沒有載入完成，匯出的字形可能和投影不同。請先連上網路開一次投影視窗。`);
    this.lyrics.invalidateFit();
    if (signal?.aborted) return { warnings };
    if (this.typeMode && !(await this.type.prepare(project))) warnings.push("排版用的字型沒有全部載入完成，匯出的字形可能和投影不同。請先連上網路開一次投影視窗。");

    // motif texture
    const svg = project.plan?.keyVisual?.motifSvg ?? "";
    const { canvas } = await rasterizeMotif(svg, `${project.meta?.title ?? ""}${project.id}`);
    this.renderer?.setMotif(canvas);

    // media
    const used = new Set<string>();
    for (const s of project.plan?.sections ?? []) if (s?.media?.assetId && this.assetMap.has(s.media.assetId)) used.add(s.media.assetId);
    // AI 背景圖 only go through the LED safety pass with its flash limiter: closed, they are not loaded
    const backgrounds = this.backgroundsOpen ? this.backgrounds : [];
    if (this.backgrounds.length && !this.backgroundsOpen) warnings.push("LED 安全模式或閃爍限制已關閉：影片不會包含 AI 背景圖。");
    for (const background of backgrounds) used.add(background.id);
    // round 33: a still's motion clip plays in its place (a clip that cannot be decoded is the still)
    this.motions.clear();
    for (const still of backgrounds) {
      const clip = stageMotionOf(project.assets, still.id);
      if (clip) {
        this.motions.set(still.id, clip);
        used.add(clip.id);
      }
    }
    // 字卡質感: the title card's material (used only while the card's layout is the one it was made for)
    const material = titleMaterialOf(project.assets);
    this.material = material && material.stageOff !== true && material.mimeType.startsWith("image/") ? material : null;
    if (this.material) used.add(this.material.id);
    const failed = await this.media.load(project, [...this.assetMap.values(), ...backgrounds, ...this.motions.values(), ...(this.material ? [this.material] : [])], used);
    if (failed.length) warnings.push(`素材無法解碼，將不會出現在影片中：${failed.join("、")}`);
    if (signal?.aborted) return { warnings };

    // shaders: compile everything the plan needs now (the live stage compiles lazily)
    if (this.renderer) {
      const scenes = new Set<SceneId>(["gradient"]);
      for (const s of project.plan?.sections ?? []) if ((SCENE_IDS as readonly string[]).includes(s.scene)) scenes.add(s.scene);
      const program = activeProgram(project.plan);
      const code = program ? programCode(program) : null;
      const sheets = posterViewOf(project.plan);
      const figure = storedSculpture(program?.sculpture);
      // 立體主角 made in Blender: a video is made once, so it waits for the file longer than a wall or a card does
      const model = sheets ? sheets.subject : figure;
      if (model?.baked && this.renderer.kind === "webgl2") {
        const made = await loadBaked(model, single ? STILL_WAIT_MS : VIDEO_WAIT_MS, !this.whole, signal);
        if (signal?.aborted) return { warnings };
        const lacks = (what: string, so: string) => warnings.push(`立體主角的${what}沒有下載完成，${single ? "這一格" : "影片"}裡${so}。請確認網路，再${single ? "試" : "匯出"}一次。`);
        if (!made) lacks("檔案", "會是用基本形狀組成的簡單版本");
        else if (!allOf(made)) lacks("表面紋路", "的表面會比較平滑");
      }
      // 雕塑畫面: a file is drawn whole, whatever its size
      this.renderer.setMonumentQuality(1, "exact");
      const bad = await this.renderer.ensureReady([...scenes], used.size > 0, 20000, this.safety.on, this.typeMode, code ? { ...code, sculpture: figure, monument: storedMonument(program?.monument), poster: sheets ? { style: sheets.poster.style, subject: sheets.subject } : null } : null);
      if (program && this.program.state === "failed") warnings.push(`專屬畫面「${program.title}」無法在這台電腦編譯，影片會改用每段的內建場景。`);
      const piece = storedMonument(program?.monument);
      if (piece && !this.renderer.canDrawMonument(piece)) warnings.push("這台電腦算不出雕塑畫面，影片會改用平面的替代畫面。請換一台有獨立顯示卡的電腦匯出。");
      if (this.typeMode && this.renderer.typeState() !== "ready") warnings.push("歌詞排版的著色器無法在這台電腦編譯：影片裡不會有排版的歌詞，請換一台電腦匯出。");
      if (this.safety.on && this.renderer.safetyState() !== "ready") warnings.push("LED 安全模式的著色器無法在這台電腦編譯：影片不會套用場景的亮度上限與閃爍限制，請換一台電腦匯出。");
      const sceneBad = bad.filter((k) => !k.startsWith("safety-"));
      if (sceneBad.length) warnings.push(`有 ${sceneBad.length} 個著色器無法編譯，該段會改用漸層場景。`);
    }
    return { warnings };
  }

  private color(hex: string): RGB {
    let c = this.colorCache.get(hex);
    if (!c) {
      c = parseHex(hex);
      this.colorCache.set(hex, c);
    }
    return c;
  }

  /** Advance the stateful parts to song time t (dt seconds since the previous step). */
  private step(t: number, dt: number): { frame: OfflineSceneFrame; audio: StageAudioFrame } {
    const project = this.project;
    const frame = offlineSceneFrame(project, t, this.clock);
    const audio = { ...this.mixer.update(project.analysis, frame.state, t, dt, { safe: this.safety.on, hold: !!this.limiter?.damping }) };
    // 律動 (round 46): the song's hits on this frame; held while the flash limiter has to step in, as live
    const holds = !!this.limiter?.damping;
    if (!holds) this.groove = grooveAt(project.analysis, project.plan, t);
    this.stepCamera(frame, holds, dt);
    const { state, lyricLook } = frame;
    const lines = project.lyrics?.lines ?? [];
    const line = typeof state.lineIndex === "number" ? lines[state.lineIndex] : undefined;
    const style = line ? resolveLineDesign(project.plan, line.id, lyricLook.lyricStyle, null).style : "hidden";
    // 歌名字卡 (round 38): the title on screen is words on screen, as on the live stage
    const showing = (!!line && !!line.text?.trim() && style !== "hidden") || (this.typeMode && titleCardShowing(project, t, state.lineIndex));
    this.lyricAmt = stepAmount(this.lyricAmt, showing, dt);
    // legacy lyrics: the still steps with the DOM box measured after the previous update (as live)
    if (!this.typeMode) this.stepBackground(frame, showing, dt, this.bgLegacyBox);
    if (this.typeMode) {
      // the type layer runs on the same clock (now = song time)
      const sec = frame.look.section;
      this.typeDraw = this.type.update({
        project,
        state,
        t,
        nowEpoch: t * 1000,
        now: t * 1000,
        look: lyricLook,
        visible: true,
        safety: this.safety,
        width: this.width,
        height: this.height,
        output: this.output,
        whole: this.whole,
        groove: this.groove,
        transition: frame.entering && sec ? { kind: TRANSITION_CODE[frame.entering.kind], progress: frame.entering.progress, sectionStart: sec.start, seconds: frame.look.change.seconds, arrives: frame.look.change.arrives } : null,
      });
      // type mode: the type layer's words of this frame (as live)
      const { arrives } = this.type;
      this.stepBackground(frame, showing, dt, this.type.clearBounds(this.output), arrives);
      if (arrives && !this.type.composition) this.lyricAmt = 0;
      const up = uvBox(this.type.textBounds(this.output));
      this.place = stepPlace(this.place, up, this.lyricAmt, dt, arrives);
      this.inPhoto = stepWords(this.inPhoto, up, showing, dt, arrives && !frame.entering);
      if (!frame.previous) this.last = { place: this.place, amount: this.lyricAmt };
      this.lastT = t;
      return { frame, audio };
    }
    // lyric animations run on "now" = song time in ms (live: performance.now())
    this.lyrics.update({
      project,
      state,
      t,
      nowEpoch: t * 1000,
      now: t * 1000,
      look: lyricLook,
      typography: this.typography,
      pulse: audio.pulse * frame.look.params.reactivity * shareOf(project.output?.groove),
      visible: true,
      aspect: outputAspect(this.output),
      safe: this.output.lyricSafe,
      safety: this.safety,
    });
    this.measureBackgroundBox(t * 1000, typeof state.lineIndex === "number" ? state.lineIndex : null);
    this.place = stepPlace(this.place, showing ? mediaLyricBox(null, false, style, lyricLook, this.output.lyricSafe, outputAspect(this.output)) : null, this.lyricAmt, dt);
    this.lastT = t;
    return { frame, audio };
  }

  /**
   * The camera for this frame (the words it keeps its light off are the drawing's own, `renderScene`). In a file the
   * song's clock is never cut; into a section that dissolves in slowly the camera goes as slowly as it does live, and
   * it goes on from where the flash limiter held it.
   */
  private stepCamera(frame: OfflineSceneFrame, holds: boolean, dt: number) {
    const before = this.heardIn;
    const section = frame.look.sectionIndex;
    const reactivity = holds && before ? before.reactivity : frame.look.params.reactivity;
    this.heardIn = { section, held: holds, reactivity };
    const camera = cameraOf({
      groove: this.groove,
      reactivity,
      level: this.project.output?.groove,
      picture: pictureOf(frame.current.target.scene, frame.transition ? frame.previous?.target.scene : null, frame.transition?.progress),
      drive: this.groove?.drive ?? 0,
    });
    this.camera = this.shot.go(camera, before != null && !holds && (before.held || (before.section !== section && !frame.look.change.arrives)), holds ? 0 : dt);
  }

  /**
   * The pixels of the still on screen at song time t: its motion clip where it has one (the exact
   * frame, dissolved to the still around the loop point), else the still.
   */
  private async backgroundPixels(still: Asset, t: number) {
    const stillPixels = await this.media.frame(still, 0);
    const clip = this.motions.get(still.id);
    if (!clip) return stillPixels;
    const duration = motionDuration(clip, this.media.duration(clip));
    if (!(duration > 0)) return stillPixels;
    const at = motionTime(t, duration);
    return this.motionBlend.compose(await this.media.frame(clip, at), stillPixels, motionSeam(at, duration, clip.motionLoop === true));
  }

  /** AI 背景圖: one frame of the still's fade and the words' clearance (src/lib/stage/media/background.ts). */
  private stepBackground(frame: OfflineSceneFrame, showing: boolean, dt: number, textBox: Box | null, arrives = false) {
    if (!this.backgroundsOpen || !this.backgrounds.length) return;
    this.bg = stepBackground(this.bg, {
      assets: this.backgrounds,
      open: true,
      sectionIndex: frame.look.sectionIndex,
      sectionCount: this.project.plan?.sections?.length ?? 0,
      ready: (a) => this.media.ready(a),
      textBox,
      showing,
      dt,
      arrives,
    });
  }

  /** Legacy lyric styles: the DOM box for the still's clearance, measured on the live stage's schedule (now = song time). */
  private measureBackgroundBox(now: number, line: number | null) {
    if (!this.backgroundsOpen || !this.backgrounds.length) return;
    if (!shouldMeasure(this.bgLegacyAt, now, line)) return;
    this.bgLegacyAt = { at: now, line };
    this.bgLegacyBox = this.lyrics.textBounds();
  }

  /** Reset the stateful parts and replay the PREROLL_SECONDS before t at the frame rate. */
  private async preroll(t: number, fps: number, signal?: AbortSignal) {
    this.mixer = new AudioFeatureMixer();
    this.painter = null;
    this.lyrics.destroy();
    this.lyrics = new LyricLayer(this.host);
    this.painter = new LyricPainter(this.lyrics.root, this.cjkFamily);
    this.type.clear();
    this.lyricAmt = 0;
    this.place = NO_PLACE;
    this.inPhoto = NO_WORDS;
    this.last = NO_WORDS;
    this.bg = initialBackground();
    this.bgLegacyBox = null;
    this.bgLegacyAt = null;
    this.lastT = null;
    this.shot = new OneShot();
    this.camera = null;
    this.heardIn = null;
    this.resetLimiter();
    const dt = 1 / fps;
    const start = Math.max(0, t - PREROLL_SECONDS);
    const n = Math.floor((t - start) / dt + 1e-6);
    const limiterFrames = this.limiter ? Math.round(LIMITER_PREROLL_SECONDS * fps) : 0;
    // same grid as the export (t − k·dt), so the first real frame steps exactly one frame on
    // a cancellable caller (the single-frame preview, the key still) is paced: the signal is checked
    // before every frame, the GPU is waited for off the main thread, and the page gets the main
    // thread back at least every PACE_MS (round 20: it used to freeze in 3 s chunks)
    const pacer = this.pacer ?? (signal ? new Pacer(signal) : null);
    for (let k = n; k >= 1; k--) {
      if (pacer) await pacer.tick();
      const tk = t - k * dt;
      const d = this.lastT == null ? 0 : tk - this.lastT;
      const stepped = this.step(tk, d);
      if (k <= limiterFrames && this.renderer && !this.renderer.lost) {
        await this.renderScene(stepped.frame, stepped.audio, tk, d);
        if (pacer) await pacer.tick();
        if (this.typeMode && this.wantBackground) await this.renderScene(stepped.frame, stepped.audio, tk, d, 1);
      }
    }
  }

  /**
   * Scene + media (+ the type pass on chain 0 in type mode) through the LED-safety pass (the
   * zero-lag limiter: this frame's own grid). Chain 1 is the background-only picture.
   */
  private async renderScene(frame: OfflineSceneFrame, audio: StageAudioFrame, t: number, dt: number, chain: 0 | 1 = 0) {
    const r = this.renderer;
    if (!r || r.lost) throw new Error(this.rendererError ?? "無法使用 WebGL");
    let media: MediaDraw | null = null;
    try {
      media = await this.mediaDraw(frame, audio, t);
    } catch (e) {
      console.error("[Livelyrics] 素材圖層錯誤：", e);
    }
    const beatIndex = beatIndexAt(this.project, t);
    const s = this.safety;
    const limiter = chain === 1 ? this.bgLimiter : this.limiter;
    // 專屬畫面: the program for the section (and the outgoing one during a transition). 音樂祭看板: the background
    // file is the sheet the line stands on, without its words, so that 背景 + 歌詞 give the full picture
    const words = this.wordsOf(frame, t);
    const pd = this.programDraw(frame.look, t, audio, beatIndex, words);
    const prevPd = frame.previous ? this.programDraw(frame.previousLook, t, audio, beatIndex, words, true) : null;
    let typeDraw: TypeDraw | null = this.typeMode && chain === 0 && this.typeDraw ? { ...this.typeDraw, relation: pd ? pd.relation : 0 } : null;
    // 字卡質感: the same rule as the live stage (the material's layout key is the card's on screen)
    if (typeDraw) typeDraw = await this.withMaterial(typeDraw);
    // the background variant (chain 1) has no lyric: the program sees no type mask either
    const noType = (d: ProgramDraw | null) => (d && chain === 1 ? { ...d, typeAmt: 0 } : d);
    // AI 背景圖: the state step() advanced; the background variant (chain 1) has no words to clear
    const shown = limiter && this.backgroundsOpen ? shownBackground(this.bg, this.backgrounds) : null;
    const background = shown
      ? backgroundDraw(shown, await this.backgroundPixels(shown, t), outputAspect(this.output), chain === 1 ? { ...this.bg, clearance: NO_CLEARANCE } : this.bg, {
          current: frame.current.target,
          previous: frame.transition && frame.previous ? frame.previous.target : null,
          progress: frame.transition ? frame.transition.progress : null,
          master: 1,
          color: (hex) => this.color(hex),
          plate: backdropIsPlate(this.project.output) ? 1 : 0,
        })
      : null;
    const pacer = this.pacer;
    const finish = this.finishDraw(frame, chain, [pd, prevPd]);
    const ok = r.render({
      current: { ...this.slotDraw(frame.current, audio, t, beatIndex), program: noType(pd) },
      previous: frame.previous ? { ...this.slotDraw(frame.previous, audio, t, beatIndex), program: noType(prevPd) } : null,
      transition: frame.transition ? { ...frame.transition, look: transitionLook(this.project.plan, frame.look.sectionIndex, frame.look.colorway) } : null,
      clock: t % 3600,
      media,
      background,
      // paced (the preview): the grid comes back through the fenced read, waited for off the main thread
      safety: s.on ? { soften: s.soften, gain: s.gain, alpha: limiter ? null : 1, measure: limiter ? { ...this.grid, sync: !pacer } : null, chain } : null,
      type: typeDraw,
      finish: finishEnabled(this.project.output) ? finish : null,
      camera: this.camera && { ...this.camera, ...clearOf(finish) },
      // (the background file leaves the words out, not what the hits print behind them)
      bars: chain === 1 && this.typeMode ? (this.typeDraw?.poster?.bars ?? null) : null,
    });
    if (!ok) throw new Error(this.rendererError ?? "WebGL 繪製失敗");
    let measured = limiter ? r.lastGrid : null;
    if (limiter && pacer) {
      await pacer.settle(r);
      const grids = r.takeGrids();
      measured = grids.find((x) => x.serial === r.frameSerial) ?? grids[grids.length - 1] ?? null;
    }
    if (limiter) {
      const g = measured;
      let alpha = 1;
      if (g && g.cols === this.grid.cols && g.rows === this.grid.rows) {
        const buf = this.gridBuf;
        for (let y = 0; y < g.rows; y++) {
          const src = (g.rows - 1 - y) * g.cols * 4;
          const dst = y * g.cols * 3;
          for (let x = 0; x < g.cols; x++) {
            buf[dst + x * 3] = g.data[src + x * 4] / 255;
            buf[dst + x * 3 + 1] = g.data[src + x * 4 + 1] / 255;
            buf[dst + x * 3 + 2] = g.data[src + x * 4 + 2] / 255;
          }
        }
        const step = limiter.step(t, dt, buf, this.typeMode ? null : this.lyricEstimate(frame));
        alpha = step.alpha;
        if (step.engaged && chain === 0) this.limiterEngaged++;
      }
      r.composeSafety(alpha);
    }
    // paced: the frame is finished on the GPU before anything reads the canvas (no stall then)
    if (pacer) await pacer.settle(r);
  }

  /**
   * 循環檔 (round 42): frame u (0..1) of a seamless loop of the song's 雕塑 alone, into `sceneCanvas` — no
   * words, no music in it, the colours of the section the loop is for. A pure function of u: the frame
   * after the last one is the first. False = this machine (or this song) has no piece to draw.
   */
  renderLoopFrame(u: number, loop: { kind: LoopKind; waves: number }): boolean {
    const r = this.renderer;
    const sections = this.project.plan?.sections ?? [];
    this.groove = null;
    if (!r || r.lost || !sections.length) return false;
    const by = (f: (e: number, best: number) => boolean) => sections.reduce((a, b) => (f(b.energy, a.energy) ? b : a));
    const at = loop.kind === "quiet" ? (sections.find((s) => s.kind === "verse") ?? by((e, m) => e < m)) : (sections.find((s) => s.kind === "chorus") ?? by((e, m) => e > m));
    const t = (at.start + at.end) / 2;
    const frame = offlineSceneFrame(this.project, t, this.clock);
    const still: StageAudioFrame = { level: 0, bass: 0, onset: 0, brightness: 0, beat: 0, energy: 0, pulse: 0 };
    const pd = this.programDraw(frame.look, t, still, 0, null);
    if (!pd?.monument) return false;
    const s = this.safety;
    const ok = r.render({
      current: { ...this.slotDraw(frame.current, still, t, 0), program: { ...pd, typeAmt: 0, typeBox: [0, 0, 0, 0], monument: { ...pd.monument, state: loopState(loop.kind, u, loop.waves) } } },
      previous: null,
      transition: null,
      clock: 0,
      media: null,
      background: null,
      // the brightness cap applies; nothing in a loop changes fast enough for the flash limiter
      safety: s.on ? { soften: s.soften, gain: s.gain, alpha: 1, measure: null, chain: 1 } : null,
      type: null,
      finish: null,
    });
    return ok && r.monumentState === "drawn";
  }

  private lyricEstimate(frame: OfflineSceneFrame): LyricEstimate | null {
    if (this.lyricAmt < 0.02) return null;
    const box = this.lyrics.textBounds();
    if (!box) return null;
    return { box, rgb: transformRgb(this.color(frame.lyricLook.lyricColor), this.safety), amount: this.lyricAmt * LYRIC_INK };
  }

  /**
   * 後製 (round 35): the finish for this frame. The two looks of a section change meet along its
   * progress; chain 1 (the background-only picture) has no words, so nothing is cleared for them.
   */
  private finishDraw(frame: OfflineSceneFrame, chain: 0 | 1, [draw, was]: [ProgramDraw | null, ProgramDraw | null]) {
    const part = (look: StageLook, program: ProgramDraw | null) => ({
      colorway: [this.color(look.colorway[0]), this.color(look.colorway[1]), this.color(look.colorway[2])] as const,
      energy: look.section?.energy ?? 0.5,
      streams: streamsFrom(program?.sculpture),
    });
    const previous = frame.transition && frame.previous && frame.previousLook ? part(frame.previousLook, was) : null;
    return finishBetween(part(frame.look, draw), previous, frame.transition ? frame.transition.progress : null, { place: this.place, amount: chain === 1 ? 0 : this.lyricAmt, typeLayer: this.typeMode });
  }

  private slotDraw(slot: SceneSlot, audio: StageAudioFrame, t: number, beatIndex: number): SceneDraw {
    const target = slot.target;
    const share = shareOf(this.project.output?.groove);
    const punch = punchOf(share);
    return {
      scene: target.scene,
      lookKey: target.lookKey,
      uniforms: {
        time: surged(slot.clock, this.clock.ahead(t)),
        clock: t % 3600,
        bg: this.color(target.colorway[0]),
        primary: this.color(target.colorway[1]),
        accent: this.color(target.colorway[2]),
        speed: target.params.speed,
        density: target.params.density,
        intensity: target.params.intensity,
        reactivity: target.params.reactivity * share,
        level: audio.level,
        bass: audio.bass * punch,
        onset: audio.onset * punch,
        beat: audio.beat,
        beatIndex,
        energy: audio.energy,
        pulse: audio.pulse * punch,
        seed: this.seed,
      },
    };
  }

  private async mediaDraw(frame: OfflineSceneFrame, audio: StageAudioFrame, t: number): Promise<MediaDraw | null> {
    const project = this.project;
    const { look, lyricLook, state } = frame;
    const printed = !!posterViewOf(project.plan);
    const m = resolveMediaFrame(project.plan, this.assetMap, look.sectionIndex, t, look.colorway, !printed);
    if (!m.current && !m.previous) return null;
    const beat: BeatInfo = beatAt(project.analysis, t) ?? { index: 0, phase: audio.beat, start: t - audio.beat * 0.5 };
    const layers: MediaLayerDraw[] = [];
    for (const l of [m.current, m.previous]) {
      if (!l) continue;
      const src = await this.media.frame(l.asset, mediaVideoTime(l, printed ? printedTime(t) : t, beat, printed));
      const d = mediaLayerDraw(l, t, beat, src, outputAspect(this.output), (hex) => this.color(hex), punchOf(shareOf(project.output?.groove)));
      if (d) layers.push(d);
    }
    if (!layers.length) return null;
    const lines = project.lyrics?.lines ?? [];
    const line = typeof state.lineIndex === "number" ? lines[state.lineIndex] : undefined;
    const style = line ? resolveLineDesign(project.plan, line.id, lyricLook.lyricStyle, null).style : "hidden";
    const showing = (!!line && !!line.text?.trim() && style !== "hidden") || (this.typeMode && titleCardShowing(project, t, state.lineIndex));
    const textBox = layers.some((l) => l.treatment === TREATMENT_CODE["mask-lyrics"]) ? (this.typeMode ? this.type.textBounds(this.output) : this.lyrics.textBounds()) : null;
    const lyricBox = mediaLyricBox(textBox, showing, style, lyricLook, this.output.lyricSafe, outputAspect(this.output));
    // (the type layer's words: as on the live stage, the photograph makes way for them from one line to the next)
    if (!this.typeMode) return { layers, time: t, lyricBox, lyricAmount: this.lyricAmt };
    const { place, amount } = this.inPhoto;
    return { layers, time: t, ...(place.box ? { lyricBox: place.box, lyricOver: handOver(place) } : { lyricBox }), lyricAmount: amount };
  }

  /**
   * Render song time t. Consecutive calls one frame apart step the animations by exactly one
   * frame; anything else pre-rolls first. `fps` is the export frame rate.
   */
  async renderFrame(t: number, fps: number, req: OfflineFrameRequest, opts: { signal?: AbortSignal } = {}): Promise<void> {
    if (this.destroyed) throw new Error("renderer destroyed");
    if (!opts.signal) return this.renderFrameNow(t, fps, req);
    // round 20 (M7): a cancellable render is paced for its whole length (pre-roll, GPU, read-backs)
    this.pacer = new Pacer(opts.signal);
    try {
      await this.renderFrameNow(t, fps, req, opts.signal);
    } finally {
      this.pacer = null;
    }
  }

  private async renderFrameNow(t: number, fps: number, req: OfflineFrameRequest, signal?: AbortSignal): Promise<void> {
    const dt = 1 / fps;
    const last = this.lastT;
    this.wantBackground = req.background ?? req.scene;
    if (last == null || t < last - 1e-9 || t - last > dt * 1.5) await this.preroll(t, fps, signal);
    throwIfAborted(signal);
    const d = this.lastT == null ? 0 : t - this.lastT;
    const { frame, audio } = this.step(t, d);

    if (this.typeMode) {
      await this.renderTypeFrame(frame, audio, t, d, req);
      return;
    }
    if (req.scene || this.wantBackground) await this.renderScene(frame, audio, t, d);
    if (req.lyrics) {
      const ctx = this.lyricCanvas.getContext("2d");
      if (ctx && this.painter) this.painter.paint(ctx, { t, matte: false });
    }
    if (req.matte) {
      const ctx = this.matteCanvas.getContext("2d");
      if (ctx && this.painter) this.painter.paint(ctx, { t, matte: true });
    }
  }

  /** Type mode: the full frame (chain 0), the background (chain 1) and the type layer alone. */
  private async renderTypeFrame(frame: OfflineSceneFrame, audio: StageAudioFrame, t: number, d: number, req: OfflineFrameRequest) {
    const wantFull = req.scene;
    const wantBg = req.background ?? req.scene;
    if (wantFull || req.lyrics || req.matte) {
      await this.renderScene(frame, audio, t, d, 0);
      const ctx = this.fullCanvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.drawImage(this.sceneCanvas, 0, 0);
      }
    }
    if (req.lyrics || req.matte) await this.paintTypeLayer(req.lyrics, req.matte);
    if (wantBg) await this.renderScene(frame, audio, t, d, 1);
  }

  /** The type pass alone over transparent into the lyric canvas (coloured) and the matte (white at its alpha). */
  /** 字卡質感: the draw with the song's material while the card on screen has the layout it was made for. */
  private async withMaterial(draw: TypeDraw): Promise<TypeDraw> {
    const m = this.material;
    if (!draw.card || !m || m.titleCard !== draw.card || !this.media.ready(m)) return draw;
    const px = await this.media.frame(m, 0);
    return px.source ? { ...draw, material: { key: m.id, source: px.source, version: px.version, width: px.width, height: px.height } } : draw;
  }

  private async paintTypeLayer(color: boolean, matte: boolean) {
    const pacer = this.pacer;
    const r = this.renderer;
    const W = this.width;
    const H = this.height;
    const lctx = this.lyricCanvas.getContext("2d");
    const mctx = this.matteCanvas.getContext("2d");
    lctx?.clearRect(0, 0, W, H);
    mctx?.clearRect(0, 0, W, H);
    const plain = this.typeDraw;
    if (!r || !plain) return;
    const draw = await this.withMaterial(plain);
    const s = this.safety;
    const data = pacer ? await r.renderTypeLayerAsync(draw, s.on ? s.soften : 0, s.on ? s.gain : 1, pacer.signal).catch(() => null) : r.renderTypeLayer(draw, s.on ? s.soften : 0, s.on ? s.gain : 1);
    if (pacer) throwIfAborted(pacer.signal);
    if (!data) return;
    const col = color && lctx ? lctx.createImageData(W, H) : null;
    const mat = matte && mctx ? mctx.createImageData(W, H) : null;
    // GL rows are bottom-up and premultiplied; canvas image data is top-down and straight
    for (let y = 0; y < H; y++) {
      if (pacer && y % 64 === 0) await pacer.tick();
      const src = (H - 1 - y) * W * 4;
      const dst = y * W * 4;
      for (let x = 0; x < W * 4; x += 4) {
        const a = data[src + x + 3];
        if (!a) continue;
        if (col) {
          const k = 255 / a;
          col.data[dst + x] = Math.min(255, data[src + x] * k);
          col.data[dst + x + 1] = Math.min(255, data[src + x + 1] * k);
          col.data[dst + x + 2] = Math.min(255, data[src + x + 2] * k);
          col.data[dst + x + 3] = a;
        }
        if (mat) {
          mat.data[dst + x] = 255;
          mat.data[dst + x + 1] = 255;
          mat.data[dst + x + 2] = 255;
          mat.data[dst + x + 3] = a;
        }
      }
    }
    if (col) lctx!.putImageData(col, 0, 0);
    if (mat) mctx!.putImageData(mat, 0, 0);
  }

  /** The complete frame into `ctx` (scene, media and lyrics). */
  drawFull(ctx: CanvasRenderingContext2D) {
    if (this.typeMode) ctx.drawImage(this.fullCanvas, 0, 0);
    else {
      ctx.drawImage(this.sceneCanvas, 0, 0);
      ctx.drawImage(this.lyricCanvas, 0, 0);
    }
  }

  /** Show the hidden lyric DOM (diagnostics: compare the DOM rendering with the painted canvas). */
  setDomVisible(on: boolean, style: Partial<CSSStyleDeclaration> = {}) {
    Object.assign(this.wrap.style, on ? { width: `${this.width}px`, height: `${this.height}px`, zIndex: "9999", background: "#000", ...style } : { width: "0", height: "0", zIndex: "-1" });
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.lyrics.destroy();
    this.type.destroy();
    this.wrap.remove();
    this.media.destroy();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
