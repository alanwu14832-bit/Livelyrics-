// 立體主角: the renderer's 3D pass. Draws one model into its own multisampled target (premultiplied
// colour over nothing) in six steps — two shadow maps, the mirrored model, the floor, the model, dust —
// and hands the texture back; StageRenderer lays it over the picture. A library model that has a version
// made in Blender (round 47, baked/) is drawn from that one, with its own pair of programs; one built from
// parts (Claude's for a single song, and every model on WebGL1) from its parts. WebGL1 has no
// multisampling: the edges are harder there, everything else is the same.

import type { RGB } from "../color";
import type { PaperEdge } from "../poster/edge";
import { BAKED_ATTRIBUTES, BAKED_DEPTH_UNIFORMS, BAKED_UNIFORMS, ONE_POSE_OFFSET, bakedDepthShader, bakedShader, lightsOn } from "./baked/shader";
import { exposure, levelsIn, printKey } from "./baked/print";
import { askBaked, askedSince, bakedNow, loadBaked, slopeOf, type BakedModel } from "./baked/store";
import { lampColors, roleColor, type SculptureColors } from "./colors";
import { buildMesh, meshBuilt, sculptureMesh, VERTEX_FLOATS, type SculptureMesh } from "./mesh";
import { morphOf, poseSculpture, stageRoom, type PoseInput, type SculpturePose } from "./pose";
import { draw } from "./math";
import { DEPTH_UNIFORMS, FLOOR_UNIFORMS, MAX_MATERIALS, MOTES, MOTE_UNIFORMS, SCULPTURE_UNIFORMS, depthShader, floorShader, moteShader, sculptureShader } from "./shader";
import { FLOORS, MATERIAL_KINDS, type Sculpture, type V3 } from "./spec";

type GL = WebGL2RenderingContext | WebGLRenderingContext;

export interface SculptureDraw {
  sculpture: Sculpture;
  pose: PoseInput;
  colors: SculptureColors;
}

const SHADOW = 1024;
/** A file that has been on its way for so long may not be in time: the parts that would stand in for it are made ready, … */
const OVERDUE_MS = 2_500;
/** …for so long in each frame. */
const SLICE_MS = 4;
/** Kinds with no polish to speak of: what they mirror is only a sheen. */
const SOFT_KINDS: ReadonlySet<string> = new Set(["matte", "paper", "cloth", "stone"]);
/** The print's colours: a material's own lightness is all that shows. */
const GREYS: SculptureColors = { bg: [0, 0, 0], pri: [1, 1, 1], acc: [1, 1, 1], ink: [1, 1, 1], palette: [] };

interface Prog {
  program: WebGLProgram;
  loc: Map<string, WebGLUniformLocation | null>;
}
interface Loaded {
  mesh: SculptureMesh;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  /** made in Blender: its height maps, one layer each */
  skins: WebGLTexture | null;
  layers: string[];
  /** …and what they were made from: one that comes late makes them anew */
  of: BakedModel["skins"] | null;
}
/** The pair a model is drawn with: its shadows, itself. */
interface Pair {
  depth: Prog;
  body: Prog;
}
interface Surface {
  w: number;
  h: number;
  /** what is drawn into */
  fbo: WebGLFramebuffer;
  color: WebGLRenderbuffer | null;
  depth: WebGLRenderbuffer;
  /** what is read (the same framebuffer without multisampling) */
  out: WebGLFramebuffer;
  tex: WebGLTexture;
}
interface ShadowMap {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  depth: WebGLRenderbuffer;
}

/** A part of the wall (uv, y up): x0, y0, x1, y1. */
export type WallPart = readonly [number, number, number, number];
const isPart = (w: WallPart | PaperEdge): w is WallPart => Array.isArray(w);

/** What a tone picture depends on besides the model itself: with the same key the last one is shown again. */
export function toneKey(s: Pick<Sculpture, "camera" | "size">, q: PoseInput, width: number, height: number, within: WallPart | PaperEdge | null = null): string {
  return `${width}x${height}|${s.camera.yaw.toFixed(2)}|${s.camera.pitch.toFixed(2)}|${s.size.toFixed(3)}|${q.time.toFixed(3)}|${q.open}|${q.turn}|${q.songProgress}|${q.zone.join()}|${q.aspect.toFixed(4)}|${q.fill?.join() ?? ""}|${!within ? "" : isPart(within) ? within.join() : Object.values(within).join()}|${q.strike?.join() ?? ""}`;
}

