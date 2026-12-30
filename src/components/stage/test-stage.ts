// Test helper: the whole live stage (StageEngine: director, renderer, type layer, groove) and the export stage, without
// a browser. The page is a stand-in, the canvas writes down every letter it is given, and the WebGL2 context draws
// nothing but writes down which pass was drawn with which numbers. What a unit test of one module cannot see (a value
// that is not handed on, two layers that disagree, a jump in one frame) shows here.
//
//   const s = await openStage(demoSong());
//   const shot = s.frame({ t: 24.5, ...placeAt(project, 24.5) });
//   shot.of("camera")?.uniforms.uZoom; shot.letters; s.errors
//   await s.close();

import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { vi } from "vitest";
import { normalizePoster } from "@/lib/poster/spec";
import { createDemoProject } from "@/lib/stage/demo";
import { composeMonumentProgram } from "@/lib/stage/monument/compose";
import * as monument from "@/lib/stage/monument/shader";
import { composeSceneProgram, type FormId } from "@/lib/stage/program/composer";
import { createStageStore, DEFAULT_OVERRIDES, initialStageState, type StageState } from "@/lib/stage/protocol";
import { CAMERA_FRAGMENT } from "@/lib/stage/scenes/camera";
import { COMPOSITE_FRAGMENT } from "@/lib/stage/scenes/composite";
import { FINISH_COMPOSE_FRAGMENT } from "@/lib/stage/scenes/finish";
import { MEDIA_FRAGMENT } from "@/lib/stage/scenes/media";
import { TYPE_FRAGMENT } from "@/lib/stage/scenes/type";
import { decodeBaked } from "@/lib/stage/sculpture/baked/file";
import { holdBaked } from "@/lib/stage/sculpture/baked/store";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import { libraryModel } from "@/lib/stage/sculpture/library";
import * as sculpture from "@/lib/stage/sculpture/shader";
import { lineIndexAt, sectionIndexAt } from "@/lib/timeline";
import { approxMeasure } from "@/lib/type/text";
import { normalizeTypeSystem } from "@/lib/type/normalize";
import type { Asset, DesignPlan, Project, SectionMedia } from "@/lib/types";

