// 音樂祭看板: the fragment programs, read as a strict GLSL ES 1.00 compiler would (the stage falls back to WebGL1,
// where a phone's driver forgives nothing). There is no compiler in the tests: this walks the tokens.

import { describe, expect, it } from "vitest";
import { POSTER_STYLES, type PosterStyle } from "../../poster/spec";
import { buildFragmentWithHeader } from "../scenes/common";
import { sculptureShader } from "../sculpture/shader";
import { EDGE_GLSL, HALF_AT, NOISE_GLSL, TORN } from "./edge";
import { POSTER_UNIFORMS, posterFragment, posterVertex, programStyle } from "./shader";

const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
const SOURCES = POSTER_STYLES.map((style): [PosterStyle, string] => [style, strip(posterFragment(style))]);
const each = it.each(SOURCES);
const words = (code: string) => code.match(/[A-Za-z_]\w*/g) ?? [];

/** GLSL ES 1.00 §3.7 and 3.00 §3.8: keywords these programs have no use for, and the words kept for the future. */
const RESERVED = new Set(
  (
    "attribute varying layout centroid flat smooth case default switch " +
    "asm class union enum typedef template this packed goto inline noinline volatile public static extern external interface long short double half fixed unsigned superp " +
    "input output hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 fvec4 uint uvec2 uvec3 uvec4 sampler1D sampler3D sampler1DShadow sampler2DShadow sampler2DRect sampler3DRect sampler2DRectShadow " +
    "sizeof cast namespace using coherent restrict readonly writeonly resource atomic_uint noperspective patch sample subroutine common partition active filter " +
    "image1D image2D image3D imageCube iimage2D uimage2D precise shared buffer"
  ).split(" "),
);
const TYPES = new Set("void bool int float vec2 vec3 vec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 mat2 mat3 mat4 sampler2D".split(" "));
/** The built-in functions of GLSL ES 1.00 without its extensions: no round(), tanh(), fwidth(), textureSize()… */
const BUILTIN = new Set(
  "radians degrees sin cos tan asin acos atan pow exp log exp2 log2 sqrt inversesqrt abs sign floor ceil fract mod min max clamp mix step smoothstep length distance dot cross normalize faceforward reflect refract matrixCompMult lessThan lessThanEqual greaterThan greaterThanEqual equal notEqual any all not".split(" "),
);
const CONTROL = new Set("if for while return break".split(" "));
/** Without the index of an array (which is checked by itself). */
const flat = (code: string) => code.replace(/\[\w+\]/g, "");

/** The arguments of every call of `name`. */
function calls(code: string, name: string): string[][] {
  const out: string[][] = [];
  for (const m of code.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))) {
    let depth = 1;
    let arg = "";
    const args: string[] = [];
    for (let i = m.index + m[0].length; i < code.length && depth > 0; i++) {
      const c = code[i];
      if (c === "(") depth++;
      if (c === ")") depth--;
      if (depth === 0) break;
      if (c === "," && depth === 1) {
        args.push(arg.trim());
        arg = "";
      } else arg += c;
    }
    out.push([...args, arg.trim()]);
  }
  return out;
}
/** The value of an expression of plain numbers (「0.25 - 0.004」), or null. */
function literal(expr: string): number | null {
  if (!/^[\d.\s+\-*/()]+$/.test(expr)) return null;
  const v: unknown = new Function(`return (${expr});`)();
  return typeof v === "number" ? v : null;
}
interface Fn {
  name: string;
  params: string[];
  body: string;
  at: number;
}
function functionsOf(code: string): Fn[] {
  const out: Fn[] = [];
  for (const m of code.matchAll(/\b(?:void|bool|int|float|vec[234]|mat[234])\s+(\w+)\s*\(([^)]*)\)\s*\{/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) depth += code[i] === "{" ? 1 : code[i] === "}" ? -1 : 0;
    out.push({ name: m[1], params: m[2].trim() ? m[2].split(",").map((p) => p.trim()) : [], body: code.slice(m.index + m[0].length, i - 1), at: m.index });
  }
  return out;
}

