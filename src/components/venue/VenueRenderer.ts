// 場地模擬: the hall drawn with WebGL2, over the real stage.
//
// The stage itself is not a texture here. The page lays the live stage element (scene, lyrics, every
// layer as the projection window shows it) on the screen's rectangle with a CSS matrix3d from the
// same camera (src/lib/venue/mat4.ts elementMatrix), and puts this canvas on top of it. This canvas
// draws the whole hall opaque and then writes alpha 0 where the screen is the nearest surface, so the
// stage shows through exactly there and everything in front of it (the band, heads, the curtain's
// edge) covers it by depth. On a premultiplied canvas a colour with alpha 0 adds light to what is
// underneath: that is how room light washing the screen out, and the beams crossing it, are shown.
//
// Light: a dim house level, the screen itself as a soft area light in the colour of the picture
// (measured by the page from the stage canvas), and the stage wash in the song's two colours.

import type { Mat4, Vec3 } from "@/lib/venue/mat4";
import { BEAM_FLOATS, VERTEX_FLOATS, type Fixture, type VenueMesh } from "@/lib/venue/model";

export const MAX_FIXTURES = 8;

const SCENE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aEmit;
uniform mat4 uViewProj;
out vec3 vPosition;
out vec3 vNormal;
out vec3 vColor;
out float vEmit;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  vColor = aColor;
  vEmit = aEmit;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}`;

const SCENE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vPosition;
in vec3 vNormal;
in vec3 vColor;
in float vEmit;
uniform vec3 uEye;
uniform float uHouse;
uniform vec3 uScreenCenter;
uniform vec2 uScreenHalf;
uniform vec3 uScreenColor;
uniform float uScreenPower;
uniform int uFixtureCount;
uniform vec3 uFixturePos[${MAX_FIXTURES}];
uniform vec3 uFixtureDir[${MAX_FIXTURES}];
uniform vec3 uFixtureColor[${MAX_FIXTURES}];
uniform float uFixtureCos[${MAX_FIXTURES}];
uniform float uHaze;
out vec4 outColor;

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec3 n = normalize(vNormal);
  // house lights: soft, from above, a little bounce from below
  vec3 light = vec3(1.0, 0.93, 0.82) * uHouse * (0.35 + 0.65 * max(n.y * 0.5 + 0.5, 0.0));
  // the dark is never pitch black: exit signs, the desk, eyes adapting
  light += vec3(0.010, 0.011, 0.014);
  // the screen as an area light: four points across it, facing the house (+z)
  vec3 spill = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i == 0 || i == 2 ? -0.5 : 0.5, i < 2 ? -0.5 : 0.5) * uScreenHalf;
    vec3 L = uScreenCenter + vec3(o, 0.0) - vPosition;
    float d2 = dot(L, L);
    vec3 l = L * inversesqrt(max(d2, 1e-4));
    float facing = max(-l.z, 0.0);
    spill += max(dot(n, l), 0.0) * facing / (1.0 + d2 * 0.09);
  }
  light += uScreenColor * uScreenPower * spill * 0.25;
  // the stage wash
  for (int i = 0; i < ${MAX_FIXTURES}; i++) {
    if (i >= uFixtureCount) break;
    vec3 L = uFixturePos[i] - vPosition;
    float d2 = dot(L, L);
    vec3 l = L * inversesqrt(max(d2, 1e-4));
    float cone = smoothstep(uFixtureCos[i], mix(uFixtureCos[i], 1.0, 0.55), dot(-l, uFixtureDir[i]));
    light += uFixtureColor[i] * cone * max(dot(n, l), 0.0) * 14.0 / (4.0 + d2);
  }
  vec3 color = vColor * light + vColor * vEmit;
  // haze between the eye and the surface picks up the stage light a little
  float dist = length(vPosition - uEye);
  color = mix(color, vec3(0.012, 0.012, 0.016) + uScreenColor * uScreenPower * 0.012, (1.0 - exp(-dist * 0.012)) * uHaze);
  color = 1.0 - exp(-color * 1.7);
  color = pow(color, vec3(1.0 / 2.2));
  color += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(color, 1.0);
}`;

const SCREEN_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
uniform mat4 uViewProj;
void main() { gl_Position = uViewProj * vec4(aPosition, 1.0); }`;

/** Alpha 0: the live stage under the canvas shows here; the colour is light added on top of it. */
const SCREEN_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 uVeil;
out vec4 outColor;
void main() { outColor = vec4(uVeil, 0.0); }`;

