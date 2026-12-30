// The imperative core behind <StageView>: owns the canvas, the WebGL renderer,
// the lyric layer and the overlays, and runs one requestAnimationFrame loop that
// reads store.get() and derives everything from StageState + project.
// It never throws to its caller: every frame is guarded, GL failures fall back to
// a CSS gradient, and a broken lyric layer disables itself instead of the output.

import { stageAssets } from "@/lib/asset-scope";
import { transitionLook } from "@/lib/stage/transition-look";
import { SCENE_IDS } from "@/lib/schema";
import { parseHex, rgba, type RGB } from "@/lib/stage/color";
import { clockRate, SceneDirector, type SceneSlot, type SceneTarget } from "@/lib/stage/director";
import { TRANSITION_CODE } from "@/lib/stage/scenes/composite";
import { AudioFeatureMixer, type StageAudioFrame } from "@/lib/stage/features";
import { cameraOf, Carried, driven, OneShot, pictureOf, punchOf, struckBy, surged, takes, UNSTRUCK, type Struck } from "@/lib/stage/camera";
import { grooveAt, shareOf, type Groove, type LiveCount } from "@/lib/stage/groove";
import { StageRenderer, type BackgroundDraw, type GridReadback, type MediaDraw, type MediaLayerDraw, type SceneDraw, type TypeDraw } from "@/lib/stage/gl/renderer";
import { FlashLimiter, LYRIC_INK, SAFETY_OFF, gridSize, projectSafety, transformRgb, type ActiveSafety, type LyricEstimate } from "@/lib/stage/safety";
import { placementBox, writingModeFor } from "@/lib/stage/lyrics/layout";
import { TREATMENT_CODE, beatAt, resolveMediaFrame, type BeatInfo, type MediaLayerState } from "@/lib/stage/media/model";
import { movedBy } from "@/lib/shift";
import type { SectionRange } from "@/lib/timeline";
import { titleMaterialOf } from "@/lib/title-material";
import { backgroundDraw, backgroundsCanShow, heldBackgrounds, initialLiveBackground, motionDuration, motionSeam, motionTime, shouldMeasure, stageBackgrounds, stepLiveBackground, stepPlate, type Box, type LiveBackground } from "@/lib/stage/media/background";
import { stageMotionOf } from "@/lib/ai-background";
import { finishBetween, finishEnabled, streamsFrom, type FinishDraw } from "@/lib/stage/finish";
import type { MediaPixels } from "@/lib/stage/media/draw";
import { MotionBlend } from "./MotionBlend";
import { isVideoAsset, mediaLayerDraw, mediaLyricBox, mediaVideoTime } from "@/lib/stage/media/draw";
import { backdropIsPlate, DEFAULT_OUTPUT, outputAspect, renderSize } from "@/lib/output";
import { titleCardShowing } from "@/lib/type/title-card";
import { handOver, NO_PLACE, NO_WORDS, stepAmount, stepPlace, stepWords, uvBox, type WordsHeld, type WordsPlace } from "@/lib/stage/words-place";
import { hashString, rasterizeMotif } from "@/lib/stage/motif";
import { goesByEar, isTimed, songState, stageTime, type StageState, type StageStore } from "@/lib/stage/protocol";
import { clamp, lyricLookAt, resolveLineDesign, resolveLook, type StageLook } from "@/lib/stage/resolve";
import { resolveTypography, type StageTypography } from "@/lib/stage/typography";
import { hasTypeSystem, typeModeActive } from "@/lib/type/resolve";
import { activeProgram, programCode } from "@/lib/stage/program/model";
import { monumentKey, storedMonument } from "@/lib/stage/monument/spec";
import { sculptureKey, storedSculpture } from "@/lib/stage/sculpture/stored";
import { MODE_CUT, blendProgramDraw, openness, programFrame, programLookKey, sameProgram, wordsOf } from "@/lib/stage/program/runtime";
import { stepRun, type SectionRun } from "@/lib/poster/run";
import { posterLookAt } from "@/lib/poster/state";
import { posterProject, posterState, posterViewOf } from "@/lib/poster/view";
import type { ProgramDraw } from "@/lib/stage/gl/renderer";
import type { Asset, LyricStyleId, Project, ProjectOutput, SceneId } from "@/lib/types";
import { LyricLayer } from "./lyrics/LyricLayer";
import { TypeLayer } from "./type/TypeLayer";
import { MediaSources } from "./MediaSources";
import { buildGuides, buildTestPattern, type GuidesHandle, type TestPatternHandle } from "./overlays";

export interface StageStats {
  /** frames per second over the last second */
  fps: number;
  /** "webgl2" | "webgl1" | "fallback" (CSS gradient) | "lost" */
  backend: "webgl2" | "webgl1" | "fallback" | "lost";
  /** drawing buffer size in pixels */
  width: number;
  height: number;
  /** adaptive resolution factor currently applied (0.5..1) */
  quality: number;
  scene: SceneId;
  sectionIndex: number | null;
  /** LED 安全模式 (phase 3): what the limiter is doing; null when safe mode is off */
  safety: SafetyStats | null;
  /** 專屬畫面 (phase 7): the song's scene program on this stage; null when the plan has none */
  program: ProgramStatus | null;
}

/**
 * 專屬畫面 on a stage: compiling, drawing, or switched off with the reason (the section's built-in
 * scene is drawn instead: a compile failure, or frames over budget for a sustained period).
 */
export interface ProgramStatus {
  state: "pending" | "ready" | "failed" | "slow" | "override";
  title: string;
  /** the song's 雕塑畫面 cannot be drawn on this machine: its flat stand-in shows */
  flat?: boolean;
  /** the compiler's log (failed) */
  log?: string;
}

/** A program is switched off after this long with frames over PROGRAM_SLOW_DT at the lowest render quality. */
export const PROGRAM_SLOW_SECONDS = 5;
export const PROGRAM_SLOW_DT = 1 / 18;
/** …then the built-in scene draws for this long; the program is switched off only if that is clearly faster */
export const PROGRAM_PROBE_MS = 2500;
export const PROGRAM_SLOW_GAIN = 0.5;
/** a probe that cleared the program waits this long before the next one */
export const PROGRAM_PROBE_COOLDOWN_MS = 30_000;

export interface SafetyStats {
  /** brightness cap (linear, 0.2..1) */
  brightness: number;
  flashLimit: boolean;
  /** the flash limiter is damping right now */
  damping: boolean;
  /** damping episodes since this project went on stage */
  engaged: number;
  /** damping episodes per plan section index */
  bySection: Record<number, number>;
  /** displayed / source transitions in the last second (source = what the design asked for) */
  transitions: number;
  sourceTransitions: number;
  /** the GL safety passes failed to compile: CSS brightness cap only, no flash limiting */
  degraded: boolean;
}

export interface StageEngineOptions {
  forceWebGL1?: boolean;
  /** leave the song's 立體主角 or 雕塑畫面 out of the picture, the words laid out as if it stood there (the grey legibility probe) */
  hideModel?: boolean;
}

/**
 * Keep the internal render size within ~QHD; lyrics are DOM and stay crisp regardless. A larger
 * output canvas (4K, a 3840 × 1080 wall) raises the cap up to that canvas so the projection
 * window can render it 1:1; adaptive quality still steps down when frames drop.
 */
const MAX_PIXELS = 2560 * 1440;
const MAX_OUTPUT_PIXELS = 3840 * 2160;
const BLACKOUT_SECONDS = 0.4;
/** A song that jumps stands still for a moment while its audio is found. What stands on the wall takes that for no pause (ms). */
const PLAYS_ON_MS = 250;
/** The song's clock and the wall's go together; where they part by more than this in one frame, somebody has moved the song (s). */
const CLOCK_CUT = 0.12;
/** 手動切換: nothing has been on the wall yet */
const NO_SHEET: { key: string; at: number; now: number; count: LiveCount | null } = { key: "", at: 0, now: 0, count: null };

export class StageEngine {
  private canvas: HTMLCanvasElement;
  private fallback: HTMLDivElement;
  private overlay: HTMLDivElement;
  private guides: GuidesHandle;
  private testPattern: TestPatternHandle;
  private lyrics: LyricLayer;
  /** 字體藝術 (phase 6): plans with a type system draw their lyrics through the GL type pass */
  private type: TypeLayer;
  private typeMode = false;
  private renderer: StageRenderer | null;
  private director = new SceneDirector();
  private mixer = new AudioFeatureMixer();
  private resizeObserver: ResizeObserver | null = null;

  private project: Project | null = null;
  private store: StageStore | null = null;
  private showGuides = false;
  private renderScale = 1;
  private adaptive = true;
  private transitionScale = 1;
  /** an inspection stage (the lab): anchored transitions hold their moment while paused */
  private inspect = false;
  /** the layout editor: a stopped song shows its sheet complete */
  private settled = false;
  /** a preview of one section at a time: each begins as the song brings it, whatever was looked at before */
  private apart = false;
  private quality = 1;
  /** 雕塑畫面: the share of the frame the piece is drawn at */
  private pieceScale = 1;
  private onStats: ((s: StageStats) => void) | null = null;