describe("posterFragment", () => {
  // (smoothstep with its first edge above its second is undefined in GLSL: right on one driver, empty on the next)
  each("%s: every smoothstep runs from the lower edge to the higher", (_style, code) => {
    const at = (edge: string) => {
      const js = edge.replace(/\.[xyzwrgb]{1,4}\b/g, "").replace(/[A-Za-z_]\w*(\s*\()?/g, (id, call) => (call ? ({ one: "one(", max: "Math.max(", min: "Math.min(", abs: "Math.abs(" }[id.replace(/\s*\($/, "")] ?? "half(") : id === "w" || id === "e" ? "0.01" : "0.3"));
      return Number(new Function("one", "half", `return (${js});`)(() => 0.01, () => 0.5));
    };
    const edges = calls(code, "smoothstep");
    expect(edges.length).toBeGreaterThan(0);
    for (const [lo, hi] of edges) expect(at(lo), `smoothstep(${lo}, ${hi}, …)`).toBeLessThan(at(hi));
  });

  it("compiles one program for the styles that share it, and no two programs are alike", () => {
    for (const [style, code] of SOURCES) expect(strip(posterFragment(programStyle(style))), style).toBe(code);
    const programs = new Set(POSTER_STYLES.map(programStyle));
    expect(programs.size).toBe(new Set(SOURCES.map(([, s]) => s)).size);
    expect(programs.size).toBeLessThan(POSTER_STYLES.length);
    expect(new Set(POSTER_UNIFORMS).size).toBe(POSTER_UNIFORMS.length);
  });

  each("%s: every bracket is closed, in order", (_, code) => {
    const open: string[] = [];
    for (const c of code) {
      if ("({[".includes(c)) open.push(c);
      else if (")}]".includes(c)) expect(open.pop()).toBe({ ")": "(", "}": "{", "]": "[" }[c]);
    }
    expect(open).toEqual([]);
  });

  each("%s: declares every uniform it reads, each once, and all of them are ones the renderer sets", (_, code) => {
    // (an array is asked for by the name of its first)
    const all = [...code.matchAll(/\buniform\s+\w+\s+(\w+)(\[\d+\])?\s*;/g)].map((m) => ({ name: m[1], asked: m[2] ? `${m[1]}[0]` : m[1] }));
    const declared = all.map((u) => u.name);
    expect(new Set(declared).size).toBe(declared.length);
    expect(all.map((u) => u.asked).filter((u) => !(POSTER_UNIFORMS as readonly string[]).includes(u))).toEqual([]);
    expect(POSTER_UNIFORMS.filter((u) => !all.some((x) => x.asked === u))).toEqual([]);
    const read = new Set(words(code).filter((w) => /^u[A-Z]/.test(w)));
    expect([...read].filter((u) => !declared.includes(u))).toEqual([]);
    // a uniform is read, never written, and no local hides one
    for (const u of declared) expect(code, u).not.toMatch(new RegExp(`\\b${u}(\\.\\w+)?\\s*[-+*/]?=(?!=)`));
  });

  each("%s: no reserved word, no name GL keeps for itself", (_, code) => {
    const used = new Set(words(code));
    expect([...used].filter((w) => RESERVED.has(w))).toEqual([]);
    expect([...used].filter((w) => w.includes("__") || w.startsWith("webgl_") || (w.startsWith("gl_") && w !== "gl_FragCoord"))).toEqual([]);
    // the output and the texture call go through the header, so the body compiles as both versions
    for (const w of ["texture", "texture2D", "gl_FragColor", "outColor", "precision"]) expect(used.has(w), w).toBe(false);
    expect(code).not.toContain("#");
  });

  it.each(SOURCES)("%s: with its header, a program of its version from the first line, in ASCII but for its comments", (style, code) => {
    expect(code).toMatch(/^[\x20-\x7e\n\t]*$/);
    expect(buildFragmentWithHeader(posterFragment(style), true).startsWith("#version 300 es\n")).toBe(true);
    const one = buildFragmentWithHeader(posterFragment(style), false);
    expect(one).not.toContain("#version");
    expect(one).toContain("#define FRAG gl_FragColor");
  });

  each("%s: smoothstep and clamp never get equal or reversed edges written as numbers", (_, code) => {
    for (const [a, b] of calls(code, "smoothstep")) {
      expect(a.replace(/\s/g, ""), a).not.toBe(b.replace(/\s/g, ""));
      const [x, y] = [literal(a), literal(b)];
      if (x != null && y != null) expect(x, `smoothstep(${a}, ${b})`).toBeLessThan(y);
      // 「e - w, e + w」 and 「-w, w」: the same two terms, the lower first
      const lo = /^(.+) - (.+)$/.exec(a);
      const hi = /^(.+) ([+-]) (.+)$/.exec(b);
      if (lo && hi && lo[1] === hi[1] && lo[2] === hi[3]) expect(hi[2], `smoothstep(${a}, ${b})`).toBe("+");
    }
    for (const [, a, b] of calls(code, "clamp")) {
      const [x, y] = [literal(a), literal(b)];
      if (x != null && y != null) expect(x, `clamp(…, ${a}, ${b})`).toBeLessThanOrEqual(y);
    }
    for (const c of ["smoothstep", "mix", "clamp"]) for (const args of calls(code, c)) expect(args, `${c}(${args.join(", ")})`).toHaveLength(3);
  });

  each("%s: arrays only as ES 1.00 reads them, no operators or loops it lacks", (_, code) => {
    // (uniform arrays, whose index is a number or the counter of the very loop it stands in, both inside the array)
    const sizes = new Map([...code.matchAll(/\buniform\s+vec4\s+(\w+)\[(\d+)\]\s*;/g)].map((m) => [m[1], Number(m[2])]));
    const body = code.replace(/\buniform\s+vec4\s+\w+\[\d+\]\s*;/g, " ");
    expect(body.replace(/\b\w+\[\w+\]/g, " ")).not.toMatch(/[[\]]/);
    for (const fn of functionsOf(body))
      for (const m of fn.body.matchAll(/\b(\w+)\[(\w+)\]/g)) {
        const size = sizes.get(m[1]);
        expect(size, m[0]).toBeDefined();
        const upTo = /^\d+$/.test(m[2]) ? Number(m[2]) + 1 : Number(new RegExp(`for \\(int ${m[2]} = 0; ${m[2]} < (\\d+);`).exec(fn.body)?.[1]);
        expect(upTo, `${fn.name}: ${m[0]}`).toBeLessThanOrEqual(size!);
      }
    expect(code).not.toMatch(/%|<<|>>|~|\^(?!\^)|(?<!&)&(?!&)|(?<!\|)\|(?!\|)/);
    expect(code).not.toMatch(/\bwhile\b|\bdo\b|\bstruct\b|\bconst\s+\w+\s+\w+\s*\[/);
    const loops = code.match(/\bfor\s*\([^)]*\)/g) ?? [];
    for (const l of loops) {
      const m = /^for \(int (\w+) = 0; \1 < (\d+); \1\+\+\)$/.exec(l);
      expect(m, l).not.toBeNull();
      expect(Number(m![2])).toBeLessThanOrEqual(48);
    }
  });

  each("%s: numbers are written as floats, ints only count loops (ES 1.00 converts nothing)", (_, code) => {
    const rest = flat(code).replace(/\bfor\s*\([^)]*\)/g, " ");
    expect(rest.match(/(?<![\w.])\d+(?![\w.])/g) ?? []).toEqual([]);
    expect(rest.match(/\d(?:\.\d*)?[fFuU]\b/g) ?? []).toEqual([]);
    // the counter is used through float() alone
    const counters = [...code.matchAll(/\bfor\s*\(int (\w+)/g)].map((m) => m[1]);
    for (const fn of functionsOf(code)) {
      const mine = counters.filter((c) => new RegExp(`for\\s*\\(int ${c}\\b`).test(fn.body));
      const inside = flat(fn.body).replace(/\bfor\s*\([^)]*\)/g, " ").replace(/\bfloat\(\w+\)/g, " ");
      // (`i` is also a vector in vnoise, which has no loop)
      for (const c of mine) expect(inside, `${fn.name}: ${c}`).not.toMatch(new RegExp(`(?<![\\w.])${c}(?!\\w)`));
    }
  });

  each("%s: calls only what exists and is written above, with as many arguments as it takes, and never itself", (_, code) => {
    const fns = functionsOf(code);
    const names = fns.map((f) => f.name);
    expect(names).toContain("sheet");
    expect(names.at(-1)).toBe("main");
    expect(new Set(names).size).toBe(names.length);
    // a function of our own must not take a built-in's name (ES 3.00 refuses it)
    expect(names.filter((n) => BUILTIN.has(n) || TYPES.has(n))).toEqual([]);
    for (const fn of fns) {
      for (const m of fn.body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
        const name = m[1];
        if (BUILTIN.has(name) || TYPES.has(name) || CONTROL.has(name) || name === "TEX") continue;
        const target = fns.find((f) => f.name === name);
        expect(target, `${fn.name} calls ${name}`).toBeDefined();
        expect(target!.at, `${fn.name} calls ${name}`).toBeLessThan(fn.at);
      }
      for (const other of fns.filter((f) => f.at < fn.at)) for (const args of calls(fn.body, other.name)) expect(args.filter(Boolean).length, `${fn.name} → ${other.name}(${args.join(", ")})`).toBe(other.params.length);
      for (const args of calls(fn.body, "TEX")) expect(args).toHaveLength(2);
      if (fn.name !== "main") expect(fn.body, fn.name).toMatch(/return [^;]+;\s*$/);
    }
    expect(fns.at(-1)!.body).toMatch(/\bFRAG = /);
  });

  each("%s: every name is declared before it is read", (_, code) => {
    const globals = new Set([...code.matchAll(/\b(?:uniform|VARY)\s+\w+\s+(\w+)/g)].map((m) => m[1]));
    const fns = functionsOf(code);
    for (const fn of fns) {
      const known = new Set([...globals, ...fns.map((f) => f.name), "gl_FragCoord", "FRAG", "TEX", "VARY", "true", "false", "else", "float", ...fn.params.map((p) => p.split(/\s+/).at(-1)!)]);
      // swizzles are not names
      for (const m of fn.body.replace(/\.[a-z]\w*/g, " ").matchAll(/(?:\b(void|bool|int|float|vec[234]|mat[234])\s+)?\b([A-Za-z_]\w*)/g)) {
        if (m[1]) known.add(m[2]);
        else if (!known.has(m[2]) && !BUILTIN.has(m[2]) && !TYPES.has(m[2]) && !CONTROL.has(m[2])) expect.fail(`${fn.name} reads ${m[2]} before it is declared`);
      }
    }
  });
});

describe("posterVertex", () => {
  const VARIANTS: [string, boolean, boolean][] = [
    ["WebGL 2", true, true],
    ["WebGL 1", false, true],
    ["WebGL 1 whose vertex stage reads no texture", false, false],
  ];

  it.each(VARIANTS)("%s: hands the fragment stage what it declares, and nothing GL keeps for itself", (_, gl2, fetch) => {
    const src = posterVertex(gl2, fetch);
    expect(src.startsWith("#version 300 es\n")).toBe(gl2);
    const code = strip(src).replace(/^#.*$/gm, " ");
    expect(code).toMatch(/^[\x20-\x7e\n\t]*$/);
    expect(code).toMatch(/\bATTR vec2 aPos;/);
    const out = [...code.matchAll(/\bVARY\s+(\w+ \w+);/g)].map((m) => m[1]);
    for (const [style, fragment] of SOURCES) expect([...fragment.matchAll(/\bVARY\s+(\w+ \w+);/g)].map((m) => m[1]), style).toEqual(out);
    for (const o of out) expect(code, o).toMatch(new RegExp(`\\b${o.split(" ")[1]} = `));
    const used = [...new Set(words(code))];
    expect(used.filter((w) => RESERVED.has(w))).toEqual([]);
    // (a variable named like a built-in function hides it: refused by some drivers)
    expect([...code.matchAll(/\b(?:bool|int|float|vec[234])\s+(\w+)\s*=/g)].map((m) => m[1]).filter((n) => BUILTIN.has(n))).toEqual([]);
    // the picture is the only uniform both stages share: numbers have another precision in each, and one shared would not link
    expect([...code.matchAll(/\buniform\s+(\w+ \w+);/g)].map((m) => m[1])).toEqual(fetch ? ["sampler2D uPhoto"] : []);
    expect(code.replace(/\bfor\s*\([^)]*\)/g, " ").match(/(?<![\w.])\d+(?![\w.])/g) ?? []).toEqual([]);
  });
});

describe("what the music does to a picture that is printed", () => {
  it("never leaves a photograph smaller than its part of the wall, in quiet music either", () => {
    // (uZoom is below 1 there: the ground would stand round the photograph like a frame)
    for (const [style, src] of SOURCES) expect(src.replace(/\s+/g, " "), style).toContain("vec2 fit = uPhotoFit / max(uZoom.x * uCut.x, 1.0);");
  });
  it("parts two prints by the paper they lie on", () => {
    // (on a street sign that is the board's, not the wall's own ground: the line would have the colour of the prints)
    for (const [style, src] of SOURCES) {
      const lines = src.split("\n").filter((l) => /- part\)/.test(l));
      expect(lines.length, style).toBe(2);
      for (const l of lines) expect(l, style).toMatch(/mix\(col, uPart, /);
    }
  });
  it("keeps the four arrows of an empty street sign apart on a narrow board, a hit's heavier ones too", () => {
    const src = posterFragment("showtime");
    const body = src.slice(src.indexOf("float chevrons("), src.indexOf("vec3 sheet("));
    const of = (name: string) => Number(new RegExp(`float ${name} = (?:max\\(min\\()?([\\d.]+) \\* `).exec(body)?.[1]);
    const [half, broad, heavy] = [of("half_"), of("broad"), of("heavy")];
    const room = Number(/\* broad, ([\d.]+) \* step_/.exec(body)![1]);
    expect([half, broad, heavy, room].every((x) => x > 0)).toBe(true);
    expect(body).toContain("float size = min(h.y, (h.x - 0.13) / 1.6);");
    // (the boards of 1024x768, 1280x1024, 1920x1200 and 1920x1080, from the lowest to the tallest)
    for (const [w, h] of [[0.36, 0.3], [0.45, 0.3], [0.45, 0.38], [0.576, 0.3], [0.576, 0.38], [0.64, 0.3], [0.64, 0.38]]) {
      const size = Math.min(h, (w - 0.13) / 1.6);
      const step = (w - 0.13 - (half + broad) * size) / 3;
      const more = Math.max(Math.min(heavy * broad * size, room * step) - broad * size, 0);
      expect(step - broad * size, `${w} ${h}`).toBeGreaterThan(0.02);
      expect(more, `${w} ${h}`).toBeGreaterThan(0.01);
    }
  });
});

describe("the edge of the paper under the picture", () => {
  it("is one formula for the sheet and for the model that is printed on it", () => {
    const shape = posterFragment("print");
    // (its numbers are the ones `posterFrame` hands the model's pass)
    expect(shape).toContain(`if (uShape < 2.5) return ${HALF_AT} - q.x;`);
    expect(shape).toContain("return (uLean.x * q.y + uLean.y - q.x) / sqrt(1.0 + uLean.x * uLean.x);");
    const torn = posterFragment("collage");
    expect(torn).toContain("float s = floor(uVary.x * 91.0);");
    expect(torn).toMatch(new RegExp(`tear\\(q, normalize\\(vec2\\(-1\\.0, ${TORN.lean}0* \\* \\(uVary\\.y - 0\\.5\\)\\)\\), -${TORN.at}0*, s, uPrint\\)`));
    for (const src of [shape, torn, sculptureShader(true).fs, sculptureShader(false).fs]) {
      expect(src).toContain(NOISE_GLSL);
      expect(src.split(EDGE_GLSL)).toHaveLength(2);
      expect(src.match(/\bfloat tear\(/g)).toHaveLength(1);
    }
  });
});
