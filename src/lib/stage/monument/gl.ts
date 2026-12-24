// 雕塑畫面: the renderer's pass (WebGL2). Draws the whole picture — room, metal, glass, spill, tone —
// into the stage's target; the words, 後製's place in the chain and LED 安全模式 stay the renderer's.
// Positions need 32-bit float targets: `supported` says whether this machine has them. Compiling runs
// in the background where the browser can (`step`), and `ready` says when the first frame can be drawn.

import { camera, type MonumentCamera } from "./camera";
import { FAR_FORM, FORMS, type FormId } from "./forms";
import { hangLamps, materialOf, tonesOf, type MaterialId, type SongColors, type ToneId } from "./light";
import {
  BEHIND_FRAGMENT,
  BLUR_FRAGMENT,
  DOWN_FRAGMENT,
  FAR_FRAGMENT,
  FINISH_FRAGMENT,
  FULL_VERTEX,
  GLASS_FRAGMENT,
  LAY_ROOM_FRAGMENT,
  LIT_FRAGMENT,
  MESH_VERTEX,
  METAL_FRAGMENT,
  NEAR_FRAGMENT,
  NORMAL_FRAGMENT,
  OPEN_FRAGMENT,
  ROOM_FRAGMENT,
  SEEN_FRAGMENT,
  SETTLE_FRAGMENT,
  shapeFragment,
} from "./shader";
import { STRUCK, type MonumentState } from "./state";
import type { HandOver } from "../scenes/words-mask";

type GL2 = WebGL2RenderingContext;

export interface MonumentDraw {
  form: FormId;
  material: MaterialId;
  tone: ToneId;
  /** the song's own variation of the form, -1..1 */
  vary: readonly [number, number, number, number];
  /** the piece on the left, the words on the right */
  mirror: boolean;
  state: MonumentState;
}

export interface MonumentFrame {
  draw: MonumentDraw;
  colors: SongColors;
  master: number;
  /** the lyric's bounds in uv (y up), and how much of it is on screen */
  typeBox: readonly [number, number, number, number];
  typeAmt: number;
  /** …and the light's way there from the line before (words-place.ts) */
  typeOver: HandOver;
}

interface Prog {
  program: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
  linked: boolean;
  loc: Map<string, WebGLUniformLocation | null>;
}
interface Tex {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}
interface Grid {
  vao: WebGLVertexArrayObject;
  ibo: WebGLBuffer;
  count: number;
}
interface Shape {
  grid: readonly [number, number];
  /** vertices along one sheet */
  part: number;
  closed: boolean;
  pos: Tex;
  nrm: Tex;
  open: Tex | null;
}
interface View {
  w: number;
  h: number;
  /** half size: normals, positions, their shared depth; the lit picture, its reflections (walked at a quarter), the far glass */
  nrm: WebGLTexture;
  pos: WebGLTexture;
  near: WebGLFramebuffer;
  depthHalf: WebGLRenderbuffer;
  lit: Tex;
  seen: Tex;
  walk: Tex;
  far: Tex;
  farFbo: WebGLFramebuffer;
  /** full size, multisampled, and the two pictures it resolves into */
  ms: WebGLFramebuffer;
  msColor: WebGLRenderbuffer;
  msDepth: WebGLRenderbuffer;
  back: Tex;
  front: Tex;
  spread: [Tex, Tex, Tex, Tex];
  /** the room, a quarter of the size */
  room: Tex;
}

const KEYS = ["normal", "open", "near", "lit", "seen", "settle", "behind", "distance", "room", "lay", "metal", "glass", "down", "blur", "finish"] as const;
type Key = (typeof KEYS)[number] | `shape-${FormId | "far"}`;