  private raf = 0;
  private last = 0;
  private clock = 0;
  private blackAmt = 0;
  private masterIntensity = 1;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private sizeDirty = true;
  private destroyed = false;
  private errors = 0;
  private motifKey: string | null = null;
  private motifToken = 0;
  private prewarmKey = "";
  private fallbackKey = "";
  private colorCache = new Map<string, RGB>();
  private typography: StageTypography;
  private typographyPlan: unknown = undefined;
  private seed = 0;
  private frameTimes: number[] = [];
  private slowSince = 0;
  private fastSince = 0;
  private statsAt = 0;
  private frames = 0;
  private dprRaw = 0;
  private audio: StageAudioFrame | null = null;
  /** 律動 (round 46): what the music does to the wall in this frame (a band on stage is heard by the store's own ear, ear.ts) */
  private groove: Groove | null = null;
  /** …and everything struck since the page opened: a scene's movement goes on with it (camera.ts) */
  private struck: Struck = UNSTRUCK;
  /** 跟著節奏動: how much of it the operator leaves, on its way from one setting to another (null = nothing on stage yet) */
  private share: number | null = null;
  private heardStruck: Struck | null = null;
  /** where the music was heard in the last frame: the picture goes on from there where its clock is cut (camera.ts) */
  private heardIn: { t: number; byEar: boolean; looping: boolean; offset: number; section: number | null; held: boolean; kept: boolean } | null = null;
  private shot = new OneShot();
  /** …and so do the numbers a picture reads off that clock: how far the song has come, and how far its section has (with a 雕塑 in it) */
  private far = new Carried();
  private within = new Carried();
  /** the moment of the song the picture stands at, and the section: a frozen one stays where it was frozen while the song goes on; into another section it goes as that one is when nothing has led up to it */
  private stands: { t: number; section: number | null; kept: boolean; begins: boolean } | null = null;
  /** the program's picture as it is on the wall (on its way from another section's, as the renderer merges the two; null: none is up), and the slot that goes in a change */
  private drawn: ProgramDraw | null = null;
  private outgoing: SceneSlot | null = null;
  /** 立體主角: since when (s) its section has been on the stage and how open it stood on the wall then (null: it was not there, and it goes from where the section before it in the song leaves it) */
  private came: { ago: number; from: number | null } | null = null;
  /** the reactivity the camera goes by: a held picture keeps the one it was held with */
  private react: number | null = null;
  /** …and, for a band, since when what is on the wall has been there, on the ear's clock (s): a pose waits until a sheet has been up a while */
  private sheetUp = NO_SHEET;
  private beatN = 0;
  /** the project as the page gave it, whether an operator's override takes its poster off the wall, and how far 歌詞偏移 moves its words (s) */
  private given: Project | null = null;
  private forced = false;
  private offset = 0;
  /** 音樂祭看板: where the song was in the last frame, whether it played into the section it is in, and the beat of its own grid */
  private posterRun: SectionRun & { at: number | null } = { section: null, t: 0, crossed: false, at: null };
  /** …and when it last ran, on the page's clock (ms) */
  private playedAt = -Infinity;
  private lastBeat = 0;
  private media = new MediaSources();
  private assetMap = new Map<string, Asset>();
  private assetsRef: unknown = undefined;
  private bandAssetsRef: unknown = undefined;
  private assets: Asset[] = [];
  /** AI 背景圖: the stage's generated stills, loaded only while the LED safety gate lets them show */
  private backgrounds: Asset[] = [];
  private backgroundsOpen = false;
  /** the still's fade and clearance, and the still on screen (kept, and loaded, while it fades out after leaving the list) */
  private bg: LiveBackground = initialLiveBackground();
  /** round 33: each still's motion clip (still id → clip), loaded with the stills while the gate is open */
  private motions = new Map<string, Asset>();
  /** 字卡質感 (round 39): the song's title material while it is on the stage, and what the last frame did with it */
  private material: Asset | null = null;
  private materialDrew: "on" | "stale" | "loading" | "" = "";
  private materialFlag = "";
  private motionBlend = new MotionBlend();
  /** what the still on screen drew this frame: "clip" (its motion clip), "still" (the still standing in for it), "" (it has no clip) */
  private motionDrew: "" | "clip" | "still" = "";
  /** 凍結 is on this frame: the clip holds with the scene */
  private sceneFrozen = false;
  private motionFlag = "";
  /** stills whose texture is on the GPU ahead of their first draw */
  private bgUploaded = new Set<string>();
  /** the DOM lyric box for the still's clearance (legacy styles), re-measured LEGACY_BOX_MS / per line */
  private bgLegacyBox: Box | null = null;
  private bgLegacyAt: { at: number; line: number | null } | null = null;
  private bgFlag = "";
  private mediaKey = "";
  private lyricAmt = 0;
  /** where the light makes way for the words (words-place.ts) */
  private place: WordsPlace = NO_PLACE;
  /** …and where a photograph does: it dissolves over a whole section change, and has the last words' place until it has gone */
  private inPhoto: WordsHeld = NO_WORDS;
  private frozenAt: number | null = null;
  /** 音樂祭看板: the clock of the printed picture (s) */
  private printClock = 0;
  private lastMediaT: number | null = null;
  private lastMediaSection: number | null = null;
  private fadeOk = false;
  private mediaLayers = 0;
  private textBox: [number, number, number, number] | null = null;
  private textBoxAt = 0;
  private output: ProjectOutput = DEFAULT_OUTPUT;
  // LED 安全模式 (phase 3)
  private safety: ActiveSafety = SAFETY_OFF;
  private limiter: FlashLimiter | null = null;
  /** α of every rendered frame whose grid has not been observed yet, by render serial */
  private pendingAlpha = new Map<number, { t: number; alpha: number; lyric: LyricEstimate | null }>();
  /** limiter readbacks used / thrown away so far (e2e diagnostics: data-limiter-measured / -lost) */
  private gridsMeasured = 0;
  private gridsLost = 0;
  private gridBuf: Float32Array | null = null;
  private engagedBySection: Record<number, number> = {};
  private engagedTotal = 0;
  private lastDamping = false;
  private lastFps = 0;
  private cssCapKey = "";
  private lyricBoxAt = 0;
  private lyricBox: [number, number, number, number] | null = null;
  // 專屬畫面 (phase 7)
  /** program keys switched off on this stage, with why */
  private programOff = new Map<string, { state: "failed" | "slow"; log?: string }>();
  private programOffKeys = new Set<string>();
  private programStatus: ProgramStatus | null = null;
  private programStatusKey = "";
  private slowFor = 0;
  /** smoothed frame time while the program draws */
  private programDt = 1 / 60;
  /** the built-in scene stands in for a moment to see whether the program is the slow part */
  private probe: { key: string; until: number; sum: number; n: number; programDt: number } | null = null;
  private probeAfter = 0;
  private statsDirty = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly opts: StageEngineOptions = {},
  ) {
    this.fallback = document.createElement("div");
    Object.assign(this.fallback.style, { position: "absolute", inset: "0", transition: "background 1s ease", display: "none" });
    this.canvas = document.createElement("canvas");
    Object.assign(this.canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block" });
    this.canvas.setAttribute("aria-hidden", "true");
    root.append(this.fallback, this.canvas);

    this.lyrics = new LyricLayer(root);
    this.type = new TypeLayer(root, this.lyrics.root);
    this.testPattern = buildTestPattern();
    this.overlay = document.createElement("div");
    Object.assign(this.overlay.style, { position: "absolute", inset: "0", background: "#000", opacity: "0", pointerEvents: "none" });
    this.guides = buildGuides();
    root.append(this.testPattern.root, this.overlay, this.guides.root);

    this.renderer = StageRenderer.create(this.canvas, {
      forceWebGL1: opts.forceWebGL1,
      onError: (m) => console.error(`[Livelyrics] ${m}`),
      onContextChange: (lost) => {
        this.sizeDirty = true;
        if (!lost) this.prewarmKey = "";
        this.bgUploaded.clear();
      },
    });
    if (!this.renderer) {
      this.canvas.style.display = "none";
      console.warn("[Livelyrics] 無法使用 WebGL，舞台改用 CSS 漸層背景。");
    }
    this.typography = resolveTypography(null);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.sizeDirty = true;
      });
      this.resizeObserver.observe(root);
    }
    document.fonts?.addEventListener?.("loadingdone", this.onFontsLoaded);
    document.fonts?.ready?.then(this.onFontsLoaded).catch(() => {});
    this.raf = requestAnimationFrame(this.tick);
  }

  // -------------------------------------------------------------------------
  // inputs

  setProject(given: Project | null) {
    this.given = given;
    this.lay();
  }

  /**
   * 音樂祭看板: the stage draws the poster over the design (the stored plan never changes); a scene or a lyric style that
   * the operator forces stands over the design itself. Either has its words where 歌詞偏移 puts them (shift.ts).
   */
  private lay() {
    const given = movedBy(this.given, this.offset);
    const project = this.forced ? given : posterProject(given);
    const previousId = this.project?.id ?? null;
    this.project = project;
    if (!project) return;
    if (previousId != null && project.id !== previousId) this.startOver();
    this.seed = (hashString(project.id || "stage") % 1000) / 37;
    const plan = project.plan;
    if (plan !== this.typographyPlan) {
      this.typographyPlan = plan;
      this.typography = resolveTypography(plan);
    }
    // the type pass compiles ahead of the scenes: the first line must not wait for it
    if (hasTypeSystem(plan)) this.renderer?.prewarmType();
    const output = project.output && project.output.width > 0 && project.output.height > 0 ? project.output : DEFAULT_OUTPUT;
    if (output.width !== this.output.width || output.height !== this.output.height) this.sizeDirty = true;
    this.output = output;
    this.syncMedia(project);
    const svg = plan?.keyVisual?.motifSvg ?? "";
    const motifKey = `${project.id}|${svg}`;
    if (motifKey !== this.motifKey) {
      this.motifKey = motifKey;
      const token = ++this.motifToken;
      void rasterizeMotif(svg, `${project.meta?.title ?? ""}${project.id}`).then(({ canvas }) => {
        if (token === this.motifToken && !this.destroyed) this.renderer?.setMotif(canvas);
      });
    }
  }

  /**
   * Another project replaced the one on stage (the show output's next item): its first frame is
   * its own look, without a section cross-fade from the previous item (the take's fade through
   * black, or a deliberate cut, is the transition) and without the old media / freeze state.
   */
  private startOver() {
    this.director.reset();
    this.lastMediaT = null;
    this.lastMediaSection = null;
    this.fadeOk = false;
    this.frozenAt = null;
    this.lyricAmt = 0;
    this.place = NO_PLACE;
    this.inPhoto = NO_WORDS;
    this.textBox = null;
    this.audio = null;
    this.groove = null;
    this.struck = UNSTRUCK;
    this.heardStruck = null;
    this.heardIn = null;
    this.came = null;
    this.drawn = null;
    this.outgoing = null;
    this.shot = new OneShot();
    this.far = new Carried();
    this.within = new Carried();
    this.stands = null;
    this.react = null;
    this.share = null;
    this.sheetUp = NO_SHEET;
    this.bg = initialLiveBackground();
    this.bgLegacyBox = null;
    this.bgLegacyAt = null;
    this.resetLimiter();
    this.slowFor = 0;
  }

  /** A new project (or safe mode turned on): the limiter and the low-pass start from scratch. */
  private resetLimiter() {
    this.limiter?.reset();
    this.pendingAlpha.clear();
    this.renderer?.resetSafetyFeedback();
    this.engagedBySection = {};
    this.engagedTotal = 0;
    this.lastDamping = false;
    this.lyricBox = null;
  }

  /** Load the band media the plan uses (and keep the asset lookup current). */
  private syncMedia(project: Project) {
    const raw = Array.isArray(project.assets) ? project.assets : [];
    const used = new Set<string>();
    for (const s of project.plan?.sections ?? []) if (s?.media?.assetId) used.add(s.media.assetId);
    if (raw !== this.assetsRef || project.bandAssets !== this.bandAssetsRef) {
      this.assetsRef = raw;
      this.bandAssetsRef = project.bandAssets;
      this.backgrounds = stageBackgrounds(project);
      this.assets = stageAssets(project);
      this.assetMap = new Map(this.assets.map((a) => [a.id, a]));
    }
    // AI 背景圖: only loaded while LED safe mode and its flash limiter are on (they never show otherwise);
    // all of them up front, so a section's still is there before its section starts. The still on
    // screen stays loaded while it fades out after leaving the list (deleted, switched off, gate closed).
    const open = backgroundsCanShow(projectSafety(project));
    this.backgroundsOpen = open;
    const stills = heldBackgrounds(open ? this.backgrounds : [], this.bg);
    for (const background of stills) used.add(background.id);
    // round 33: a still's motion clip plays in its place (only the one on screen is decoded)
    this.motions.clear();
    for (const still of stills) {
      const clip = stageMotionOf(raw, still.id);
      if (clip) {
        this.motions.set(still.id, clip);
        used.add(clip.id);
      }
    }
    // 字卡質感: the title card's material (an ink colour, not a background: it does not wait for the still's gate)
    const material = titleMaterialOf(raw);
    this.material = material && material.stageOff !== true && material.mimeType.startsWith("image/") ? material : null;
    if (this.material) used.add(this.material.id);
    const assets = [...this.assets, ...stills, ...this.motions.values(), ...(this.material ? [this.material] : [])];
    const key = `${project.id}|${project.bandId ?? ""}|${open ? "bg" : "nobg"}|${assets.map((a) => `${a.id}:${a.file}:${a.scope ?? ""}`).join(",")}|${[...used].sort().join(",")}`;
    if (key === this.mediaKey) return;
    this.mediaKey = key;
    this.media.setAssets(project, assets, used);
    const keep = new Set(assets.map((a) => a.id));
    this.renderer?.pruneMedia(keep);
    for (const id of [...this.bgUploaded]) if (!keep.has(id)) this.bgUploaded.delete(id);
    if (used.size) this.renderer?.prewarmMedia();
  }

  /**
   * AI 背景圖 for this frame: steps the still's fade and the words' clearance (the same steps as the
   * export), uploads the stills' textures ahead of use, and returns the draw (null = nothing to add).
   * A still that leaves (deleted, switched off, the gate closed, the last one gone) dips out over
   * SWITCH_SECONDS; once it is out its pixels are unloaded.
   */
  private backgroundFrame(project: Project, look: StageLook, df: { current: SceneSlot; previous: SceneSlot | null; transition: { progress: number } | null }, dt: number, now: number): BackgroundDraw | null {
    const r = this.renderer;
    const held = this.bg.shown;
    if (!r || r.lost) {
      // nothing can be drawn: start over once the renderer is back
      if (held || this.bg.clearance.box) this.bg = initialLiveBackground();
      if (held) this.syncMedia(project);
      return null;
    }
    const open = this.backgroundsOpen && backgroundsCanShow(this.safety);
    if (!(open && this.backgrounds.length > 0) && !this.bg.fade.id) {
      // nothing on screen and nothing to show
      if (this.bg.clearance.box) this.bg = initialLiveBackground();
      return null;
    }
    if (open) {
      for (const a of this.backgrounds) {
        if (this.bgUploaded.has(a.id)) continue;
        const px = this.media.frame(a, now);
        if (px.source && r.preloadMedia({ key: a.id, ...px })) this.bgUploaded.add(a.id);
      }
    }
    this.bg = stepLiveBackground(this.bg, {
      assets: this.backgrounds,
      open,
      sectionIndex: look.sectionIndex,
      sectionCount: project.plan?.sections?.length ?? 0,
      ready: (a) => !!this.media.frame(a, now).source,
      // type mode: the type layer's words (no layout read); legacy: the DOM box measured after the last update
      textBox: this.typeMode ? this.type.clearBounds(this.output) : this.bgLegacyBox,
      showing: this.presence.showing,
      dt,
      arrives: this.typeMode && this.type.arrives,
    });
    const shown = this.bg.shown;
    // the still on screen changed: one that only stayed loaded for its fade-out is unloaded now
    if (held && held.id !== shown?.id) this.syncMedia(project);
    if (!shown) return null;
    return backgroundDraw(shown, this.backgroundPixels(shown, now), outputAspect(this.output), this.bg, {
      current: df.current.target,
      previous: df.transition && df.previous ? df.previous.target : null,
      progress: df.transition ? df.transition.progress : null,
      master: this.masterIntensity,
      color: (hex) => this.color(hex),
      plate: (this.plateAmt = stepPlate(this.plateAmt, backdropIsPlate(project.output), dt)),
    });
  }

  /** Round 36: how much the still is the main picture, eased across a change of the song's setting. */
  private plateAmt: number | null = null;

  /**
   * The pixels of the still on screen: its motion clip where it has one (looping on the scene clock,
   * so 凍結 holds it with the scene; dissolved to the still around the loop point), else the still. A
   * clip that is not ready is the still.
   */
  private backgroundPixels(still: Asset, now: number): MediaPixels {
    const stillPixels = this.media.frame(still, now);
    const clip = this.motions.get(still.id);
    if (!clip) {
      this.motionDrew = "";
      return stillPixels;
    }
    const duration = motionDuration(clip, this.media.duration(clip));
    const at = motionTime(this.clock, duration);
    const clipPixels = this.media.frame(clip, now, { wanted: at, playing: !this.sceneFrozen });
    const pixels = this.motionBlend.compose(clipPixels, stillPixels, motionSeam(at, duration, clip.motionLoop === true));
    this.motionDrew = pixels === stillPixels ? "still" : "clip";
    return pixels;
  }

  /** Legacy lyric styles: the DOM box for the still's clearance (reads layout, so throttled; at once on a new line). */
  private measureBackgroundBox(now: number, line: number | null) {
    // also while a still fades out after leaving the list: the words stay cleared until it is gone
    const stills = (this.backgroundsOpen && this.backgrounds.length > 0) || this.bg.fade.id != null;
    if (!stills || this.typeMode) {
      this.bgLegacyBox = null;
      this.bgLegacyAt = null;
      return;
    }
    if (!shouldMeasure(this.bgLegacyAt, now, line)) return;
    this.bgLegacyAt = { at: now, line };
    this.bgLegacyBox = this.lyrics.textBounds();
  }

  setStore(store: StageStore) {
    this.store = store;
  }

  setShowGuides(on: boolean) {
    this.showGuides = on;
  }

  setRenderScale(scale: number) {
    const s = clamp(scale, 0.25, 1, 1);
    if (s !== this.renderScale) {
      this.renderScale = s;
      this.sizeDirty = true;
      this.tunePiece();
    }
  }

  /** 雕塑畫面: the share of its full quality this stage has the time for; a small preview is drawn no finer than it is shown. */
  private tunePiece() {
    this.renderer?.setMonumentQuality(this.pieceScale, this.renderScale < 1 ? "preview" : "live");
  }

  setAdaptive(on: boolean) {
    this.adaptive = on;
    if (!on && this.quality !== 1) {
      this.quality = 1;
      this.sizeDirty = true;
    }
    if (!on && this.pieceScale !== 1) {
      this.pieceScale = 1;
      this.tunePiece();
    }
  }

  /** slow down section transitions (stage lab inspection); 1 = normal */
  /** The stage lab: a paused song holds a section transition at its anchored moment (frame captures). */
  setInspect(on: boolean) {
    this.inspect = on;
  }

  /** The layout editor: while the song stands still, a sheet of the 音樂祭看板 is there whole, wherever it was stopped. */
  setSettled(on: boolean) {
    this.settled = on;
  }

  /** A preview of one section at a time (設計總覽): each begins as the song brings it, not from the one that was looked at before. */
  setApart(on: boolean) {
    this.apart = on;
  }

  setTransitionScale(scale: number) {
    this.transitionScale = clamp(scale, 0.1, 50, 1);
  }

  setOnStats(cb: ((s: StageStats) => void) | null) {
    this.onStats = cb;
  }

  private onFontsLoaded = () => {
    if (this.destroyed) return;
    this.lyrics.invalidateFit();
    this.type.invalidate();
  };

  // -------------------------------------------------------------------------
  // frame loop

  private tick = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.tick);
    try {
      this.frame(now);
    } catch (e) {
      this.errors++;
      if (this.errors <= 3) console.error("[Livelyrics] 舞台繪製錯誤：", e);
    }
  };

  private color(hex: string): RGB {
    let c = this.colorCache.get(hex);
    if (!c) {
      c = parseHex(hex);
      if (this.colorCache.size > 64) this.colorCache.clear();
      this.colorCache.set(hex, c);
    }
    return c;
  }

  private resize() {
    this.sizeDirty = false;
    const rect = this.root.getBoundingClientRect();
    this.cssW = Math.max(1, rect.width);
    this.cssH = Math.max(1, rect.height);
    this.dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const out = this.output;
    const cap = Math.min(MAX_OUTPUT_PIXELS, Math.max(MAX_PIXELS, out.width * out.height));
    const [w, h] = renderSize(this.cssW, this.cssH, this.dpr * this.renderScale * this.quality, out, cap);
    this.renderer?.setSize(w, h);
    this.testPattern.setSize(out.width, out.height);
    this.guides.setCanvas(out.lyricSafe, out.width, out.height);
    this.lyrics.invalidateFit();
  }

  private prewarm(project: Project | null) {
    if (!this.renderer) return;
    const planScenes = (project?.plan?.sections ?? []).map((s) => s.scene);
    const program = activeProgram(project?.plan);
    const code = program ? programCode(program) : null;
    const poster = posterViewOf(project?.plan);
    const key = `${planScenes.join(",")}|${hasTypeSystem(project?.plan) ? "type" : ""}|${code?.key ?? ""}|${sculptureKey(program?.sculpture)}|${monumentKey(program?.monument)}|${poster ? `${poster.poster.style}/${poster.poster.subject}` : ""}`;
    if (key === this.prewarmKey) return;
    this.prewarmKey = key;
    if (hasTypeSystem(project?.plan)) this.renderer.prewarmType();
    // 專屬畫面: the song's own program compiles first (the built-in scenes cover it until then)
    if (code) this.renderer.prewarmProgram(code.key, code.code, storedSculpture(program?.sculpture));
    this.renderer.prewarmMonument(storedMonument(program?.monument));
    // the plan's scenes first, then the rest so operator overrides never stall
    this.renderer.prewarm([...new Set<SceneId>([...planScenes, "gradient", ...SCENE_IDS])]);
    // LED 安全模式 is on by default: its passes go first (a safe frame needs them)
    this.renderer.prewarmSafety();
    if (finishEnabled(project?.output)) this.renderer.prewarmFinish();
    this.renderer.prewarmPoster(poster ? { style: poster.poster.style, subject: poster.subject } : null);
  }

  private adapt(now: number, dt: number) {
    if (!this.adaptive || !this.renderer || dt <= 0 || dt > 0.25) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 30) this.frameTimes.shift();
    if (this.frameTimes.length < 20) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    // 雕塑畫面: the piece is drawn smaller first (it is smooth; the words stay sharp), the whole frame after that
    const piece = this.renderer.monumentState === "drawn";
    if (avg > 0.024) {
      this.fastSince = 0;
      if (!this.slowSince) this.slowSince = now;
      if (piece && now - this.slowSince > 1200 && this.pieceScale > 0.52) {
        this.pieceScale = Math.max(0.52, this.pieceScale * 0.84);
        this.tunePiece();
        this.slowSince = now;
        this.frameTimes = [];
      } else if (now - this.slowSince > 1500 && this.quality > 0.5) {
        this.quality = Math.max(0.5, this.quality * 0.85);
        this.slowSince = now;
        this.frameTimes = [];
        this.sizeDirty = true;
      }
    } else if (avg < 0.0185) {
      this.slowSince = 0;
      if (!this.fastSince) this.fastSince = now;
      if (now - this.fastSince > 4000 && this.quality < 1) {
        this.quality = Math.min(1, this.quality * 1.12);
        this.fastSince = now;
        this.frameTimes = [];
        this.sizeDirty = true;
      } else if (piece && now - this.fastSince > 6000 && this.pieceScale < 1) {
        this.pieceScale = Math.min(1, this.pieceScale * 1.12);
        this.tunePiece();
        this.fastSince = now;
        this.frameTimes = [];
      }
    } else {
      this.slowSince = 0;
      this.fastSince = 0;
    }
  }

  /** The deterministic beat grid, or the live/tap beat when the song has no analysis grid. */
  private beatFor(project: Project, t: number, audio: StageAudioFrame): BeatInfo {
    const b = beatAt(project.analysis, t);
    if (b) return b;
    return { index: this.beatN, phase: audio.beat, start: t - audio.beat * 0.5 };
  }

  private mediaLayer(layer: MediaLayerState, t: number, beat: BeatInfo, playing: boolean, now: number, printed: boolean): MediaLayerDraw | null {
    const isVideo = isVideoAsset(layer);
    const wanted = mediaVideoTime(layer, t, beat, printed);
    const src = this.media.frame(layer.asset, now, isVideo ? { wanted, playing } : undefined);
    return mediaLayerDraw(layer, t, beat, src, outputAspect(this.output), (hex) => this.color(hex), punchOf(this.share ?? 1));
  }

  /** 後製 (round 35): the finish for this frame, from the looks on screen and where the words are. */
  private finishDraw(df: { current: SceneSlot; previous: SceneSlot | null; transition: { progress: number } | null }, look: StageLook, dt: number): FinishDraw {
    // the section's energy is eased, so a cut between sections does not step the light
    const energy = look.section?.energy ?? 0.5;
    this.finishEnergy = this.finishEnergy == null ? energy : this.finishEnergy + (energy - this.finishEnergy) * (dt > 0 ? 1 - Math.exp(-dt / 0.6) : 1);
    const eased = this.finishEnergy;
    const part = (target: SceneTarget) => ({
      colorway: [this.color(target.colorway[0]), this.color(target.colorway[1]), this.color(target.colorway[2])] as const,
      energy: eased,
      streams: streamsFrom((target.program as ProgramDraw | null | undefined)?.sculpture),
    });
    return finishBetween(part(df.current.target), df.transition && df.previous ? part(df.previous.target) : null, df.transition ? df.transition.progress : null, { place: this.place, amount: this.lyricAmt, typeLayer: this.typeMode });
  }

  private finishEnergy: number | null = null;
  private presence: { showing: boolean; style: LyricStyleId } = { showing: false, style: "hidden" };

  /** Is a lyric line on screen (not hidden)? Updates the smoothed lyric amount. */
  /** The lyric line on the wall: null while there is none, it has no words, its section hides them or the operator does. */
  private seenLine(project: Project, state: StageState, lyricLook: StageLook, typeMode: boolean): number | null {
    const idx = state.lineIndex;
    const line = typeof idx === "number" ? project.lyrics?.lines?.[idx] : undefined;
    if (!line?.text?.trim() || state.overrides?.lyricsVisible === false) return null;
    return resolveLineDesign(project.plan, line.id, lyricLook.lyricStyle, typeMode ? null : state.overrides?.lyricStyle).style === "hidden" ? null : (idx as number);
  }

  private updatePresence(project: Project, state: StageState, lyricLook: StageLook, dt: number, t: number) {
    const lines = project.lyrics?.lines ?? [];
    const idx = state.lineIndex;
    const line = typeof idx === "number" ? lines[idx] : undefined;
    const style = line ? resolveLineDesign(project.plan, line.id, lyricLook.lyricStyle, this.typeMode ? null : state.overrides?.lyricStyle).style : "hidden";
    // 歌名字卡 (round 38): the title on screen is words on screen (the still and the finish clear it like a line)
    const card = this.typeMode && state.overrides?.lyricsVisible !== false && titleCardShowing(project, t, state.lineIndex);
    const showing = (!!line && !!line.text?.trim() && style !== "hidden" && state.overrides?.lyricsVisible !== false) || card;
    this.lyricAmt = stepAmount(this.lyricAmt, showing, dt);
    this.presence = { showing, style };
  }

  private mediaDraw(project: Project, state: StageState, t: number, look: StageLook, lyricLook: StageLook, audio: StageAudioFrame, now: number): MediaDraw | null {
    const frozen = !!state.overrides?.freeze;
    if (frozen && this.frozenAt == null) this.frozenAt = t;
    if (!frozen) this.frozenAt = null;
    const mt = frozen && this.frozenAt != null ? this.frozenAt : t;
    // lyric presence for mask-lyrics (computed once per frame in frame())
    const { showing, style } = this.presence;

    // cross-fade only while the song plays continuously through a boundary; a paused stage or a
    // jump (seek, cue, section click) shows the section's media at once
    const continuous = !!state.playing && !frozen && this.lastMediaT != null && mt >= this.lastMediaT - 0.05 && mt - this.lastMediaT < 0.5;
    if (!continuous) this.fadeOk = false;
    if (look.sectionIndex !== this.lastMediaSection) {
      this.lastMediaSection = look.sectionIndex;
      this.fadeOk = continuous;
    }
    this.lastMediaT = mt;
    // (音樂祭看板: a new sheet is a new sheet, its photograph is on it from the first frame)
    const printed = !!posterViewOf(project.plan);
    const frame = resolveMediaFrame(project.plan, this.assetMap, look.sectionIndex, mt, look.colorway, this.fadeOk && !printed);
    if (!frame.current && !frame.previous) {
      this.mediaLayers = 0;
      this.media.idle(now);
      return null;
    }
    const beat = this.beatFor(project, mt, audio);
    const playing = !!state.playing && !frozen;
    const layers: MediaLayerDraw[] = [];
    for (const l of [frame.current, frame.previous]) {
      if (!l) continue;
      const d = this.mediaLayer(l, mt, beat, playing, now, printed);
      if (d) layers.push(d);
    }
    this.media.idle(now);
    this.mediaLayers = layers.length;
    if (!layers.length) return null;
    // the measured text (5 times a second) for mask-lyrics, else the placement box
    if (layers.some((l) => l.treatment === TREATMENT_CODE["mask-lyrics"]) && now - this.textBoxAt > 200) {
      this.textBoxAt = now;
      const b = this.typeMode ? this.type.textBounds(this.output) : this.lyrics.textBounds();
      if (b) this.textBox = b;
    }
    const lyricBox = mediaLyricBox(this.textBox, showing, style, lyricLook, this.output.lyricSafe, outputAspect(this.output));
    // (the type layer's words: the photograph makes way for them as the rest of the light does, from one line to the next)
    if (!this.typeMode) return { layers, time: mt, lyricBox, lyricAmount: this.lyricAmt };
    const { place, amount } = this.inPhoto;
    return { layers, time: mt, ...(place.box ? { lyricBox: place.box, lyricOver: handOver(place) } : { lyricBox }), lyricAmount: amount };
  }

  private slotDraw(slot: SceneSlot, audio: StageAudioFrame): SceneDraw {
    const t = slot.target;
    const share = this.share ?? 1;
    const punch = punchOf(share);
    return {
      scene: t.scene,
      lookKey: t.lookKey,
      uniforms: {
        time: surged(slot.clock, this.struck.ahead),
        clock: this.clock,
        bg: this.color(t.colorway[0]),
        primary: this.color(t.colorway[1]),
        accent: this.color(t.colorway[2]),
        speed: t.params.speed,
        density: t.params.density,
        intensity: t.params.intensity * this.masterIntensity,
        reactivity: t.params.reactivity * share,
        level: audio.level,
        bass: audio.bass * punch,
        onset: audio.onset * punch,
        beat: audio.beat,
        beatIndex: this.beatN,
        energy: audio.energy,
        pulse: audio.pulse * punch,
        seed: this.seed,
      },
      program: (t.program as ProgramDraw | null | undefined) ?? null,
    };
  }

  /** 專屬畫面: this frame's program values (null = the built-in scene). */
  private programDraw(project: Project, look: StageLook, t: number, audio: StageAudioFrame, words: { line: number | null; title: boolean; held: boolean; muted?: boolean; among?: SectionRange; crossed?: boolean; read?: number; running?: boolean; songAt?: number | null; up?: { at: number; now: number } | null; at?: number; kept?: boolean; begins?: boolean; leaving?: boolean } = { line: null, title: false, held: false }): ProgramDraw | null {
    if (!activeProgram(project.plan)) return null;
    const draw = programFrame({
      project,
      look,
      t,
      beat: audio.beat,
      beatIndex: this.beatN,
      master: this.masterIntensity,
      place: this.typeMode ? this.place : NO_PLACE,
      typeAmt: this.typeMode ? this.lyricAmt : 0,
      disabled: this.programOffKeys,
      color: (hex) => this.color(hex),
      lineIndex: words.line,
      title: words.title,
      held: words.held,
      muted: words.muted,
      among: words.among,
      crossed: words.crossed,
      read: words.read,
      running: words.running,
      songAt: words.songAt,
      at: words.at,
      kept: words.kept,
      begins: words.begins,
      leaving: words.leaving,
      came: this.asked || this.apart ? null : this.came,
      clock: this.printClock,
      groove: this.groove,
      share: this.share,
      up: words.up,
    });
    if (draw?.poster) {
      if (this.opts.hideModel) draw.poster = { ...draw.poster, subject: null, glyph: "" };
      else draw.poster.glyphImage = this.type.glyphImage(project, draw.poster.glyph);
    }
    return draw && this.opts.hideModel ? { ...draw, sculpture: null, monument: null } : draw;
  }

  /** The lab and the layout editor ask for one moment of the song and get that moment: nothing is on its way there. */
  private get asked(): boolean {
    return this.inspect || this.settled;
  }

  /**
   * Where the song's clock is cut (another place is gone to, a looped section begins again, a line is cued by hand) what
   * the picture reads off it would be somewhere else in one frame: a model turned away, a piece fallen shut. It goes there
   * instead, as the camera does: how far the song has come at every cut (`goes`), how far the section has as long as it is
   * the same one (`same`; into another one its change brings it), also where the piece turns out to come after itself.
   */
  private carry(pd: ProgramDraw | null, how: { goes: boolean; same: boolean; turns: boolean; dt: number }): ProgramDraw | null {
    if (!pd) {
      this.far.at(null);
      this.within.at(null);
      return null;
    }
    const asked = this.asked;
    const pose = pd.monument?.pose;
    const far = [pd.songProgress];
    const within = pose ? [pd.sectionProgress, pose.open, pose.lit, pose.back, pose.surge] : [pd.sectionProgress];
    const [songProgress] = asked ? this.far.at(far) : this.far.go(far, how.goes, how.dt);
    const [sectionProgress, open, lit, back, surge] = asked || !how.same ? this.within.at(within) : this.within.go(within, how.goes || how.turns, how.dt);
    return { ...pd, songProgress, sectionProgress, ...(pd.monument ? { monument: { ...pd.monument, pose: { open, lit, back, surge } } } : {}) };
  }

  /** After a render: a program that failed to compile, or runs over budget, is switched off here. */
  private checkProgram(project: Project, look: StageLook, pd: ProgramDraw | null, dt: number, leaves = false) {
    const r = this.renderer;
    const program = activeProgram(project.plan);
    if (!program || !r) {
      this.setProgramStatus(null);
      return;
    }
    // 音樂祭看板: one small pass of the renderer's own, never traded for a built-in scene
    if (posterViewOf(project.plan)) {
      const style = pd?.poster?.style;
      this.setProgramStatus({ state: style ? r.posterState(style) : "override", title: program.title });
      return;
    }
    const code = programCode(program);
    const off = code ? this.programOff.get(code.key) : undefined;
    if (!code) {
      this.setProgramStatus({ state: "failed", title: program.title, log: "程式沒有通過檢查" });
      return;
    }
    if (off) {
      this.setProgramStatus({ state: off.state, title: program.title, ...(off.log ? { log: off.log } : {}) });
      return;
    }
    const st = r.programState(code.key);
    if (st.state === "failed") {
      this.programOff.set(code.key, { state: "failed", log: st.log });
      this.programOffKeys.add(code.key);
      console.warn(`[Livelyrics] 專屬畫面「${program.title}」無法編譯，已改用內建場景。`);
      this.setProgramStatus({ state: "failed", title: program.title, ...(st.log ? { log: st.log } : {}) });
      return;
    }
    const now = performance.now();
    // a probe runs: the built-in scene for a moment, to see whether the program is what is slow
    const probe = this.probe;
    if (probe && probe.key === code.key) {
      // (not while it still fades out: that is both of them)
      if (dt > 0 && dt < 0.25 && !leaves) {
        probe.sum += dt;
        probe.n++;
      }
      if (now >= probe.until && probe.n >= 10) {
        this.probe = null;
        const builtIn = probe.sum / probe.n;
        if (builtIn < probe.programDt * PROGRAM_SLOW_GAIN) {
          // the built-in scene is clearly faster: the program is over budget here
          this.programOff.set(code.key, { state: "slow" });
          // a handled fallback (the operator sees it on the preview): informational
          console.info(`[Livelyrics] 專屬畫面「${program.title}」太耗效能，已改用內建場景。`);
          this.quality = 1;
          this.sizeDirty = true;
          this.setProgramStatus({ state: "slow", title: program.title });
          return;
        }
        // the whole machine is slow, not the program: back to it, and no new probe for a while
        this.programOffKeys.delete(code.key);
        this.probeAfter = now + PROGRAM_PROBE_COOLDOWN_MS;
        this.slowFor = 0;
      }
      this.setProgramStatus({ state: "ready", title: program.title });
      return;
    }
    if (!pd) {
      // the operator forced a built-in scene (or a blackout scene): the program waits
      this.slowFor = 0;
      this.setProgramStatus({ state: look.scene === "blackout" ? "ready" : "override", title: program.title });
      return;
    }
    // the frame budget: already at the lowest adaptive quality and still slow for a sustained period
    // then a short probe with the built-in scene decides whether the program is the cause
    if (st.state === "ready" && this.adaptive && this.quality <= 0.51 && dt > 0 && dt < 0.25) {
      this.programDt += (dt - this.programDt) * 0.05;
      this.slowFor = dt > PROGRAM_SLOW_DT ? this.slowFor + dt : Math.max(0, this.slowFor - dt * 0.5);
      if (this.slowFor > PROGRAM_SLOW_SECONDS && now >= this.probeAfter) {
        this.probe = { key: code.key, until: now + PROGRAM_PROBE_MS, sum: 0, n: 0, programDt: this.programDt };
        this.programOffKeys.add(code.key);
        this.slowFor = 0;
      }
    } else this.slowFor = Math.max(0, this.slowFor - dt);
    this.setProgramStatus({ state: st.state === "ready" ? "ready" : "pending", title: program.title, ...(r.monumentState === "failed" ? { flat: true } : {}) });
  }

  private setProgramStatus(s: ProgramStatus | null) {
    const key = s ? `${s.state}|${s.title}|${s.flat ? "flat" : ""}|${s.log ?? ""}` : "";
    if (key === this.programStatusKey) return;
    this.programStatusKey = key;
    this.programStatus = s;
    this.statsDirty = true;
    if (s) this.root.dataset.sceneProgram = s.state;
    else delete this.root.dataset.sceneProgram;
  }

  /** The picture without WebGL; `sheet` = the ground a 音樂祭看板 has now (its words are painted in that sheet's inks). */
  private updateFallback(look: StageLook, visible: boolean, sheet: string | null = null) {
    const [bg, pri, acc] = look.colorway;
    const key = visible ? `${look.scene}|${bg}|${pri}|${acc}|${sheet ?? ""}` : "hidden";
    if (key === this.fallbackKey) return;
    this.fallbackKey = key;
    this.fallback.style.display = visible ? "block" : "none";
    if (!visible) return;
    this.fallback.style.background =
      look.scene === "blackout"
        ? "#000"
        : (sheet ?? `radial-gradient(120% 90% at 22% 18%, ${rgba(pri, 0.55)} 0%, transparent 60%), radial-gradient(100% 80% at 82% 88%, ${rgba(acc, 0.4)} 0%, transparent 58%), ${bg}`);
  }

  private frame(now: number) {
    const store = this.store;
    const sent = store?.get();
    const forced = sent?.overrides?.scene != null || sent?.overrides?.lyricStyle != null;
    const offset = sent?.offset ?? 0;
    if (forced !== this.forced || offset !== this.offset) {
      this.forced = forced;
      this.offset = offset;
      this.lay();
    }
    const project = this.project;
    if (!store || !project) return;
    // animation steps are capped so a stall does not jump the scene; the blackout uses real time
    const elapsed = this.last ? Math.max(0, (now - this.last) / 1000) : 0;
    const dt = Math.min(0.1, elapsed);
    this.last = now;
    this.adapt(now, dt);
    if ((window.devicePixelRatio || 1) !== this.dprRaw) {
      this.dprRaw = window.devicePixelRatio || 1;
      this.sizeDirty = true;
    }
    if (this.sizeDirty) this.resize();
    this.prewarm(project);

    // (the song's own time: its words are where the project above has them)
    const told: StageState = songState(store.get());
    const nowEpoch = Date.now();
    let t = stageTime(told, nowEpoch);
    if (!Number.isFinite(t)) t = 0;
    // (what is sung and which section is on were read when the state was sent; the clock has run on since)
    const read = Number.isFinite(told.t) ? told.t : t;
    const state = posterState(project, told, read);
    const look = resolveLook(project, state, t);
    const ov = state.overrides;
    const frozen = !!ov?.freeze;
    this.sceneFrozen = frozen;
    if (!frozen) this.clock = (this.clock + dt) % 3600;

    // LED 安全模式: settings come with the project (project.output.safety; missing = on)
    const safety = projectSafety(project);
    if (safety.on !== this.safety.on) {
      this.resetLimiter();
      if (safety.on) this.renderer?.prewarmSafety();
    }
    this.safety = safety;
    const limiting = safety.on && (safety.flashLimit || safety.redProtect);
    const grid = gridSize(outputAspect(this.output));
    if (limiting) {
      if (!this.limiter || this.limiter.cols !== grid.cols || this.limiter.rows !== grid.rows) {
        this.limiter = new FlashLimiter({ ...grid, flashLimit: safety.flashLimit, redProtect: safety.redProtect, gain: safety.gain });
        this.pendingAlpha.clear();
      } else this.limiter.configure({ flashLimit: safety.flashLimit, redProtect: safety.redProtect, gain: safety.gain });
    }
    const limiter = limiting ? this.limiter : null;

    // a freeze is a true still frame: audio-reactive uniforms hold as well
    if (!frozen || !this.audio) this.audio = { ...this.mixer.update(project.analysis, state, t, dt, { safe: safety.on, hold: !!limiter?.damping }) };
    const audio = this.audio;
    // 律動: the song's own hits while the track plays; on a live stage what the microphone hears (from the moment the band
    // plays, whether or not a line has been cued) or the beat somebody counts. It holds with the picture, and while the
    // flash limiter has to step in
    const share = shareOf(project.output?.groove);
    const way = share - (this.share ?? share);
    this.share = share - Math.sign(way) * Math.max(0, Math.abs(way) - dt / 0.3);
    const live = !isTimed(state);
    // (the ear hears by the clock the states are sent by: every window that gets them answers the same drums, ear.ts)
    const byEar = goesByEar(state);
    const listened = nowEpoch / 1000;
    const heard = byEar ? store.ear.read(listened) : grooveAt(project.analysis, project.plan, t, state.playing || state.starting === true, state.looping === true);
    const holds = frozen || !!limiter?.damping;
    const before = this.heardIn;
    const looping = state.looping === true;
    // (a cue by hand moves the song's clock as well, and what the picture reads off it, though the wall goes by ear)
    const jumped = before != null && !holds && Math.abs(t - before.t - (state.playing ? elapsed : 0)) > CLOCK_CUT;
    const cut = before != null && !holds && (before.held || before.byEar !== byEar || before.looping !== looping || before.offset !== this.offset || (!byEar && jumped));
    // (…and into a section that dissolves in slowly it goes as slowly, where one that arrives brings its own)
    const dissolves = before != null && !holds && before.section !== look.sectionIndex && !look.change.arrives;
    // (what goes round comes after itself, from its second round on until the song leaves it; what is held does so once the
    // song's clock has run out of it. The key alone moves nothing that is on the wall)
    const sung = look.section;
    const round =
      before == null
        ? looping && state.among?.[0] === look.sectionIndex
        : before.section === look.sectionIndex && (before.kept || (looping && t < before.t - CLOCK_CUT));
    const past = state.sectionHeld === true && !(sung && t >= sung.start && t < sung.end);
    if (!frozen || !this.stands) this.stands = { t, section: look.sectionIndex, kept: round || past, begins: false };
    // (another section on a frozen stage stands as it begins, one that was over by the held moment too: it would stand at
    // its end. The song itself stays at that moment, or a model would turn with the clock in one frame)
    else if (this.stands.section !== look.sectionIndex) this.stands = { ...this.stands, section: look.sectionIndex, kept: true, begins: this.stands.t >= (sung?.end ?? Infinity) };
    const { t: at, kept, begins } = this.stands;
    // (a section the song has gone into has been here for as long as the song has been in it; one that goes round, is held,
    // was cued by hand before this stage opened or comes to a stage that is frozen, for long enough: nothing would open it)
    const since = !live && sung ? Math.max(0, t - sung.start) : 0;
    if (before?.section !== look.sectionIndex) this.came = before && !frozen ? { ago: since, from: this.drawn && openness(this.drawn) } : { ago: frozen || live || kept ? Infinity : since, from: null };
    // (a song that loads the part it was sent to has not begun it)
    else if (this.came && !frozen && !state.starting) this.came = { ...this.came, ago: this.came.ago + dt };
    this.heardIn = { t, byEar, looping, offset: this.offset, section: look.sectionIndex, held: holds, kept };
    if (!holds || this.react == null) this.react = look.params.reactivity;
    if (!holds) {
      this.groove = heard;
      this.struck = driven(this.struck, cut ? null : this.heardStruck, heard && struckBy(heard), takes(clockRate(look.params.speed, audio.energy), look.params.reactivity, this.share));
    }
    this.heardStruck = heard && struckBy(heard);
    if (audio.beat < this.lastBeat - 0.5) this.beatN++;
    this.lastBeat = audio.beat;
    const targetIntensity = clamp(ov?.intensity ?? 1, 0, 1.5, 1);
    this.masterIntensity += (targetIntensity - this.masterIntensity) * (1 - Math.exp(-dt / 0.15));
    if (dt === 0) this.masterIntensity = targetIntensity;

    // lyrics: styled by the section the line is sung in (a pickup keeps its style across the boundary)
    const lyricLook = lyricLookAt(project, state, t, look);
    // 音樂祭看板: the picture is printed on the song's clock, or on the stage's own while a song waits for its
    // cue; a frozen stage stops both. Whether a line is seen is asked before the picture is made, not taken
    // from the last frame: the first frame of a line would show the picture without its words
    if (!frozen) this.printClock = !live || this.inspect ? t : this.printClock + dt;
    const line = this.seenLine(project, state, lyricLook, typeModeActive(project.plan, ov));
    const run = this.posterRun;
    // (a song that loads the part it was sent to is about to run on: what the wall shows is not a pause)
    if (state.playing || state.starting) this.playedAt = now;
    // (where lines are cued by hand the clock waits at the next line's start, which may lie within a section's strips:
    // they would tremble there until the cue)
    stepRun(run, look.sectionIndex ?? null, t, state.playing && !live);
    // (…and its plates are cut on the song's bars wherever the song's clock is what runs, playing or paused)
    if (!frozen) run.at = live ? null : t;
    if (byEar && !frozen) {
      const key = `${look.sectionIndex ?? -1}|${line ?? -1}|${ov?.lyricsVisible !== false}`;
      // (a sheet comes with the state that brings it; one that is up when the window opens has been since its line was cued)
      const came = Math.min(listened, (this.sheetUp === NO_SHEET ? Math.min(told.lineStartedAt, told.sentAt) : told.sentAt) / 1000);
      this.sheetUp = { key, at: key === this.sheetUp.key ? this.sheetUp.at : came, now: listened, count: store.ear.counts };
    }
    const words = {
      line,
      up: byEar ? this.sheetUp : null,
      title: line == null && ov?.lyricsVisible !== false && titleCardShowing(project, read, state.lineIndex),
      held: state.sectionHeld === true,
      muted: ov?.lyricsVisible === false,
      among: state.among,
      crossed: run.crossed,
      read,
      running: now - this.playedAt < PLAYS_ON_MS && !live,
      songAt: run.at,
      at,
      kept,
      begins,
    };

    // 專屬畫面: the song's program for this frame (null = the section's built-in scene)
    const pd = this.carry(this.renderer && !this.renderer.lost ? this.programDraw(project, look, t, audio, words) : null, {
      goes: cut || jumped,
      same: before?.section === look.sectionIndex,
      turns: before != null && before.kept !== kept,
      dt: holds ? 0 : dt,
    });
    // round 12: in track playback the section transition follows the song clock (a seek into the
    // first second of a section, a frame capture and the export show the same moment of it); a
    // stage that opens inside the window gets the previous section as its outgoing slot
    let anchor: number | null = null;
    let previousTarget: SceneTarget | null = null;
    const sec = look.section;
    if (!live && sec && look.sectionIndex != null && look.sectionIndex > 0 && look.change.seconds > 0) {
      const elapsed = t - sec.start;
      if (elapsed >= 0 && elapsed < look.change.seconds * this.transitionScale + 0.05) {
        anchor = elapsed;
        if (!this.director.started) {
          const prevLook = resolveLook(project, { ...state, sectionIndex: look.sectionIndex - 1 }, t);
          const ppd = this.renderer && !this.renderer.lost ? this.programDraw(project, prevLook, t, audio, { line: null, title: false, held: false, leaving: true }) : null;
          previousTarget = { scene: prevLook.scene, params: prevLook.params, colorway: prevLook.colorway, lookKey: programLookKey(prevLook.lookKey, ppd), program: ppd };
        }
      }
    }
    const df = this.director.update({
      target: { scene: look.scene, params: look.params, colorway: look.colorway, lookKey: programLookKey(look.lookKey, pd), program: pd },
      sectionKey: look.sectionIndex == null ? null : String(look.sectionIndex),
      transitionIn: look.transitionIn,
      change: look.change,
      now,
      dt,
      frozen,
      energy: audio.energy,
      durationScale: this.transitionScale,
      anchor,
      previousTarget,
      hold: this.inspect && !state.playing,
    });
    // the current slot always carries this frame's program values, an outgoing slot keeps its last. Where that one was on
    // its way itself (a section cued by mistake and taken back at once), it goes from what the wall had come to: its own
    // picture was never up, and a chorus would stand there for a moment as small and dark as the verse
    df.current.target.program = pd;
    const { previous, transition: tr } = df;
    if (previous?.target.program && previous !== this.outgoing && this.drawn) previous.target.program = this.drawn;
    this.outgoing = previous;
    const leaves = (tr && (previous?.target.program as ProgramDraw | null | undefined)) || null;
    const merges = pd && tr && leaves && sameProgram({ program: leaves }, { program: pd });
    // (into a black section, or a scene that is held in its place, the picture goes until the change is over: after that a
    // 立體主角 is there anew, as in the exported file)
    this.drawn = merges ? blendProgramDraw(leaves, pd, tr.progress, tr.arrives ? 0 : MODE_CUT[TRANSITION_CODE[tr.kind]]) : (pd ?? leaves);

    // blackout ramp (smooth ~0.4 s, eased), timed by the wall clock: even a struggling GPU
    // at a few fps reaches full black 0.4 s after B is pressed
    const bTarget = ov?.blackout ? 1 : 0;
    const bStep = elapsed / BLACKOUT_SECONDS;
    this.blackAmt = bTarget > this.blackAmt ? Math.min(1, this.blackAmt + bStep) : Math.max(bTarget, this.blackAmt - bStep);
    if (elapsed === 0) this.blackAmt = bTarget;
    const b = this.blackAmt;
    this.overlay.style.opacity = String(Math.round(b * b * (3 - 2 * b) * 1000) / 1000);

    // 字體藝術: a plan with a type system composes every line (unless the operator forces a legacy style)
    const typeMode = typeModeActive(project.plan, ov);
    if (typeMode !== this.typeMode) {
      this.typeMode = typeMode;
      if (typeMode) this.lyrics.clear();
      else this.type.clear();
    }
    this.updatePresence(project, state, lyricLook, dt, read);

    // the type layer (its texture goes into the GL pass; without WebGL it paints into the DOM)
    const r = this.renderer;
    let typeDraw: TypeDraw | null = null;
    if (typeMode) {
      this.type.setDomMode(!r || r.lost);
      const [bw, bh] = r && !r.lost ? r.size : [Math.round(this.cssW * this.dpr), Math.round(this.cssH * this.dpr)];
      typeDraw = this.type.update({
        project,
        state,
        t,
        read,
        nowEpoch,
        now,
        look: lyricLook,
        visible: ov?.lyricsVisible !== false,
        safety,
        liveBeat: project.analysis?.beats?.length ? null : { phase: audio.beat, index: 0 },
        width: bw,
        height: bh,
        output: this.output,
        groove: this.groove,
        share: this.share,
        heardAt: byEar ? listened : undefined,
        whole: this.settled && !state.playing,
        // the section's own change reaches the words that enter with it (an operator's fade does not)
        transition: df.entering && sec ? { kind: TRANSITION_CODE[df.entering.kind], progress: df.entering.progress, sectionStart: sec.start, seconds: look.change.seconds * this.transitionScale, arrives: look.change.arrives } : null,
      });
    }
    // the light makes way where these words are (the type layer knows their bounds; the DOM lyrics have their placement box)
    const { showing, style } = this.presence;
    const up = typeMode ? uvBox(this.type.textBounds(this.output)) : showing ? mediaLyricBox(null, false, style, lyricLook, this.output.lyricSafe, outputAspect(this.output)) : null;
    const arrives = typeMode && this.type.arrives;
    // (none are up: the last ones went with the old picture and do not fade)
    if (arrives && !this.type.composition) this.lyricAmt = 0;
    this.place = stepPlace(this.place, up, this.lyricAmt, dt, arrives);
    // (a photograph dissolves over the whole change: the last words' place is in it until it has gone)
    if (typeMode) this.inPhoto = stepWords(this.inPhoto, up, showing, dt, arrives && !df.entering);
    // (the picture's values were made before the words': it clears the place they have in this frame, as in an exported file)
    if (typeMode && pd) df.current.target.program = { ...pd, ...wordsOf(this.place, this.lyricAmt) };

    // 字卡質感: while the title card is the type on screen and the song's material was made for this
    // layout, the material colours the letters (a changed layout shows the plain card)
    this.materialDrew = "";
    if (typeDraw?.card && this.material) {
      if (this.material.titleCard !== typeDraw.card) this.materialDrew = "stale";
      else {
        const px = this.media.frame(this.material, now);
        if (px.source) {
          typeDraw = { ...typeDraw, material: { key: this.material.id, source: px.source, version: px.version, width: px.width, height: px.height } };
          this.materialDrew = "on";
        } else this.materialDrew = "loading";
      }
    }

    // AI 背景圖: stepped every frame (also under the 黑場 overlay), drawn with the scene
    let background: BackgroundDraw | null = null;
    try {
      background = this.backgroundFrame(project, look, df, dt, now);
    } catch (e) {
      // a background problem never takes the scene down
      this.errors++;
      if (this.errors <= 3) console.error("[Livelyrics] 背景圖層錯誤：", e);
    }

    // scene + band media
    let backend: StageStats["backend"] = "fallback";
    if (r && !r.lost) {
      backend = r.kind;
      r.idle();
      if (this.blackAmt < 1) {
        let media: MediaDraw | null = null;
        try {
          media = this.mediaDraw(project, state, t, look, lyricLook, audio, now);
        } catch (e) {
          // a media problem never takes the scene down
          this.errors++;
          if (this.errors <= 3) console.error("[Livelyrics] 素材圖層錯誤：", e);
        }
        const alpha = limiter ? limiter.alphaFor(dt) : 1;
        const finish = this.finishDraw(df, look, dt);
        const camera = cameraOf({
          groove: this.groove,
          reactivity: this.react,
          level: this.share,
          picture: pictureOf(df.current.target.scene, df.transition ? df.previous?.target.scene : null, df.transition?.progress, this.masterIntensity),
          drive: this.struck.drive,
          words: finish,
        });
        const ok = r.render({
          current: this.slotDraw(df.current, audio),
          previous: df.previous ? this.slotDraw(df.previous, audio) : null,
          // round 22: the song's own character for this change (transition-look.ts)
          transition: df.transition ? { ...df.transition, look: transitionLook(project.plan, look.sectionIndex, look.colorway) } : null,
          clock: this.clock,
          media,
          // the renderer draws it only into the measured safety input (never without the flash limiter)
          background: limiter ? background : null,
          safety: safety.on ? { soften: safety.soften, gain: safety.gain, alpha, measure: limiter ? { ...grid, sync: false } : null } : null,
          type: typeDraw ? { ...typeDraw, relation: pd ? pd.relation : 0 } : null,
          finish: finishEnabled(project.output) ? finish : null,
          camera: this.asked ? this.shot.at(camera) : this.shot.go(camera, cut || dissolves, holds ? 0 : dt),
        });
        this.checkProgram(project, look, pd, dt, df.previous?.target.program != null);
        if (!ok) backend = "lost";
        else if (limiter) {
          this.pendingAlpha.set(r.frameSerial, { t: now / 1000, alpha, lyric: this.lyricEstimate(lyricLook, now) });
          this.observeGrids(limiter, r.takeGrids(), look.sectionIndex);
        }
      }
    } else if (r?.lost) backend = "lost";
    this.applyCssCap(safety, r != null && !r.lost && safety.on && r.safetyState() === "failed");
    const bare = backend === "fallback" || backend === "lost";
    const view = bare ? posterViewOf(project.plan) : null;
    this.updateFallback(look, bare, view ? (posterLookAt(view.table, view.lines, view.duration, look.sectionIndex, line, read, words).look?.pair.ground ?? null) : null);
    this.canvas.style.visibility = backend === "fallback" || backend === "lost" ? "hidden" : "visible";

    if (!typeMode)
      this.lyrics.update({
        project,
        state,
        t,
        nowEpoch,
        now,
        look: lyricLook,
        typography: this.typography,
        pulse: audio.pulse * look.params.reactivity * (this.share ?? 1),
        visible: ov?.lyricsVisible !== false,
        aspect: outputAspect(this.output),
        safe: this.output.lyricSafe,
        safety,
      });
    this.measureBackgroundBox(now, typeof state.lineIndex === "number" ? state.lineIndex : null);

    // overlays
    const test = !!ov?.testPattern;
    this.testPattern.root.style.display = test ? "block" : "none";
    if (test) this.testPattern.setBeat(audio.beat);
    const guides = this.showGuides || test;
    this.guides.root.style.display = guides ? "block" : "none";
    if (guides) {
      const lines = project.lyrics?.lines ?? [];
      const idx = state.lineIndex;
      const line = typeof idx === "number" ? lines[idx] : undefined;
      const style = line ? resolveLineDesign(project.plan, line.id, lyricLook.lyricStyle, ov?.lyricStyle).style : lyricLook.lyricStyle;
      this.guides.setPlacement(
        style === "hidden" ? null : placementBox(lyricLook.placement, writingModeFor(style, lyricLook.placement), this.output.lyricSafe, outputAspect(this.output)),
      );
    }

    // AI 背景圖 (e2e, legibility runs): "on" = this frame drew a still (a leaving one fading out included),
    // "off" = the song has stills but none drew
    const bgFlag = this.backgrounds.length || background ? (background && limiter && this.blackAmt < 1 && backend !== "fallback" && backend !== "lost" && r?.monumentState !== "drawn" ? "on" : "off") : "";
    if (bgFlag !== this.bgFlag) {
      this.bgFlag = bgFlag;
      if (bgFlag) this.root.dataset.stageBackground = bgFlag;
      else delete this.root.dataset.stageBackground;
    }
    // round 33: "clip" = the still on screen showed its motion clip this frame, "still" = the still stood in for it
    const motionFlag = bgFlag === "on" ? this.motionDrew : "";
    if (motionFlag !== this.motionFlag) {
      this.motionFlag = motionFlag;
      if (motionFlag) this.root.dataset.stageMotion = motionFlag;
      else delete this.root.dataset.stageMotion;
    }
    // 字卡質感: on = the card's letters carry the material this frame; stale = the layout changed since it was made
    if (this.materialDrew !== this.materialFlag) {
      this.materialFlag = this.materialDrew;
      if (this.materialDrew) this.root.dataset.stageTitleMaterial = this.materialDrew;
      else delete this.root.dataset.stageTitleMaterial;
    }

    // stats
    this.frames++;
    if (!this.statsAt) this.statsAt = now;
    const damping = !!limiter?.damping;
    const dampingChanged = damping !== this.lastDamping;
    this.lastDamping = damping;
    if (now - this.statsAt >= 1000 || dampingChanged || this.statsDirty) {
      this.statsDirty = false;
      if (now - this.statsAt >= 1000) {
        this.lastFps = (this.frames * 1000) / (now - this.statsAt);
        this.frames = 0;
        this.statsAt = now;
      }
      const [w, h] = r?.size ?? [0, 0];
      this.root.dataset.stageBackend = backend;
      // diagnostics (e2e): how many media layers the last frame drew, and the LED-safety state
      this.root.dataset.stageMedia = String(this.mediaLayers);
      // 後製 (round 35): "on" once the finish is drawn, "pending" while its programs compile, "failed" when they
      // did not (the frame goes out unfinished), "off" when the song turned it off
      const finishState = r && finishEnabled(project.output) ? r.finishState() : null;
      this.root.dataset.stageFinish = !finishState ? "off" : finishState === "ready" ? "on" : finishState === "failed" ? "failed" : "pending";
      if (r) this.root.dataset.sceneSculpture = r.sculptureState;
      if (r) this.root.dataset.sceneSculptureFrom = r.sculptureFrom;
      if (r) this.root.dataset.sceneMonument = r.monumentState;
      this.root.dataset.safety = safety.on ? String(Math.round(safety.brightness * 100)) : "off";
      this.root.dataset.transition = df.transition ? `${df.transition.kind}:${df.transition.progress.toFixed(2)}` : "none";
      this.root.dataset.limiter = damping ? "damping" : limiter ? "idle" : "off";
      this.root.dataset.limiterEngaged = String(this.engagedTotal);
      // how many frames the limiter actually measured (and how many readbacks it had to drop)
      this.root.dataset.limiterMeasured = String(this.gridsMeasured);
      this.root.dataset.limiterLost = String(this.gridsLost);
      this.root.dataset.fps = this.lastFps.toFixed(1);
      const st = limiter?.status;
      const safetyStats: SafetyStats | null = safety.on
        ? {
            brightness: safety.brightness,
            flashLimit: safety.flashLimit,
            damping,
            engaged: this.engagedTotal,
            bySection: { ...this.engagedBySection },
            transitions: st?.transitions ?? 0,
            sourceTransitions: st?.sourceTransitions ?? 0,
            degraded: !!r && !r.lost && r.safetyState() === "failed",
          }
        : null;
      try {
        this.onStats?.({ fps: this.lastFps, backend, width: w, height: h, quality: this.quality, scene: look.scene, sectionIndex: look.sectionIndex, safety: safetyStats, program: this.programStatus });
      } catch {
        /* consumer errors must not break the stage */
      }
    }
  }

  /** The lyric layer's estimated share of the luminance grid (the text is DOM, not in the readback). */
  private lyricEstimate(lyricLook: StageLook, now: number): LyricEstimate | null {
    // the type pass draws the lyrics into the measured frame: nothing to estimate
    if (this.typeMode || this.lyricAmt < 0.02) return null;
    // the measured text box, 5 times a second (reads layout)
    if (now - this.lyricBoxAt > 200) {
      this.lyricBoxAt = now;
      this.lyricBox = this.lyrics.textBounds();
    }
    if (!this.lyricBox) return null;
    return { box: this.lyricBox, rgb: transformRgb(this.color(lyricLook.lyricColor), this.safety), amount: this.lyricAmt * LYRIC_INK };
  }

  /** Feed completed grid readbacks to the limiter (frames without a readback fold their α in). */
  private observeGrids(limiter: FlashLimiter, grids: GridReadback[], sectionIndex: number | null) {
    for (const g of grids) {
      let keep = 1;
      let meta: { t: number; alpha: number; lyric: LyricEstimate | null } | null = null;
      for (const [serial, m] of this.pendingAlpha) {
        if (serial > g.serial) break;
        keep *= 1 - m.alpha;
        meta = m;
        this.pendingAlpha.delete(serial);
      }
      if (!meta || g.cols !== limiter.cols || g.rows !== limiter.rows) {
        this.gridsLost++;
        continue;
      }
      this.gridsMeasured++;
      const n = g.cols * g.rows;
      if (!this.gridBuf || this.gridBuf.length !== n * 3) this.gridBuf = new Float32Array(n * 3);
      const buf = this.gridBuf;
      // GL rows are bottom-up; the limiter wants the top row first
      for (let y = 0; y < g.rows; y++) {
        const src = (g.rows - 1 - y) * g.cols * 4;
        const dst = y * g.cols * 3;
        for (let x = 0; x < g.cols; x++) {
          buf[dst + x * 3] = g.data[src + x * 4] / 255;
          buf[dst + x * 3 + 1] = g.data[src + x * 4 + 1] / 255;
          buf[dst + x * 3 + 2] = g.data[src + x * 4 + 2] / 255;
        }
      }
      const step = limiter.observe(meta.t, buf, 1 - keep, meta.lyric);
      if (step.engaged) {
        this.engagedTotal++;
        if (sectionIndex != null) this.engagedBySection[sectionIndex] = (this.engagedBySection[sectionIndex] ?? 0) + 1;
      }
    }
    // readbacks that never came back (context trouble) must not pile up — but a busy GPU's come
    // back many frames late, and the limiter still needs them (it used to drop them after 12 frames)
    if (this.pendingAlpha.size > 30) {
      const drop = [...this.pendingAlpha.keys()].slice(0, this.pendingAlpha.size - 30);
      for (const k of drop) this.pendingAlpha.delete(k);
    }
  }

  /**
   * Layers outside the GL pass: the CSS fallback background, the test pattern, and the scene canvas
   * itself when the safety shaders failed to compile, get the brightness cap as a CSS filter.
   */
  private applyCssCap(safety: ActiveSafety, glFailed: boolean) {
    const key = `${safety.on ? safety.gain.toFixed(4) : "off"}|${glFailed}`;
    if (key === this.cssCapKey) return;
    this.cssCapKey = key;
    const f = safety.on && safety.gain < 0.999 ? `brightness(${safety.gain.toFixed(4)})` : "";
    this.fallback.style.filter = f;
    this.testPattern.root.style.filter = f;
    this.type.setDomFilter(f);
    this.canvas.style.filter = glFailed ? f : "";
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    document.fonts?.removeEventListener?.("loadingdone", this.onFontsLoaded);
    this.renderer?.dispose();
    this.renderer = null;
    this.media.destroy();
    this.lyrics.destroy();
    this.type.destroy();
    this.canvas.remove();
    this.fallback.remove();
    this.overlay.remove();
    this.guides.root.remove();
    this.testPattern.root.remove();
  }
}