const noop = () => undefined;
/** an object that has `own`, takes whatever is set on it, and does nothing for every call it does not know */
const anything = (own: Record<string, unknown>) =>
  new Proxy(own, {
    get: (t, k) => (k in t ? t[k as string] : typeof k === "string" ? noop : undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  });

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** One letter on the type layer's canvas: its strength, and the plate (channel) it was drawn into. */
export interface Letter {
  ch: string;
  alpha: number;
  plate: string;
}

function context2d(canvas: FakeEl): unknown {
  const c: Record<string, unknown> = {
    canvas,
    globalAlpha: 1,
    fillStyle: "#000",
    measureText: (t: string) => {
      const width = t ? approxMeasure(t, /[　-鿿＀-￯]/.test(t) ? "cjk" : "latin", 700) * 100 : 0;
      return { width, emHeightAscent: 88, emHeightDescent: 12, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: 80, actualBoundingBoxDescent: 10, fontBoundingBoxAscent: 88, fontBoundingBoxDescent: 12 };
    },
    clearRect: () => void (canvas.letters = []),
    fillText: (t: string) => {
      canvas.text = t;
      canvas.colour = c.fillStyle as string;
    },
    drawImage: (src: FakeEl) => void canvas.letters.push({ ch: src.text ?? "", alpha: c.globalAlpha as number, plate: src.colour ?? "" }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  return anything(c);
}

let glNow: (() => unknown) | null = null;

class FakeEl {
  style = anything({ getPropertyValue: () => "" }) as Record<string, string>;
  dataset: Record<string, string> = {};
  className = "";
  textContent = "";
  parentNode: FakeEl | null = null;
  children: FakeEl[] = [];
  classList = { contains: () => false, toggle: noop, add: noop, remove: noop };
  offsetWidth = 800;
  offsetHeight = 200;
  width = 0;
  height = 0;
  letters: Letter[] = [];
  text = "";
  colour = "";
  private flat: unknown = null;
  append(...children: FakeEl[]) {
    for (const child of children)
      if (child && typeof child === "object") {
        child.parentNode = this;
        this.children.push(child);
      }
  }
  appendChild(child: FakeEl) {
    this.append(child);
    return child;
  }
  insertBefore(child: FakeEl) {
    this.append(child);
    return child;
  }
  replaceChildren() {
    this.children = [];
  }
  remove() {}
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  querySelectorAll() {
    return [];
  }
  querySelector() {
    return null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080, x: 0, y: 0 };
  }
  getContext(kind: string) {
    return kind === "2d" ? (this.flat ??= context2d(this)) : (glNow?.() ?? null);
  }
  /** (its picture is of no interest: an address that says so) */
  toBlob(give: (file: Blob | null) => void) {
    queueMicrotask(() => give(null));
  }
  toDataURL() {
    return "data:,";
  }
  play() {
    return Promise.resolve();
  }
  pause() {}
  load() {}
}

/** A picture whose file is there when it is one of the song's 素材 (and nothing else is). */
class FakeImage {
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;
  decoding = "";
  naturalWidth = 1600;
  naturalHeight = 900;
  width = 1600;
  height = 900;
  private url = "";
  get src() {
    return this.url;
  }
  set src(url: string) {
    this.url = url;
    queueMicrotask(() => (url.includes("/assets/") ? this.onload?.() : this.onerror?.()));
  }
  decode() {
    return this.url.includes("/assets/") ? Promise.resolve() : Promise.reject(new Error("no picture"));
  }
}

function standInPage(): void {
  vi.stubGlobal("document", {
    createElement: () => new FakeEl(),
    createTextNode: () => new FakeEl(),
    fonts: { addEventListener: noop, removeEventListener: noop, ready: Promise.resolve(), load: () => Promise.resolve([]), check: () => true },
    body: new FakeEl(),
    addEventListener: noop,
    removeEventListener: noop,
  });
  vi.stubGlobal("getComputedStyle", (e: FakeEl) => ({ fontFamily: e.style?.fontFamily || "sans-serif" }));
  vi.stubGlobal("window", { devicePixelRatio: 1, setTimeout, clearTimeout, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) });
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("ResizeObserver", undefined);
}

// ---------------------------------------------------------------------------
// WebGL2
// ---------------------------------------------------------------------------

export interface Draw {
  /** which pass: see PASSES ("model", "floor", "program", "poster" and "other" are told by their uniforms) */
  program: string;
  uniforms: Record<string, number | number[]>;
}

const PASSES: readonly (readonly [string, string])[] = [
  ["camera", CAMERA_FRAGMENT],
  ["finish", FINISH_COMPOSE_FRAGMENT],
  ["type", TYPE_FRAGMENT],
  ["media", MEDIA_FRAGMENT],
  ["composite", COMPOSITE_FRAGMENT],
  ["monument", monument.FINISH_FRAGMENT],
  ["lay", sculpture.LAY_FRAGMENT],
];
const passOf = (fragment: string): string =>
  PASSES.find(([, source]) => fragment.includes(source.trim().slice(-160)))?.[0] ??
  // (a model drawn from its parts, or as Blender made it)
  (/uStruck|uSkins/.test(fragment) ? (/uFloor/.test(fragment) ? "floor" : "model") : /uSectionKind/.test(fragment) ? "program" : /uGround/.test(fragment) ? "poster" : "other");

class FakeGl {}
class FakeTexture {}
interface FakeProgram {
  shaders: { text: string }[];
  name: string;
  uniforms: Record<string, number | number[]>;
}

/** `refused`: the passes whose shaders this computer's driver does not link */
function fakeGl(refused: readonly string[]): { gl: unknown; draws: Draw[] } {
  const draws: Draw[] = [];
  const numbers = new Map<string, number>();
  let current: FakeProgram | null = null;
  const constant = (name: string) => numbers.get(name) ?? (numbers.set(name, 0x100000 + 64 * (numbers.size + 1)), numbers.get(name)!);
  const drawn = () => void (current && draws.push({ program: current.name, uniforms: { ...current.uniforms } }));
  const known: Record<string, unknown> = {
    getExtension: () => ({}),
    isContextLost: () => false,
    createShader: () => ({ text: "" }),
    shaderSource: (s: { text: string }, text: string) => void (s.text = text),
    createProgram: (): FakeProgram => ({ shaders: [], name: "", uniforms: {} }),
    attachShader: (p: FakeProgram, s: { text: string }) => void p.shaders.push(s),
    linkProgram: (p: FakeProgram) => void (p.name = passOf(p.shaders[1]?.text ?? "")),
    getProgramParameter: (p: FakeProgram, what: number) => what !== constant("LINK_STATUS") || !refused.includes(p.name),
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
    getUniformLocation: (p: FakeProgram, name: string) => ({ p, name }),
    useProgram: (p: FakeProgram) => void (current = p),
    createTexture: () => new FakeTexture(),
    createFramebuffer: () => ({}),
    createRenderbuffer: () => ({}),
    createBuffer: () => ({}),
    createVertexArray: () => ({}),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    getInternalformatParameter: () => new Int32Array([4]),
    getParameter: () => 16,
    drawArrays: drawn,
    drawElements: drawn,
  };
  const uniform = (at: { p: FakeProgram; name: string } | null, ...v: (number | ArrayLike<number>)[]) => {
    if (at) at.p.uniforms[at.name] = v.length > 1 ? (v as number[]) : typeof v[0] === "number" ? v[0] : Array.from(v[0]);
  };
  const gl = new Proxy(new FakeGl(), {
    get(_t, key) {
      if (typeof key !== "string") return undefined;
      if (/^[A-Z][A-Z0-9_]*$/.test(key)) return constant(key);
      if (/^uniform\d/.test(key)) return uniform;
      return known[key] ?? noop;
    },
    getPrototypeOf: () => FakeGl.prototype,
  });
  return { gl, draws };
}

// ---------------------------------------------------------------------------
// The stages
// ---------------------------------------------------------------------------

/** What one frame drew. */
export interface Shot {
  draws: Draw[];
  /** the last draw of a pass in this frame */
  of(pass: string): Draw | undefined;
  all(pass: string): Draw[];
  /** the words on the wall, letter by letter (ink, accent and spot; not their soft halo) */
  letters: Letter[];
}

const shotOf = (draws: Draw[], layer: unknown): Shot => {
  const got = [...draws];
  const canvas = (layer as { painter?: { canvas?: FakeEl } } | null)?.painter?.canvas;
  return {
    draws: got,
    of: (pass) => got.filter((d) => d.program === pass).at(-1),
    all: (pass) => got.filter((d) => d.program === pass),
    letters: (canvas?.letters ?? []).filter((l) => ["#ff0000", "#00ff00", "#0000ff"].includes(l.plate)),
  };
};

/** (an error the engine reports instead of throwing) */
function collectErrors(): string[] {
  const errors: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errors.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ")));
  return errors;
}

function standInGl(refused: readonly string[] = []): Draw[] {
  vi.stubGlobal("WebGL2RenderingContext", FakeGl);
  vi.stubGlobal("WebGLTexture", FakeTexture);
  const { gl, draws } = fakeGl(refused);
  glNow = () => gl;
  return draws;
}

/** (faces and pictures that were asked for are there, and nothing of a stage is still under way when the page goes) */
const settled = () => new Promise<void>((done) => setTimeout(done, 0));

/** The live stage. Time stands still between two `frame`s; `dt` (s) is how long the frame before was on. */
export async function openStage(project: Project) {
  const draws = standInGl();
  const errors = collectErrors();
  let raf: ((now: number) => void) | null = null;
  vi.stubGlobal("requestAnimationFrame", (f: (now: number) => void) => ((raf = f), 1));
  vi.stubGlobal("cancelAnimationFrame", noop);
  standInPage();
  const zero = 1_700_000_000_000;
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  vi.setSystemTime(zero);
  const { StageEngine } = await import("./StageEngine");
  const engine = new StageEngine(new FakeEl() as unknown as HTMLElement, {});
  const store = createStageStore(initialStageState(project.id));
  engine.setStore(store);
  engine.setProject(project);
  await settled();
  let now = 0;
  const frame = (next: Partial<StageState> & { t: number }, dt = 1 / 60): Shot => {
    now += dt * 1000;
    vi.setSystemTime(zero + now);
    store.set({
      projectId: project.id,
      mode: "track",
      playing: true,
      lineIndex: null,
      lineStartedAt: null,
      sectionIndex: 0,
      playbackRate: 1,
      audio: { level: 0.5, bass: 0.4, onset: 0, beatPhase: 0 },
      ...next,
      overrides: { ...DEFAULT_OVERRIDES, ...next.overrides },
      sentAt: zero + now,
    } as unknown as StageState);
    draws.length = 0;
    raf?.(now);
    return shotOf(draws, (engine as unknown as { type: unknown }).type);
  };
  const close = async () => {
    engine.destroy();
    await settled();
    glNow = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
  /** (what one of the engine's own parts holds now: `inside<Groove | null>("groove")`) */
  const inside = <T>(part: string): T => (engine as unknown as Record<string, T>)[part];
  return { engine, store, frame, errors, inside, close, setProject: (p: Project) => engine.setProject(p) };
}

/** The export's stage on the same stand-ins; `refused`: the passes this computer cannot draw. */
export async function openExport(project: Project, refused: readonly string[] = []) {
  const draws = standInGl(refused);
  const errors = collectErrors();
  standInPage();
  const { OfflineStage } = await import("./export/OfflineStage");
  const stage = new OfflineStage(project);
  const report = await stage.prepare();
  errors.push(...report.warnings.map((w) => `warning: ${w}`));
  const frame = async (t: number, fps = 60): Promise<Shot> => {
    draws.length = 0;
    await stage.renderFrame(t, fps, { scene: true, background: false, lyrics: false, matte: false });
    return shotOf(draws, (stage as unknown as { type: unknown }).type);
  };
  const close = async () => {
    stage.destroy();
    await settled();
    glNow = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
  return { stage, frame, errors, close };
}

// ---------------------------------------------------------------------------
// The songs
// ---------------------------------------------------------------------------

/** The demo song (73 s, 120 BPM, a line every 4 s) with 字體藝術, as a finished song of the library. */
export function demoSong(plan: Partial<DesignPlan> = {}, more: Partial<Project> = {}): Project {
  const p = createDemoProject();
  const { system } = normalizeTypeSystem({ voice: "mv-card" }, { lines: p.lyrics.lines, sections: p.plan!.sections, duration: p.meta.duration, voice: "mv-card" });
  return { ...p, id: "demo", status: "ready", audioFile: "audio.wav", ...more, plan: { ...p.plan!, typeSystem: system, ...plan } } as Project;
}

const kinds = (p: Project) => p.plan!.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy }));

