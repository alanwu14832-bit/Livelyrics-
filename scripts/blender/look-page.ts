// look-page.ts: what look.cjs runs in the browser. One library model, drawn by the stage's own pass
// (nothing else of the site): its lit picture in several states and colours, and its tone for print.
import type { RGB } from "../../src/lib/stage/color";
import { DEMO_COLORWAYS } from "../../src/lib/stage/demo";
import { SculpturePass } from "../../src/lib/stage/sculpture/gl";
import { exposure } from "../../src/lib/stage/sculpture/baked/print";
import { bakedNow, holdBaked, loadBaked } from "../../src/lib/stage/sculpture/baked/store";
import { StageRenderer, type RenderRequest } from "../../src/lib/stage/gl/renderer";
import { programKey, validateProgram } from "../../src/lib/stage/program/validate";
import { libraryModel, LIBRARY_IDS } from "../../src/lib/stage/sculpture/library";
import { setSource } from "../../src/lib/stage/sculpture/sets";
import type { PoseInput } from "../../src/lib/stage/sculpture/pose";
import type { Sculpture } from "../../src/lib/stage/sculpture/spec";

export interface Shot {
  id: string;
  w: number;
  h: number;
  /** a colourway of the stage lab */
  colors: string;
  /** 0–1: a verse … a chorus */
  open: number;
  turn?: number;
  time?: number;
  song?: number;
  /** the model built from its parts instead */
  old?: boolean;
  /** its tone picture, as a printer's screen sees it */
  print?: boolean;
  /** only this part of the frame, enlarged (uv, y up) */
  crop?: [number, number, number, number];
  /** turned from where its camera has it: to the side, up (degrees) */
  from?: [number, number];
  hit?: number;
  /** one ingredient of the picture alone: a name of `SEE`, or any GLSL of baked/shader.ts that is a number or a vec3 */
  see?: string;
}
/** What a surface is told of light, and what it is made of: for finding out why a place is too dark. */
const SEE: Record<string, string> = { open: "vLit.w", key: "vLit.x", rim: "vLit.y", air: "vLit.z", normal: "n * 0.5 + 0.5", paint: "sqrt(base)", mirror: "sqrt(mirrored)", relief: "h", shadow: "sh", tip: "vU.z" };

const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
let seen = "";
const passes = new Map<string, { gl: WebGL2RenderingContext; pass: SculpturePass }>();

/** The exposure for print the model is given as its camera has it, shut and open. */
const levelsOf = (s: Sculpture): string => {
  const made = bakedNow(s);
  return typeof made === "object" ? [0, 1].map((open) => exposure(s, made.mesh, open).map((x) => x.toFixed(2)).join("×^")).join(" → ") : "";
};

/** What the pass drew, in numbers. In print (`levels`: how it is exposed): how much of the model is paper, dots, ink (%). Lit: its luminance on the wall at the 10th, 50th, 90th percentile. */
function measure(gl: WebGL2RenderingContext, tex: WebGLTexture, w: number, h: number, levels: string | null): string {
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const p = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(f);
  const all: number[] = [];
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] < 250) continue;
    all.push(levels !== null ? (p[i] / 255) * (1 + (p[i + 1] / 255 - 1) * 0.62) : 0.2126 * (p[i] / 255) ** 2.2 + 0.7152 * (p[i + 1] / 255) ** 2.2 + 0.0722 * (p[i + 2] / 255) ** 2.2);
  }
  if (!all.length) return "empty";
  if (levels !== null) {
    const toned = (x: number) => { const t = Math.min(1, Math.max(0, (x - 0.13) / 0.47)); return 1 - t * t * (3 - 2 * t); };
    const share = (at: (d: number) => boolean) => Math.round((all.filter((x) => at(toned(x))).length / all.length) * 100);
    return `[${levels}] paper ${share((d) => d <= 0.3)} dots ${share((d) => d > 0.3 && d <= 0.68)} ink ${share((d) => d > 0.68)}`;
  }
  all.sort((a, b) => a - b);
  return [0.1, 0.5, 0.9].map((s) => all[Math.floor(s * (all.length - 1))].toFixed(3)).join("/");
}

