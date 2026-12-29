// 立體主角 (round 41): the model format and its limits, the meshes (closed solids face outward, normals
// are unit vectors), the framing (never into the words), what the CPU probe sees, and the program that
// carries a model.

import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { IMAGERY_FAMILIES } from "@/lib/server/designer/lexicon/imagery";
import { normalizeSceneProgram } from "../program/model";
import { probeSceneProgram } from "../program/probe";
import { blendProgramDraw, sameProgram } from "../program/runtime";
import { validateProgram } from "../program/validate";
import type { ProgramDraw } from "../gl/renderer";
import type { SectionKind } from "../../types";
import { composeSculptureProgram, sculptureSections } from "./compose";
import { SCULPTURE_DOC } from "./doc";
import { scissorOf, toneKey } from "./gl";
import { LIBRARY_IDS, MODELS, libraryModel } from "./library";
import { invert, mul, placed, point } from "./math";
import { buildMesh, sculptureMesh, triangulate, VERTEX_FLOATS } from "./mesh";
import { LIT, LIT_ROOM, openOf, poseSculpture, stageRoom, SWING_MOST, swingOf, type PoseInput, type SculpturePose } from "./pose";
import { rasterSculpture } from "./raster";
import { SETS, setSource } from "./sets";
import { FLOOR_UNIFORMS, floorShader, SCULPTURE_UNIFORMS, sculptureShader } from "./shader";
import { LIMITS, parseSculpture, type Sculpture } from "./spec";
import { normalizeStored, sculptureKey, storedSculpture } from "./stored";

const parse = (parts: unknown[], more: Record<string, unknown> = {}): Sculpture => {
  const p = parseSculpture({ name: "測試", materials: { a: { color: "pri", kind: "satin", tone: 0.5 } }, parts, ...more });
  if (!p.ok) throw new Error(p.errors.join("；"));
  return p.sculpture;
};
const LEFT = [0.07, 0.26, 0.5, 0.86];
const RIGHT = [0.5, 0.26, 0.93, 0.86];
const pose = (more: Partial<PoseInput> = {}): PoseInput => ({ time: 12, open: 0.85, light: 0.8, turn: 0, songProgress: 0.4, pulse: 0, zone: LEFT, aspect: 16 / 9, ...more });
const COLORS = { bg: [0.05, 0.04, 0.08] as [number, number, number], pri: [0.45, 0.35, 0.8] as [number, number, number], acc: [0.95, 0.6, 0.25] as [number, number, number], ink: [0.95, 0.95, 0.95] as [number, number, number], palette: [] };

describe("the format", () => {
  it("reads an object or its JSON text, fills the defaults and clamps the numbers", () => {
    const text = JSON.stringify({ name: "球", parts: [{ shape: "sphere", r: 900, at: [0, 1e9, 0] }], camera: { yaw: 9999 } });
    const p = parseSculpture(text);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.sculpture.parts[0]).toMatchObject({ shape: "sphere", r: 12, at: [0, 12, 0], mat: "main", repeat: [], move: [], aside: false });
    expect(p.sculpture.camera.yaw).toBe(180);
    expect(p.sculpture.floor).toBe("mirror");
  });

  it("refuses what it cannot build, and says what is wrong in words a designer can act on", () => {
    const errors = (v: unknown) => { const p = parseSculpture(v); return p.ok ? [] : p.errors; };
    expect(errors("{ not json")[0]).toContain("JSON");
    expect(errors(null)[0]).toContain("物件");
    expect(errors({ parts: [] })[0]).toContain("零件");
    expect(errors({ parts: [{ shape: "teapot" }] })[0]).toContain("teapot");
    expect(errors({ parts: [{ shape: "lathe", profile: [[1, 1]] }] })[0]).toContain("profile");
    expect(errors({ materials: { a: {} }, parts: [{ shape: "box", mat: "gold" }] })[0]).toContain("gold");
    expect(errors({ parts: [{ shape: "box", group: "arm" }] })[0]).toContain("arm");
    expect(errors({ groups: [{ id: "a", parent: "b" }, { id: "b" }], parts: [{ shape: "box" }] })[0]).toContain("parent");
    expect(errors({ parts: Array.from({ length: LIMITS.parts + 1 }, () => ({ shape: "box" })) })[0]).toContain(String(LIMITS.parts));
    expect(errors({ parts: [{ shape: "box", repeat: [{ kind: "line", n: 200 }, { kind: "line", n: 200 }] }] })[0]).toContain(String(LIMITS.copies));
    expect(errors({ parts: [{ shape: "box", repeat: { kind: "line", n: LIMITS.movers + 1 }, move: { kind: "bob" } }] })[0]).toContain(String(LIMITS.movers));
    expect(errors(`{"parts":"${"x".repeat(LIMITS.chars)}"}`)[0]).toContain("太長");
  });

  it("numbers that are not numbers never reach the mesh", () => {
    const s = parse([{ shape: "tube", path: [[0, 0, 0], ["x", 1, 2], [0, NaN, 0], [1, 1, 1]], r: "wide" }, { shape: "box", size: [null, 1, 1], rot: [Infinity, 0, 0] }]);
    expect([...sculptureMesh(s).vertices].every(Number.isFinite)).toBe(true);
  });

  it("the sample Claude reads is a valid model", () => {
    const line = SCULPTURE_DOC.split("\n").find((l) => l.startsWith("範例："))!;
    const p = parseSculpture(line.slice(3));
    expect(p.ok ? [] : p.errors).toEqual([]);
  });
});