/** The pixels of a part of the wall, as a scissor box: x, y, width, height. */
export function scissorOf(part: WallPart, width: number, height: number): [number, number, number, number] {
  const at = (v: number, size: number) => Math.round(Math.min(1, Math.max(0, v)) * size);
  const [x0, y0, x1, y1] = [at(part[0], width), at(part[1], height), at(part[2], width), at(part[3], height)];
  return [x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)];
}

export class SculpturePass {
  private progs: { floor: Prog; motes: Prog } | null | undefined;
  /** compiled when the first model of its kind is drawn: [built from parts, made in Blender] */
  private pairs: [Pair | null, Pair | null] = [null, null];
  /** the model asked for last is still on its way (its file): nothing was drawn, nothing is wrong */
  waiting = false;
  /** what the model asked for last is drawn from: its file made in Blender, or its parts */
  from: "blender" | "parts" = "parts";
  private loaded = new Map<SculptureMesh, Loaded>();
  private surface: Surface | null = null;
  /** a size this machine could not make the target for (not tried again every frame) */
  private refused = "";
  private maps: [ShadowMap, ShadowMap] | null = null;
  private disc: WebGLBuffer | null = null;
  private dust: WebGLBuffer | null = null;
  /** the last pose drawn (the stage lab and tests read it) */
  pose: SculpturePose | null = null;
  failed: string | null = null;

  /** models made in Blender can be drawn here (until their shaders turn out not to compile: then their parts are drawn) */
  private blender: boolean;
  /** models that stand on the wall as their parts because the file was late: they stay so until `takeOver` */
  private readonly standing = new WeakSet<object>();
  /** how many of the two poses a mesh's light is measured in for print have been measured ahead */
  private readonly measured = new WeakMap<SculptureMesh, number>();

  /** `steady`: a file or a still is being made. A model that was begun from its parts stays so to the end. */
  constructor(
    private readonly gl: GL,
    private readonly gl2: boolean,
    private readonly steady = false,
  ) {
    this.blender = gl2;
    // a model has more vertices than a 16-bit index can name
    if (!gl2 && !gl.getExtension("OES_element_index_uint")) {
      this.failed = "OES_element_index_uint";
      this.progs = null;
    }
  }