const SOURCES: Record<(typeof KEYS)[number], [string, string]> = {
  normal: [FULL_VERTEX, NORMAL_FRAGMENT],
  open: [FULL_VERTEX, OPEN_FRAGMENT],
  near: [MESH_VERTEX, NEAR_FRAGMENT],
  lit: [FULL_VERTEX, LIT_FRAGMENT],
  seen: [FULL_VERTEX, SEEN_FRAGMENT],
  settle: [FULL_VERTEX, SETTLE_FRAGMENT],
  behind: [MESH_VERTEX, BEHIND_FRAGMENT],
  distance: [MESH_VERTEX, FAR_FRAGMENT],
  room: [FULL_VERTEX, ROOM_FRAGMENT],
  lay: [FULL_VERTEX, LAY_ROOM_FRAGMENT],
  metal: [MESH_VERTEX, METAL_FRAGMENT],
  glass: [MESH_VERTEX, GLASS_FRAGMENT],
  down: [FULL_VERTEX, DOWN_FRAGMENT],
  blur: [FULL_VERTEX, BLUR_FRAGMENT],
  finish: [FULL_VERTEX, FINISH_FRAGMENT],
};

const COMPLETION_STATUS = 0x91b1;
const OPEN_SIZE = [96, 32] as const;
/** Larger frames than this are drawn at this many pixels and enlarged: the picture is smooth, a wall is not finer. */
export const MAX_VIEW_PIXELS = 2560 * 1440;
/** Smaller frames (a 1024-wide projector) are drawn finer than they are shown, up to this many pixels: an edge stays a line. */
export const FINE_PIXELS = { live: 1920 * 1080, exact: 2560 * 1440 } as const;

type U = number | readonly number[] | Float32Array | WebGLTexture | { i: number | readonly number[] };

export class MonumentPass {
  /** 0.5..1: the share of the frame's size it is drawn at (the live stage lowers it before anything else) */
  scale = 1;
  /** steps of the metal's walk through its own reflection */
  steps = 26;
  /** larger frames are drawn whole (the export) */
  uncapped = false;
  /** small frames are drawn at up to this many pixels (FINE_PIXELS), never more than twice their size; 0 = as they are (a preview) */
  finest = 0;
  failed: string | null = null;
  private progs = new Map<Key, Prog>();
  private grids = new Map<string, Grid>();
  private shapes = new Map<string, Shape>();
  private view: View | null = null;
  private refused = "";
  private white: WebGLTexture | null = null;
  private readonly parallel: boolean;
  private readonly samples: number;
  /** the size the last frame was drawn at */
  size: [number, number] = [0, 0];

  static supported(gl: WebGLRenderingContext | GL2): gl is GL2 {
    return typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext && !!gl.getExtension("EXT_color_buffer_float");
  }

  constructor(private readonly gl: GL2) {
    this.parallel = !!gl.getExtension("KHR_parallel_shader_compile");
    gl.getExtension("OES_texture_float_linear");
    const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
    this.samples = Math.min(4, counts && counts.length ? Math.max(...counts) : 0);
  }

  // --- programs -------------------------------------------------------------

  private start(key: Key): Prog {
    const hit = this.progs.get(key);
    if (hit) return hit;
    const gl = this.gl;
    const [vsText, fsText] = key.startsWith("shape-") ? [FULL_VERTEX, shapeFragment(key.slice(6) as FormId | "far")] : SOURCES[key as (typeof KEYS)[number]];
    const make = (type: number, text: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return s;
    };
    const vs = make(gl.VERTEX_SHADER, vsText);
    const fs = make(gl.FRAGMENT_SHADER, fsText);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    const p: Prog = { program, vs, fs, linked: false, loc: new Map() };
    this.progs.set(key, p);
    return p;
  }