describe("the meshes", () => {
  const solids: [string, Record<string, unknown>][] = [
    ["box", { shape: "box", size: [1, 2, 0.5], bevel: 0.1 }],
    ["sharp box", { shape: "box", size: [1, 2, 0.5], bevel: 0 }],
    ["sphere", { shape: "sphere", r: 0.7 }],
    ["cylinder", { shape: "cylinder", r: 0.5, h: 1.2 }],
    ["cone", { shape: "cylinder", r: 0.5, top: 0, h: 1.2 }],
    ["torus", { shape: "torus", r: 0.8, tube: 0.2 }],
    ["lathe", { shape: "lathe", profile: [[0, 0], [0.5, 0], [0.7, 0.5], [0.3, 1], [0, 1.1]] }],
    ["lathe written top down", { shape: "lathe", profile: [[0, 1.1], [0.3, 1], [0.7, 0.5], [0.5, 0], [0, 0]] }],
    ["tube", { shape: "tube", path: [[0, 0, 0], [0.5, 0.5, 0], [0.5, 1, 0.5]], r: 0.1 }],
    ["extrusion", { shape: "extrude", outline: [[0, 0], [2, 0], [2, 1], [1, 0.4], [0, 1]], depth: 0.4, bevel: 0.05 }],
    ["mirrored copy", { shape: "cylinder", r: 0.5, h: 1, at: [1, 0, 0], repeat: { kind: "mirror", axis: "x" } }],
  ];
  it.each(solids)("a %s is closed and faces outward", (_, part) => {
    const m = sculptureMesh(parse([part]));
    const V = m.vertices;
    // signed volume by the divergence theorem: positive only when the triangles wind outward all round
    let volume = 0;
    let against = 0;
    for (let i = 0; i < m.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => m.indices[i + k] * VERTEX_FLOATS).map((o) => [V[o], V[o + 1], V[o + 2]]);
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      volume += (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
      const o = m.indices[i] * VERTEX_FLOATS;
      if (Math.hypot(n[0], n[1], n[2]) > 1e-7 && n[0] * V[o + 3] + n[1] * V[o + 4] + n[2] * V[o + 5] < -1e-9) against++;
    }
    expect(volume).toBeGreaterThan(0.005);
    expect(against / (m.indices.length / 3)).toBeLessThan(0.02);
  });

  it("normals are unit vectors and ambient light stays between 0 and 1, creases darker than open faces", () => {
    const m = sculptureMesh(parse([{ shape: "box", size: [2, 0.2, 2], at: [0, 0.1, 0] }, { shape: "box", size: [0.4, 1.4, 0.4], at: [0, 0.9, 0] }]));
    const V = m.vertices;
    let low = 1;
    let high = 0;
    for (let i = 0; i < V.length; i += VERTEX_FLOATS) {
      expect(Math.hypot(V[i + 3], V[i + 4], V[i + 5])).toBeCloseTo(1, 4);
      low = Math.min(low, V[i + 6]);
      high = Math.max(high, V[i + 6]);
    }
    expect(low).toBeGreaterThanOrEqual(0);
    expect(high).toBeLessThanOrEqual(1);
    expect(high - low).toBeGreaterThan(0.3);
  });

  it("neither glass nor what drifts beside the subject leaves a stain of shade on it", () => {
    const table = { shape: "box", size: [2, 0.2, 2], at: [0, 1, 0] };
    const shade = (over: Record<string, unknown>[]) => {
      const m = sculptureMesh(parse([table, ...over], { floor: "none", materials: { a: { color: "pri", kind: "satin", tone: 0.5 }, pane: { color: "pri", kind: "glass", tone: 0.5 } } }));
      const first = m.nodes.find((n) => !n.aside && !n.glass)!;
      return Math.min(...Array.from(m.indices.slice(first.first, first.first + first.count), (v) => m.vertices[v * VERTEX_FLOATS + 6]));
    };
    const over = { shape: "box", size: [1.8, 0.1, 1.8], at: [0, 1.25, 0] };
    const alone = shade([]);
    expect(shade([over])).toBeLessThan(alone - 0.2);
    expect(shade([{ ...over, aside: true }])).toBe(alone);
    expect(shade([{ ...over, mat: "pane" }])).toBeGreaterThan(shade([over]) + 0.2);
  });

  it("a concave outline is filled exactly (no triangle spills into the bay)", () => {
    const L: [number, number][] = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]];
    const t = triangulate(L);
    let area = 0;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [L[t[i]], L[t[i + 1]], L[t[i + 2]]];
      area += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    expect(area).toBeCloseTo(5, 9);
  });

  it("the matrix helpers invert what they place", () => {
    const m = placed([1, 2, 3], [20, -40, 60], [2, 0.5, 1.5]);
    const back = point(mul(invert(m), m), 0.3, -0.7, 1.9);
    [0.3, -0.7, 1.9].forEach((x, i) => expect(back[i]).toBeCloseTo(x, 9));
  });

  it("one that is built a little at a time, between a wall's frames, is the one that is built at once (round 47)", () => {
    const { sculpture } = libraryModel("door")!;
    const again = (): Sculpture => ({ ...sculpture, parts: [...sculpture.parts] });
    const [slowly, begun] = [again(), again()];
    let times = 1;
    while (!buildMesh(slowly, 0)) times++;
    expect(times).toBeGreaterThan(50);
    // (one that is needed now is finished now)
    for (let i = 0; i < 40; i++) expect(buildMesh(begun, 0)).toBe(false);
    const once = sculptureMesh(sculpture);
    for (const mesh of [sculptureMesh(slowly), sculptureMesh(begun)]) {
      expect(mesh).not.toBe(once);
      expect(Buffer.from(mesh.vertices.buffer).equals(Buffer.from(once.vertices.buffer))).toBe(true);
      expect(Buffer.from(mesh.indices.buffer).equals(Buffer.from(once.indices.buffer))).toBe(true);
      expect({ ...mesh, vertices: 0, indices: 0 }).toEqual({ ...once, vertices: 0, indices: 0 });
    }
  });
});