const BEAM_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aTone;
layout(location = 3) in float aAlong;
uniform mat4 uViewProj;
out vec3 vPosition;
out vec3 vNormal;
out float vTone;
out float vAlong;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  vTone = aTone.x;
  vAlong = aAlong;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}`;

const BEAM_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vPosition;
in vec3 vNormal;
in float vTone;
in float vAlong;
uniform vec3 uEye;
uniform vec3 uToneA;
uniform vec3 uToneB;
uniform float uPower;
out vec4 outColor;
void main() {
  vec3 view = normalize(uEye - vPosition);
  // thick through the middle of the cone, thin at its silhouette
  float through = abs(dot(normalize(vNormal), view));
  float body = through * through;
  float along = pow(1.0 - vAlong, 1.6) * 0.85 + 0.15;
  vec3 tone = mix(uToneA, uToneB, step(0.5, vTone));
  outColor = vec4(tone * body * along * uPower, 0.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "";
    gl.deleteShader(shader);
    throw new Error(`shader: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error("program");
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(program) ?? ""}`);
  return program;
}

export interface VenueFrame {
  viewProj: Mat4;
  eye: Vec3;
  /** 0..1 */
  houseLight: number;
  /** 0..1 */
  stageLight: number;
  /** the picture's mean colour, linear RGB 0..1 */
  screenColor: Vec3;
  screenCenter: Vec3;
  screenSize: readonly [number, number];
  /** a projected picture is washed out by room light; an LED wall barely */
  projection: boolean;
  /** the stage wash's two colours, linear RGB */
  tones: readonly [Vec3, Vec3];
}

export class VenueRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly scene: WebGLProgram;
  private readonly screen: WebGLProgram;
  private readonly beam: WebGLProgram;
  private readonly sceneVao: WebGLVertexArrayObject;
  private readonly screenVao: WebGLVertexArrayObject;
  private readonly beamVao: WebGLVertexArrayObject;
  private readonly buffers: WebGLBuffer[] = [];
  private counts = { scene: 0, beam: 0 };
  private fixtures: Fixture[] = [];
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  lost = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2");
    this.gl = gl;
    this.scene = link(gl, SCENE_VERTEX, SCENE_FRAGMENT);
    this.screen = link(gl, SCREEN_VERTEX, SCREEN_FRAGMENT);
    this.beam = link(gl, BEAM_VERTEX, BEAM_FRAGMENT);
    const buffer = () => {
      const b = gl.createBuffer();
      if (!b) throw new Error("buffer");
      this.buffers.push(b);
      return b;
    };
    const vao = (floats: number, layout: number[]) => {
      const v = gl.createVertexArray();
      if (!v) throw new Error("vao");
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer());
      let offset = 0;
      layout.forEach((size, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, floats * 4, offset * 4);
        offset += size;
      });
      return v;
    };
    this.sceneVao = vao(VERTEX_FLOATS, [3, 3, 3, 1]);
    this.screenVao = vao(3, [3]);
    this.beamVao = vao(BEAM_FLOATS, [3, 3, 3, 1]);
    gl.bindVertexArray(null);
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
  }

  private u(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    const key = `${program === this.scene ? "s" : program === this.beam ? "b" : "h"}:${name}`;
    if (!this.uniforms.has(key)) this.uniforms.set(key, this.gl.getUniformLocation(program, name));
    return this.uniforms.get(key) ?? null;
  }

  /** Upload the hall (after the venue or the setup changed). */
  setMesh(mesh: VenueMesh) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[1]);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.screen, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[2]);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.beams, gl.STATIC_DRAW);
    this.counts = { scene: mesh.vertices.length / VERTEX_FLOATS, beam: mesh.beams.length / BEAM_FLOATS };
    this.fixtures = mesh.fixtures.slice(0, MAX_FIXTURES);
  }

  /** Match the drawing buffer to the canvas's CSS size (capped: the hall is soft, the stage carries the detail). */
  resize(cssWidth: number, cssHeight: number, dpr: number) {
    const k = Math.min(dpr, 2);
    const w = Math.max(2, Math.round(cssWidth * k));
    const h = Math.max(2, Math.round(cssHeight * k));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(f: VenueFrame) {
    const gl = this.gl;
    if (this.lost) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // the hall
    gl.useProgram(this.scene);
    gl.uniformMatrix4fv(this.u(this.scene, "uViewProj"), false, f.viewProj);
    gl.uniform3fv(this.u(this.scene, "uEye"), f.eye as unknown as number[]);
    gl.uniform1f(this.u(this.scene, "uHouse"), f.houseLight * f.houseLight * 0.9);
    gl.uniform3fv(this.u(this.scene, "uScreenCenter"), f.screenCenter as unknown as number[]);
    gl.uniform2f(this.u(this.scene, "uScreenHalf"), f.screenSize[0], f.screenSize[1]);
    gl.uniform3fv(this.u(this.scene, "uScreenColor"), f.screenColor as unknown as number[]);
    // a picture's light grows with its area
    gl.uniform1f(this.u(this.scene, "uScreenPower"), f.screenSize[0] * f.screenSize[1] * (f.projection ? 0.55 : 1.0));
    gl.uniform1f(this.u(this.scene, "uHaze"), 0.35 + f.stageLight * 0.65);
    const n = this.fixtures.length;
    const pos = new Float32Array(MAX_FIXTURES * 3);
    const dir = new Float32Array(MAX_FIXTURES * 3);
    const col = new Float32Array(MAX_FIXTURES * 3);
    const cos = new Float32Array(MAX_FIXTURES);
    this.fixtures.forEach((fx, i) => {
      const d = [fx.target[0] - fx.position[0], fx.target[1] - fx.position[1], fx.target[2] - fx.position[2]];
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      pos.set(fx.position, i * 3);
      dir.set([d[0] / l, d[1] / l, d[2] / l], i * 3);
      const tone = f.tones[fx.tone];
      col.set([tone[0] * f.stageLight, tone[1] * f.stageLight, tone[2] * f.stageLight], i * 3);
      cos[i] = Math.cos(fx.spread * 1.25);
    });
    gl.uniform1i(this.u(this.scene, "uFixtureCount"), n);
    gl.uniform3fv(this.u(this.scene, "uFixturePos"), pos);
    gl.uniform3fv(this.u(this.scene, "uFixtureDir"), dir);
    gl.uniform3fv(this.u(this.scene, "uFixtureColor"), col);
    gl.uniform1fv(this.u(this.scene, "uFixtureCos"), cos);
    gl.bindVertexArray(this.sceneVao);
    gl.drawArrays(gl.TRIANGLES, 0, this.counts.scene);

    // the screen: alpha 0 lets the live stage through; the veil is room light on the picture
    gl.useProgram(this.screen);
    gl.uniformMatrix4fv(this.u(this.screen, "uViewProj"), false, f.viewProj);
    const wash = f.projection ? 1 : 0.12;
    const house = f.houseLight * f.houseLight;
    const mean = (f.tones[0][0] + f.tones[0][1] + f.tones[0][2] + f.tones[1][0] + f.tones[1][1] + f.tones[1][2]) / 6;
    const stage = f.stageLight * (0.03 + mean * 0.1);
    gl.uniform3f(this.u(this.screen, "uVeil"), wash * (house * 0.3 + stage), wash * (house * 0.28 + stage), wash * (house * 0.25 + stage));
    gl.bindVertexArray(this.screenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // the beams: light added over everything nearer than what is behind them
    if (f.stageLight > 0.01 && this.counts.beam) {
      gl.useProgram(this.beam);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      gl.uniformMatrix4fv(this.u(this.beam, "uViewProj"), false, f.viewProj);
      gl.uniform3fv(this.u(this.beam, "uEye"), f.eye as unknown as number[]);
      gl.uniform3fv(this.u(this.beam, "uToneA"), f.tones[0] as unknown as number[]);
      gl.uniform3fv(this.u(this.beam, "uToneB"), f.tones[1] as unknown as number[]);
      gl.uniform1f(this.u(this.beam, "uPower"), f.stageLight * 0.16);
      gl.bindVertexArray(this.beamVao);
      gl.drawArrays(gl.TRIANGLES, 0, this.counts.beam);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const b of this.buffers) gl.deleteBuffer(b);
    gl.deleteVertexArray(this.sceneVao);
    gl.deleteVertexArray(this.screenVao);
    gl.deleteVertexArray(this.beamVao);
    gl.deleteProgram(this.scene);
    gl.deleteProgram(this.screen);
    gl.deleteProgram(this.beam);
  }
}