  private check(key: Key): boolean {
    const p = this.progs.get(key);
    if (!p) return false;
    if (p.linked) return true;
    const gl = this.gl;
    if (this.parallel && !gl.getProgramParameter(p.program, COMPLETION_STATUS)) return false;
    if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) {
      const log = gl.getShaderInfoLog(p.vs) || gl.getShaderInfoLog(p.fs) || gl.getProgramInfoLog(p.program) || "link";
      throw new Error(`${key}: ${log.slice(0, 600)}`);
    }
    gl.deleteShader(p.vs);
    gl.deleteShader(p.fs);
    p.linked = true;
    return true;
  }

  private keys(form: FormId): Key[] {
    return [`shape-${form}`, "shape-far", ...KEYS];
  }

  /** Move compilation along: everything is started at once where the browser compiles in the background, one program per call where it does not. True when all are ready. */
  step(form: FormId): boolean {
    const keys = this.keys(form);
    if (this.parallel) {
      for (const k of keys) this.start(k);
      let all = true;
      for (const k of keys) if (!this.check(k)) all = false;
      return all;
    }
    for (const k of keys) {
      if (this.progs.get(k)?.linked) continue;
      this.start(k);
      this.check(k);
      return k === keys[keys.length - 1];
    }
    return true;
  }

  ready(form: FormId): boolean {
    return this.keys(form).every((k) => this.progs.get(k)?.linked);
  }

  // --- what is drawn into -----------------------------------------------------

  private texture(w: number, h: number, format: number, linear: boolean, wrap: [number, number] = [this.gl.CLAMP_TO_EDGE, this.gl.CLAMP_TO_EDGE]): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap[0]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap[1]);
    return t;
  }

  private framebuffer(textures: readonly WebGLTexture[], depth: WebGLRenderbuffer | null = null): WebGLFramebuffer {
    const gl = this.gl;
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    textures.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    if (textures.length > 1) gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (s !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`framebuffer ${s.toString(16)}`);
    return f;
  }

  private tex(w: number, h: number, format: number, linear: boolean, wrap?: [number, number]): Tex {
    const tex = this.texture(w, h, format, linear, wrap);
    return { tex, fbo: this.framebuffer([tex]), w, h };
  }

  private gridOf(g: readonly [number, number], part: number): Grid {
    const key = `${g.join("x")}/${part}`;
    const hit = this.grids.get(key);
    if (hit) return hit;
    const gl = this.gl;
    const [ns, nv] = g;
    const ix = new Uint32Array((ns - (Math.floor((ns + 1) / part) - 1)) * nv * 6);
    let k = 0;
    for (let i = 0; i < ns; i++) {
      // separate sheets are not joined
      if ((i + 1) % part === 0) continue;
      for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j;
        const b = a + nv + 1;
        ix[k++] = a;
        ix[k++] = b;
        ix[k++] = a + 1;
        ix[k++] = a + 1;
        ix[k++] = b;
        ix[k++] = b + 1;
      }
    }
    const vao = gl.createVertexArray()!;
    const ibo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const out = { vao, ibo, count: ix.length };
    this.grids.set(key, out);
    return out;
  }

  private shapeOf(id: FormId | "far"): Shape {
    const hit = this.shapes.get(id);
    if (hit) return hit;
    const gl = this.gl;
    // one piece at a time (and the far one): a song's form does not change while it plays
    if (id !== "far") {
      for (const [k, s] of this.shapes) {
        if (k === "far") continue;
        this.dropShape(s);
        this.shapes.delete(k);
      }
    }
    const f = id === "far" ? FAR_FORM : FORMS[id];
    const [ns, nv] = f.grid;
    const along = f.closed ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    const s: Shape = {
      grid: f.grid,
      part: (ns + 1) / ((f as { parts?: number }).parts ?? 1),
      closed: f.closed,
      pos: this.tex(ns + 1, nv + 1, gl.RGBA32F, false),
      nrm: this.tex(ns + 1, nv + 1, gl.RGBA16F, true),
      open: id === "far" ? null : this.tex(OPEN_SIZE[0], OPEN_SIZE[1], gl.RGBA16F, true, [along, gl.REPEAT]),
    };
    this.shapes.set(id, s);
    return s;
  }

  private viewOf(w: number, h: number): View | null {
    if (this.view && this.view.w === w && this.view.h === h) return this.view;
    if (this.refused === `${w}x${h}`) return null;
    this.dropView();
    const gl = this.gl;
    try {
      const hw = Math.max(2, w >> 1);
      const hh = Math.max(2, h >> 1);
      const depthHalf = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthHalf);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, hw, hh);
      const nrm = this.texture(hw, hh, gl.RGBA16F, false);
      const pos = this.texture(hw, hh, gl.RGBA32F, false);
      const near = this.framebuffer([nrm, pos], depthHalf);
      const lit = this.tex(hw, hh, gl.RGBA16F, true);
      const seen = this.tex(hw, hh, gl.RGBA16F, true);
      const far = this.tex(hw, hh, gl.RGBA16F, true);
      const farFbo = this.framebuffer([far.tex], depthHalf);
      const msColor = gl.createRenderbuffer()!;
      const msDepth = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, msColor);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA16F, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msDepth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      const ms = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msColor);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msDepth);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (ok !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`multisampled ${ok.toString(16)}`);
      const q = [Math.max(2, w >> 2), Math.max(2, h >> 2), Math.max(2, w >> 4), Math.max(2, h >> 4)];
      const small = (a: number, b: number) => this.tex(a, b, gl.RGBA16F, true);
      const walk = small(q[0], q[1]);
      this.view = {
        w, h, nrm, pos, near, depthHalf, lit, seen, walk, far, farFbo, ms, msColor, msDepth,
        back: this.tex(w, h, gl.RGBA16F, true),
        front: this.tex(w, h, gl.RGBA16F, true),
        spread: [small(q[0], q[1]), small(q[0], q[1]), small(q[2], q[3]), small(q[2], q[3])],
        room: small(q[0], q[1]),
      };
      return this.view;
    } catch (e) {
      this.refused = `${w}x${h}`;
      this.failed = e instanceof Error ? e.message : String(e);
      return null;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  // --- drawing ----------------------------------------------------------------

  private use(key: Key, values: Record<string, U>) {
    const gl = this.gl;
    const p = this.progs.get(key)!;
    gl.useProgram(p.program);
    let unit = 1;
    for (const name in values) {
      let l = p.loc.get(name);
      if (l === undefined) {
        l = gl.getUniformLocation(p.program, name);
        p.loc.set(name, l);
      }
      const v = values[name];
      const isTex = typeof v === "object" && v instanceof WebGLTexture;
      if (!l) continue;
      if (isTex) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, v);
        gl.uniform1i(l, unit++);
      } else if (typeof v === "number") gl.uniform1f(l, v);
      else if ("i" in (v as object)) {
        const i = (v as { i: number | readonly number[] }).i;
        if (typeof i === "number") gl.uniform1i(l, i);
        else gl.uniform2i(l, i[0], i[1]);
      } else {
        const a = v as readonly number[] | Float32Array;
        if (a.length === 2) gl.uniform2f(l, a[0], a[1]);
        else if (a.length === 3) gl.uniform3f(l, a[0], a[1], a[2]);
        else if (a.length === 4) gl.uniform4f(l, a[0], a[1], a[2], a[3]);
        else if (a.length === 16) gl.uniformMatrix4fv(l, false, a);
        else gl.uniform4fv(l, a);
      }
    }
  }

  private into(fbo: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
  }

  private full() {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  private mesh(s: Shape) {
    const gl = this.gl;
    const g = this.gridOf(s.grid, s.part);
    gl.bindVertexArray(g.vao);
    gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  private bend(id: FormId | "far", d: MonumentDraw, uOpen: number): Shape {
    const s = this.shapeOf(id);
    const [ns, nv] = s.grid;
    this.into(s.pos.fbo, ns + 1, nv + 1);
    this.use(`shape-${id}`, { uPh: d.state.phase, uE: uOpen, uV: d.vary, uKick: d.state.kick, uGrid: [ns, nv], uPart: s.part });
    this.full();
    this.into(s.nrm.fbo, ns + 1, nv + 1);
    this.use("normal", { tPos: s.pos.tex, uGrid: [ns, nv], uClosed: s.closed ? 1 : 0, uPart: s.part });
    this.full();
    if (s.open) {
      this.into(s.open.fbo, s.open.w, s.open.h);
      this.use("open", { tPos: s.pos.tex, tNrm: s.nrm.tex, uGrid: [ns, nv], uSize: [s.open.w, s.open.h], uClosed: s.closed ? 1 : 0, uReach: 0.16 });
      this.full();
    }
    return s;
  }

  /**
   * One frame into `target` (null = the screen), w × h pixels. The caller leaves the full-screen
   * triangle on attribute 0; depth, blending and culling are off again afterwards. False = nothing drawn.
   */
  render(f: MonumentFrame, target: WebGLFramebuffer | null, w: number, h: number): boolean {
    const gl = this.gl;
    const d = f.draw;
    if (!this.ready(d.form)) return false;
    const px = Math.max(1, w * h);
    let k = Math.min(1, Math.max(0.35, this.scale)) * Math.min(2, Math.max(1, Math.sqrt(this.finest / px)));
    if (!this.uncapped) k = Math.min(k, Math.sqrt(MAX_VIEW_PIXELS / px));
    const vw = Math.max(16, Math.round((w * k) / 2) * 2);
    const vh = Math.max(16, Math.round((h * k) / 2) * 2);
    const v = this.viewOf(vw, vh);
    if (!v) return false;
    this.size = [vw, vh];
    const form = FORMS[d.form];
    const st = d.state;
    const m = materialOf(d.material);
    const t = tonesOf(d.tone, f.colors);
    const lamps = hangLamps(t, m, { phase: st.phase, open: st.open, swing: st.swing, level: st.lit * (1 + 0.14 * st.surge + STRUCK.lamps * st.hit), back: st.back }, form.key);
    const cam: MonumentCamera = camera(st, w / Math.max(1, h), d.mirror);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    try {
      const piece = this.bend(d.form, d, st.open);
      const far = st.far > 0.01 ? this.bend("far", d, 0.5) : null;
      if (!this.white) {
        this.white = this.texture(1, 1, gl.RGBA8, true);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      }
      const room: Record<string, U> = {
        uLd: lamps.dir, uLu: lamps.axis, uLv: lamps.side, uLc: lamps.color, uCeil: t.ceil, uEye: cam.eye, uPh: st.phase, uE: st.open, uWave: st.wave, uSurge: st.surge, uLit: st.lit, uKick: st.kick, uHit: st.hit, uLiquid: m.liquid,
        uHaze: t.haze, uDeep: t.deep, uAsp: w / Math.max(1, h), uMirror: d.mirror ? 1 : 0,
        uF0: m.F0, uBody: m.body, uSheen: m.sheen, uRough: m.rough, uGlassAt: form.glass, uCoat: m.coat,
        uSmoke: t.smoke.map((x) => x * m.smoke), uGlow: t.glow.map((x) => x * m.glow), uEdge: t.edge.map((x) => x * m.glow),
        uVP: cam.vp, uView: cam.view,
      };
      const of = (s: Shape): Record<string, U> => ({ tPos: s.pos.tex, tNrm: s.nrm.tex, tOpen: s.open?.tex ?? this.white!, uGridI: { i: s.grid }, uPartI: { i: s.part }, uGrid: s.grid, uClosed: s.closed ? 1 : 0, uPart: s.part });
      gl.frontFace(d.mirror ? gl.CW : gl.CCW);
      const [a, b, c, e] = v.spread;
      const pass = (key: Key, src: Tex, dst: Tex, u: Record<string, U>) => {
        this.into(dst.fbo, dst.w, dst.h);
        this.use(key, { tSrc: src.tex, ...u });
        this.full();
      };
      const soften = (x: Tex, y: Tex, k: number) => {
        pass("blur", x, y, { uDir: [k / x.w, 0] });
        pass("blur", y, x, { uDir: [0, k / x.h] });
      };
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      // --- the room: haze, and the far piece in it, out of focus (the small targets are free until the spill)
      if (far) {
        this.into(a.fbo, a.w, a.h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.use("distance", { ...room, ...of(far) });
        this.mesh(far);
        // (in two steps: one wide one skips between its taps, and a bright rim comes out as a comb of lines)
        soften(a, b, 1);
        soften(a, b, 1.25);
      }
      this.into(v.room.fbo, v.room.w, v.room.h);
      this.use("room", { ...room, uFar: far ? st.far : 0, tFar: far ? a.tex : this.white });
      this.full();
      // --- half size: the skin is closed, so only the side that faces the eye is ever drawn
      const hw = v.lit.w;
      const hh = v.lit.h;
      this.into(v.near, hw, hh);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.use("near", { ...room, ...of(piece) });
      this.mesh(piece);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      this.into(v.lit.fbo, hw, hh);
      this.use("lit", { ...room, tN: v.nrm, tP: v.pos, tRoom: v.room.tex });
      this.full();
      if (form.seesItself === false) {
        this.into(v.seen.fbo, hw, hh);
        gl.clear(gl.COLOR_BUFFER_BIT);
      } else {
        this.into(v.walk.fbo, v.walk.w, v.walk.h);
        this.use("seen", { ...room, tN: v.nrm, tP: v.pos, tC: v.lit.tex, uSteps: { i: this.steps } });
        this.full();
        // settled twice: once wide, then between the points the first one read
        this.into(v.far.fbo, hw, hh);
        this.use("settle", { tSrc: v.walk.tex, tN: v.nrm, tP: v.pos, uPx: [1 / v.walk.w, 1 / v.walk.h] });
        this.full();
        this.into(v.seen.fbo, hw, hh);
        this.use("settle", { tSrc: v.far.tex, tN: v.nrm, tP: v.pos, uPx: [1.3 / hw, 1.3 / hh] });
        this.full();
      }
      // the glass seen from behind: its own light over nothing
      this.into(v.farFbo, hw, hh);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.FRONT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.use("behind", { ...room, ...of(piece) });
      this.mesh(piece);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      // seen through a hand of smoked glass: soft (and no edge of this small picture is left for the glass to magnify)
      const haze = (0.62 * hh) / 540;
      pass("blur", v.far, v.walk, { uDir: [haze / hw, 0] });
      pass("blur", v.walk, v.far, { uDir: [0, haze / hh] });
      // --- full size
      const inv = [1 / vw, 1 / vh];
      this.into(v.ms, vw, vh);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      this.use("lay", { tRoom: v.room.tex });
      this.full();
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      this.use("metal", { ...room, ...of(piece), tSeen: v.seen.tex, tRoom: v.room.tex, uInv: inv });
      this.mesh(piece);
      this.resolve(v, v.back);
      this.into(v.ms, vw, vh);
      this.use("glass", { ...room, ...of(piece), tSeen: v.seen.tex, tBack: v.back.tex, tFar: v.far.tex, tC: v.lit.tex, tRoom: v.room.tex, uInv: inv });
      this.mesh(piece);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
      this.resolve(v, v.front);
      // --- the light that spills in the lens
      pass("down", v.front, a, { uPx: [1 / vw, 1 / vh], uFrom: 0.55 });
      soften(a, b, 1);
      soften(a, b, 0.83);
      pass("down", a, c, { uPx: [1 / a.w, 1 / a.h], uFrom: 0 });
      soften(c, e, 1);
      soften(c, e, 1.2);
      this.into(target, w, h);
      this.use("finish", { tSrc: v.front.tex, uPx: inv, tNear: a.tex, tWide: c.tex, uShade: t.shade, uMaster: 1.05 * f.master, uTypeBox: f.typeBox, uTypeAmt: f.typeAmt, uTypeWas: f.typeOver.was, uTypeMove: f.typeOver.move, uSpread: 1 });
      this.full();
      return true;
    } catch (err) {
      this.failed = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.frontFace(gl.CCW);
      gl.cullFace(gl.BACK);
      gl.depthMask(true);
      for (let i = 8; i >= 0; i--) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    }
  }

  private resolve(v: View, to: Tex) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, v.ms);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo);
    gl.blitFramebuffer(0, 0, v.w, v.h, 0, 0, v.w, v.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // --- teardown ---------------------------------------------------------------

  private drop(t: Tex) {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
  }
  private dropShape(s: Shape) {
    this.drop(s.pos);
    this.drop(s.nrm);
    if (s.open) this.drop(s.open);
  }
  private dropView() {
    const v = this.view;
    if (!v) return;
    const gl = this.gl;
    for (const t of [v.lit, v.seen, v.walk, v.far, v.back, v.front, v.room, ...v.spread]) this.drop(t);
    gl.deleteTexture(v.nrm);
    gl.deleteTexture(v.pos);
    for (const x of [v.near, v.farFbo, v.ms]) gl.deleteFramebuffer(x);
    for (const x of [v.depthHalf, v.msColor, v.msDepth]) gl.deleteRenderbuffer(x);
    this.view = null;
  }

  /** Give the memory back while another picture is on (the programs stay). */
  rest() {
    this.dropView();
    for (const s of this.shapes.values()) this.dropShape(s);
    this.shapes.clear();
  }

  dispose() {
    const gl = this.gl;
    this.rest();
    for (const g of this.grids.values()) {
      gl.deleteVertexArray(g.vao);
      gl.deleteBuffer(g.ibo);
    }
    this.grids.clear();
    for (const p of this.progs.values()) gl.deleteProgram(p.program);
    this.progs.clear();
    if (this.white) gl.deleteTexture(this.white);
    this.white = null;
  }
}