describe("the library", () => {
  it("has a name, a sentence, a thumbnail, known images and a backdrop for every model", () => {
    const families = new Set(IMAGERY_FAMILIES.map((f) => f.id));
    expect(new Set(MODELS.map((m) => m.name)).size).toBe(MODELS.length);
    for (const m of MODELS) {
      expect(m.note.length, m.id).toBeGreaterThan(10);
      expect(m.imagery.filter((i) => !families.has(i)), m.id).toEqual([]);
      expect(SETS as readonly string[]).toContain(m.set);
      expect(existsSync(path.join(process.cwd(), "public", "sculptures", `${m.id}.webp`)), m.id).toBe(true);
    }
  });

  it("answers most of the images a lyric can hold", () => {
    const covered = new Set(MODELS.flatMap((m) => m.imagery));
    expect(IMAGERY_FAMILIES.filter((f) => !covered.has(f.id)).map((f) => f.id)).toEqual([]);
  });

  it.each([...LIBRARY_IDS])("%s builds inside the limits, keeps clear of the words, and something opens or lights up in a chorus", (id) => {
    const s = libraryModel(id)!.sculpture;
    const mesh = sculptureMesh(s);
    expect(mesh.triangles).toBeGreaterThan(20);
    expect(mesh.triangles).toBeLessThan(LIMITS.triangles);
    expect(mesh.vertices.every(Number.isFinite)).toBe(true);
    expect(s.materials[mesh.materials[0]]).toBeTruthy();
    for (const [zone, aspect] of [[LEFT, 16 / 9], [RIGHT, 16 / 9], [[0.07, 0.54, 0.93, 0.9], 9 / 16], [[0.07, 0.16, 0.93, 0.5], 9 / 16], [LEFT, 32 / 9]] as [number[], number][])
      for (const [open, turn, songProgress] of [[0.3, 0, 0.1], [0.55, 0, 0.3], [0.85, 0, 0.5], [0.5, 1, 0.7], [1, 0, 1]]) {
        const p = poseSculpture(s, pose({ zone, aspect, open, turn, songProgress }));
        const [x0, y0, x1, y1] = p.box;
        const beside = x1 <= zone[0] + 0.001 || x0 >= zone[2] - 0.001 || y1 <= zone[1] + 0.001 || y0 >= zone[3] - 0.001;
        expect(beside, `${id} ${zone} open ${open}: ${p.box.map((v) => v.toFixed(3))}`).toBe(true);
        expect(p.nodes.every((m) => [...m].every(Number.isFinite))).toBe(true);
      }
    const small = poseSculpture(s, pose({ open: 0.3 })).box;
    const tall = poseSculpture(s, pose({ open: 0.85 })).box;
    expect((tall[2] - tall[0]) * (tall[3] - tall[1])).toBeGreaterThan((small[2] - small[0]) * (small[3] - small[1]) * 1.2);
  });
});

