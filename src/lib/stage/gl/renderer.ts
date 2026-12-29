// WebGL2 (fallback WebGL1) renderer for the stage scenes.
//
// - One program per SceneId, compiled lazily; `prewarm()` queues programs and
//   compiles them one per frame (or in parallel with KHR_parallel_shader_compile)
//   so section changes never stall the show.
// - Section transitions render the outgoing and incoming scenes into two
//   framebuffers and composite them (two states of the same scene program are
//   one render with tweened uniforms, under the same compositor sweep).
// - Context loss is survivable: `lost` goes true, everything is recreated on
//   restore (the motif source is kept so the texture can be re-uploaded).
// - Nothing here throws to the caller after construction; failures degrade to a
//   plain background clear and are reported once through `onError`.

import type { SceneId } from "../../types";
import type { RGB } from "../color";
import type { ActiveTransitionKind } from "../director";
import type { TransitionLook } from "../transition-look";
import { COMPOSITE_FRAGMENT, COMPOSITE_UNIFORMS, TRANSITION_CODE } from "../scenes/composite";
import { MEDIA_FRAGMENT, MEDIA_UNIFORMS } from "../scenes/media";
import {
  DOWNSAMPLE_FACTOR,
  SAFETY_DOWN1_FRAGMENT,
  SAFETY_DOWN1_UNIFORMS,
  SAFETY_DOWN2_FRAGMENT,
  SAFETY_DOWN2_UNIFORMS,
  SAFETY_LOWPASS_FRAGMENT,
  SAFETY_LOWPASS_UNIFORMS,
  SAFETY_PRESENT_FRAGMENT,
  SAFETY_PRESENT_UNIFORMS,
} from "../scenes/safety";
import { TYPE_FRAGMENT, TYPE_TARGETS, TYPE_UNIFORMS } from "../scenes/type";
import { afterSafety, contrastRatio } from "../scenes/legibility";
import { SETTLED, type HandOver } from "../scenes/words-mask";
import { FINISH_BLUR_FRAGMENT, FINISH_BLUR_UNIFORMS, FINISH_CENTER_FRAGMENT, FINISH_CENTER_UNIFORMS, FINISH_SHAFT_FRAGMENT, FINISH_SHAFT_UNIFORMS, FINISH_COMPOSE_FRAGMENT, FINISH_COMPOSE_UNIFORMS, FINISH_DOWN_FRAGMENT, FINISH_DOWN_UNIFORMS } from "../scenes/finish";
import { litBy, type FinishDraw } from "../finish";
import { UNIFORM_NAMES, buildFragmentWithHeader, buildSceneFragment, buildVertex } from "../scenes/common";
import { SCENE_SHADERS } from "../scenes";
import { PROGRAM_UNIFORMS, buildProgramFragment, tidyCompileLog } from "../program/contract";
import { FINE_PIXELS, MonumentPass } from "../monument/gl";
import type { Monument } from "../monument/spec";
import { monumentState, type MonumentPose, type MonumentState } from "../monument/state";
import { SculpturePass } from "../sculpture/gl";
import { LAY_FRAGMENT, LAY_UNIFORMS } from "../sculpture/shader";
import type { Sculpture } from "../sculpture/spec";
import { photoFit, posterRoom, printedModel, SIGN_SPLIT, type PosterDraw } from "../../poster/frame";
import { MOST_BOARDS, RIM, runOf, type SignsDraw } from "../../poster/signs";
import { MOST_STRIPS, type StripsDraw } from "../../poster/strips";
import { lampColour, sharesOf, underLens, type CameraDraw, type Picture } from "../camera";
import { CAMERA_FRAGMENT, CAMERA_UNIFORMS } from "../scenes/camera";
import { POSTER_UNIFORMS, posterFragment, posterVertex, programStyle } from "../poster/shader";
import { MODE_CUT, blendProgramDraw, blendSlotColors, cutsOver, sameProgram } from "../program/runtime";

type GL = WebGL2RenderingContext | WebGLRenderingContext;

export interface SceneUniformValues {
  time: number;
  clock: number;
  bg: RGB;
  primary: RGB;
  accent: RGB;
  speed: number;
  density: number;
  intensity: number;
  reactivity: number;
  level: number;
  bass: number;
  onset: number;
  beat: number;
  beatIndex: number;
  energy: number;
  pulse: number;
  seed: number;
}

/** 雕塑畫面: how long the piece takes to come up once it can be drawn (the live stage). */
const PIECE_IN_MS = 900;
/** 立體主角: a model whose file came after its frame was due comes up over this long */
const MODEL_IN_MS = 700;
/** …and how fast its parts, which stood in for it, go down before it does (ms). */
const PARTS_OUT_MS = 400;
/** One that has not been on the wall for so long (another song, 黑場) comes on anew: nobody sees what it is drawn from change. */
const AWAY_MS = 1_000;
/** 音樂祭看板: a print clock that has not moved for so long stands still (it steps several times a second) */
const STILL_MS = 1_000;

/**
 * 專屬畫面 (phase 7): the song's scene program for this slot (see src/lib/stage/program/contract.ts).
 * Drawn instead of `scene` once compiled; while it compiles, or when it failed, `scene` is drawn.
 */
export interface ProgramDraw {
  /** cache key of the validated code */
  key: string;
  /** validated program body */
  code: string;
  /** the composer wrote it: it can be shown between a build and its release (program/between.ts) */
  composed?: boolean;
  songTime: number;
  songProgress: number;
  bar: number;
  tempo: number;
  master: number;
  section: number;
  sectionKind: number;
  sectionEnergy: number;
  sectionProgress: number;
  mode: number;
  params: [number, number, number, number];
  ink: RGB;
  palette: [RGB, RGB, RGB, RGB, RGB, RGB];
  /** text zone in uv (x0, y0, x1, y1; y up), and the shape of the wall it is laid out for (default 16:9) */
  zone: [number, number, number, number];
  aspect?: number;
  relation: number;
  /** the lyric's bounds in uv (x0, y0, x1, y1; y up), zeros when none */
  typeBox: [number, number, number, number];
  typeAmt: number;
  /** …and the light's way there from the line before (words-place.ts) */
  typeOver?: HandOver;
  /** 立體主角 (round 41): the model standing in the picture (null = none), and 0..1 the bridge's turn of its light */
  sculpture?: Sculpture | null;
  turn?: number;
  /** …and where a section has just come: how far the model's parts have opened by now, behind its light, and the openness it is framed for already (runtime.ts, `unfolding`; undefined = all of it as open as `params[0]`) */
  unfolding?: { parts: number; frame?: number };
  /** 雕塑畫面 (round 42): the piece that is the whole picture (null = the program draws it), where the song has it, and the beats so far */
  monument?: { piece: Monument; pose: MonumentPose; beats: number; seed: number; /** the whole state, decided elsewhere (a loop file) */ state?: MonumentState } | null;
  /** 音樂祭看板 (round 43): the sheet under the words (null = the song has no poster), and its giant character as a picture */
  poster?: (PosterDraw & { glyphImage?: { source: HTMLCanvasElement; key: string } | null }) | null;
}

export interface SceneDraw {
  scene: SceneId;
  lookKey: string;
  uniforms: SceneUniformValues;
  program?: ProgramDraw | null;
}

/** One band-media layer (see src/lib/stage/scenes/media.ts). */
export interface MediaLayerDraw {
  /** texture cache key (asset id) */
  key: string;
  /** decoded image / canvas / video; null = not ready (layer skipped) */
  source: TexImageSource | null;
  /** re-upload when this changes (video: current frame time); images: constant */
  version: number;
  /** draw the texture uploaded earlier without refreshing it (video seeking) */
  hold?: boolean;
  width: number;
  height: number;
  /** opacity x cross-fade weight, 0..1 */
  weight: number;
  treatment: number;
  blend: number;
  contain: boolean;
  /** the band's logo: a 音樂祭看板 prints it whole, in flat ink */
  logo?: boolean;
  /** texUV = (screenUV - 0.5) * scale + 0.5 + offset */
  uv: { sx: number; sy: number; ox: number; oy: number };
  colorway: [RGB, RGB, RGB];
  /** 0..1 beat punch */
  punch: number;
  seed: number;
}

export interface MediaDraw {
  /** [current, previous]; at most two are drawn */
  layers: MediaLayerDraw[];
  /** song time, for grain / weave */
  time: number;
  /** lyric area in screen uv (x0, y0, x1, y1; y up) */
  lyricBox: [number, number, number, number];
  /** 0..1 a lyric line is on screen */
  lyricAmount: number;
  /** …and how the photograph makes way from the line before to this one (words-place.ts); absent = the words have been there all along */
  lyricOver?: HandOver;
}

/** AI 背景圖: a generated still under the scene (src/lib/stage/media/background.ts builds it). */
export interface BackgroundDraw extends Pick<MediaLayerDraw, "key" | "source" | "version" | "width" | "height"> {
  /** cover-fit: texUV = (screenUV - 0.5) * scale + 0.5 */
  uv: { sx: number; sy: number };
  /** the tint (the look's primary and accent) */
  primary: RGB;
  accent: RGB;
  /** the words' clearance in screen uv (x0, y0, x1, y1; y up), already grown by the feather */
  lyricBox: [number, number, number, number];
  /** 0..1 how much of the still the clearance takes out */
  lyricAmount: number;
  /** 0..1 the still's opacity (blackout look, master intensity, fades); below 0.01 it is not drawn */
  amount: number;
  /** round 36: 0..1 how much the still is the main picture (0 = the dim texture) */
  plate?: number;
}

/** LED 安全模式 (phase 3): the final safety pass of the frame (see src/lib/stage/scenes/safety.ts). */
export interface SafetyDraw {
  /** 0..1 highlight soften */
  soften: number;
  /** encoded brightness multiplier (the cap) */
  gain: number;
  /** temporal low-pass factor for this frame (1 = pass-through); null = decide after the readback (composeSafety) */
  alpha: number | null;
  /** read back the luminance grid of this frame (cols × rows) */
  measure: { cols: number; rows: number; sync: boolean } | null;
  /**
   * The low-pass feedback chain (0 = the output; 1 = a second, independent picture: the export's
   * background-only variant of a frame whose full version carries the type).
   */
  chain?: 0 | 1;
}

/** Grid readbacks in flight at once. A fence signals a frame or two later on a real GPU, but several
 *  frames later on a slow or shared one (two windows on a software GPU: 3 slots let the limiter see
 *  only every third frame, and a 4 Hz strobe sampled that rarely can slip by unmeasured). Each slot
 *  is a tiny pixel-pack buffer (cols × rows × 4 bytes). */
const READ_RING = 8;

/** A luminance grid read back from the GPU: RGBA8, bottom row first (GL order). */
export interface GridReadback {
  /** the render serial it belongs to */
  serial: number;
  cols: number;
  rows: number;
  data: Uint8Array;
}

/** 字體藝術 (phase 6): the type layer over scene + media (see src/lib/stage/scenes/type.ts). */
export interface TypeDraw {
  /** TypePainter's plates canvas */
  source: TexImageSource;
  /** re-upload when this changes */
  version: number;
  width: number;
  height: number;
  ink: RGB;
  accent: RGB;
  spot: RGB;
  /** the background tone (knockout fill, halo) */
  fill: RGB;
  /** 0..1 the lyrics-visible ramp */
  alpha: number;
  glitch: number;
  bleed: number;
  dry: number;
  wobble: number;
  rgb: number;
  grain: number;
  eat: number;
  windowFill: number;
  glow: number;
  seal: number;
  overprint: number;
  seed: number;
  vertical: number;
  halo: number;
  /** 電影感 (round 46): how strongly the words still to come are printed; absent = the whole line is up */
  ahead?: number;
  /** canvas px per output px */
  px: number;
  time: number;
  /** 專屬畫面: how the words meet the image (0 plain, 1 knockout, 2 behind, 3 lit) */
  relation?: number;
  /** where the type can be (GL uv x0, y0, x1, y1, padded); the legibility taps run only there */
  area?: [number, number, number, number];
  /** round 12: the section transition the words on screen enter with (TRANSITION_CODE, progress 0–1); null = none */
  transition?: { kind: number; progress: number } | null;
  /** the display word's box (GL uv, padded), or null: the full ink colour and the display contrast target there */
  display?: [number, number, number, number] | null;
  /**
   * 字卡質感 (round 39): the layout key of the 歌名字卡 when it is all the type on screen (TypeLayer
   * sets it); the stage attaches `material` when the song has one made for that layout.
   */
  card?: string | null;
  /** 字卡質感: the picture that colours the ink plate (stretched over the frame); null = the plain lyric colour */
  material?: (Pick<MediaLayerDraw, "key" | "source" | "version" | "width" | "height"> & { hold?: boolean }) | null;
  /**
   * 音樂祭看板 (round 43): printed type — the plates are flat inks over the sheet — and how its rows are
   * shown (edges in uv, y up, top first), or by the lamps of a board (`dots`, px)
   */
  poster?: {
    dots: number;
    print?: [number, number, number, number] | null;
    warp: { base: number[]; shown: number[]; open: number[]; box: [number, number]; wave: [number, number, number] } | null;
    /** 律動 (round 46): what the hits have thrown in behind the words; it is the sheet under them that draws it (null = nothing) */
    bars?: StripsDraw | null;
    /** …and what runs on street signs (null = their lines stand as they are painted) */
    signs?: SignsDraw | null;
    /** the sheet's own second colour, chosen to be read on (poster/inks.ts `under`): letters get no edge of the ground there */
    under?: RGB | null;
  } | null;
}

