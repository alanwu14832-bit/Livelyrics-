// 立體主角: the renderer's 3D pass. Draws one model into its own multisampled target (premultiplied
// colour over nothing) in six steps — two shadow maps, the mirrored model, the floor, the model, dust —
// and hands the texture back; StageRenderer lays it over the picture. WebGL1 has no multisampling:
// the edges are harder there, everything else is the same.

import type { RGB } from "../color";
import type { PaperEdge } from "../poster/edge";
import { lampColors, roleColor, type SculptureColors } from "./colors";
import { sculptureMesh, VERTEX_FLOATS, type SculptureMesh } from "./mesh";
import { poseSculpture, type PoseInput, type SculpturePose } from "./pose";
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
  private progs: { depth: Prog; body: Prog; floor: Prog; motes: Prog } | null | undefined;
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

  constructor(
    private readonly gl: GL,
    private readonly gl2: boolean,
  ) {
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

  /** Compile the shaders and upload a model ahead of time. */
  prepare(s: Sculpture): boolean {
    return !!this.programs() && !!this.load(s);
  }

  private programs() {
    if (this.progs !== undefined) return this.progs;
    try {
      this.progs = {
        depth: this.program(depthShader(this.gl2), DEPTH_UNIFORMS, ["aP"]),
        body: this.program(sculptureShader(this.gl2), SCULPTURE_UNIFORMS, ["aP", "aN", "aX"]),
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
    const mesh = sculptureMesh(s);
    const hit = this.loaded.get(mesh);
    if (hit) return hit;
    const gl = this.gl;
    // two songs' models at most (a song change shows both); older ones go
    while (this.loaded.size > 2) {
      const [k, old] = this.loaded.entries().next().value!;
      gl.deleteBuffer(old.vbo);
      gl.deleteBuffer(old.ibo);
      this.loaded.delete(k);
    }
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vbo || !ibo || !mesh.indices.length) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    const l = { mesh, vbo, ibo };
    this.loaded.set(mesh, l);
    return l;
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
    const key = toneKey(s, q, width, height, within);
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
    const l = progs ? this.load(d.sculpture) : null;
    const surface = l ? this.surfaceFor(width, height) : null;
    if (!progs || !l || !surface) return null;
    if (!this.maps) this.maps = [this.map(), this.map()];
    const gl = this.gl;
    const { mesh } = l;
    const pose = poseSculpture(d.sculpture, d.pose);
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
    const keyView = lampView(pose.key, 1.9);
    const topView = lampView([0, 1, 0], 1.7);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(progs.depth.program);
    this.attributes(l, false);
    const box = within && isPart(within) ? scissorOf(within, width, height) : null;
    const edge = within && !isPart(within) ? within : null;
    const aside = progs.body.loc.get("uAside") ?? null;
    const drawNodes = (loc: WebGLUniformLocation | null, glass: boolean | null, casts = false) => {
      mesh.nodes.forEach((n, i) => {
        if (glass != null && n.glass !== glass) return;
        // petals in the air throw no shadow on the subject: small soft ones read as stains
        if (casts && n.aside && n.moves.length) return;
        const cut = !casts && n.aside && box;
        if (edge && !casts) gl.uniform1f(aside, n.aside ? 1 + edge.print : 0);
        if (cut) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(cut[0], cut[1], cut[2], cut[3]);
        }
        gl.uniformMatrix4fv(loc, false, nodes[i]);
        gl.drawElements(gl.TRIANGLES, n.count, gl.UNSIGNED_INT, n.first * 4);
        if (cut) gl.disable(gl.SCISSOR_TEST);
      });
    };
    for (const [m, view] of [[this.maps[0], keyView], [this.maps[1], topView]] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(progs.depth.loc.get("uLight")!, false, view);
      drawNodes(progs.depth.loc.get("uNode")!, false, true);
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
      v("uKeyDir", pose.key);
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
      const u = lit(progs.body);
      const base = new Float32Array(MAX_MATERIALS * 4);
      const tip = new Float32Array(MAX_MATERIALS * 4);
      const feel = new Float32Array(MAX_MATERIALS * 4);
      mesh.materials.slice(0, MAX_MATERIALS).forEach((id, i) => {
        const m = d.sculpture.materials[id];
        const c = roleColor(m.color, d.colors);
        const t = roleColor(m.tip, d.colors);
        for (let k = 0; k < 3; k++) {
          base[i * 4 + k] = c[k] * c[k] * m.tone;
          tip[i * 4 + k] = t[k] * t[k] * m.tipTone;
        }
        feel.set([m.rough, m.glow, MATERIAL_KINDS.indexOf(m.kind), m.kind === "metal" ? 1 : 0], i * 4);
      });
      gl.uniform4fv(progs.body.loc.get("uBase[0]")!, base);
      gl.uniform4fv(progs.body.loc.get("uTip[0]")!, tip);
      gl.uniform4fv(progs.body.loc.get("uFeel[0]")!, feel);
      u.f("uAside", 0);
      if (edge) {
        gl.uniform4f(progs.body.loc.get("uHalf") ?? null, width, height, edge.side, edge.split);
        gl.uniform4f(progs.body.loc.get("uEdge") ?? null, ...edge.normal, edge.distance, edge.tear);
      }
      return u;
    };
    const floor = d.sculpture.floor;
    const node = progs.body.loc.get("uNode")!;
    if (floor === "mirror" || floor === "water") {
      const u = body();
      this.attributes(l, true);
      u.f("uMirror", 1);
      u.f("uPrint", 0);
      u.f("uRipple", floor === "water" ? 0.001 + d.pose.time : 0);
      u.f("uFade", floor === "water" ? 0.5 : 0.34);
      // the nearest surface only, already as faint as a reflection: blended, a shut door would show the room behind it
      gl.disable(gl.BLEND);
      drawNodes(node, false);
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
    drawNodes(node, false);
    if (mesh.nodes.some((n) => n.glass)) {
      gl.depthMask(false);
      drawNodes(node, true);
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
    gl.disableVertexAttribArray(2);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, MOTES * 6);
    gl.depthMask(true);
  }

  private disableExtra() {
    this.gl.disableVertexAttribArray(1);
    this.gl.disableVertexAttribArray(2);
  }

  dispose() {
    const gl = this.gl;
    this.dropSurface();
    for (const l of this.loaded.values()) {
      gl.deleteBuffer(l.vbo);
      gl.deleteBuffer(l.ibo);
    }
    this.loaded.clear();
    for (const m of this.maps ?? []) {
      gl.deleteFramebuffer(m.fbo);
      gl.deleteTexture(m.tex);
      gl.deleteRenderbuffer(m.depth);
    }
    this.maps = null;
    if (this.disc) gl.deleteBuffer(this.disc);
    if (this.dust) gl.deleteBuffer(this.dust);
    this.disc = this.dust = null;
    if (this.progs) for (const p of Object.values(this.progs)) gl.deleteProgram(p.program);
    this.progs = undefined;
  }
}