async function shoot(q: Shot): Promise<{ png: string; ms: number; box: number[]; told: string }> {
  const hit = libraryModel(q.id)!;
  const { baked, ...parts } = hit.sculpture;
  const s = { ...(q.old ? parts : { ...parts, baked }), size: hit.size ?? 1 };
  if (!q.old && !(await loadBaked(s))) throw new Error(`${q.id}: its file could not be read`);
  // a crop is drawn at its own size out of a larger frame
  const k = q.crop ? 1 / Math.max(q.crop[2] - q.crop[0], q.crop[3] - q.crop[1]) : 1;
  const [w, h] = [Math.round(q.w * k), Math.round(q.h * k)];
  const key = `${w}x${h}|${q.see ?? ""}`;
  seen = q.see ? (SEE[q.see] ?? q.see) : "";
  let at = passes.get(key);
  if (!at) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const gl = c.getContext("webgl2", { alpha: false, preserveDrawingBuffer: true })!;
    if (seen) {
      const set = gl.shaderSource.bind(gl);
      const only = seen;
      const alone = `FRAG = vec4(vec3(${only}), 1.0);`;
      gl.shaderSource = (x, text) => set(x, text.replace("FRAG = vec4(show(col) * a, a);", alone).replace(/FRAG = vec4\(clamp\(tone, 0\.0, 1\.0\), [^;]*, deep, 1\.0\);/, alone));
    }
    at = { gl, pass: new SculpturePass(gl, true, true) };
    passes.set(key, at);
  }
  const { gl, pass } = at;
  const way = DEMO_COLORWAYS.find((x) => x.id === q.colors)!.colors.map(rgb);
  const [bg, pri, acc] = way;
  const pose: PoseInput = {
    time: q.time ?? 12,
    open: 0.3 + 0.55 * q.open,
    light: 0.55 + 0.35 * q.open,
    turn: q.turn ?? 0,
    songProgress: q.song ?? 0.35 + 0.3 * q.open,
    pulse: 0,
    zone: [0.04, 0.3, 0.46, 0.7],
    aspect: w / h,
    fill: q.print || q.crop ? [0.8, 0.86] : null,
    strike: q.from ? [q.from[0], q.from[1], 0] : null,
    dance: q.hit ? { sway: 0, low: q.hit, high: q.hit } : null,
  };
  const t0 = performance.now();
  const colors = { bg, pri, acc, ink: [0.96, 0.95, 0.92] as RGB, palette: way };
  const tex = q.print ? pass.tone(s, pose, w, h) : pass.draw({ sculpture: s, pose, colors }, w, h);
  if (!tex) throw new Error(pass.failed ?? "not drawn");
  const told = measure(gl, tex, w, h, q.print ? levelsOf(s) : null);
  // over a plain backdrop of the song's colours
  const vs = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;
  const fs = `#version 300 es
precision highp float; uniform sampler2D t; uniform vec2 r; uniform vec3 bg, pri; uniform float print; out vec4 o;
float toneOf(vec4 p) { return 1. - smoothstep(.13, .6, p.x * mix(1., p.y, .62)); }
vec2 around(float i) { return i < .5 ? vec2(-.375, -.125) : i < 1.5 ? vec2(.125, -.375) : i < 2.5 ? vec2(.375, .125) : vec2(-.125, .375); }
float seam(vec2 fc) {
  vec4 c = texture(t, fc / r); if (c.a < .9) return 0.;
  float w = max(.0019 * r.y, 1.), m = 0.;
  for (int i = 0; i < 4; i++) { float a = float(i) * .7854; vec2 q = vec2(cos(a), sin(a)) * w; vec4 x = texture(t, (fc + q) / r), y = texture(t, (fc - q) / r);
    if (x.a > .9 && y.a > .9) m = max(m, abs(x.z + y.z - 2. * c.z)); }
  return smoothstep(.03, .05, m); }
void main() {
  vec2 uv = gl_FragCoord.xy / r; vec4 c = texture(t, uv);
  if (print > .5) {
    // three steps of ink on paper, as 看板 prints it (picture() in poster/shader.ts)
    vec2 fc = gl_FragCoord.xy; float pitch = r.y / 52., tint = 0., dark = 0.;
    for (int i = 0; i < 4; i++) { vec4 p = texture(t, (fc + around(float(i)) * pitch * 1.35) / r); float d = toneOf(p);
      if (p.a > .5) { tint += d > .3 && d <= .68 ? 1. : 0.; dark += d > .68 ? 1. : d < .3 ? -1. : 0.; } }
    vec2 g = vec2(fc.x + fc.y, fc.y - fc.x) * .7071 * 6.28318 / pitch;
    float mid = tint > 1.5 ? smoothstep(.42, .58, .5 + .25 * (cos(g.x) + cos(g.y))) : step(0., dark - .5);
    vec2 k = vec2(0.);
    for (int i = 0; i < 4; i++) { vec4 p = texture(t, (fc + around(float(i))) / r); float d = toneOf(p); k += vec2(d > .68 ? 1. : d > .3 ? mid : 0., smoothstep(.35, .65, p.a)); }
    k *= .25;
    o = vec4(mix(vec3(.96, .36, .2), mix(vec3(.96, .94, .88), vec3(.08, .07, .09), max(k.x, seam(fc))), k.y), 1.); return; }
  vec2 q = (uv - vec2(.68, .5)) * vec2(r.x / r.y, 1.);
  vec3 b = sqrt(bg * bg + pri * pri * .1 * exp(-dot(q, q) * 3.));
  o = vec4(b * (1. - c.a) + c.rgb, 1.); }`;
  const make = (type: number, text: string) => {
    const x = gl.createShader(type)!;
    gl.shaderSource(x, text);
    gl.compileShader(x);
    return x;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, "a");
  gl.linkProgram(p);
  gl.useProgram(p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  const b = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform2f(gl.getUniformLocation(p, "r"), w, h);
  gl.uniform3f(gl.getUniformLocation(p, "bg"), ...bg);
  gl.uniform3f(gl.getUniformLocation(p, "pri"), ...pri);
  gl.uniform1f(gl.getUniformLocation(p, "print"), q.print && !seen ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.finish();
  const err = gl.getError();
  if (err) throw new Error(`WebGL error ${err}`);
  const out = document.createElement("canvas");
  out.width = q.w;
  out.height = q.h;
  const [x0, y0, x1, y1] = q.crop ?? [0, 0, 1, 1];
  out.getContext("2d")!.drawImage(gl.canvas as HTMLCanvasElement, x0 * w, (1 - y1) * h, (x1 - x0) * w, (y1 - y0) * h, 0, 0, q.w, q.h);
  return { png: out.toDataURL("image/png"), ms: Math.round(performance.now() - t0), box: pass.pose!.box, told };
}

/** The colours of the menu's pictures: neighbours differ, and each suits its thing. */
const DRESS: Record<string, string[]> = {
  warm: ["#120b14", "#7c5cc4", "#f2a03d"], cool: ["#07121a", "#2f86b5", "#ffb27a"], rose: ["#160a12", "#d8557e", "#f4c98a"], green: ["#08130f", "#3aa77a", "#e9d08a"], red: ["#140809", "#c93b3b", "#f0b45c"],
};
const WEARS: Record<string, string> = {
  "paper-boat": "cool", peony: "rose", umbrella: "cool", crane: "cool", tree: "green", balloon: "warm", lantern: "warm", armillary: "warm", streetlamp: "warm", candles: "red", crescent: "cool", door: "warm",
  hourglass: "warm", "snow-globe": "cool", letter: "rose", tram: "cool", padlock: "red", television: "warm", microphone: "red", guitar: "red", turntable: "warm", "mirror-ball": "rose", heart: "rose", neon: "cool", keys: "warm",
};
let stage: { canvas: HTMLCanvasElement; r: StageRenderer } | null = null;
/** A model's picture for the menus (320 × 180, WebP): the whole stage, its own backdrop and the finish, open as in a chorus, in the middle. */
async function thumb(id: string): Promise<string> {
  const model = libraryModel(id)!;
  if (!stage) {
    const canvas = document.createElement("canvas");
    stage = { canvas, r: StageRenderer.create(canvas, { preserveDrawingBuffer: true, onError: (m) => console.error(m.slice(0, 600)) })! };
    stage.r.setSize(1280, 720);
  }
  const set = validateProgram(setSource(model.set));
  if (!set.ok) throw new Error(set.errors.join(" | "));
  const program = { key: programKey(set.code), code: set.code, sculpture: { ...model.sculpture, size: model.size ?? 1 } };
  await stage.r.ensureReady([], false, 30000, false, false, program);
  const [bg, primary, accent] = DRESS[WEARS[id] ?? "warm"].map(rgb);
  const request: RenderRequest = {
    current: {
      scene: "gradient", lookKey: "thumb",
      uniforms: { time: 20, clock: 20, bg, primary, accent, speed: 1, density: 1, intensity: 1, reactivity: 0.5, level: 0.3, bass: 0.3, onset: 0, beat: 0, beatIndex: 0, energy: 0.6, pulse: 0, seed: 5 },
      program: {
        ...program, songTime: 20, songProgress: 0.4, bar: 0, tempo: 2, master: 1, section: 0, sectionKind: 1, sectionEnergy: 0.6, sectionProgress: 0.5, mode: 2, params: [0.85, 0.7, 0.8, 0.7],
        ink: rgb("#f2f2f2"), palette: [bg, primary, accent, primary, accent, bg], zone: [0.1, -0.6, 0.9, 0], relation: 0, typeBox: [0, 0, 0, 0], typeAmt: 0,
      },
    } as RenderRequest["current"],
    previous: null, transition: null, clock: 20,
    finish: { glow: 0.55, mist: 0.3, shaft: 0.5, grade: 0.6, tint: accent, shadow: bg, lyricBox: [0, 0, 0, 0], lyricAmount: 0 } as RenderRequest["finish"],
  };
  stage.r.render(request);
  if (stage.r.sculptureFrom !== "blender") throw new Error(`${id}: drawn from ${stage.r.sculptureFrom ?? "nothing"}`);
  const out = document.createElement("canvas");
  out.width = 320;
  out.height = 180;
  const x = out.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.drawImage(stage.canvas, 0, 0, 320, 180);
  return out.toDataURL("image/webp", 0.82);
}

Object.assign(window, { shoot, thumb, thumbs: LIBRARY_IDS, holdBaked });