describe("the pose", () => {
  it("in a louder section's first bar its light and its framing are there, and its parts come after them (round 47)", () => {
    const s = parse([{ shape: "box" }, { shape: "box", group: "lid" }], { groups: [{ id: "lid", at: [0, 1, 0], move: { kind: "open", at: [0, 1, 0] } }] });
    const quiet = poseSculpture(s, pose({ open: 0.3 }));
    const loud = poseSculpture(s, pose({ open: 0.9 }));
    const light = (p: typeof loud) => [p.key, p.keyPower, p.rimPower, p.fill, p.glow];
    const first = poseSculpture(s, pose({ open: 0.9, parts: 0 }));
    expect(first.nodes).toEqual(quiet.nodes);
    expect(light(first)).toEqual(light(loud));
    expect(first.box).toEqual(loud.box);
    expect(first.viewProj).toEqual(loud.viewProj);
    // (cut to: framed for the chorus while its light is still on the way there)
    const cut = poseSculpture(s, pose({ open: 0.5, frame: 0.9, parts: 0 }));
    expect(cut.box).toEqual(loud.box);
    expect(light(cut)).toEqual(light(poseSculpture(s, pose({ open: 0.5 }))));
    expect(poseSculpture(s, pose({ open: 0.9, parts: 1 }))).toEqual(loud);
  });

  it("opening moves take their turns: the lid first, then what it frees", () => {
    const s = parse([{ shape: "box", group: "lid" }, { shape: "box", group: "page" }], {
      groups: [{ id: "lid", at: [0, 1, 0], move: { kind: "open", at: [0, 1, 0], end: 0.4 } }, { id: "page", at: [2, 1, 0], move: { kind: "open", at: [0, 1, 0], begin: 0.4 } }],
    });
    const lift = (open: number) => poseSculpture(s, pose({ open })).nodes.map((m) => Math.round(m[13] * 100) / 100);
    expect(lift(0.3)).toEqual([0, 0]);
    // 0.516 is where the section is 40 % open
    expect(lift(0.516)).toEqual([1, 0]);
    expect(lift(0.85)).toEqual([1, 1]);
  });

  it("is a pure function of the moment, and nothing jumps between two frames or at a section's edge", () => {
    const s = libraryModel("armillary")!.sculpture;
    expect(poseSculpture(s, pose())).toEqual(poseSculpture(s, pose()));
    for (const t of [3, 40, 95.5]) {
      const a = poseSculpture(s, pose({ time: t, songProgress: t / 200 }));
      const b = poseSculpture(s, pose({ time: t + 1 / 60, songProgress: (t + 1 / 60) / 200 }));
      a.box.forEach((v, i) => expect(Math.abs(v - b.box[i])).toBeLessThan(0.002));
      a.eye.forEach((v, i) => expect(Math.abs(v - b.eye[i])).toBeLessThan(0.02));
    }
  });

  it("律動: an accent turns it to another angle, and it is framed as it leans, never into the words", () => {
    const rest = pose();
    const room = stageRoom(rest.zone, rest.aspect);
    for (const id of LIBRARY_IDS) {
      const s = libraryModel(id)!.sculpture;
      const still = poseSculpture(s, rest);
      expect(poseSculpture(s, { ...rest, strike: null })).toEqual(still);
      for (const strike of [[9, 3, 2.4], [-9, -3, -2.4]] as [number, number, number][]) {
        const struck = poseSculpture(s, { ...rest, strike });
        expect(struck.eye).not.toEqual(still.eye);
        expect(struck.box[0]).toBeGreaterThan(room.x0 - 1e-6);
        expect(Math.hypot(...struck.eye.map((x, k) => x - struck.centre[k]))).toBeCloseTo(Math.hypot(...still.eye.map((x, k) => x - still.centre[k])), 6);
      }
    }
    // the outline it is framed by is the one that is drawn (one tall box, nothing that spins)
    const s = parse([{ shape: "box", size: [1, 3, 0.4] }]);
    const p = poseSculpture(s, { ...rest, strike: [9, 3, 2.4] });
    const drawn = sculptureMesh(s).nodes.flatMap((n, i) => n.hull.map((h) => point(p.nodes[i], h[0], h[1], h[2]))).map(([x, y, z]) => {
      const at = (row: number) => p.viewProj[row] * x + p.viewProj[4 + row] * y + p.viewProj[8 + row] * z + p.viewProj[12 + row];
      return [0.5 + (0.5 * at(0)) / at(3), 0.5 + (0.5 * at(1)) / at(3)];
    });
    expect(Math.min(...drawn.map((q) => q[0]))).toBeCloseTo(p.box[0], 5);
    expect(Math.max(...drawn.map((q) => q[1]))).toBeCloseTo(p.box[3], 5);
  });

  it("律動: the beat swings what can sway to one side and to the other, and nothing else; it is framed as it hangs", () => {
    const s = parse([{ shape: "box", group: "lantern" }, { shape: "box", at: [2, 0, 0] }], { groups: [{ id: "lantern", at: [0, 2, 0], move: { kind: "sway", axis: [0, 0, 1], amount: 2, period: 9 } }] });
    const rest = pose();
    const still = poseSculpture(s, { ...rest, dance: null });
    expect(poseSculpture(s, rest)).toEqual(still);
    const lean = (sway: number) => { const m = poseSculpture(s, { ...rest, dance: { sway, low: 0, high: 0 } }).nodes[0]; return (Math.atan2(m[1], m[0]) * 180) / Math.PI; };
    // (as far as it sways by itself and up to three times that: a slight one would not be seen)
    expect(swingOf(2)).toBe(6);
    expect(swingOf(0.5)).toBe(1.5);
    expect(swingOf(12)).toBe(12);
    expect(lean(1) - lean(0)).toBeCloseTo(6, 6);
    expect(lean(-0.5) - lean(0)).toBeCloseTo(-3, 6);
    const over = poseSculpture(s, { ...rest, dance: { sway: 1, low: 0, high: 0 } });
    expect(over.nodes[1]).toEqual(still.nodes[1]);
    // the camera that frames it does not take the swing back
    expect(over.viewProj).toEqual(still.viewProj);
    expect(over.eye).toEqual(still.eye);
    for (const id of LIBRARY_IDS) {
      const m = libraryModel(id)!.sculpture;
      for (const sway of [1, -1]) expect(poseSculpture(m, { ...rest, dance: { sway, low: 1, high: 1 } }).viewProj, id).toEqual(poseSculpture(m, rest).viewProj);
    }
  });

  it("律動: however long a thing hangs, the beat carries no point of it farther than SWING_MOST across the wall; what stays within that swings as it did", () => {
    // where a point of the model is on the wall, in heights of the wall
    const at = (p: SculpturePose, aspect: number, node: number, h: readonly number[]) => {
      const [x, y, z] = point(p.nodes[node], h[0], h[1], h[2]);
      const c = (row: number) => p.viewProj[row] * x + p.viewProj[4 + row] * y + p.viewProj[8 + row] * z + p.viewProj[12 + row];
      return [((0.5 * c(0)) / c(3)) * aspect, (0.5 * c(1)) / c(3)];
    };
    const across = (s: Sculpture, more: Partial<PoseInput> = {}) => {
      const q = pose(more);
      const [a, b] = [-1, 1].map((sway) => poseSculpture(s, { ...q, dance: { sway, low: 0, high: 0 } }));
      let most = 0;
      sculptureMesh(s).nodes.forEach((n, i) => {
        if (n.aside) return;
        for (const h of n.hull) {
          const [u, v] = [at(a, q.aspect, i, h), at(b, q.aspect, i, h)];
          most = Math.max(most, Math.hypot(u[0] - v[0], u[1] - v[1]));
        }
      });
      return most;
    };
    const held: string[] = [];
    for (const id of LIBRARY_IDS) {
      const s = libraryModel(id)!.sculpture;
      for (const more of [{}, { open: 0.3 }, { time: 40, zone: RIGHT, songProgress: 0.8 }, { zone: [0.07, 0.54, 0.93, 0.9], aspect: 9 / 16 }, { aspect: 32 / 9 }]) {
        const most = across(s, more);
        // (it is measured from the middle to one side; what turns towards the eye goes a little farther to the other)
        expect(most, id).toBeLessThan(SWING_MOST * 1.1);
        if (most > SWING_MOST * 0.95) held.push(id);
      }
    }
    // (the large ones reach it, the others are left alone)
    for (const id of ["lantern", "letter", "crane", "balloon"]) expect(held).toContain(id);
    for (const id of ["neon", "candles"]) expect(held).not.toContain(id);
    // a tall lamp on a long cord leans less than its own six degrees, and still as far to one side as to the other
    const tall = parse([{ shape: "box", size: [1, 5, 1], at: [0, -3, 0], group: "lamp" }], { groups: [{ id: "lamp", at: [0, 6, 0], move: { kind: "sway", axis: [0, 0, 1], amount: 2, period: 9 } }] });
    const lean = (sway: number) => { const m = poseSculpture(tall, pose({ dance: { sway, low: 0, high: 0 } })).nodes[0]; return (Math.atan2(m[1], m[0]) * 180) / Math.PI; };
    expect(lean(1) - lean(0)).toBeGreaterThan(1);
    expect(lean(1) - lean(0)).toBeLessThan(5);
    expect(lean(0.5) - lean(0)).toBeCloseTo((lean(1) - lean(0)) / 2, 6);
    expect(lean(-1) - lean(0)).toBeCloseTo(lean(0) - lean(1), 6);
  });

  it("律動: a low hit opens the lamps on it, a high one runs along its edge, and what shines by itself burns with both", () => {
    const s = libraryModel(LIBRARY_IDS[0])!.sculpture;
    const by = (low: number, high: number) => poseSculpture(s, pose({ dance: { sway: 0, low, high } }));
    const [none, kick, snare] = [by(0, 0), by(1, 0), by(0, 1)];
    expect(none).toEqual(poseSculpture(s, pose()));
    expect(kick.struck).toEqual([LIT.key, LIT.rimLow, LIT.own]);
    expect(snare.struck).toEqual([0, LIT.rimHigh, 0.6 * LIT.own]);
    expect(by(1, 1).struck[2]).toBe(LIT.own);
    // the lamps themselves stand as they stood: the shader adds the hits, and holds what falls on a broad surface to what a wall may do
    for (const p of [kick, snare]) expect([p.keyPower, p.rimPower, p.glow, p.fill]).toEqual([none.keyPower, none.rimPower, none.glow, none.fill]);
    const { fs } = sculptureShader(true);
    const bound = `float room = ${LIT_ROOM.most.toFixed(3)} * (1.0 - ${LIT_ROOM.less.toFixed(2)} * smoothstep(${LIT_ROOM.from.toFixed(2)}, ${LIT_ROOM.to.toFixed(2)}, dot(lit, w)));
  return hit * min(1.0, room / max(dot(hit, w), 0.00001));`;
    expect(fs).toContain(bound);
    expect(fs).toContain("col += held(hit, col);");
    // and so does the floor it stands on: the pool of light under it is as broad as the model
    const ground = floorShader(true).fs;
    expect(ground).toContain(bound);
    expect(ground).toContain("lit += held(hit, lit);");
    expect(FLOOR_UNIFORMS).toContain("uStruck");
    for (const u of SCULPTURE_UNIFORMS) expect(`${fs}${sculptureShader(true).vs}`, u).toMatch(new RegExp(`uniform \\w+ ${u.replace(/\[0\]$/, "\\[")}`));
  });

  it("the model stands on the other side of the words, or over / under a wide or tall layout's band", () => {
    expect(stageRoom(LEFT, 16 / 9).side).toBe(1);
    expect(stageRoom(RIGHT, 16 / 9).side).toBe(-1);
    expect(stageRoom([0.19, 0.06, 0.81, 0.3], 16 / 9)).toMatchObject({ side: 0, y1: 0.96 });
    expect(stageRoom([0.07, 0.54, 0.93, 0.9], 9 / 16).y1).toBeLessThan(0.54);
  });

  it("an hourglass runs once through the song: the sand above goes, the heap below grows", () => {
    const s = libraryModel("hourglass")!.sculpture;
    const mesh = sculptureMesh(s);
    const falling = mesh.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.moves.some((m) => m.kind === "song"));
    expect(falling).toHaveLength(2);
    const size = (songProgress: number) => falling.map(({ i }) => { const m = poseSculpture(s, pose({ songProgress })).nodes[i]; return Math.hypot(m[0], m[1], m[2]); });
    const [top0, heap0] = size(0);
    const [top1, heap1] = size(1);
    expect(top0).toBeCloseTo(1, 6);
    expect(top1).toBeCloseTo(0.1, 6);
    expect(heap0).toBeCloseTo(0.28, 6);
    expect(heap1).toBeCloseTo(1, 6);
  });

  it("the size the operator sets scales the model beside the words", () => {
    const s = libraryModel("microphone")!.sculpture;
    const h = (size: number) => { const b = poseSculpture({ ...s, size }, pose({ open: 0.3 })).box; return b[3] - b[1]; };
    expect(h(0.7) / h(1)).toBeCloseTo(0.7, 2);
    // a wide one too, though the width of its room is what holds it; larger than the room, it grows away from the words
    const wide = libraryModel("turntable")!.sculpture;
    const box = (size: number) => poseSculpture({ ...wide, size }, pose()).box;
    expect((box(0.7)[2] - box(0.7)[0]) / (box(1)[2] - box(1)[0])).toBeCloseTo(0.7, 2);
    expect(box(1.3)[2]).toBeGreaterThan(1);
    expect(box(1.3)[0]).toBeCloseTo(box(1)[0], 2);
    expect(openOf(0.3)).toBe(0);
    expect(openOf(0.85)).toBe(1);
  });
});