export interface RenderRequest {
  current: SceneDraw;
  previous: SceneDraw | null;
  /** round 22: `look` = the song's own character for this change (transition-look.ts); absent = the kind's legacy look */
  transition: { kind: ActiveTransitionKind; progress: number; /** the new picture came with the first beat (change.ts) */ arrives?: boolean; look?: TransitionLook | null } | null;
  clock: number;
  /** band media over the scene (null / no layers = scene only) */
  media?: MediaDraw | null;
  /** AI 背景圖 under the scene; drawn only into the measured LED-safety input (safety.measure) */
  background?: BackgroundDraw | null;
  /** LED 安全模式: soften, flash low-pass and brightness cap as a final pass (null = off) */
  safety?: SafetyDraw | null;
  /** the type layer (字體藝術), composited before the safety pass; null = none */
  type?: TypeDraw | null;
  /** 後製 (round 35): glow, mist and grade over the picture, under the words; null = none */
  finish?: FinishDraw | null;
  /** 律動 (round 46): what the music does to the finished picture (not to a poster, which has its own); null = nothing */
  camera?: CameraDraw | null;
  /** …and what the hits print behind a poster's words, where the words themselves are left out (the 背景 export); with a type layer it is that one's own */
  bars?: StripsDraw | null;
}

interface PendingRead {
  buf: WebGLBuffer;
  sync: WebGLSync | null;
  serial: number;
  cols: number;
  rows: number;
  bytes: number;
  busy: boolean;
}

const SAFETY_PROGRAMS = ["safety-lowpass", "safety-present", "safety-down1", "safety-down2"] as const;
const FINISH_PROGRAMS = ["finish-down", "finish-blur", "finish-center", "finish-shaft", "finish-compose"] as const;
/** The glow is blurred at a quarter of the frame, the mist at a sixteenth. */
const FINISH_GLOW_DIV = 4;
const FINISH_MIST_DIV = 16;

interface MediaTexture {
  tex: WebGLTexture;
  w: number;
  h: number;
  source: TexImageSource | null;
  version: number;
  mips: boolean;
}

interface ProgramEntry {
  program: WebGLProgram | null;
  vs: WebGLShader | null;
  fs: WebGLShader | null;
  state: "pending" | "ready" | "failed";
  names: readonly string[];
  locations: Map<string, WebGLUniformLocation | null>;
  /** the compiler's log when it failed */
  log?: string;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

const COMPLETION_STATUS_KHR = 0x91b1;

export interface RendererOptions {
  /** force the WebGL1 path (testing) */
  forceWebGL1?: boolean;
  onError?: (message: string) => void;
  onContextChange?: (lost: boolean) => void;
  /** keep the drawing buffer after compositing (offline export reads it back with drawImage) */
  preserveDrawingBuffer?: boolean;
  /** a file or a still is being made: 立體主角 that was begun from its parts stays so, also when its file comes meanwhile */
  steady?: boolean;
}

export class StageRenderer {
  readonly kind: "webgl2" | "webgl1";
  lost = false;
  private gl: GL;
  private gl2: boolean;
  private programs = new Map<string, ProgramEntry>();
  private queue: string[] = [];
  /** everything ever prewarmed, re-queued after a context restore */
  private warm = new Set<string>();
  private parallel: boolean;
  private quad: WebGLBuffer | null = null;
  private motifTex: WebGLTexture | null = null;
  private motifSource: TexImageSource | null = null;
  /**
   * 0, 1: transition scenes; 2: scene under the media; 3: safety source S; 4, 5: safety low-pass
   * ping-pong; 6: scene + media under the type; 7: the type layer alone (export); 8, 9: the second
   * safety chain; 10: the picture before the finish
   */
  private targets: Array<Target | null> = [null, null, null, null, null, null, null, null, null, null, null, null];
  /** 後製: the small targets the spread light is blurred in (two a quarter of the frame, two a sixteenth) */
  private finishTargets: Array<Target | null> = [null, null, null, null, null, null];
  private typeTex: WebGLTexture | null = null;
  /** 1 × 1 transparent texture bound as a program's type mask when no lyric is on screen */
  private emptyTex: WebGLTexture | null = null;
  /** scene programs by key (their code, for compiling after a context restore) */
  private programSources = new Map<string, string>();
  /** the type texture of this frame is uploaded (a program may read it as its mask) */
  private typeReady = false;
  private typeTexState: { source: TexImageSource | null; version: number; w: number; h: number } = { source: null, version: Number.NaN, w: 0, h: 0 };
  /** safety grid targets (their own small sizes) */
  private gridTargets: { mid: Target | null; grid: Target | null } = { mid: null, grid: null };
  /** per safety chain: the ping-pong target that holds F_prev, and whether it is valid */
  private feedbackIndex: [4 | 5, 8 | 9] = [4, 8];
  private feedbackValid: [boolean, boolean] = [false, false];
  private serial = 0;
  /** in-flight grid readbacks (at most READ_RING) */
  private reads: PendingRead[] = [];
  private completed: GridReadback[] = [];
  private pendingCompose: { soften: number; gain: number; chain: 0 | 1 } | null = null;
  /** the last synchronous grid readback (offline export) */
  lastGrid: GridReadback | null = null;
  private mediaTex = new Map<string, MediaTexture>();
  /** 立體主角: the 3D pass (made when a song first has a model) */
  private sculptures: SculpturePass | null = null;
  /** 立體主角 in the last frame: none asked for, drawn, its file still on the way, or this machine cannot draw it (the backdrop shows alone) */
  sculptureState: "none" | "drawn" | "pending" | "failed" = "none";
  /** …and what it was drawn from */
  get sculptureFrom(): "blender" | "parts" | "" {
    return this.sculptureState === "drawn" && this.sculptures ? this.sculptures.from : "";
  }
  /** models a frame had to do without while their file was on its way, and when each was first drawn after that (performance.now; 0 = not yet) */
  private readonly late = new WeakMap<object, number>();
  /** models whose file has come while their parts stand on the wall: since when those are going down */
  private readonly leaving = new WeakMap<object, number>();
  /** when each model was last on the wall, or would have been (performance.now) */
  private readonly shown = new WeakMap<object, number>();
  /** the model on the wall, while its file is late: nothing is drawn of it yet, or its parts */
  private lacking: Sculpture | null = null;
  /**
   * 音樂祭看板, the sheet that is up: the view its model is printed from (a new one = a new sheet), the print's clock and
   * since when that has stood still, and whether the song's character has this sheet, the model's file being on its way
   */
  private readonly sheet = { view: "", time: NaN, since: 0, lettered: false };
  /** models that failed while they were built or drawn: left out from then on, the show goes on without them */
  private readonly broken = new WeakSet<object>();
  /** models to build and upload while the programs compile (a mesh takes a moment on the main thread) */
  private waiting: Sculpture[] = [];
  /** models a 看板 prints: only theirs is the light that has to be measured (print.ts) */
  private readonly printed = new WeakSet<object>();
  /** 雕塑畫面: the pass (null = this machine cannot draw it; undefined = no song has asked yet) */
  private monuments: MonumentPass | null | undefined;
  /** 雕塑畫面 in the last frame: none asked for, drawn, still compiling (live: a dark room), or this machine cannot draw it (the flat drawing shows) */
  monumentState: "none" | "drawn" | "pending" | "failed" = "none";
  /** the piece to compile ahead */
  private monumentAhead: Monument["form"] | null = null;
  /** when the piece was first drawn since it was last missing (performance.now; 0 = not there) */
  private monumentSince = 0;
  private monumentScale = 1;
  private monumentUse: "exact" | "live" | "preview" = "live";
  private width = 1;
  private height = 1;
  private reported = new Set<string>();
  private disposed = false;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    gl: GL,
    private readonly opts: RendererOptions,
  ) {
    this.gl = gl;
    this.gl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    this.kind = this.gl2 ? "webgl2" : "webgl1";
    this.parallel = false;
    canvas.addEventListener("webglcontextlost", this.handleLost, false);
    canvas.addEventListener("webglcontextrestored", this.handleRestored, false);
    this.init();
  }

  /** Returns null when WebGL is unavailable (caller shows the CSS fallback). */
  static create(canvas: HTMLCanvasElement, opts: RendererOptions = {}): StageRenderer | null {
    const attrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
      powerPreference: "high-performance",
    };
    let gl: GL | null = null;
    try {
      if (!opts.forceWebGL1) gl = canvas.getContext("webgl2", attrs) as WebGL2RenderingContext | null;
      if (!gl) gl = (canvas.getContext("webgl", attrs) ?? canvas.getContext("experimental-webgl", attrs)) as WebGLRenderingContext | null;
    } catch {
      gl = null;
    }
    if (!gl) return null;
    try {
      return new StageRenderer(canvas, gl, opts);
    } catch (e) {
      opts.onError?.(`WebGL 初始化失敗：${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  private init() {
    const gl = this.gl;
    this.parallel = !!gl.getExtension("KHR_parallel_shader_compile");
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    this.motifTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.motifTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.motifSource) this.uploadMotif(this.motifSource);
  }

  private handleLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    this.programs.clear();
    this.targets = [null, null, null, null, null, null, null, null, null, null, null];
    this.finishTargets = [null, null, null, null, null, null];
    this.typeTex = null;
    this.emptyTex = null;
    this.typeTexState = { source: null, version: Number.NaN, w: 0, h: 0 };
    this.gridTargets = { mid: null, grid: null };
    this.reads = [];
    this.completed = [];
    this.feedbackValid = [false, false];
    this.mediaTex.clear();
    this.sculptures = null;
    this.posterGlyph = null;
    this.monuments = undefined;
    this.monumentSince = 0;
    this.quad = null;
    this.motifTex = null;
    this.opts.onContextChange?.(true);
  };

  private handleRestored = () => {
    if (this.disposed) return;
    try {
      this.lost = false;
      this.init();
      this.queue = [...this.warm];
      this.opts.onContextChange?.(false);
    } catch (e) {
      this.report("restore", `WebGL 還原失敗：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  private report(key: string, message: string) {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.opts.onError?.(message);
  }

  // -------------------------------------------------------------------------
  // programs

  private compile(key: string, fragment: string, uniforms: readonly string[], vertex: string = buildVertex(this.gl2)): ProgramEntry {
    const gl = this.gl;
    const entry: ProgramEntry = { program: null, vs: null, fs: null, state: "pending", names: uniforms, locations: new Map() };
    this.programs.set(key, entry);
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vs || !fs || !program) {
      entry.state = "failed";
      return entry;
    }
    gl.shaderSource(vs, vertex);
    gl.compileShader(vs);
    gl.shaderSource(fs, fragment);
    gl.compileShader(fs);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    entry.program = program;
    entry.vs = vs;
    entry.fs = fs;
    if (!this.parallel) this.finalize(key, entry);
    return entry;
  }

  private finalize(key: string, entry: ProgramEntry): boolean {
    const gl = this.gl;
    const { program, vs, fs } = entry;
    if (!program || !vs || !fs) {
      entry.state = "failed";
      return false;
    }
    if (this.parallel && !gl.getProgramParameter(program, COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) {
        const log = gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(program) || "unknown";
        this.report(`compile:${key}`, `場景著色器「${key}」編譯失敗：${log}`);
        entry.state = "failed";
        entry.log = tidyCompileLog(log);
      }
      gl.deleteProgram(program);
      entry.program = null;
      return false;
    }
    gl.detachShader(program, vs);
    gl.detachShader(program, fs);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    entry.vs = null;
    entry.fs = null;
    entry.locations.clear();
    for (const name of entry.names) entry.locations.set(name, gl.getUniformLocation(program, name));
    entry.state = "ready";
    return true;
  }

  private sceneFragment(id: SceneId): string {
    return buildSceneFragment(SCENE_SHADERS[id] ?? SCENE_SHADERS.gradient, this.gl2);
  }

  private entryFor(key: string, create: () => ProgramEntry): ProgramEntry | null {
    let entry = this.programs.get(key);
    if (!entry) entry = create();
    if (entry.state === "pending") this.finalize(key, entry);
    return entry.state === "ready" ? entry : null;
  }

  private sceneProgram(id: SceneId): ProgramEntry | null {
    return this.entryFor(`scene:${id}`, () => this.compile(`scene:${id}`, this.sceneFragment(id), UNIFORM_NAMES));
  }

  private compositeProgram(): ProgramEntry | null {
    return this.entryFor("composite", () =>
      this.compile("composite", buildFragmentWithHeader(COMPOSITE_FRAGMENT, this.gl2), COMPOSITE_UNIFORMS),
    );
  }

  private mediaProgram(): ProgramEntry | null {
    return this.entryFor("media", () => this.compile("media", buildFragmentWithHeader(MEDIA_FRAGMENT, this.gl2), MEDIA_UNIFORMS));
  }

  private layProgram(): ProgramEntry | null {
    return this.entryFor("lay", () => this.compile("lay", buildFragmentWithHeader(LAY_FRAGMENT, this.gl2), LAY_UNIFORMS));
  }

  private cameraProgram(): ProgramEntry | null {
    return this.entryFor("camera", () => this.compile("camera", buildFragmentWithHeader(CAMERA_FRAGMENT, this.gl2), CAMERA_UNIFORMS));
  }

  private typeProgram(): ProgramEntry | null {
    return this.entryFor("type", () => this.compile("type", buildFragmentWithHeader(TYPE_FRAGMENT, this.gl2), TYPE_UNIFORMS));
  }

  private safetyProgram(key: (typeof SAFETY_PROGRAMS)[number]): ProgramEntry | null {
    const src: Record<(typeof SAFETY_PROGRAMS)[number], [string, readonly string[]]> = {
      "safety-lowpass": [SAFETY_LOWPASS_FRAGMENT, SAFETY_LOWPASS_UNIFORMS],
      "safety-present": [SAFETY_PRESENT_FRAGMENT, SAFETY_PRESENT_UNIFORMS],
      "safety-down1": [SAFETY_DOWN1_FRAGMENT, SAFETY_DOWN1_UNIFORMS],
      "safety-down2": [SAFETY_DOWN2_FRAGMENT, SAFETY_DOWN2_UNIFORMS],
    };
    const [frag, names] = src[key];
    return this.entryFor(key, () => this.compile(key, buildFragmentWithHeader(frag, this.gl2), names));
  }

  private finishProgram(key: (typeof FINISH_PROGRAMS)[number]): ProgramEntry | null {
    const src: Record<(typeof FINISH_PROGRAMS)[number], [string, readonly string[]]> = {
      "finish-down": [FINISH_DOWN_FRAGMENT, FINISH_DOWN_UNIFORMS],
      "finish-blur": [FINISH_BLUR_FRAGMENT, FINISH_BLUR_UNIFORMS],
      "finish-center": [FINISH_CENTER_FRAGMENT, FINISH_CENTER_UNIFORMS],
      "finish-shaft": [FINISH_SHAFT_FRAGMENT, FINISH_SHAFT_UNIFORMS],
      "finish-compose": [FINISH_COMPOSE_FRAGMENT, FINISH_COMPOSE_UNIFORMS],
    };
    const [frag, names] = src[key];
    return this.entryFor(key, () => this.compile(key, buildFragmentWithHeader(frag, this.gl2), names));
  }

  private programEntry(key: string): ProgramEntry | null {
    const code = this.programSources.get(key);
    if (code == null) return null;
    return this.entryFor(`program:${key}`, () => this.compile(`program:${key}`, buildProgramFragment(code, this.gl2), PROGRAM_UNIFORMS));
  }

  /** Queue a scene program (專屬畫面) to compile ahead of the built-in scenes. */
  prewarmProgram(key: string, code: string, sculpture: Sculpture | null = null) {
    this.programSources.set(key, code);
    if (sculpture && !this.waiting.includes(sculpture)) {
      this.awaitSculpture(sculpture);
      this.warm.add("lay");
      if (!this.queue.includes("lay") && !this.programs.has("lay")) this.queue.unshift("lay");
    }
    const k = `program:${key}`;
    this.warm.add(k);
    if (!this.programs.has(k) && !this.queue.includes(k)) this.queue.unshift(k);
  }

  /** 雕塑畫面: compile the piece's passes ahead (null = the song has none: its memory goes back). */
  prewarmMonument(piece: Monument | null) {
    this.monumentAhead = piece?.form ?? null;
    if (piece) return;
    this.monuments?.rest();
    this.monumentSince = 0;
  }

  /** How the piece is drawn: its share of the full quality (the live stage's first saving), and whether for the export, the wall, or a small preview. */
  setMonumentQuality(scale: number, use: "exact" | "live" | "preview" = "live") {
    this.monumentScale = Math.min(1, Math.max(0.5, scale));
    this.monumentUse = use;
  }

  /** 雕塑畫面: the pass, or null where the machine has no float targets (the song's flat drawing shows). */
  private monumentPass(): MonumentPass | null {
    if (this.monuments === undefined) {
      const gl = this.gl;
      this.monuments = this.gl2 && MonumentPass.supported(gl) ? new MonumentPass(gl) : null;
    }
    return this.monuments;
  }

  /** This machine can draw the piece, and it is ready (after `ensureReady`: the export asks before the first frame). */
  canDrawMonument(piece: Monument): boolean {
    const pass = this.monumentPass();
    return !!pass && !pass.failed && pass.ready(piece.form);
  }

  /** Move the piece's compilation along; true = there is nothing (more) to wait for. */
  private stepMonument(): boolean {
    const form = this.monumentAhead;
    const pass = form ? this.monumentPass() : null;
    if (!form || !pass || pass.failed || pass.ready(form)) return true;
    try {
      return pass.step(form);
    } catch (e) {
      pass.failed = e instanceof Error ? e.message : String(e);
      this.report("monument", `雕塑畫面無法編譯：${pass.failed}`);
      return true;
    } finally {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quad);
    }
  }