  private program(src: { vs: string; fs: string }, names: readonly string[], attrs: readonly string[]): Prog {
    const gl = this.gl;
    const make = (type: number, text: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return s;
    };
    const vs = make(gl.VERTEX_SHADER, src.vs);
    const fs = make(gl.FRAGMENT_SHADER, src.fs);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    attrs.forEach((a, i) => gl.bindAttribLocation(program, i, a));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program) || "link");
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return { program, loc: new Map(names.map((n) => [n, gl.getUniformLocation(program, n)])) };
  }

  /** Compile the shaders and upload a model ahead of time; `print`: 看板 prints it. */
  prepare(s: Sculpture, print = false): boolean {
    const stood = this.standing.has(s.parts);
    const there = this.ready(s);
    // (nobody has seen it yet: should its file still come before it is first drawn, it is drawn from that)
    if (!stood && !this.steady) this.standing.delete(s.parts);
    if (print && there?.l.mesh.baked) while (this.measure(s, there.l.mesh));
    return !!there;
  }

  /**
   * The first exposure a window measures takes many times as long as the ones after it: not on the beat a poster's first
   * plate lands on. One pose at a time; false = both have been.
   */
  private measure(s: Sculpture, mesh: SculptureMesh): boolean {
    const done = this.measured.get(mesh) ?? 0;
    if (done > 1) return false;
    levelsIn(s, mesh, done > 0);
    this.measured.set(mesh, done + 1);
    return true;
  }

  /**
   * A model whose file is late: one piece of what the wall will need of it, made between two frames, so that nothing is
   * left to be made in the frame that shows it. What draws the file first; then, should it take longer, the parts that
   * stand in for it; and once it is here, the file itself. Only the one that is `up` on the wall is uploaded: there is
   * room for a few, and what the wall waits for must not be pushed out again. False = there was nothing to do.
   */
  brace(s: Sculpture, up: boolean, print: boolean): boolean {
    if (this.steady || !this.blender || !s.baked || !this.programs()) return false;
    const file = bakedNow(s);
    if (file !== "none" && !this.pairs[1]) return !!this.pair(1);
    if (typeof file === "object") return (print && this.measure(s, file.mesh)) || (up && !this.held(file.mesh) && !!this.upload(file.mesh, file));
    if (file !== "none" && askedSince(s) <= OVERDUE_MS) return false;
    if (!buildMesh(s, SLICE_MS)) return true;
    const mesh = sculptureMesh(s);
    if (up && !this.held(mesh)) return !!this.upload(mesh, null);
    return !this.pairs[0] && !!this.pair(0);
  }

  /** Start fetching the model's file, if it has one; resolves when there is something to prepare. */
  fetch(s: Sculpture): Promise<unknown> {
    return this.blender ? loadBaked(s) : Promise.resolve();
  }

  /** The model can be uploaded now: its file is here, or it needs none, or the parts that stand in for it are put together. */
  here(s: Sculpture): boolean {
    if (!this.blender || !s.baked) return true;
    const file = bakedNow(s);
    return file !== "loading" && (file !== "none" || this.steady || meshBuilt(s));
  }

  /** The file of a model that stands on the wall as its parts has come by now, and is ready to be drawn (`brace`). */
  better(s: Sculpture): boolean {
    const file = bakedNow(s);
    return this.blender && !this.steady && this.standing.has(s.parts) && typeof file === "object" && this.loaded.has(file.mesh) && !!this.pairs[1];
  }
  /** …and it is drawn from that from now on (the caller picks a moment when nobody sees the change). */
  takeOver(s: Sculpture): void {
    this.standing.delete(s.parts);
  }

  /** What a model is drawn from now: its file, or null = its parts. */
  private source(s: Sculpture): BakedModel | "loading" | null {
    if (!this.blender || !s.baked) return null;
    const now = bakedNow(s);
    askBaked(s);
    if (typeof now === "object") return this.standing.has(s.parts) ? null : now;
    // (a running wall has its parts put together between the frames: as long as they are not finished, nothing stands there)
    if (now === "loading" || (!this.steady && !buildMesh(s, SLICE_MS))) return "loading";
    this.standing.add(s.parts);
    return null;
  }

  /** A model and the programs it is drawn with; null = nothing can be drawn (see `waiting`, `failed`). */
  private ready(s: Sculpture): { l: Loaded; pair: Pair } | null {
    if (!this.programs()) return null;
    // (twice: where the shaders for models made in Blender do not compile, it is drawn from its parts)
    for (let i = 0; i < 2; i++) {
      const l = this.load(s);
      const pair = l && this.pair(l.mesh.baked ? 1 : 0);
      if (l && pair) return { l, pair };
      if (!l || this.failed) return null;
    }
    return null;
  }

  private pair(i: 0 | 1): Pair | null {
    if (this.pairs[i]) return this.pairs[i];
    const names = BAKED_ATTRIBUTES.map((a) => a[0]);
    try {
      return (this.pairs[i] = i
        ? { depth: this.program(bakedDepthShader, BAKED_DEPTH_UNIFORMS, names), body: this.program(bakedShader, BAKED_UNIFORMS, names) }
        : { depth: this.program(depthShader(this.gl2), DEPTH_UNIFORMS, ["aP"]), body: this.program(sculptureShader(this.gl2), SCULPTURE_UNIFORMS, ["aP", "aN", "aX"]) });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (i) {
        console.warn(`[livelyrics] models made in Blender cannot be drawn here, their parts are: ${why}`);
        this.blender = false;
        return null;
      }
      this.failed = why;
      this.progs = null;
      return null;
    }
  }

  private programs() {
    if (this.progs !== undefined) return this.progs;
    try {
      this.progs = {
        floor: this.program(floorShader(this.gl2), FLOOR_UNIFORMS, ["aP"]),
        motes: this.program(moteShader(this.gl2), MOTE_UNIFORMS, ["aP", "aN"]),
      };
    } catch (e) {
      this.failed = e instanceof Error ? e.message : String(e);
      this.progs = null;
    }
    return this.progs;
  }

  private load(s: Sculpture): Loaded | null {
    const made = this.source(s);
    this.waiting = made === "loading";
    if (made === "loading") return null;
    this.from = made ? "blender" : "parts";
    const mesh = made ? made.mesh : sculptureMesh(s);
    const hit = this.held(mesh);
    if (!hit) return this.upload(mesh, made);
    if (made && made.skins !== hit.of && !this.steady) {
      if (hit.skins) this.gl.deleteTexture(hit.skins);
      Object.assign(hit, this.skins(made));
    }
    return hit;
  }

  /** A mesh that has been uploaded; it is the youngest from now on, the last to go. */
  private held(mesh: SculptureMesh): Loaded | undefined {
    const hit = this.loaded.get(mesh);
    if (hit) {
      this.loaded.delete(mesh);
      this.loaded.set(mesh, hit);
    }
    return hit;
  }

  private upload(mesh: SculptureMesh, made: BakedModel | null): Loaded | null {
    const gl = this.gl;
    // two songs' models at most (a song change shows both), each as its parts and from its file; older ones go
    while (this.loaded.size > 3) {
      const [k, old] = this.loaded.entries().next().value!;
      gl.deleteBuffer(old.vbo);
      gl.deleteBuffer(old.ibo);
      if (old.skins) gl.deleteTexture(old.skins);
      this.loaded.delete(k);
    }
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vbo || !ibo || !mesh.indices.length) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.baked ? mesh.baked.bytes : mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    const l = { mesh, vbo, ibo, ...this.skins(made) };
    this.loaded.set(mesh, l);
    return l;
  }

  /** The height maps of its materials, in one texture of layers. */
  private skins(made: BakedModel | null): Pick<Loaded, "skins" | "layers" | "of"> {
    const of = made?.skins ?? null;
    const layers = made ? [...made.skins.keys()] : [];
    if (!layers.length) return { skins: null, layers: [], of };
    const gl = this.gl as WebGL2RenderingContext;
    const size = made!.skins.get(layers[0])!.width;
    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(size) + 1, gl.R8, size, size, layers.length);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    layers.forEach((n, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RED, gl.UNSIGNED_BYTE, made!.skins.get(n)!));
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(6, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.activeTexture(gl.TEXTURE0);
    return { skins: tex, layers, of };
  }

  private map(): ShadowMap {
    const gl = this.gl;
    const fbo = gl.createFramebuffer()!;
    const tex = gl.createTexture()!;
    const depth = gl.createRenderbuffer()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW, SHADOW, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW, SHADOW);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    return { fbo, tex, depth };
  }

  private surfaceFor(w: number, h: number): Surface | null {
    if (this.surface && this.surface.w === w && this.surface.h === h) return this.surface;
    if (this.refused === `${w}x${h}`) return null;
    this.dropSurface();
    const gl = this.gl;
    const tex = gl.createTexture()!;
    const out = gl.createFramebuffer()!;
    const depth = gl.createRenderbuffer()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let fbo = out;
    let color: WebGLRenderbuffer | null = null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    if (this.gl2) {
      const g2 = gl as WebGL2RenderingContext;
      const samples = Math.min(4, g2.getParameter(g2.MAX_SAMPLES) as number);
      fbo = gl.createFramebuffer()!;
      color = gl.createRenderbuffer()!;
      g2.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, g2.DEPTH_COMPONENT24, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      g2.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, g2.RGBA8, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    } else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    this.surface = { w, h, fbo, color, depth, out, tex };
    if (!ok) {
      this.dropSurface();
      this.refused = `${w}x${h}`;
      this.failed = "framebuffer";
      return null;
    }
    return this.surface;
  }

  private dropSurface() {
    const s = this.surface;
    this.surface = null;
    if (!s) return;
    const gl = this.gl;
    if (s.fbo !== s.out) gl.deleteFramebuffer(s.fbo);
    gl.deleteFramebuffer(s.out);
    gl.deleteTexture(s.tex);
    gl.deleteRenderbuffer(s.depth);
    if (s.color) gl.deleteRenderbuffer(s.color);
  }

  private attributes(l: Loaded, all: boolean) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, l.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, l.ibo);
    const made = l.mesh.baked;
    if (made) {
      BAKED_ATTRIBUTES.forEach(([name, count, type, whole, at], i) => {
        if (!all && name !== "aP" && name !== "aP2") return gl.disableVertexAttribArray(i);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, count, type, whole, made.stride, made.poses === 2 ? at : (ONE_POSE_OFFSET[name] ?? at));
      });
      return;
    }
    const stride = VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    if (all) {
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    }
  }

  /** what the surface holds when it was last drawn for print (`tone`) */
  private printed = "";

  /**
   * 音樂祭看板: the model as a tone picture (r light, g paint, a cover) instead of a lit one. The same
   * request as last time is not drawn again: printed things move on twelfths of a second. `within`: its
   * accompaniment (`aside`: rails, a wire) ends where the paper under it does, or square at the edge of
   * this part of the wall.
   */
  tone(s: Sculpture, pose: PoseInput, width: number, height: number, within: WallPart | PaperEdge | null = null): WebGLTexture | null {
    const q = { ...pose, pulse: 0, songProgress: Math.round(pose.songProgress * 240) / 240 };
    // (its file, or one of its height maps, may have come since: then it is another picture)
    const made = this.source(s);
    const key = `${made && made !== "loading" ? made.skins.size : made}|${toneKey(s, q, width, height, within)}`;
    if (this.surface && this.printed === key && this.printedOf === s.parts) return this.surface.tex;
    const tex = this.draw({ sculpture: s, pose: q, colors: GREYS }, width, height, 1, true, within);
    this.printed = tex ? key : "";
    this.printedOf = s.parts;
    return tex;
  }
  private printedOf: unknown = null;

  /**
   * Draw the model at `width` × `height`; its texture (premultiplied), or null when it cannot be
   * drawn. The caller's buffer, attribute 0 and framebuffer bindings must be set again afterwards.
   */
  draw(d: SculptureDraw, width: number, height: number, amount = 1, print = false, within: WallPart | PaperEdge | null = null): WebGLTexture | null {
    this.printed = "";
    const progs = this.programs();
    const there = this.ready(d.sculpture);
    const surface = there ? this.surfaceFor(width, height) : null;
    if (!progs || !there || !surface) return null;
    const { l, pair } = there;
    if (!this.maps) this.maps = [this.map(), this.map()];
    const gl = this.gl;
    const { mesh } = l;
    const made = mesh.baked;
    const pose = poseSculpture(d.sculpture, d.pose, mesh);
    this.pose = pose;
    const f32 = (m: ArrayLike<number>) => (m instanceof Float32Array ? m : new Float32Array(m));
    const nodes = pose.nodes.map(f32);
    const size = pose.radius;

    // ---- the lamps' views of the model
    const lampView = (dir: V3, reach: number): Float32Array => {
      const z = dir;
      const h: V3 = Math.abs(z[1]) > 0.97 ? [1, 0, 0] : [0, 1, 0];
      let x: V3 = [h[1] * z[2] - h[2] * z[1], h[2] * z[0] - h[0] * z[2], h[0] * z[1] - h[1] * z[0]];
      const xl = Math.hypot(...x);
      x = [x[0] / xl, x[1] / xl, x[2] / xl];
      const y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const r = size * reach;
      const c = pose.centre;
      const m = new Float32Array(16);
      for (let k = 0; k < 3; k++) {
        m[k * 4] = x[k] / r;
        m[k * 4 + 1] = y[k] / r;
        m[k * 4 + 2] = -z[k] / (r * 2);
      }
      const dot = (a: V3) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
      m[12] = -dot(x) / r;
      m[13] = -dot(y) / r;
      m[14] = dot(z) / (r * 2);
      m[15] = 1;
      return m;
    };
    // (a printer's screen has three tones: a model made in Blender is lit for it from nearer the eye, so that
    // more of it is paper than ink. The lit picture keeps the lamp on the words' side)
    const key: V3 = made && print ? printKey(pose) : pose.key;
    const levels = made && print ? exposure(d.sculpture, mesh, pose.parts, stageRoom(d.pose.zone, d.pose.aspect).side < 0) : null;
    const keyView = lampView(key, 1.9);
    const topView = lampView([0, 1, 0], 1.7);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(pair.depth.program);
    this.attributes(l, false);
    const shapes = mesh.nodes.map((n) => morphOf(n, pose.parts));
    const placeIn = (p: Prog) => {
      if (made) gl.uniform4f(p.loc.get("uFrom") ?? null, ...made.origin, made.step);
    };
    placeIn(pair.depth);
    // (what each part of a model made in Blender is told of the lamps, in its own frame: once a frame, for every pass)
    const asked = made ? nodes.map((m) => lightsOn(m, key, pose.rim, new Float32Array(27))) : null;
    const box = within && isPart(within) ? scissorOf(within, width, height) : null;
    const edge = within && !isPart(within) ? within : null;
    const aside = pair.body.loc.get("uAside") ?? null;
    const drawNodes = (prog: Prog, glass: boolean | null, casts = false) => {
      const loc = prog.loc.get("uNode")!;
      const shape = prog.loc.get("uMorph") ?? null;
      const ask = prog.loc.get("uL[0]") ?? null;
      mesh.nodes.forEach((n, i) => {
        if (glass != null && n.glass !== glass) return;
        if (print && n.printed === false) return;
        // petals in the air throw no shadow on the subject: small soft ones read as stains
        if (casts && n.aside && n.moves.length) return;
        const cut = !casts && n.aside && box;
        if (edge && !casts) gl.uniform1f(aside, n.aside ? 1 + edge.print : 0);
        if (cut) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(cut[0], cut[1], cut[2], cut[3]);
        }
        gl.uniformMatrix4fv(loc, false, nodes[i]);
        if (shape) gl.uniform1f(shape, shapes[i]);
        if (ask) gl.uniform3fv(ask, asked![i]);
        gl.drawElements(gl.TRIANGLES, n.count, gl.UNSIGNED_INT, n.first * 4);
        if (cut) gl.disable(gl.SCISSOR_TEST);
      });
    };
    for (const [m, view] of [[this.maps[0], keyView], [this.maps[1], topView]] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(pair.depth.loc.get("uLight")!, false, view);
      drawNodes(pair.depth, false, true);
    }

    // ---- the picture
    gl.bindFramebuffer(gl.FRAMEBUFFER, surface.fbo);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const lamps = lampColors(d.colors);
    const viewProj = f32(pose.viewProj);
    const lit = (p: Prog) => {
      gl.useProgram(p.program);
      const L = p.loc;
      const v = (n: string, c: readonly number[], k = 1) => {
        const u = L.get(n);
        if (u) gl.uniform3f(u, c[0] * k, c[1] * k, c[2] * k);
      };
      const f = (n: string, x: number) => {
        const u = L.get(n);
        if (u) gl.uniform1f(u, x);
      };
      gl.uniformMatrix4fv(L.get("uView")!, false, viewProj);
      gl.uniformMatrix4fv(L.get("uKeyLight")!, false, keyView);
      gl.uniformMatrix4fv(L.get("uTopLight")!, false, topView);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maps![0].tex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.maps![1].tex);
      gl.uniform1i(L.get("uKeyMap")!, 1);
      gl.uniform1i(L.get("uTopMap")!, 2);
      v("uKeyDir", key);
      if (made) v("uBoxDir", pose.key);
      v("uRimDir", pose.rim);
      v("uKeyCol", lamps.key, pose.keyPower);
      v("uRimCol", lamps.rim, pose.rimPower);
      v("uStruck", pose.struck);
      v("uFillCol", lamps.fill, pose.fill);
      v("uBgLin", lamps.bg);
      v("uEye", pose.eye);
      ["A", "B"].forEach((k, i) => {
        const q = pose.lamps[i];
        const u = L.get(`uLamp${k}`);
        if (u) gl.uniform4f(u, q ? q.at[0] : 0, q ? q.at[1] : 0, q ? q.at[2] : 0, q ? q.power : 0);
        const c = q ? roleColor(d.sculpture.lights[i].color, d.colors) : ([0, 0, 0] as RGB);
        v(`uLampCol${k}`, [c[0] * c[0], c[1] * c[1], c[2] * c[2]]);
      });
      f("uGlowK", pose.glow);
      f("uSize", size);
      f("uAmt", amount);
      return { v, f };
    };
    const body = () => {
      const u = lit(pair.body);
      const all = () => new Float32Array(MAX_MATERIALS * 4);
      const [base, tip, feel, skinA, skinB, skinC] = [all(), all(), all(), all(), all(), all()];
      mesh.materials.slice(0, MAX_MATERIALS).forEach((id, i) => {
        const m = d.sculpture.materials[id];
        const k = made?.skins[i];
        const c = roleColor(k?.color ?? m.color, d.colors);
        const t = roleColor(k?.tip ?? m.tip, d.colors);
        for (let q = 0; q < 3; q++) {
          base[i * 4 + q] = c[q] * c[q] * (k?.tone ?? m.tone);
          tip[i * 4 + q] = t[q] * t[q] * (k?.tipTone ?? m.tipTone);
        }
        feel.set([k?.rough ?? m.rough, m.glow, MATERIAL_KINDS.indexOf(m.kind), m.kind === "metal" ? 1 : 0], i * 4);
        if (!k) return;
        skinA.set([l.layers.indexOf(k.detail), 1 / k.scale[0], 1 / k.scale[1], ((k.bump / slopeOf(k.detail)) * (k.scale[0] + k.scale[1])) / 2], i * 4);
        skinB.set([k.tint, k.wear, k.coat, k.sheen], i * 4);
        skinC.set([k.through, m.kind === "glow" ? k.core : k.deep, k.aniso, SOFT_KINDS.has(m.kind) ? 0.45 : 1], i * 4);
      });
      for (const [n, v] of [["uBase", base], ["uTip", tip], ["uFeel", feel], ["uSkinA", skinA], ["uSkinB", skinB], ["uSkinC", skinC]] as const) {
        const at = pair.body.loc.get(`${n}[0]`);
        if (at) gl.uniform4fv(at, v);
      }
      if (made) {
        placeIn(pair.body);
        u.f("uUv", made.uvStep);
        u.f("uWay", made.poses === 2 ? pose.parts : 0);
        gl.uniform2f(pair.body.loc.get("uLampMost") ?? null, made.lamps[0] ?? 0, made.lamps[1] ?? 0);
        if (levels) gl.uniform2f(pair.body.loc.get("uLevels") ?? null, levels[0], levels[1]);
        const g2 = gl as WebGL2RenderingContext;
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(g2.TEXTURE_2D_ARRAY, l.skins ?? this.plainSkin());
        gl.uniform1i(pair.body.loc.get("uSkins") ?? null, 3);
      }
      u.f("uAside", 0);
      if (edge) {
        gl.uniform4f(pair.body.loc.get("uHalf") ?? null, width, height, edge.side, edge.split);
        gl.uniform4f(pair.body.loc.get("uEdge") ?? null, ...edge.normal, edge.distance, edge.tear);
      }
      return u;
    };
    const floor = d.sculpture.floor;
    if (floor === "mirror" || floor === "water") {
      const u = body();
      this.attributes(l, true);
      u.f("uMirror", 1);
      u.f("uPrint", 0);
      u.f("uRipple", floor === "water" ? 0.001 + d.pose.time : 0);
      u.f("uFade", floor === "water" ? 0.5 : 0.34);
      // the nearest surface only, already as faint as a reflection: blended, a shut door would show the room behind it
      gl.disable(gl.BLEND);
      drawNodes(pair.body, false);
      gl.enable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    if (floor !== "none") {
      const u = lit(progs.floor);
      u.f("uTime", d.pose.time);
      u.f("uFloor", FLOORS.indexOf(floor) + 1);
      gl.uniform4f(progs.floor.loc.get("uDisc")!, pose.centre[0], 0, pose.centre[2], size * 3.4);
      this.disableExtra();
      if (!this.disc) {
        this.disc = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.disc);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, -1, 1, 0, 1, -1, 0, 1]), gl.STATIC_DRAW);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.disc);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.depthMask(true);
    }
    const u = body();
    this.attributes(l, true);
    u.f("uMirror", 0);
    u.f("uRipple", 0);
    u.f("uFade", 1);
    u.f("uPrint", print ? 1 + Math.hypot(...pose.eye.map((x, k) => x - pose.centre[k])) : 0);
    drawNodes(pair.body, false);
    if (mesh.nodes.some((n) => n.glass)) {
      gl.depthMask(false);
      if (made) {
        // its far wall, then its near one
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.FRONT);
        drawNodes(pair.body, true);
        gl.cullFace(gl.BACK);
      }
      drawNodes(pair.body, true);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
    }
    if (!print) this.motes(progs.motes, d, pose, viewProj, lamps, amount);
    this.disableExtra();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    if (this.gl2 && surface.fbo !== surface.out) {
      const g2 = gl as WebGL2RenderingContext;
      g2.bindFramebuffer(g2.READ_FRAMEBUFFER, surface.fbo);
      g2.bindFramebuffer(g2.DRAW_FRAMEBUFFER, surface.out);
      g2.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      g2.bindFramebuffer(g2.READ_FRAMEBUFFER, null);
      g2.bindFramebuffer(g2.DRAW_FRAMEBUFFER, null);
    }
    if (made) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture((gl as WebGL2RenderingContext).TEXTURE_2D_ARRAY, null);
    }
    for (const unit of [gl.TEXTURE2, gl.TEXTURE1]) {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);
    return surface.tex;
  }

  /** Dust round the model: light only (added, no cover), hidden by what stands in front of it. */
  private motes(prog: Prog, d: SculptureDraw, pose: SculpturePose, view: Float32Array, lamps: ReturnType<typeof lampColors>, amount: number) {
    const gl = this.gl;
    if (!this.dust) {
      const next = draw(41);
      const v: number[] = [];
      for (let i = 0; i < MOTES; i++) {
        const s = [next(), next(), next(), next()];
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) v.push(x, y, ...s);
      }
      this.dust = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dust);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    }
    const b = [0, 1, 2].map((k) => pose.eye[k] - pose.centre[k]);
    const flat = Math.hypot(b[0], b[2]) || 1;
    const right: V3 = [b[2] / flat, 0, -b[0] / flat];
    const l = Math.hypot(...b) || 1;
    const up: V3 = [(b[1] * right[2]) / l, (b[2] * right[0] - b[0] * right[2]) / l, (-b[1] * right[0]) / l];
    const u = (n: (typeof MOTE_UNIFORMS)[number]) => prog.loc.get(n)!;
    gl.useProgram(prog.program);
    gl.uniformMatrix4fv(u("uView"), false, view);
    gl.uniform3f(u("uEye"), ...pose.eye);
    gl.uniform3f(u("uRight"), ...right);
    gl.uniform3f(u("uUp"), ...up);
    gl.uniform4f(u("uBall"), ...pose.centre, pose.radius);
    gl.uniform4f(u("uZone"), d.pose.zone[0], d.pose.zone[1], d.pose.zone[2], d.pose.zone[3]);
    gl.uniform1f(u("uAspect"), d.pose.aspect);
    gl.uniform1f(u("uTime"), d.pose.time);
    gl.uniform1f(u("uAmt"), amount * (0.3 + 0.7 * pose.open));
    gl.uniform3f(u("uKeyCol"), ...lamps.key);
    gl.uniform3f(u("uRimCol"), ...lamps.rim);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dust);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    for (let i = 2; i < this.extra(); i++) gl.disableVertexAttribArray(i);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, MOTES * 6);
    gl.depthMask(true);
  }

  /** how many attributes a model may have switched on */
  private extra(): number {
    return this.pairs[1] ? BAKED_ATTRIBUTES.length : 3;
  }
  private disableExtra() {
    for (let i = 1; i < this.extra(); i++) this.gl.disableVertexAttribArray(i);
  }

  private plain: WebGLTexture | null = null;
  /** (a sampler must have something to read, also where no material has a pattern) */
  private plainSkin(): WebGLTexture {
    if (this.plain) return this.plain;
    const gl = this.gl as WebGL2RenderingContext;
    this.plain = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.plain);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, 1, 1, 1);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    return this.plain;
  }

  dispose() {
    const gl = this.gl;
    this.dropSurface();
    for (const l of this.loaded.values()) {
      gl.deleteBuffer(l.vbo);
      gl.deleteBuffer(l.ibo);
      if (l.skins) gl.deleteTexture(l.skins);
    }
    this.loaded.clear();
    if (this.plain) gl.deleteTexture(this.plain);
    this.plain = null;
    for (const m of this.maps ?? []) {
      gl.deleteFramebuffer(m.fbo);
      gl.deleteTexture(m.tex);
      gl.deleteRenderbuffer(m.depth);
    }
    this.maps = null;
    if (this.disc) gl.deleteBuffer(this.disc);
    if (this.dust) gl.deleteBuffer(this.dust);
    this.disc = this.dust = null;
    for (const p of [this.progs?.floor, this.progs?.motes, ...this.pairs.flatMap((q) => [q?.depth, q?.body])]) if (p) gl.deleteProgram(p.program);
    this.pairs = [null, null];
    this.progs = undefined;
  }
}