describe("what the CPU probe sees", () => {
  it("the model is lit in its own half and leaves the words' half dark", () => {
    const r = rasterSculpture(libraryModel("lantern")!.sculpture, pose(), COLORS);
    let model = 0;
    let words = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 24; j++) {
      const s = r.at((i + 0.5) / 40, (j + 0.5) / 24);
      const u = (i + 0.5) / 40;
      if (u > 0.52) model = Math.max(model, s.a);
      else if (u < 0.45) words = Math.max(words, s.a);
    }
    expect(model).toBe(1);
    expect(words).toBe(0);
  });
});

describe("the program that carries a model", () => {
  const kinds: SectionKind[] = ["intro", "verse", "chorus", "verse", "chorus", "bridge", "chorus", "outro"];
  const sections = kinds.map((kind, i) => ({ id: `s${i}`, kind, energy: 0.5 }));

  it("every backdrop is a program the validator and the probe accept, whatever the knobs", () => {
    for (const set of SETS) for (const k of [undefined, { verse: 0.15, chorus: 2.4 }, { verse: Number.NaN }]) {
      const v = validateProgram(setSource(set, k));
      expect(v.ok ? [] : v.errors, set).toEqual([]);
    }
    const p = probeSceneProgram(composeSculptureProgram({ model: "door", sections, seed: 3 })!, {});
    expect(p.unsupported).toBeUndefined();
    expect(p.errors).toEqual([]);
  });

  it("keeps its side from a verse through the chorus and changes it after each chorus", () => {
    const sides = sculptureSections({ sections, seed: 5 }, "燈").map((s) => (s.zone.x + s.zone.w / 2 < 0.5 ? "L" : "R"));
    expect(sides[1]).toBe(sides[2]);
    expect(sides[3]).toBe(sides[4]);
    expect(sides[2]).not.toBe(sides[3]);
    expect(sides[4]).not.toBe(sides[5]);
    expect(sides[6]).toBe(sides[7]);
    const zones = sculptureSections({ sections, seed: 5 }, "燈");
    expect(zones[1].zone).toEqual(zones[2].zone);
  });

  it("an instrumental gets a caption band under the model instead of a side", () => {
    for (const s of sculptureSections({ sections, seed: 5, lyrics: false }, "燈")) expect(s.zone.w).toBeGreaterThan(0.6);
    expect(composeSculptureProgram({ model: "nothing", sections, seed: 1 })).toBeNull();
  });

  it("a stored program keeps its model and the picture it replaced (one deep); a bad model is taken out and reported", () => {
    const before = composeSculptureProgram({ model: "door", sections, seed: 3 })!;
    const program = { ...composeSculptureProgram({ model: "tram", sections, seed: 3, size: 0.8 })!, replaced: { ...before, title: "原本的", replaced: before } };
    const n = normalizeSceneProgram(JSON.parse(JSON.stringify(program)), { sections })!;
    expect(n.sculpture).toEqual({ library: "tram", size: 0.8 });
    expect((n.replaced as { title: string }).title).toBe("原本的");
    expect((n.replaced as { replaced?: unknown }).replaced).toBeUndefined();
    const repairs: string[] = [];
    const bad = normalizeSceneProgram({ ...program, sculpture: { data: { parts: [] } } }, { sections, repairs })!;
    expect(bad.sculpture).toBeUndefined();
    expect(bad.replaced).toBeUndefined();
    expect(repairs.join()).toContain("立體主角");
    expect(normalizeStored({ library: "unicorn" })).toBeNull();
  });

  it("the same model is the same object every time the plan is copied (the renderer keeps its mesh)", () => {
    const data = { name: "球", parts: [{ shape: "sphere", r: 1 }] };
    const a = storedSculpture({ data });
    expect(storedSculpture(JSON.parse(JSON.stringify({ data })))).toBe(a);
    expect(storedSculpture({ library: "door" })).toBe(storedSculpture({ library: "door" }));
    const big = storedSculpture({ library: "door", size: 1.2 })!;
    expect(big.size).toBe(1.2);
    expect(storedSculpture({ library: "door", size: 1.2 })).toBe(big);
    expect(sculptureMesh(big)).toBe(sculptureMesh(storedSculpture({ library: "door" })!));
    expect(sculptureKey({ library: "door" })).not.toBe(sculptureKey({ library: "door", size: 1.2 }));
    expect(sculptureKey({ data })).not.toBe(sculptureKey({ data: { ...data, name: "方" } }));
    expect(storedSculpture({ library: "nope" })).toBeNull();
  });

  it("two sections on one side are one tweened picture; a change of sides is two under the transition", () => {
    const sculpture = libraryModel("door")!.sculpture;
    const draw = (zone: number[], turn = 0, s: Sculpture | null = sculpture) => ({ key: "k", zone, params: [0.3, 0, 0, 0], palette: [], ink: [1, 1, 1], mode: 0, sectionEnergy: 0, sculpture: s, turn }) as unknown as ProgramDraw;
    expect(sameProgram({ program: draw(LEFT) }, { program: draw(LEFT) })).toBe(true);
    expect(sameProgram({ program: draw(LEFT) }, { program: draw(RIGHT) })).toBe(false);
    expect(sameProgram({ program: draw(LEFT, 0, null) }, { program: draw(RIGHT, 0, null) })).toBe(true);
    expect(sameProgram({ program: draw(LEFT) }, { program: draw(LEFT, 0, libraryModel("tram")!.sculpture) })).toBe(false);
    expect(blendProgramDraw(draw(LEFT, 0), draw(LEFT, 1), 0.5).turn).toBeCloseTo(0.5, 9);
  });

  it("…and what counts as a side is where the model finds room: over or under a band of words too", () => {
    const sculpture = libraryModel("door")!.sculpture;
    const draw = (zone: number[], aspect?: number) => ({ key: "k", zone, aspect, sculpture }) as unknown as ProgramDraw;
    const [HIGH, LOW] = [[0.07, 0.5, 0.93, 0.86], [0.07, 0.1, 0.93, 0.46]];
    const place = (zone: number[], aspect: number) => {
      const r = stageRoom(zone, aspect);
      return r.side || (r.y0 > 0.4 ? "over" : "under");
    };
    const seen = new Set<unknown>();
    for (const aspect of [undefined, 32 / 9, 9 / 16])
      for (const a of aspect === 9 / 16 ? [HIGH, LOW] : [LEFT, RIGHT, HIGH, LOW])
        for (const b of aspect === 9 / 16 ? [HIGH, LOW] : [LEFT, RIGHT, HIGH, LOW]) {
          const [from, to] = [place(a, aspect ?? 16 / 9), place(b, aspect ?? 16 / 9)];
          seen.add(from);
          expect(sameProgram({ program: draw(a, aspect) }, { program: draw(b, aspect) }), `${aspect}: ${from} → ${to}`).toBe(from === to);
        }
    expect(seen.size).toBe(4);
  });
});