  /** This request's picture is its piece: drawn now, or (live) a dark room until its passes are compiled. */
  private monumentReady(draw: SceneDraw | null | undefined): boolean {
    const m = draw?.program?.monument;
    if (!m || draw!.scene === "blackout") return false;
    const pass = this.monumentPass();
    return !!pass && !pass.failed && (this.monumentUse !== "exact" || pass.ready(m.piece.form));
  }

  /** 雕塑畫面: the slot's piece as its whole picture. False = the program draws the flat one. */
  private drawMonument(draw: SceneDraw, target: Target | null): boolean {
    const pd = draw.program;
    const m = pd?.monument;
    if (!pd || !m || draw.scene === "blackout") return false;
    const pass = this.monumentPass();
    if (!pass || pass.failed) {
      this.monumentState = "failed";
      return false;
    }
    const gl = this.gl;
    const u = draw.uniforms;
    if (!pass.ready(m.piece.form)) {
      this.monumentAhead = m.piece.form;
      this.monumentState = "pending";
      this.monumentSince = 0;
      if (this.monumentUse === "exact") return false;
      // live: a dark room for the moment it takes, not the flat drawing and then a jump
      gl.clearColor(u.bg[0] * 0.16, u.bg[1] * 0.16, u.bg[2] * 0.16, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }
    // …and the piece comes up out of it
    const now = performance.now();
    if (!this.monumentSince) this.monumentSince = now;
    const up = this.monumentUse === "exact" ? 1 : Math.min(1, (now - this.monumentSince) / PIECE_IN_MS);
    pass.scale = this.monumentScale;
    pass.uncapped = this.monumentUse === "exact";
    pass.finest = this.monumentUse === "preview" ? 0 : FINE_PIXELS[this.monumentUse];
    let ok = false;
    try {
      ok = pass.render(
        {
          draw: { form: m.piece.form, material: m.piece.material, tone: m.piece.tone, vary: m.piece.vary, mirror: m.piece.mirror, state: m.state ?? monumentState(m.pose, { clock: u.time, beats: m.beats, energy: u.energy, bass: u.bass, seed: m.seed, hits: this.music }) },
          colors: { bg: u.bg, primary: u.primary, accent: u.accent },
          master: Math.min(1.5, Math.max(0, pd.master)) * up * up * (3 - 2 * up),
          typeBox: pd.typeBox,
          typeAmt: this.typeReady ? pd.typeAmt : 0,
          typeOver: pd.typeOver ?? SETTLED,
        },
        target ? target.fbo : null,
        this.width,
        this.height,
      );
    } catch (e) {
      pass.failed = e instanceof Error ? e.message : String(e);
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
      gl.viewport(0, 0, this.width, this.height);
    }
    if (pass.failed) {
      this.monumentState = "failed";
      this.report("monument", `雕塑畫面無法繪製，改用平面畫法：${pass.failed}`);
      return false;
    }
    if (ok) this.monumentState = "drawn";
    return ok;
  }

  /** A scene program's state and, when it failed, the compiler's log. */
  programState(key: string): { state: "none" | "pending" | "ready" | "failed"; log?: string } {
    const e = this.programs.get(`program:${key}`);
    return e ? { state: e.state, ...(e.log ? { log: e.log } : {}) } : { state: "none" };
  }

  /** 音樂祭看板: a style's program. */
  private posterProgram(style: PosterDraw["style"]): ProgramEntry | null {
    const key = `poster:${programStyle(style)}`;
    const fetch = this.gl2 || (this.gl.getParameter(this.gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number) > 0;
    return this.entryFor(key, () => this.compile(key, buildFragmentWithHeader(posterFragment(style), this.gl2), POSTER_UNIFORMS, posterVertex(this.gl2, fetch)));
  }

  posterState(style: PosterDraw["style"]): "ready" | "pending" | "failed" {
    const s = this.programs.get(`poster:${programStyle(style)}`)?.state;
    return s === "ready" || s === "failed" ? s : "pending";
  }

  /** 音樂祭看板: queue the style's program and the printed model ahead of the first frame. */
  prewarmPoster(poster: { style: PosterDraw["style"]; subject: Sculpture | null } | null) {
    if (!poster) return;
    const key = `poster:${programStyle(poster.style)}`;
    this.warm.add(key);
    if (!this.queue.includes(key) && !this.programs.has(key)) this.queue.unshift(key);
    // (as it is printed: without the people in a tram, whose mesh is another one)
    const subject = poster.subject && printedModel(poster.subject, 0, 1);
    if (subject) this.printed.add(subject.parts);
    if (subject && !this.waiting.includes(subject)) this.awaitSculpture(subject);
  }

  /** 立體主角: queue a model for upload; the file of one made in Blender starts on its way now. */
  private awaitSculpture(s: Sculpture) {
    this.waiting.push(s);
    if (!this.lost && !this.disposed) void this.sculpturePass().fetch(s);
  }

  /** Compile a queued program by key. */
  private compileKey(key: string) {
    if (key.startsWith("program:")) this.programEntry(key.slice(8));
    else if (key.startsWith("poster:")) this.posterProgram(key.slice(7) as PosterDraw["style"]);
    else if (key === "composite") this.compositeProgram();
    else if (key === "media") this.mediaProgram();
    else if (key === "type") this.typeProgram();
    else if (key === "lay") this.layProgram();
    else if (key === "camera") this.cameraProgram();
    else if ((SAFETY_PROGRAMS as readonly string[]).includes(key)) this.safetyProgram(key as (typeof SAFETY_PROGRAMS)[number]);
    else if ((FINISH_PROGRAMS as readonly string[]).includes(key)) this.finishProgram(key as (typeof FINISH_PROGRAMS)[number]);
    else this.sceneProgram(key.slice(6) as SceneId);
  }

  /** Queue the LED-safety passes ahead of everything (safe mode is on by default). */
  prewarmSafety() {
    for (const key of [...SAFETY_PROGRAMS].reverse()) {
      this.warm.add(key);
      if (!this.queue.includes(key) && !this.programs.has(key)) this.queue.unshift(key);
    }
  }

  /** Queue the finish passes (後製) right behind the safety passes: the first frames already carry them. */
  prewarmFinish() {
    // (律動 is the pass after them)
    for (const key of ["camera", ...[...FINISH_PROGRAMS].reverse()]) {
      this.warm.add(key);
      if (!this.queue.includes(key) && !this.programs.has(key)) this.queue.unshift(key);
    }
  }

  /** The finish passes: "ready", "pending" (the frame goes out without the finish meanwhile), "failed" or "none" (never asked for). */
  finishState(): "none" | "ready" | "pending" | "failed" {
    let seen = false;
    let pending = false;
    for (const key of FINISH_PROGRAMS) {
      const e = this.programs.get(key);
      if (e) seen = true;
      if (e?.state === "failed") return "failed";
      if (!e || e.state !== "ready") pending = true;
    }
    return !seen && !FINISH_PROGRAMS.some((k) => this.queue.includes(k)) ? "none" : pending ? "pending" : "ready";
  }

  /**
   * The safety passes: "ready", "pending" (still compiling: the frame must not go out unsafe) or
   * "failed" (the caller falls back to a CSS brightness cap without flash limiting).
   */
  safetyState(): "ready" | "pending" | "failed" {
    let pending = false;
    for (const key of SAFETY_PROGRAMS) {
      const e = this.programs.get(key);
      if (e?.state === "failed") return "failed";
      if (!e || e.state !== "ready") pending = true;
    }
    return pending ? "pending" : "ready";
  }

  /** The passes that were asked for and are not there (yet): once `ensureReady` is over, what this computer cannot draw. */
  unready(): string[] {
    return [...this.warm].filter((key) => this.programs.get(key)?.state !== "ready");
  }

  /** Forget the low-pass history (another project, safe mode just turned on, a jump in the export). */
  resetSafetyFeedback() {
    this.feedbackValid = [false, false];
  }

  /**
   * Round 20 (M7): resolves once the GPU has finished every command issued so far, without blocking
   * the main thread (WebGL2: a fence polled every few ms; WebGL1 resolves at once and the next read
   * waits as before). A synchronous read after it does not stall. Rejects with `signal.reason` when
   * aborted while waiting.
   */
  settle(signal?: AbortSignal): Promise<void> {
    if (!this.gl2 || this.lost || this.disposed) return Promise.resolve();
    const gl2 = this.gl as WebGL2RenderingContext;
    const fence = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return Promise.resolve();
    gl2.flush();
    return new Promise<void>((resolve, reject) => {
      const poll = () => {
        if (this.lost || this.disposed) return resolve();
        if (signal?.aborted) {
          gl2.deleteSync(fence);
          return reject(signal.reason ?? new Error("aborted"));
        }
        if (gl2.getSyncParameter(fence, gl2.SYNC_STATUS) === gl2.SIGNALED) {
          gl2.deleteSync(fence);
          return resolve();
        }
        setTimeout(poll, 4);
      };
      poll();
    });
  }

  /** Grid readbacks that completed since the last call (WebGL2 async path), oldest first. */
  takeGrids(): GridReadback[] {
    this.pollReads();
    const out = this.completed;
    this.completed = [];
    return out;
  }

  /** Serial of the last rendered frame (matches GridReadback.serial). */
  get frameSerial(): number {
    return this.serial;
  }

  /** Status of a scene program (for diagnostics / the stage lab). */
  sceneState(id: SceneId): "none" | "pending" | "ready" | "failed" {
    return this.programs.get(`scene:${id}`)?.state ?? "none";
  }

  /** Queue scene programs to compile ahead of time. */
  prewarm(ids: readonly SceneId[]) {
    for (const id of ids) {
      if (id === "blackout") continue;
      const key = `scene:${id}`;
      this.warm.add(key);
      if (!this.programs.has(key) && !this.queue.includes(key)) this.queue.push(key);
    }
    this.warm.add("composite");
    if (!this.queue.includes("composite") && !this.programs.has("composite")) this.queue.push("composite");
  }

  /** Queue the type pass (a plan with a type system): ahead of the scenes, lyrics show at once. */
  prewarmType() {
    this.warm.add("type");
    if (!this.queue.includes("type") && !this.programs.has("type")) this.queue.unshift("type");
  }

  /** The type pass: "ready", "pending", "failed" or "none" (never asked for). */
  typeState(): "none" | "pending" | "ready" | "failed" {
    return this.programs.get("type")?.state ?? "none";
  }

  /** Queue the media compositor (called once a project has band material). */
  prewarmMedia() {
    this.warm.add("media");
    // ahead of the scene prewarm queue: the plan's media shows on the very first frames
    if (!this.queue.includes("media") && !this.programs.has("media")) this.queue.unshift("media");
  }

  /** Background work: compile queued programs (one per call without the parallel extension). */
  idle() {
    if (this.lost || this.disposed) return;
    try {
      if (this.parallel) {
        while (this.queue.length) {
          const key = this.queue.shift()!;
          if (this.programs.has(key)) continue;
          this.compileKey(key);
        }
        for (const [key, entry] of this.programs) if (entry.state === "pending") this.finalize(key, entry);
        this.stepMonument();
        if (this.waiting.length) this.prepareSculpture();
        this.braceSculpture();
      } else if (this.queue.length) {
        const key = this.queue.shift()!;
        if (!this.programs.has(key)) this.compileKey(key);
        // the safety passes are tiny: compile them together so safe output starts sooner
        while (this.queue.length && (SAFETY_PROGRAMS as readonly string[]).includes(this.queue[0]) && (SAFETY_PROGRAMS as readonly string[]).includes(key)) {
          const k = this.queue.shift()!;
          if (!this.programs.has(k)) this.compileKey(k);
        }
      } else if (this.stepMonument()) {
        if (this.waiting.length) this.prepareSculpture();
        this.braceSculpture();
      }
    } catch (e) {
      this.report("idle", `著色器預先編譯失敗：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Compile the given scenes (plus the compositor, and the media pass when asked) now and wait
   * until every program is linked. The offline export calls this before its first frame so no
   * frame falls back to a plain background while a shader compiles. Resolves with the ids that
   * failed (they render the gradient scene, as live).
   */
  async ensureReady(ids: readonly SceneId[], media: boolean, timeoutMs = 20000, safety = false, type = false, program: { key: string; code: string; sculpture?: Sculpture | null; monument?: Monument | null; poster?: { style: PosterDraw["style"]; subject: Sculpture | null } | null } | null = null): Promise<string[]> {
    this.prewarm(ids);
    if (program) this.prewarmProgram(program.key, program.code, program.sculpture ?? null);
    if (program) this.prewarmMonument(program.monument ?? null);
    if (program) this.prewarmPoster(program.poster ?? null);
    // (a model's file: at most the time after which its parts are drawn instead)
    await Promise.all(this.waiting.map((s) => this.sculpturePass().fetch(s)));
    if (this.lost || this.disposed) return [...this.warm];
    while (this.waiting.some((s) => this.sculpturePass().here(s))) this.prepareSculpture();
    if (media) this.prewarmMedia();
    this.prewarmFinish();
    if (safety) this.prewarmSafety();
    if (type) this.prewarmType();
    // (a piece is a dozen and a half passes: a slow machine still gets them all before the first frame)
    const deadline = Date.now() + (program?.monument ? Math.max(timeoutMs, 60_000) : timeoutMs);
    for (;;) {
      if (this.lost || this.disposed) return [...this.warm];
      this.idle();
      const pending = [...this.programs.values()].some((e) => e.state === "pending");
      if (!this.queue.length && !pending && this.stepMonument()) break;
      if (Date.now() > deadline) break;
      // round 20: give the page the main thread back between programs (one compile at a time
      // without the parallel extension; polling with it)
      await new Promise((r) => setTimeout(r, this.parallel && !this.queue.length ? 8 : 0));
    }
    return [...this.programs.entries()].filter(([, e]) => e.state !== "ready").map(([k]) => k);
  }

  // -------------------------------------------------------------------------
  // resources

  setSize(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && this.canvas.width === w && this.canvas.height === h) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    // targets are reallocated lazily at the new size
    this.freeTargets();
  }

  get size(): [number, number] {
    return [this.width, this.height];
  }

  setMotif(source: TexImageSource | null) {
    this.motifSource = source;
    if (source && !this.lost) this.uploadMotif(source);
  }

  private uploadMotif(source: TexImageSource) {
    const gl = this.gl;
    if (!this.motifTex) return;
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.motifTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } catch (e) {
      this.report("motif", `主視覺符號貼圖上傳失敗：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Drop media textures whose asset is gone (keys = the assets still in the project). */
  pruneMedia(keep: ReadonlySet<string>) {
    for (const [key, t] of this.mediaTex) {
      if (keep.has(key)) continue;
      if (!this.lost) this.gl.deleteTexture(t.tex);
      this.mediaTex.delete(key);
    }
  }

  /**
   * AI 背景圖: upload a still's texture (and its mipmaps) before its first draw, so a change of still
   * does not pay for the upload on the frame it appears. Draws nothing.
   */
  preloadMedia(layer: Pick<MediaLayerDraw, "key" | "source" | "version" | "width" | "height">): boolean {
    if (this.lost || this.disposed || this.gl.isContextLost()) return false;
    const gl = this.gl;
    try {
      const t = this.mediaTexture(layer, 7);
      return !!t;
    } finally {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  /** Upload (or refresh) a media layer's texture; null when it cannot be used this frame. */
  private mediaTexture(layer: Pick<MediaLayerDraw, "key" | "source" | "version" | "width" | "height" | "hold">, unit: number): MediaTexture | null {
    const gl = this.gl;
    const src = layer.source;
    if (!src || !(layer.width > 0) || !(layer.height > 0)) return null;
    let t = this.mediaTex.get(layer.key);
    if (layer.hold) {
      if (!t || !t.source) return null;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      return t;
    }
    if (!t) {
      const tex = gl.createTexture();
      if (!tex) return null;
      t = { tex, w: 0, h: 0, source: null, version: Number.NaN, mips: false };
      this.mediaTex.set(layer.key, t);
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (t.source !== src || t.version !== layer.version) {
      try {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      } catch (e) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        this.report(`media:${layer.key}`, `素材貼圖上傳失敗：${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
      const video = typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement;
      const pot = (n: number) => (n & (n - 1)) === 0;
      const mips = !video && (this.gl2 || (pot(layer.width) && pot(layer.height)));
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t.source = src;
      t.version = layer.version;
      t.w = layer.width;
      t.h = layer.height;
      t.mips = mips;
    }
    return t;
  }

  private target(i: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11): Target | null {
    const existing = this.targets[i];
    if (existing && existing.w === this.width && existing.h === this.height) return existing;
    if (existing) this.deleteTarget(existing);
    if (i === 4 || i === 5) this.feedbackValid[0] = false;
    if (i === 8 || i === 9) this.feedbackValid[1] = false;
    const t = this.makeTarget(this.width, this.height);
    if (t) this.targets[i] = t;
    return t;
  }

  private makeTarget(width: number, height: number): Target | null {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) return null;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const t: Target = { fbo, tex, w: width, h: height };
    if (!ok) {
      this.deleteTarget(t);
      this.report("fbo", "無法建立轉場用的影格緩衝區，將改用直接切換。");
      return null;
    }
    return t;
  }

  /** The safety grid targets at their sizes (reallocated when the grid changes). */
  private gridTarget(which: "mid" | "grid", w: number, h: number): Target | null {
    const existing = this.gridTargets[which];
    if (existing && existing.w === w && existing.h === h) return existing;
    if (existing) this.deleteTarget(existing);
    const t = this.makeTarget(w, h);
    this.gridTargets[which] = t;
    return t;
  }

  private deleteTarget(t: Target) {
    if (this.lost) return;
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  /** 後製: a small target at its size for the current frame (reallocated when the frame's size changes). */
  private finishTarget(i: 0 | 1 | 2 | 3 | 4 | 5): Target | null {
    // 0, 1 and 4: a quarter of the frame; 2 and 3: a sixteenth; 5: the light's centre (2 × 1)
    const div = i < 2 || i === 4 ? FINISH_GLOW_DIV : FINISH_MIST_DIV;
    const w = i === 5 ? 2 : Math.max(2, Math.ceil(this.width / div));
    const h = i === 5 ? 1 : Math.max(2, Math.ceil(this.height / div));
    const existing = this.finishTargets[i];
    if (existing && existing.w === w && existing.h === h) return existing;
    if (existing) this.deleteTarget(existing);
    const t = this.makeTarget(w, h);
    this.finishTargets[i] = t;
    return t;
  }

  private freeTargets() {
    for (const t of this.targets) if (t) this.deleteTarget(t);
    for (const t of this.finishTargets) if (t) this.deleteTarget(t);
    this.finishTargets = [null, null, null, null, null, null];
    this.targets = [null, null, null, null, null, null, null, null, null, null, null];
    this.feedbackValid = [false, false];
  }

  // -------------------------------------------------------------------------
  // drawing

  private setSceneUniforms(entry: ProgramEntry, u: SceneUniformValues) {
    const gl = this.gl;
    const L = entry.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const f3 = (n: string, v: RGB) => {
      const l = L.get(n);
      if (l) gl.uniform3f(l, v[0], v[1], v[2]);
    };
    const res = L.get("uRes");
    if (res) gl.uniform2f(res, this.width, this.height);
    f1("uTime", u.time);
    f1("uClock", u.clock);
    f3("uBg", u.bg);
    f3("uPri", u.primary);
    f3("uAcc", u.accent);
    f1("uSpeed", u.speed);
    f1("uDensity", u.density);
    f1("uIntensity", u.intensity);
    f1("uReact", u.reactivity);
    f1("uLevel", u.level);
    f1("uBass", u.bass);
    f1("uOnset", u.onset);
    f1("uBeat", u.beat);
    f1("uBeatN", u.beatIndex);
    f1("uEnergy", u.energy);
    f1("uPulse", u.pulse);
    f1("uSeed", u.seed);
    const motif = L.get("uMotif");
    if (motif) gl.uniform1i(motif, 0);
  }

  /** The empty type mask (a 1 × 1 transparent texture). */
  private emptyTexture(): WebGLTexture | null {
    const gl = this.gl;
    if (this.emptyTex) return this.emptyTex;
    const t = gl.createTexture();
    if (!t) return null;
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.emptyTex = t;
    return t;
  }

  /** The light's way from the line before to this one (words-place.ts), for the pass in use. */
  private handOver(L: Map<string, WebGLUniformLocation | null>, was: string, move: string, over: HandOver = SETTLED, zoom = 1) {
    const w = L.get(was);
    if (w) this.gl.uniform4f(w, ...underLens(over.was, zoom));
    const m = L.get(move);
    if (m) this.gl.uniform2f(m, ...over.move);
  }

  /** 專屬畫面: draw the scene program; false when it is not ready (the built-in scene is drawn instead). */
  private drawProgram(draw: SceneDraw, pd: ProgramDraw): boolean {
    if (!this.programSources.has(pd.key)) this.programSources.set(pd.key, pd.code);
    const entry = this.programEntry(pd.key);
    if (!entry?.program) return false;
    const gl = this.gl;
    gl.useProgram(entry.program);
    this.setSceneUniforms(entry, draw.uniforms);
    const L = entry.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const f3 = (n: string, v: RGB) => {
      const l = L.get(n);
      if (l) gl.uniform3f(l, v[0], v[1], v[2]);
    };
    const f4 = (n: string, v: readonly number[]) => {
      const l = L.get(n);
      if (l) gl.uniform4f(l, v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0);
    };
    const typeReady = this.typeReady && !!this.typeTex;
    f1("uSongTime", pd.songTime);
    f1("uSongProgress", pd.songProgress);
    f1("uBar", pd.bar);
    f1("uTempo", pd.tempo);
    f1("uMaster", pd.master);
    f1("uSection", pd.section);
    f1("uSectionKind", pd.sectionKind);
    f1("uSectionEnergy", pd.sectionEnergy);
    f1("uSectionProgress", pd.sectionProgress);
    f1("uMode", pd.mode);
    f4("uParams", pd.params);
    f3("uInk", pd.ink);
    pd.palette.forEach((c, i) => f3(`uPal${i}`, c));
    f4("uZone", pd.zone);
    f1("uRelation", pd.relation);
    f4("uTypeBox", underLens(pd.typeBox, this.zoom));
    f1("uTypeAmt", typeReady ? pd.typeAmt : 0);
    this.handOver(L, "uTypeWas", "uTypeMove", pd.typeOver, this.zoom);
    f1("uTypeZoom", this.zoom);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, typeReady ? this.typeTex : this.emptyTexture());
    const ut = L.get("uType");
    if (ut) gl.uniform1i(ut, 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.motifTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    return true;
  }

  /** 立體主角: the pass, made on first use and again after a context restore. */
  private sculpturePass(): SculpturePass {
    return (this.sculptures ??= new SculpturePass(this.gl, this.gl2, this.opts.steady));
  }

  private prepareSculpture() {
    if (this.lost || this.disposed) return;
    // (one whose file is still on its way is looked at again next time)
    const i = this.waiting.findIndex((q) => this.sculpturePass().here(q));
    if (i < 0) return;
    const [s] = this.waiting.splice(i, 1);
    this.make(s, (pass) => {
      // (its file has come since it was last seen: that is what it comes back from)
      if (this.away(s)) pass.takeOver(s);
      return pass.prepare(s, this.printed.has(s.parts));
    });
  }

  /** …and one whose file is late: a piece of what comes next, with each frame. What the wall lacks now comes first. */
  private braceSculpture() {
    if (!this.lacking && !this.waiting.length) return;
    for (const s of [this.lacking, ...[...this.waiting].reverse()]) {
      if (s && !this.broken.has(s.parts) && this.make(s, (pass) => pass.brace(s, s === this.lacking, this.printed.has(s.parts)))) return;
    }
  }

  private make(s: Sculpture, work: (pass: SculpturePass) => boolean): boolean {
    let done = false;
    try {
      done = work(this.sculpturePass());
    } catch (e) {
      this.broken.add(s.parts);
      this.report("sculpture", `立體主角無法建立：${e instanceof Error ? e.message : String(e)}`);
    }
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quad);
    return done;
  }

  /** Nobody has seen this model for a while. (A file and a still are drawn from the same thing to the end.) */
  private away(s: Sculpture): boolean {
    const at = this.shown.get(s.parts);
    return !this.opts.steady && (at === undefined || performance.now() - at > AWAY_MS);
  }

  /** A model is about to be drawn. One that comes on anew stands there at once, from its file if that has come meanwhile. */
  private comesOn(s: Sculpture, pass: SculpturePass): boolean {
    const anew = this.away(s);
    if (anew) {
      pass.takeOver(s);
      this.late.delete(s.parts);
      this.leaving.delete(s.parts);
    }
    this.shown.set(s.parts, performance.now());
    return anew;
  }

  /** 立體主角: the slot's model, lit, over the picture already in `target` (null = the screen). */
  private drawSculpture(draw: SceneDraw, target: Target | null) {
    const pd = draw.program;
    if (!pd?.sculpture || pd.poster || draw.scene === "blackout" || this.programState(pd.key).state !== "ready") return;
    if (this.broken.has(pd.sculpture.parts)) {
      this.sculptureState = "failed";
      return;
    }
    const lay = this.layProgram();
    if (!lay?.program) {
      this.sculptureState = this.programs.get("lay")?.state === "failed" ? "failed" : "pending";
      return;
    }
    const gl = this.gl;
    const u = draw.uniforms;
    const pass = this.sculpturePass();
    this.comesOn(pd.sculpture, pass);
    let tex: WebGLTexture | null = null;
    try {
      tex = pass.draw(
        {
          sculpture: pd.sculpture,
          pose: {
            time: u.time,
            open: pd.params[0],
            frame: pd.unfolding?.frame,
            parts: pd.unfolding?.parts,
            light: pd.params[2],
            turn: pd.turn ?? (pd.mode > 2.5 ? 1 : 0),
            songProgress: pd.songProgress,
            pulse: u.pulse,
            zone: pd.zone,
            aspect: this.width / Math.max(1, this.height),
            strike: this.music?.turn,
            dance: this.music,
          },
          colors: { bg: u.bg, pri: u.primary, acc: u.accent, ink: pd.ink, palette: pd.palette },
        },
        this.width,
        this.height,
        Math.min(1, Math.max(0, pd.master)),
      );
    } catch (e) {
      this.broken.add(pd.sculpture.parts);
      this.sculptureState = "failed";
      this.report("sculpture", `立體主角無法繪製：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      // the full-screen triangle again, as every other pass expects it
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    this.lacking = pass.waiting || pass.from === "parts" ? pd.sculpture : null;
    if (!tex) {
      if (pass.failed) {
        this.sculptureState = "failed";
        this.report("sculpture", `立體主角無法繪製：${pass.failed}`);
      } else if (pass.waiting) {
        this.sculptureState = "pending";
        this.late.set(pd.sculpture.parts, 0);
      }
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(lay.program);
    const L = lay.locations;
    gl.uniform2f(L.get("uRes")!, this.width, this.height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(L.get("uTex")!, 1);
    gl.uniform4f(L.get("uTypeBox")!, ...underLens(pd.typeBox, this.zoom));
    gl.uniform1f(L.get("uTypeAmt")!, this.typeReady ? pd.typeAmt : 0);
    this.handOver(L, "uTypeWas", "uTypeMove", pd.typeOver, this.zoom);
    gl.uniform1f(L.get("uShow")!, this.arrived(pd.sculpture, pass));
    gl.enable(gl.BLEND);
    // the picture's alpha is the program's foreground mask: leave it
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.sculptureState = "drawn";
  }

  /**
   * How much of a model shows: all of it, but one that came late comes up instead of popping in. Where its parts
   * stood in for it on the wall, they go down first.
   */
  private arrived(s: Sculpture, pass: SculpturePass): number {
    const { parts } = s;
    const now = performance.now();
    const eased = (t: number) => t * t * (3 - 2 * t);
    // (parts that are still coming up do so first)
    if (pass.better(s) && !this.late.has(parts)) {
      const since = this.leaving.get(parts) ?? now;
      this.leaving.set(parts, since);
      const t = (now - since) / PARTS_OUT_MS;
      if (t < 1) return 1 - eased(t);
      this.leaving.delete(parts);
      this.late.set(parts, 0);
      pass.takeOver(s);
      return 0;
    }
    const since = this.late.get(parts);
    if (since === undefined) return 1;
    if (!since) this.late.set(parts, now);
    const t = since ? Math.min(1, (now - since) / MODEL_IN_MS) : 0;
    if (t >= 1) this.late.delete(parts);
    return eased(t);
  }

  /** One slot: its picture and (unless the caller lays it later) the model that stands in it. */
  private drawScene(draw: SceneDraw, target: Target | null, model = true) {
    this.drawPicture(draw, target);
    if (model) this.drawSculpture(draw, target);
  }

  private posterGlyph: { key: string; tex: WebGLTexture } | null = null;

  /** 音樂祭看板: the giant character on unit 2 (uploaded when it changes). */
  private glyphTexture(image: { source: HTMLCanvasElement; key: string } | null | undefined): WebGLTexture | null {
    if (!image) return null;
    const gl = this.gl;
    if (this.posterGlyph?.key === image.key) return this.posterGlyph.tex;
    const tex = this.posterGlyph?.tex ?? gl.createTexture();
    if (!tex) return null;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image.source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.posterGlyph = { key: image.key, tex };
    return tex;
  }

  /** 音樂祭看板: this frame's photograph (band media, or an AI 背景圖 when the poster prints one), or null */
  private posterPhoto: (Pick<MediaLayerDraw, "key" | "source" | "version" | "width" | "height"> & Partial<Pick<MediaLayerDraw, "hold" | "contain" | "logo">>) | null = null;
  /** …and which picture of a clip is on the texture: printed things change on the print's own clock */
  private posterStep: { key: string; time: number } | null = null;

  /** 音樂祭看板: the photograph's texture on unit 3. A clip takes a new picture with each step of the print, not with each frame. */
  private photoTexture(time: number): MediaTexture | null {
    const photo = this.posterPhoto;
    if (!photo?.source) return null;
    const held = this.posterStep?.key === photo.key && this.posterStep.time === time && this.mediaTex.has(photo.key);
    const tex = this.mediaTexture(held ? { ...photo, hold: true } : photo, 3);
    // (one that is still seeking shows its old picture: the new one is taken as soon as it is there)
    if (tex && !held && !photo.hold) this.posterStep = { key: photo.key, time };
    return tex;
  }

  /** 音樂祭看板: the model in print (its tone picture), or null when it cannot be drawn. */
  private posterPicture(p: NonNullable<ProgramDraw["poster"]>): WebGLTexture | null {
    const s = p.subject;
    if (!s) return null;
    if (this.broken.has(s.parts)) {
      this.sculptureState = "failed";
      return null;
    }
    const gl = this.gl;
    const pass = this.sculpturePass();
    let tex: WebGLTexture | null = null;
    const aspect = this.width / Math.max(1, this.height);
    // What a file brings that came late is printed on the next sheet, or once the song stands still: neither the model's
    // parts nor the song's character, whichever stood in for it, is cut to it while a sheet is up
    const { sheet } = this;
    const view = `${s.camera.yaw}|${s.camera.pitch}|${s.size}`;
    const now = performance.now();
    if (p.time !== sheet.time) Object.assign(sheet, { time: p.time, since: now });
    if (this.comesOn(s, pass) || view !== sheet.view || now - sheet.since > STILL_MS) {
      if (pass.better(s)) pass.takeOver(s);
      Object.assign(sheet, { view, lettered: false });
    }
    if (sheet.lettered) {
      this.sculptureState = "pending";
      return null;
    }
    try {
      tex = pass.tone(s, { time: p.time, open: p.open, light: 0.8, turn: 0, songProgress: p.songProgress, pulse: 0, zone: p.zone, aspect, fill: p.fill, strike: p.moves.pose.some((d) => d !== 0) ? p.moves.pose : null }, this.width, this.height, p.aside);
    } catch (e) {
      this.broken.add(s.parts);
      this.report("sculpture", `看板的主角無法繪製：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    this.lacking = pass.waiting || pass.from === "parts" ? s : null;
    this.sculptureState = tex ? "drawn" : pass.waiting ? "pending" : "failed";
    sheet.lettered = this.sculptureState === "pending" && p.alone && !!p.glyphImage;
    return tex;
  }

  /** 音樂祭看板: the sheet under the words. A program still compiling shows the flat ground; one that cannot be compiled, the plan's flat drawing. */
  private drawPoster(p: NonNullable<ProgramDraw["poster"]>, target: Target | null): boolean {
    const gl = this.gl;
    const entry = this.posterProgram(p.style);
    if (!entry?.program) {
      const failed = this.posterState(p.style) === "failed";
      if (p.subject) this.sculptureState = failed ? "failed" : "pending";
      if (failed) return false;
      gl.clearColor(p.ground[0], p.ground[1], p.ground[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }
    const photo = p.pictured ? this.photoTexture(p.time) : null;
    const pic = photo ? null : this.posterPicture(p);
    // (a street sign has room for both: the picture on one board, the character on another)
    const glyph = (pic || photo) && p.style !== "showtime" ? null : this.glyphTexture(p.glyphImage);
    const none = this.emptyTexture();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(entry.program);
    const L = entry.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const f3 = (n: string, v: RGB) => {
      const l = L.get(n);
      if (l) gl.uniform3f(l, v[0], v[1], v[2]);
    };
    const res = L.get("uRes");
    if (res) gl.uniform2f(res, this.width, this.height);
    f1("uT", p.time);
    f1("uBeat", p.beat);
    f1("uBeatN", ((p.beatIndex % 4096) + 4096) % 4096);
    f3("uGround", p.ground);
    f3("uFrom", p.from);
    f1("uWipe", p.wipe);
    f3("uInk", p.ink);
    f3("uLight", p.light);
    f3("uDark", p.dark);
    f3("uAcc", p.accent);
    f3("uShapeC", p.shape);
    // (a picture still on its way: the song's character has the sheet meanwhile, once, and on the one flat ground it can be read on)
    const late = !!p.subject && !pic && !photo;
    f1("uShape", late && glyph ? 0 : p.shapeKind);
    const lean = L.get("uLean");
    if (lean) gl.uniform2f(lean, p.lean[0], p.lean[1]);
    f3("uField", p.field ?? p.ground);
    f1("uFieldOn", p.field ? 1 : 0);
    f1("uRim", p.rim);
    f1("uSide", p.side);
    f1("uSplit", p.side === 0 ? 0.5 : p.split[this.width < this.height * 0.8 ? 1 : 0]);
    f1("uWords", p.words ? 1 : 0);
    f1("uAlone", p.alone ? 1 : 0);
    // (a photograph is one picture, whatever the song's model is like, and takes the wide board of the street signs)
    const boards = p.style === "showtime" && p.alone && this.width >= this.height * 0.8;
    const sign = photo ? SIGN_SPLIT.wide : p.sign;
    // (the thin line between two prints is the paper they lie on: a street sign's own, not the wall behind it)
    f3("uPart", boards ? p.shape : p.ground);
    f1("uCopies", photo || late ? 1 : p.copies);
    f1("uSign", sign);
    f1("uFlip", p.flip ? 1 : 0);
    const v = L.get("uVary");
    if (v) gl.uniform4f(v, p.vary[0], p.vary[1], p.vary[2], p.vary[3]);
    f1("uPitch", Math.max(2.5, p.pitch * this.height));
    // the lamps are counted on the output's canvas, so a small preview shows the same board as its words
    f1("uBoard", p.lamp * this.height);
    // 律動: the picture comes nearer from the middle of its own part of the wall; a character, from the wall's
    const m = p.moves;
    const part = boards ? (p.flip ? [1 - sign, 0, 1, 1] : [0, 0, sign, 1]) : posterRoom(p.side, this.width / Math.max(1, this.height), p.split).free;
    f3("uZoom", [m.zoom, (part[0] + part[2]) / 2, (part[1] + part[3]) / 2]);
    f3("uCrop", p.crop.map((v) => v * m.zoom) as unknown as RGB);
    const f2 = (n: string, x: number, y: number) => {
      const l = L.get(n);
      if (l) gl.uniform2f(l, x, y);
    };
    const f4 = (n: string, v: readonly number[]) => {
      const l = L.get(n);
      if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]);
    };
    f2("uSlip", m.slip[0] * this.height, m.slip[1] * this.height);
    f2("uTrail", m.trail[0] * this.height, m.trail[1] * this.height);
    f1("uThrown", m.out);
    f3("uTrailC", p.trail);
    // (a picture with its own outline is not cut anew: it only comes a little nearer)
    f3("uCut", photo && (this.posterPhoto?.logo || this.posterPhoto?.contain) ? [1 + 0.3 * (m.cut[0] - 1), 0, 0] : m.cut);
    f2("uHop", m.hop[0], m.hop[1]);
    f1("uDisc", m.disc);
    f1("uDots", m.dots);
    f1("uTilt", (m.tilt * Math.PI) / 180);
    f1("uPrint", m.print % 97);
    f1("uDrive", m.drive - Math.floor(m.drive));
    f1("uSwell", m.swell);
    f1("uBroad", m.broad);
    // (street signs beside a picture: their lines run, and the chevrons on the empty one)
    const run = runOf(this.width / Math.max(1, this.height));
    f4("uMarch", m.march == null ? [run.thick, 0, 1, 0] : [run.thick, run.period, RIM.dash, m.march]);
    f4("uBeats", m.beats);
    // …and under its words
    const bars = p.words ? this.bars : null;
    const n = Math.min(MOST_STRIPS, bars?.strips.length ?? 0);
    f1("uBarN", n);
    if (bars && n) {
      bars.strips.slice(0, n).forEach((b, i) => {
        this.barAt.set([b.x, b.y, b.w, b.h], i * 4);
        this.barTurn.set([Math.cos(b.turn), Math.sin(b.turn), b.top, b.bottom], i * 4);
      });
      const at = L.get("uBar[0]");
      if (at) gl.uniform4fv(at, this.barAt);
      const turn = L.get("uBarT[0]");
      if (turn) gl.uniform4fv(turn, this.barTurn);
      f3("uBarC", bars.color);
      f3("uBarW", bars.wave);
      f2("uBarX", bars.box[0], bars.box[1]);
    }
    f1("uMaster", p.master);
    f1("uPicOn", pic || photo ? 1 : 0);
    f1("uPhotoOn", !photo ? 0 : this.posterPhoto?.logo ? 2 : 1);
    f3("uMark", p.mark);
    if (photo && this.posterPhoto) {
      // the wall, or the half the words leave free (torn paper takes a little more of it: its edge is not straight)
      const box = part;
      const more = p.style === "collage" && !this.posterPhoto.logo ? 0.07 : 0;
      const [x0, y0, x1, y1] = [Math.max(0, box[0] - more), Math.max(0, box[1] - more), Math.min(1, box[2] + more), Math.min(1, box[3] + more)];
      const room = ((x1 - x0) * this.width) / Math.max(1, (y1 - y0) * this.height);
      const own = this.posterPhoto.width / Math.max(1, this.posterPhoto.height);
      const fit = L.get("uPhotoFit");
      if (fit) gl.uniform2f(fit, ...photoFit(room, own, this.posterPhoto.logo ? (p.alone && !boards ? 0.62 : 0.8) : this.posterPhoto.contain ? 1 : 0));
      const ub = L.get("uPhotoBox");
      if (ub) gl.uniform4f(ub, x0, y0, x1, y1);
    }
    f1("uGlyphOn", glyph ? 1 : 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pic ?? none);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, glyph ?? none);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, photo ? photo.tex : none);
    const uph = L.get("uPhoto");
    if (uph) gl.uniform1i(uph, 3);
    const up = L.get("uPic");
    if (up) gl.uniform1i(up, 1);
    const ug = L.get("uGlyph");
    if (ug) gl.uniform1i(ug, 2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (const unit of [gl.TEXTURE3, gl.TEXTURE2, gl.TEXTURE1]) {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);
    return true;
  }

  private drawPicture(draw: SceneDraw, target: Target | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    if (draw.program?.poster && draw.scene !== "blackout" && this.drawPoster(draw.program.poster, target)) return;
    if (draw.program?.monument && this.drawMonument(draw, target)) return;
    if (draw.program && draw.scene !== "blackout" && this.drawProgram(draw, draw.program)) return;
    if (draw.scene === "blackout") {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    const entry = this.sceneProgram(draw.scene) ?? (this.sceneState(draw.scene) === "failed" ? this.sceneProgram("gradient") : null);
    if (!entry || !entry.program) {
      // still compiling (parallel) or failed: plain background tone
      const [r, g, b] = draw.uniforms.bg;
      gl.clearColor(r, g, b, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    gl.useProgram(entry.program);
    this.setSceneUniforms(entry, draw.uniforms);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.motifTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Draw one frame. Returns false when nothing could be drawn (context lost). */
  render(req: RenderRequest): boolean {
    if (this.lost || this.disposed || this.gl.isContextLost()) return false;
    const gl = this.gl;
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      this.serial++;
      this.sculptureState = "none";
      this.monumentState = "none";
      this.pendingCompose = null;
      const safety = req.safety ?? null;
      // LED 安全模式: everything renders into S first; until the safety passes are compiled the
      // frame is black rather than unsafe
      let dest: Target | null = null;
      if (safety) {
        const state = this.safetyState();
        if (state === "pending") {
          for (const key of SAFETY_PROGRAMS) this.safetyProgram(key);
        }
        if (this.safetyState() !== "ready") {
          if (this.safetyState() === "failed") return this.renderLayers(req, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, this.width, this.height);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          return true;
        }
        dest = this.target(3);
        if (!dest) return this.renderLayers(req, null);
      }
      this.renderLayers(req, dest);
      if (safety && dest) {
        if (safety.measure) this.measureGrid(dest, safety.soften, safety.measure.cols, safety.measure.rows, safety.measure.sync);
        const chain = safety.chain === 1 ? 1 : 0;
        if (safety.alpha == null) this.pendingCompose = { soften: safety.soften, gain: safety.gain, chain };
        else this.compose(dest, safety.alpha, safety.soften, safety.gain, chain);
      }
      return true;
    } catch (e) {
      this.report("render", `繪製失敗：${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /** 律動: what the music does to a finished picture in this frame (camera.ts), or null; and the bands under a poster's words */
  private music: CameraDraw | null = null;
  /** …how many times as large the camera will show it (1 = as it is drawn) */
  private zoom = 1;
  private bars: StripsDraw | null = null;
  private barAt = new Float32Array(4 * MOST_STRIPS);
  private barTurn = new Float32Array(4 * MOST_STRIPS);

  /** What this request's picture is to the camera and the finish. */
  private pictureKind(draw: SceneDraw): Picture {
    return draw.program?.poster ? "sheet" : draw.scene === "blackout" ? "black" : this.monumentReady(draw) ? "piece" : "scene";
  }

  /** Scene (+ transition), media and the type layer into `dest` (null = the screen). */
  private renderLayers(req: RenderRequest, dest: Target | null): boolean {
    const poster = req.current.program?.poster ?? null;
    const leaves = req.transition && req.previous ? req.previous : null;
    const on = sharesOf(this.pictureKind(req.current), leaves && this.pictureKind(leaves), req.transition?.progress);
    const given = (req.media?.layers ?? []).filter((l) => l.weight > 0.001 && l.source).slice(0, 2);
    // 音樂祭看板: a photograph is printed in the sheet's inks by the poster itself, never laid over it (and a sheet that
    // leaves keeps the one that was on it)
    if (poster) this.posterPhoto = given[0] ?? (poster.still && dest && req.safety?.measure && req.background?.source && req.background.amount >= 0.01 ? req.background : null);
    else if (!leaves?.program?.poster) this.posterPhoto = null;
    const layers = on.laid < 1 ? given.map((l) => ({ ...l, weight: l.weight * on.laid })).filter((l) => l.weight > 0.001) : given;
    // The image can only reach the safety input framebuffer with an active flash detector.
    // 雕塑畫面 is the whole picture, lit and finished by its own pass: no still behind it, no second glow
    // …and a 看板's inks stay as they are mixed: no still behind them, no light spread over them
    const still = dest && req.safety?.measure && req.background?.source ? { ...req.background, amount: req.background.amount * on.scene } : null;
    const background = still && still.amount >= 0.01 ? still : null;
    const bgTex = background ? this.mediaTexture(background, 7) : null;
    const mediaProg = layers.length || bgTex ? this.mediaProgram() : null;
    const type = req.type && req.type.alpha > 0.001 ? req.type : null;
    const typeProg = type ? this.typeProgram() : null;
    const under = typeProg?.program ? this.target(6) : null;
    const shown = under ?? dest;
    // 律動: the finished picture goes into its own target first, and the camera lays it into `shown`. A poster has the
    // music in its own drawing; the lit piece is never enlarged (its slow gesture is the movement), it takes the light.
    const lent = on.film > 0 ? req.camera : null;
    const camera: CameraDraw | null = lent ? { ...lent, zoom: 1 + on.scene * (lent.zoom - 1), beam: on.scene * lent.beam, light: on.film * lent.light, hush: on.film * lent.hush } : null;
    this.music = camera;
    this.bars = poster ? (type ? type.poster?.bars : req.bars) ?? null : null;
    const lens = camera && (camera.zoom > 1.0005 || camera.light > 0.003 || camera.beam > 0.003 || camera.hush > 0.003) ? this.cameraProgram() : null;
    const seen = lens?.program ? this.target(11) : null;
    const out = seen ?? shown;
    this.zoom = seen && camera ? Math.min(1.12, Math.max(1, camera.zoom)) : 1;
    // a scene program reads the lyric's type mask: upload this frame's plates before the scene
    this.typeReady = false;
    if (req.type && (req.current.program || req.previous?.program)) this.typeReady = this.typeTexture(req.type);
    const sceneTarget = mediaProg?.program ? this.target(2) : null;
    // 後製: the picture goes into its own target first, and the finish lays it into `out`. Until the
    // three passes are compiled (or when a target cannot be made) the frame goes out unfinished.
    const full = req.finish;
    const part: FinishDraw | null = full ? { ...full, glow: on.scene * full.glow, mist: on.scene * full.mist, shaft: on.scene * full.shaft, grade: on.scene * full.grade } : null;
    const finish = part && (part.glow > 0.001 || part.mist > 0.001 || part.grade > 0.001) ? part : null;
    const finishReady = finish ? this.finishPasses() : null;
    const picture = finishReady ? this.target(10) : null;
    const pre = picture ?? out;
    // without the media pass (no layers, still compiling, no FBO) the scene goes straight on
    if (sceneTarget && mediaProg?.program) {
      // an AI 背景圖 lies behind the model: the model is laid after it (with band media over the scene
      // the model belongs to the scene and goes under it)
      const later = this.drawSceneLayer(req, sceneTarget, !!bgTex && !layers.length);
      this.drawMedia(mediaProg, sceneTarget, layers, req.media, background, bgTex, pre);
      if (later) this.drawSculpture(later, pre);
    } else this.drawSceneLayer(req, pre);
    if (picture && finishReady && finish) this.drawFinish(finishReady, picture, finish, out, on.scene);
    if (seen && lens && camera) this.drawCamera(lens, seen, camera, req.current.uniforms.primary, shown);
    // the legibility guarantee aims at the contrast after the safety pass (its soften and cap)
    if (under && typeProg && type) this.drawType(typeProg, under, type, dest, false, req.safety?.soften ?? 0, req.safety?.gain ?? 1);
    return true;
  }

  /** 律動: `picture` as the camera sees it, with the light the last hit has opened, into `dest` (null = the screen). See src/lib/stage/scenes/camera.ts. */
  private drawCamera(p: ProgramEntry, picture: Target, c: CameraDraw, colour: RGB, dest: Target | null) {
    const gl = this.gl;
    const L = p.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(p.program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, picture.tex);
    const us = L.get("uSrc");
    if (us) gl.uniform1i(us, 1);
    const ur = L.get("uRes");
    if (ur) gl.uniform2f(ur, this.width, this.height);
    f1("uZoom", this.zoom);
    f1("uLight", Math.min(1, Math.max(0, c.light)));
    f1("uSide", c.side);
    const ub = L.get("uBox");
    if (ub) gl.uniform4f(ub, c.box[0], c.box[1], c.box[2], c.box[3]);
    f1("uBoxAmt", c.boxAmount);
    this.handOver(L, "uWas", "uMove", c.over);
    f1("uBeam", Math.min(1, Math.max(0, c.beam)));
    f1("uFan", Math.min(1, Math.max(0, c.fan)));
    f1("uHush", Math.min(1, Math.max(0, c.hush)));
    const ut = L.get("uTint");
    const tint = lampColour(colour);
    if (ut) gl.uniform3f(ut, tint[0], tint[1], tint[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** 後製: the passes and the small targets, or null while any of them is missing. */
  private finishPasses(): { down: ProgramEntry; blur: ProgramEntry; center: ProgramEntry; shaft: ProgramEntry; compose: ProgramEntry; small: [Target, Target, Target, Target, Target, Target] } | null {
    const down = this.finishProgram("finish-down");
    const blur = this.finishProgram("finish-blur");
    const compose = this.finishProgram("finish-compose");
    const center = this.finishProgram("finish-center");
    const shaft = this.finishProgram("finish-shaft");
    if (!down?.program || !blur?.program || !compose?.program || !center?.program || !shaft?.program) return null;
    const a = this.finishTarget(0);
    const b = this.finishTarget(1);
    const c = this.finishTarget(2);
    const d = this.finishTarget(3);
    const e = this.finishTarget(4);
    const m = this.finishTarget(5);
    return a && b && c && d && e && m ? { down, blur, center, shaft, compose, small: [a, b, c, d, e, m] } : null;
  }

  /** 後製: `picture` + its spread light, graded, into `dest` (null = the screen). See src/lib/stage/scenes/finish.ts. */
  private drawFinish(p: NonNullable<ReturnType<StageRenderer["finishPasses"]>>, picture: Target, f: FinishDraw, dest: Target | null, share = 1) {
    const gl = this.gl;
    const [qa, qb, sa, sb, qs, mid] = p.small;
    gl.activeTexture(gl.TEXTURE1);
    const pass = (entry: ProgramEntry, src: Target, dst: Target, set: (L: Map<string, WebGLUniformLocation | null>) => void) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
      gl.useProgram(entry.program);
      const L = entry.locations;
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      const us = L.get("uSrc");
      if (us) gl.uniform1i(us, 1);
      const ud = L.get("uDst");
      if (ud) gl.uniform2f(ud, dst.w, dst.h);
      set(L);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const down = (src: Target, dst: Target, bright: number) =>
      pass(p.down, src, dst, (L) => {
        const ut = L.get("uTexel");
        if (ut) gl.uniform2f(ut, 1 / src.w, 1 / src.h);
        const ub = L.get("uBright");
        if (ub) gl.uniform1f(ub, bright);
      });
    const blur = (src: Target, dst: Target, dx: number, dy: number) =>
      pass(p.blur, src, dst, (L) => {
        const u = L.get("uDir");
        if (u) gl.uniform2f(u, dx, dy);
      });
    // The taps stay one texel apart (a stretched kernel shows a thin bright line as separate
    // ghosts); the width comes from running the blur twice.
    const soften = (a: Target, b: Target) => {
      for (let i = 0; i < 2; i++) {
        blur(a, b, 1 / a.w, 0);
        blur(b, a, 0, 1 / a.h);
      }
    };
    // the light at a quarter of the frame, kept sharp for the shafts (qs)
    down(picture, qs, 1);
    // the glow: that light, blurred
    blur(qs, qb, 1 / qs.w, 0);
    blur(qb, qa, 0, 1 / qs.h);
    blur(qa, qb, 1 / qa.w, 0);
    blur(qb, qa, 0, 1 / qa.h);
    // the mist: that glow again at a sixteenth
    down(qa, sa, 0);
    soften(sa, sb);
    // the shafts (round 40): where the light gathers, then the walk toward it, then the grain taken out
    pass(p.center, sa, mid, (L) => {
      const ud = L.get("uDst");
      if (ud) gl.uniform2f(ud, this.width / Math.max(1, this.height), 1);
    });
    pass(p.shaft, qs, qb, (L) => {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, mid.tex);
      const uc = L.get("uCenterTex");
      if (uc) gl.uniform1i(uc, 2);
      gl.activeTexture(gl.TEXTURE1);
    });
    blur(qb, qs, 1 / qb.w, 0);
    blur(qs, qb, 0, 1 / qb.h);
    // compose
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(p.compose.program);
    const L = p.compose.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const ur = L.get("uRes");
    if (ur) gl.uniform2f(ur, this.width, this.height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, picture.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, qa.tex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, sa.tex);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, qb.tex);
    for (const [name, unit] of [["uSrc", 1], ["uGlowTex", 2], ["uMistTex", 3], ["uShaftTex", 4]] as const) {
      const l = L.get(name);
      if (l) gl.uniform1i(l, unit);
    }
    const lit = litBy(f, this.music);
    f1("uGlow", lit.glow);
    f1("uMist", lit.mist);
    f1("uShaft", lit.shaft);
    const um = L.get("uMore");
    if (um) gl.uniform3f(um, lit.more[0], lit.more[1], lit.more[2]);
    f1("uHit", share * lit.hit);
    f1("uGrade", f.grade);
    const ut = L.get("uTint");
    if (ut) gl.uniform3f(ut, f.tint[0], f.tint[1], f.tint[2]);
    const ush = L.get("uShadow");
    if (ush) gl.uniform3f(ush, f.shadow[0], f.shadow[1], f.shadow[2]);
    const ub = L.get("uBox");
    if (ub) gl.uniform4f(ub, ...underLens(f.lyricBox, this.zoom));
    f1("uBoxAmt", f.lyricAmount);
    this.handOver(L, "uWas", "uMove", f.lyricOver, this.zoom);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (const unit of [gl.TEXTURE4, gl.TEXTURE3, gl.TEXTURE2, gl.TEXTURE1]) {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Upload (or refresh) the type texture on unit 6. */
  private typeTexture(t: TypeDraw): boolean {
    const gl = this.gl;
    if (!this.typeTex) this.typeTex = gl.createTexture();
    if (!this.typeTex) return false;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.typeTex);
    const st = this.typeTexState;
    if (st.source === t.source && st.version === t.version && st.w === t.width && st.h === t.height) return true;
    try {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      // the painter's plates are coverage values: take the canvas' premultiplied bytes as they are
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (st.w === t.width && st.h === t.height && st.source === t.source) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.source);
      else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, t.source);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
    } catch (e) {
      this.report("type-upload", `歌詞排版貼圖上傳失敗：${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    this.typeTexState = { source: t.source, version: t.version, w: t.width, h: t.height };
    return true;
  }

  /** The type pass: `scene` (+ media) and the type texture into `dest` (null = the screen). */
  private drawType(entry: ProgramEntry, scene: Target, t: TypeDraw, dest: Target | null, layer: boolean, soften = 0, gain = 1) {
    const gl = this.gl;
    if (!this.typeTexture(t)) {
      // no type texture: pass the scene through
      this.blitScene(scene, dest);
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    if (layer) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.useProgram(entry.program);
    const L = entry.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const f3 = (n: string, v: RGB) => {
      const l = L.get(n);
      if (l) gl.uniform3f(l, v[0], v[1], v[2]);
    };
    const res = L.get("uRes");
    if (res) gl.uniform2f(res, this.width, this.height);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    const us = L.get("uScene");
    if (us) gl.uniform1i(us, 3);
    // 字卡質感: the material on unit 7 (the still's unit; the media pass is done by now)
    const material = t.material?.source ? this.mediaTexture({ ...t.material, hold: t.material.hold ?? false }, 7) : null;
    if (!material) {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, this.emptyTexture());
    }
    const um = L.get("uMaterial");
    if (um) gl.uniform1i(um, 7);
    f1("uMaterialK", material ? 1 : 0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.typeTex);
    const ut = L.get("uType");
    if (ut) gl.uniform1i(ut, 6);
    f3("uInk", t.ink);
    f3("uAccent", t.accent);
    f3("uSpot", t.spot);
    f3("uFill", t.fill);
    f1("uAlpha", t.alpha);
    f1("uLayer", layer ? 1 : 0);
    f1("uTime", t.time);
    f1("uSeed", t.seed % 997);
    f1("uGlitch", t.glitch);
    f1("uBleed", t.bleed);
    f1("uAhead", t.ahead ?? 1);
    f1("uDry", t.dry);
    f1("uWobble", t.wobble);
    f1("uRgb", t.rgb);
    f1("uGrain", t.grain);
    f1("uEat", t.eat);
    f1("uWindow", t.windowFill);
    f1("uGlow", t.glow);
    f1("uSeal", t.seal);
    f1("uOverprint", t.overprint);
    f1("uVertical", t.vertical);
    f1("uHalo", t.halo);
    f1("uPx", t.px);
    f1("uSoften", soften);
    f1("uGain", gain);
    f1("uRelation", t.relation ?? 0);
    const ua = L.get("uTypeArea");
    const area = t.area ?? [0, 0, 1, 1];
    if (ua) gl.uniform4f(ua, area[0], area[1], area[2], area[3]);
    f1("uTransition", t.transition ? t.transition.kind : 0);
    f1("uTransitionP", t.transition ? t.transition.progress : 1);
    const ud = L.get("uDisplayBox");
    const disp = t.display ?? [0, 0, 0, 0];
    if (ud) gl.uniform4f(ud, disp[0], disp[1], disp[2], disp[3]);
    const poster = t.poster ?? null;
    f1("uFlat", poster ? 1 : 0);
    f1("uDots", poster?.dots ?? 0);
    const small = poster?.print ?? [2, 2, 2, 2];
    const upb = L.get("uPrintBox");
    if (upb) gl.uniform4f(upb, small[0], small[1], small[2], small[3]);
    const warp = poster?.warp ?? null;
    f1("uWarpN", warp ? Math.min(5, warp.base.length - 1) : 0);
    if (warp) {
      const six = (v: number[]) => new Float32Array([0, 1, 2, 3, 4, 5].map((i) => v[Math.min(i, v.length - 1)] ?? 0));
      const wb = L.get("uWarpBase[0]");
      if (wb) gl.uniform1fv(wb, six(warp.base));
      const ws = L.get("uWarpShown[0]");
      if (ws) gl.uniform1fv(ws, six(warp.shown));
      const wo = L.get("uWarpOpen[0]");
      if (wo) gl.uniform1fv(wo, six([2, ...warp.open]));
      const wx = L.get("uWarpBox");
      if (wx) gl.uniform2f(wx, warp.box[0], warp.box[1]);
      const ww = L.get("uWarpWave");
      if (ww) gl.uniform3f(ww, warp.wave[0], warp.wave[1], warp.wave[2]);
    }
    const signs = poster?.signs ?? null;
    f1("uSignN", signs ? Math.min(MOST_BOARDS, signs.boards.length) : 0);
    f3("uChevN", signs?.row ? [signs.row.n, signs.row.way, signs.row.cut ? 1 : 0] : [0, 1, 0]);
    if (signs) {
      const at = new Float32Array(MOST_BOARDS * 4);
      const paper = new Float32Array(MOST_BOARDS);
      signs.boards.slice(0, MOST_BOARDS).forEach((b, i) => {
        at.set(b.at, i * 4);
        paper[i] = b.paper;
      });
      const sa = L.get("uSign[0]");
      if (sa) gl.uniform4fv(sa, at);
      const sp = L.get("uSignP[0]");
      if (sp) gl.uniform1fv(sp, paper);
      const f4 = (n: string, v: readonly number[]) => {
        const l = L.get(n);
        if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]);
      };
      f4("uMarch", signs.march);
      if (signs.row) {
        f4("uChevAt", signs.row.at);
        f4("uChevB", signs.row.broad);
      }
    }
    const post = { soften, gain };
    f1("uTarget", poster?.under ? Math.min(TYPE_TARGETS.readable, 0.97 * contrastRatio(afterSafety(t.ink, post), afterSafety(poster.under, post))) : TYPE_TARGETS.readable);
    f1("uDisplayTarget", TYPE_TARGETS.display);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (const unit of [3, 6, 7]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Copy a target to `dest` (the type texture failed: the frame goes out without type). */
  private blitScene(src: Target, dest: Target | null) {
    const gl = this.gl;
    if (this.gl2) {
      const gl2 = gl as WebGL2RenderingContext;
      gl2.bindFramebuffer(gl2.READ_FRAMEBUFFER, src.fbo);
      gl2.bindFramebuffer(gl2.DRAW_FRAMEBUFFER, dest ? dest.fbo : null);
      gl2.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl2.COLOR_BUFFER_BIT, gl2.NEAREST);
      gl2.bindFramebuffer(gl2.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return;
    }
    const present = this.safetyProgram("safety-present");
    if (!present?.program) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(present.program);
    const P = present.locations;
    const pr = P.get("uRes");
    if (pr) gl.uniform2f(pr, this.width, this.height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    const ut = P.get("uTex");
    if (ut) gl.uniform1i(ut, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * The export's lyric layer: the type alone over transparent (premultiplied RGBA, bottom row
   * first), with the safety soften and cap applied to its colours. Null when the pass is not ready.
   */
  renderTypeLayer(t: TypeDraw, soften: number, gain: number): Uint8Array | null {
    const out = this.drawTypeLayer(t, soften, gain);
    return out ? this.readTypeLayer(out) : null;
  }

  /** renderTypeLayer, waiting for the GPU off the main thread before the read (round 20, the preview). */
  async renderTypeLayerAsync(t: TypeDraw, soften: number, gain: number, signal?: AbortSignal): Promise<Uint8Array | null> {
    const out = this.drawTypeLayer(t, soften, gain);
    if (!out) return null;
    await this.settle(signal);
    return this.lost || this.disposed ? null : this.readTypeLayer(out);
  }

  private drawTypeLayer(t: TypeDraw, soften: number, gain: number): Target | null {
    if (this.lost || this.disposed) return null;
    const entry = this.typeProgram();
    if (!entry?.program) return null;
    const gl = this.gl;
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      const out = this.target(7);
      const scene = this.target(6);
      if (!out || !scene) return null;
      this.drawType(entry, scene, t, out, true, soften, gain);
      return out;
    } catch (e) {
      this.report("type-layer", `歌詞層算圖失敗：${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  private readTypeLayer(out: Target): Uint8Array | null {
    const gl = this.gl;
    try {
      const data = new Uint8Array(this.width * this.height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
      gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return data;
    } catch (e) {
      this.report("type-layer", `歌詞層算圖失敗：${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }


  /**
   * Finish a frame rendered with `safety.alpha = null` (the offline export: α is decided after the
   * synchronous grid readback of the same frame).
   */
  composeSafety(alpha: number): boolean {
    const p = this.pendingCompose;
    const src = this.targets[3];
    this.pendingCompose = null;
    if (!p || !src || this.lost) return false;
    try {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quad);
      this.compose(src, alpha, p.soften, p.gain, p.chain);
      return true;
    } catch (e) {
      this.report("render", `繪製失敗：${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /** Low-pass S into the feedback target, then present it to the screen with the brightness cap. */
  private compose(src: Target, alpha: number, soften: number, gain: number, chain: 0 | 1 = 0) {
    const gl = this.gl;
    const lowpass = this.safetyProgram("safety-lowpass");
    const present = this.safetyProgram("safety-present");
    if (!lowpass?.program || !present?.program) return;
    const prevIndex = this.feedbackIndex[chain];
    const nextIndex = (chain === 0 ? (prevIndex === 4 ? 5 : 4) : prevIndex === 8 ? 9 : 8) as 4 | 5 | 8 | 9;
    const prev = this.target(prevIndex);
    const next = this.target(nextIndex);
    if (!prev || !next) return;
    const first = !this.feedbackValid[chain];

    gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(lowpass.program);
    const L = lowpass.locations;
    const set1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, v);
    };
    const res = L.get("uRes");
    if (res) gl.uniform2f(res, this.width, this.height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, prev.tex);
    const us = L.get("uSrc");
    if (us) gl.uniform1i(us, 1);
    const up = L.get("uPrev");
    if (up) gl.uniform1i(up, 2);
    set1("uAlpha", Number.isFinite(alpha) ? alpha : 1);
    set1("uSoften", soften);
    set1("uFirst", first ? 1 : 0);
    set1("uGain", Number.isFinite(gain) ? gain : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (this.gl2) {
      // WebGL2: a straight copy to the screen
      const gl2 = gl as WebGL2RenderingContext;
      gl2.bindFramebuffer(gl2.READ_FRAMEBUFFER, next.fbo);
      gl2.bindFramebuffer(gl2.DRAW_FRAMEBUFFER, null);
      gl2.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl2.COLOR_BUFFER_BIT, gl2.NEAREST);
      gl2.bindFramebuffer(gl2.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(present.program);
      const P = present.locations;
      const pr = P.get("uRes");
      if (pr) gl.uniform2f(pr, this.width, this.height);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, next.tex);
      const ut = P.get("uTex");
      if (ut) gl.uniform1i(ut, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    if (chain === 0) this.feedbackIndex[0] = nextIndex as 4 | 5;
    else this.feedbackIndex[1] = nextIndex as 8 | 9;
    this.feedbackValid[chain] = true;
  }

  /** Downsample S to the luminance grid and read it back (sync, or through a PBO + fence). */
  private measureGrid(src: Target, soften: number, cols: number, rows: number, sync: boolean) {
    const gl = this.gl;
    const down1 = this.safetyProgram("safety-down1");
    const down2 = this.safetyProgram("safety-down2");
    if (!down1?.program || !down2?.program) return;
    const mw = cols * DOWNSAMPLE_FACTOR;
    const mh = rows * DOWNSAMPLE_FACTOR;
    const mid = this.gridTarget("mid", mw, mh);
    const grid = this.gridTarget("grid", cols, rows);
    if (!mid || !grid) return;

    gl.bindFramebuffer(gl.FRAMEBUFFER, mid.fbo);
    gl.viewport(0, 0, mw, mh);
    gl.useProgram(down1.program);
    let L = down1.locations;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    let l = L.get("uSrc");
    if (l) gl.uniform1i(l, 1);
    l = L.get("uSrcRes");
    if (l) gl.uniform2f(l, src.w, src.h);
    l = L.get("uDst");
    if (l) gl.uniform2f(l, mw, mh);
    l = L.get("uSoften");
    if (l) gl.uniform1f(l, soften);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, grid.fbo);
    gl.viewport(0, 0, cols, rows);
    gl.useProgram(down2.program);
    L = down2.locations;
    gl.bindTexture(gl.TEXTURE_2D, mid.tex);
    l = L.get("uSrc");
    if (l) gl.uniform1i(l, 1);
    l = L.get("uSrcRes");
    if (l) gl.uniform2f(l, mw, mh);
    l = L.get("uDst");
    if (l) gl.uniform2f(l, cols, rows);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);

    const bytes = cols * rows * 4;
    const gl2 = this.gl2 ? (gl as WebGL2RenderingContext) : null;
    if (sync || !gl2) {
      // WebGL1 / the offline export: a synchronous read of the tiny target (it waits for the GPU)
      const data = new Uint8Array(bytes);
      gl.readPixels(0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const g: GridReadback = { serial: this.serial, cols, rows, data };
      this.lastGrid = g;
      if (!sync) this.completed.push(g);
      return;
    }
    // WebGL2: into a pixel-pack buffer, fenced; collected a frame or two later (no GPU stall)
    let slot = this.reads.find((r) => !r.busy);
    if (!slot) {
      if (this.reads.length >= READ_RING) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return; // all in flight: skip this frame's measurement
      }
      const buf = gl2.createBuffer();
      if (!buf) return;
      slot = { buf, sync: null, serial: 0, cols, rows, bytes: 0, busy: false };
      this.reads.push(slot);
    }
    gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, slot.buf);
    if (slot.bytes !== bytes) {
      gl2.bufferData(gl2.PIXEL_PACK_BUFFER, bytes, gl2.STREAM_READ);
      slot.bytes = bytes;
    }
    gl2.readPixels(0, 0, cols, rows, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
    gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    slot.sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    slot.serial = this.serial;
    slot.cols = cols;
    slot.rows = rows;
    slot.busy = true;
  }

  private pollReads() {
    if (!this.gl2 || this.lost || !this.reads.length) return;
    const gl2 = this.gl as WebGL2RenderingContext;
    const busy = this.reads.filter((r) => r.busy).sort((a, b) => a.serial - b.serial);
    for (const r of busy) {
      if (!r.sync) {
        r.busy = false;
        continue;
      }
      const status = gl2.getSyncParameter(r.sync, gl2.SYNC_STATUS);
      if (status !== gl2.SIGNALED) break; // keep the order: later reads wait for this one
      const data = new Uint8Array(r.cols * r.rows * 4);
      gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, r.buf);
      gl2.getBufferSubData(gl2.PIXEL_PACK_BUFFER, 0, data);
      gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, null);
      gl2.deleteSync(r.sync);
      r.sync = null;
      r.busy = false;
      this.completed.push({ serial: r.serial, cols: r.cols, rows: r.rows, data });
    }
    if (this.completed.length > 2 * READ_RING) this.completed.splice(0, this.completed.length - 2 * READ_RING);
  }

  /** The scene (with its section transition) into `out` (null = the screen). */
  private drawSceneLayer(req: RenderRequest, out: Target | null, defer = false): SceneDraw | null {
    const gl = this.gl;
    const tr = req.transition;
    const prev = req.previous;
    // round 18: two states of one program are one render with its uniforms tweened (a cross-fade
    // of two renders showed the subject twice)
    const merged = !!tr && !!prev && sameProgram(prev, req.current) && !!this.programEntry(req.current.program!.key)?.program;
    const cut = tr?.arrives ? 0 : MODE_CUT[TRANSITION_CODE[tr?.kind ?? "fade"]];
    const cur: SceneDraw =
      merged && !cutsOver(prev.program!, req.current.program!, cut)
        ? {
            ...req.current,
            uniforms: blendSlotColors(prev.uniforms, req.current.uniforms, tr.progress),
            program: blendProgramDraw(prev.program!, req.current.program!, tr.progress, cut),
          }
        : req.current;
    // one thing in one room: a section change moves it, and (round 46) nothing sweeps over it. The band of light the
    // compositor used to draw there crossed the picture after the beat, and lit and left so much of it that the flash
    // limiter took hold in the first second of a chorus. (A designed flash, LED 安全模式 off, is still drawn over it.)
    if (merged && this.monumentReady(cur)) {
      this.drawScene(cur, out, true);
      return null;
    }
    const composite = tr && prev && !(merged && tr.kind !== "flash") ? this.compositeProgram() : null;
    const a = composite ? this.target(0) : null;
    const b = composite ? this.target(1) : null;
    if (!tr || !prev || !composite || !composite.program || !a || !b) {
      this.drawScene(cur, out, !defer);
      return defer ? cur : null;
    }
    const later = defer && merged;
    this.drawScene(cur, a, !later);
    const sameLook = merged || (prev.lookKey === req.current.lookKey && prev.scene === req.current.scene);
    if (!sameLook) this.drawScene(prev, b);

    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(composite.program);
    const L = composite.locations;
    const res = L.get("uRes");
    if (res) gl.uniform2f(res, this.width, this.height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sameLook ? a.tex : b.tex);
    const ua = L.get("uA");
    const ub = L.get("uB");
    if (ua) gl.uniform1i(ua, 1);
    if (ub) gl.uniform1i(ub, 2);
    const up = L.get("uP");
    if (up) gl.uniform1f(up, tr.progress);
    const uk = L.get("uKind");
    if (uk) gl.uniform1f(uk, TRANSITION_CODE[tr.kind]);
    const acc = L.get("uAcc");
    if (acc) gl.uniform3f(acc, req.current.uniforms.accent[0], req.current.uniforms.accent[1], req.current.uniforms.accent[2]);
    const uc = L.get("uClock");
    if (uc) gl.uniform1f(uc, req.clock);
    // round 22: the song's character (0 = the kind's legacy look). A `flash` only reaches the
    // compositor with LED 安全模式 off (safe mode turns it into a fade upstream): it is the designer's
    // explicit flash, kept as designed
    const look = tr.kind === "flash" ? null : (tr.look ?? null);
    const set1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    set1("uChar", look ? look.character : 0);
    set1("uAngle", look ? look.angle : 0);
    set1("uWidth", look ? look.width : 0.5);
    set1("uRise", look ? look.rise : 0);
    const ut = L.get("uTint");
    if (ut) gl.uniform3f(ut, look ? look.tint[0] : 1, look ? look.tint[1] : 1, look ? look.tint[2] : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // unbind so the next frame can render into these textures without a feedback loop
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    return later ? cur : null;
  }

  private drawMedia(
    entry: ProgramEntry, scene: Target, layers: MediaLayerDraw[], media: MediaDraw | null | undefined,
    background: BackgroundDraw | null, bgTex: MediaTexture | null, dest: Target | null,
  ) {
    const gl = this.gl;
    const texA = layers[0] ? this.mediaTexture(layers[0], 4) : null;
    const texB = layers[1] ? this.mediaTexture(layers[1], 5) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(entry.program);
    const L = entry.locations;
    const f1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1f(l, Number.isFinite(v) ? v : 0);
    };
    const f2 = (n: string, x: number, y: number) => {
      const l = L.get(n);
      if (l) gl.uniform2f(l, x, y);
    };
    const f3 = (n: string, v: RGB) => {
      const l = L.get(n);
      if (l) gl.uniform3f(l, v[0], v[1], v[2]);
    };
    const f4 = (n: string, a: number, b: number, c: number, d: number) => {
      const l = L.get(n);
      if (l) gl.uniform4f(l, a, b, c, d);
    };
    const i1 = (n: string, v: number) => {
      const l = L.get(n);
      if (l) gl.uniform1i(l, v);
    };
    f2("uRes", this.width, this.height);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    i1("uScene", 3);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, bgTex?.tex ?? scene.tex);
    i1("uBackground", 7);
    f1("uBackgroundOn", background && bgTex ? 1 : 0);
    if (background && bgTex) {
      f2("uBackgroundScale", background.uv.sx, background.uv.sy);
      f3("uBackgroundPrimary", background.primary);
      f3("uBackgroundAccent", background.accent);
      f4("uTypeBox", ...underLens(background.lyricBox, this.zoom));
      f1("uTypeAmt", background.lyricAmount);
      // (the still's clearance grows and shrinks by itself, background.ts)
      f4("uTypeWas", ...SETTLED.was);
      f2("uTypeMove", ...SETTLED.move);
      f1("uBackgroundAmt", Math.min(1, Math.max(0, background.amount)));
      f1("uBackgroundPlate", Math.min(1, Math.max(0, background.plate ?? 0)));
    }
    if (media) {
      f1("uTime", media.time);
      f4("uLyricBox", ...underLens(media.lyricBox, this.zoom));
      f1("uLyricAmt", media.lyricAmount);
      this.handOver(L, "uWas", "uMove", media.lyricOver, this.zoom);
    }
    const set = (suffix: "A" | "B", layer: MediaLayerDraw | undefined, tex: MediaTexture | null, unit: number) => {
      i1(`uTex${suffix}`, unit);
      if (!layer || !tex) {
        f1(`uW${suffix}`, 0);
        // a valid texture must still be bound to the sampler: reuse the scene
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, scene.tex);
        return;
      }
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex.tex);
      f1(`uW${suffix}`, layer.weight);
      f4(`uMode${suffix}`, layer.treatment, layer.blend, layer.contain ? 1 : 0, tex.mips ? 1 : 0);
      f4(`uUv${suffix}`, layer.uv.sx, layer.uv.sy, layer.uv.ox, layer.uv.oy);
      f2(`uSize${suffix}`, tex.w, tex.h);
      f3(`uC0${suffix}`, layer.colorway[0]);
      f3(`uC1${suffix}`, layer.colorway[1]);
      f3(`uC2${suffix}`, layer.colorway[2]);
      f1(`uPunch${suffix}`, layer.punch);
      f1(`uSeed${suffix}`, layer.seed);
    };
    set("A", layers[0], texA, 4);
    set("B", layers[1], texB, 5);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (const unit of [3, 4, 5, 7]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener("webglcontextlost", this.handleLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleRestored);
    const gl = this.gl;
    try {
      if (!gl.isContextLost()) {
        for (const e of this.programs.values()) {
          if (e.program) gl.deleteProgram(e.program);
          if (e.vs) gl.deleteShader(e.vs);
          if (e.fs) gl.deleteShader(e.fs);
        }
        this.freeTargets();
        for (const t of Object.values(this.gridTargets)) if (t) this.deleteTarget(t);
        this.sculptures?.dispose();
        this.sculptures = null;
        this.monuments?.dispose();
        this.monuments = null;
        for (const r of this.reads) {
          if (r.sync) (gl as WebGL2RenderingContext).deleteSync(r.sync);
          gl.deleteBuffer(r.buf);
        }
        this.reads = [];
        for (const t of this.mediaTex.values()) gl.deleteTexture(t.tex);
        if (this.typeTex) gl.deleteTexture(this.typeTex);
        if (this.quad) gl.deleteBuffer(this.quad);
        if (this.motifTex) gl.deleteTexture(this.motifTex);
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      /* already gone */
    }
    this.programs.clear();
    this.mediaTex.clear();
    this.motifSource = null;
  }
}