/** …with a 音樂祭看板 on the wall. */
export const posterSong = (style: string): Project => demoSong({ poster: normalizePoster({ on: true, style, inks: "signal", subject: "auto", vary: 1 }) ?? undefined });
/** …with a picture of the composer, which stands on the side the words leave. */
export const composedSong = (form: FormId = "orbits"): Project => demoSong({ sceneProgram: composeSceneProgram({ seed: 4242, forms: [form], weights: { [form]: 1 }, sections: kinds(demoSong()), title: "t" }) });
/** The file of a library model, as the network sends it. */
export const modelFile = (model: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(path.join(process.cwd(), "public", "models", `${model}.bin`)));
/** …and it has come to this window, its height maps with it. */
export const fileComes = (model: string): void => {
  const mesh = decodeBaked(new Uint8Array(inflateSync(modelFile(model))), libraryModel(model)!.sculpture);
  const map = { width: 4, height: 4, close: () => {} } as ImageBitmap;
  holdBaked(model, { mesh, skins: new Map(mesh.baked!.skins.flatMap((k) => (k.detail === "none" ? [] : [[k.detail, map]]))) });
};
/** …with a 3D model in the middle of it, whose file is still to be asked for. */
export const figureSong = (model: string, more: Partial<Project> = {}): Project => demoSong({ sceneProgram: composeSculptureProgram({ model, sections: kinds(demoSong()), seed: 11 }) }, more);
/** …as Blender made it, or of its `parts`, where its file cannot be had. */
export function modelSong(model = "lantern", parts = false): Project {
  if (parts) holdBaked(model, null);
  else fileComes(model);
  return figureSong(model);
}
/** …with a 雕塑. */
export const pieceSong = (): Project => demoSong({ sceneProgram: composeMonumentProgram({ form: "ribbon", sections: kinds(demoSong()), seed: 11 }) });
/** …with a photograph in 避開歌詞 in its first verse. */
export function photoSong(treatment: SectionMedia["treatment"] = "mask-lyrics"): Project {
  const picture = { id: "aaaaaaaaaaaa", kind: "image", name: "a", mimeType: "image/jpeg", file: "a.jpg", width: 1600, height: 900, bytes: 1000, createdAt: "2026-01-01T00:00:00Z" } as Asset;
  const sections = demoSong().plan!.sections.map((s, i) => ({ ...s, media: i === 1 ? ({ assetId: picture.id, treatment, fit: "cover", opacity: 0.9, blend: "normal" } as SectionMedia) : null }));
  return demoSong({ sections }, { assets: [picture] });
}

/** Which line and section of a song are on at `t`, as the console works it out. */
export const placeAt = (p: Project, t: number): Pick<StageState, "lineIndex" | "sectionIndex"> => ({ lineIndex: lineIndexAt(p.lyrics, t, p.meta.duration), sectionIndex: sectionIndexAt(p.plan, t) });