describe("the tone picture of a poster", () => {
  it("is drawn again when another style frames the model, also while the song stands still", () => {
    const s = storedSculpture({ library: LIBRARY_IDS[0] })!;
    const pose = { time: 12, light: 0.8, pulse: 0, open: 1, turn: 0, songProgress: 0.5, zone: [0.05, 0.1, 0.5, 0.9], aspect: 16 / 9 } as PoseInput;
    const key = (over: Partial<PoseInput>) => toneKey(s, { ...pose, ...over }, 1920, 1080);
    expect(key({ fill: [1.12, 1.26] })).not.toBe(key({ fill: [0.94, 0.94] }));
    expect(key({ fill: null })).not.toBe(key({ fill: [0.94, 0.94] }));
    expect(key({ fill: [0.94, 0.94] })).toBe(key({ fill: [0.94, 0.94] }));
    // 律動: …and when an accent has turned it
    expect(key({ strike: [6, 1, -1] })).not.toBe(key({}));
    expect(key({ strike: [6, 1, -1] })).not.toBe(key({ strike: [-6, 1, -1] }));
    expect(key({ strike: null })).toBe(key({}));
  });
  it("…and when its rails end somewhere else", () => {
    const s = storedSculpture({ library: LIBRARY_IDS[0] })!;
    const pose = { time: 12, light: 0.8, pulse: 0, open: 1, turn: 0, songProgress: 0.5, zone: [0.05, 0.1, 0.5, 0.9], aspect: 16 / 9 } as PoseInput;
    const at = (within?: [number, number, number, number]) => toneKey(s, pose, 1920, 1080, within);
    expect(at([0.5, 0, 1, 1])).not.toBe(at());
    expect(at([0.5, 0, 1, 1])).not.toBe(at([0, 0, 0.5, 1]));
    expect(at([0.5, 0, 1, 1])).toBe(at([0.5, 0, 1, 1]));
  });
  it("a part of the wall is whole pixels, inside the picture, from its lower left corner", () => {
    expect(scissorOf([0.515, 0, 1, 1], 1920, 1080)).toEqual([989, 0, 931, 1080]);
    expect(scissorOf([0, 0, 0.485, 1], 1920, 1080)).toEqual([0, 0, 931, 1080]);
    expect(scissorOf([-0.2, 0.5, 1.4, 2], 100, 50)).toEqual([0, 25, 100, 25]);
    // nothing of it is on the wall: nothing is drawn, and a box is never negative
    expect(scissorOf([0.7, 0, 0.3, 1], 100, 50)[2]).toBe(0);
  });
});
