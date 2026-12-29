// 立體主角 made in Blender (round 47): every file of the library is read here as the stage reads it — it
// belongs to the rig its library entry has now, it is what the list says it is, light reaches it, the
// printer's exposure finds paper and ink on it, and it opens and moves without falling apart.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_IDS, libraryModel } from "../library";
import { point } from "../math";
import { sculptureMesh, type SculptureMesh } from "../mesh";
import { morphOf, poseSculpture, type PoseInput } from "../pose";
import { parseSculpture, type Sculpture, type V3 } from "../spec";
import { decodeBaked, LAYOUT } from "./file";
import LIST from "./models.json";
import { levelsOf, lightSeen, PLAIN_LEVELS } from "./print";
import SKINS from "./skins.json";
import { bakedAddress, bakedLine } from "./list";
import { bakedNow, drawnVersion, holdBaked, loadBaked, modelBounds } from "./store";

const PUBLIC = path.join(process.cwd(), "public", "models");
const IDS = Object.keys(LIST);
const sculpture = (id: string): Sculpture => libraryModel(id)!.sculpture;
const files = new Map<string, { raw: Buffer; mesh: SculptureMesh }>();
function made(id: string) {
  let f = files.get(id);
  if (!f) {
    const raw = readFileSync(path.join(PUBLIC, `${id}.bin`));
    files.set(id, (f = { raw, mesh: decodeBaked(new Uint8Array(inflateSync(raw)), sculpture(id)) }));
  }
  return f;
}
const at = (more: Partial<PoseInput> = {}): PoseInput => ({ time: 12, open: 0.85, light: 0.8, turn: 0, songProgress: 0.4, pulse: 0, zone: [0.07, 0.26, 0.5, 0.86], aspect: 16 / 9, ...more });

/** The place of every `every`-th vertex, in the frame of the part it belongs to. */
function places(mesh: SculptureMesh, pose: 0 | 1, first: number, count: number, every: number): V3[] {
  const d = mesh.baked!;
  const u16 = new Uint16Array(d.bytes);
  const base = (d.poses === 2 && pose ? LAYOUT.place2 : LAYOUT.place) / 2;
  const out: V3[] = [];
  for (let i = first; i < first + count; i += every) {
    const v = (mesh.indices[i] * d.stride) / 2 + base;
    out.push([0, 1, 2].map((k) => d.origin[k] + d.step * u16[v + k]) as V3);
  }
  return out;
}

describe.each(IDS)("%s", (id) => {
  it("is the file the list says it is, made for the rig its library entry has now", () => {
    const { raw, mesh } = made(id);
    const line = bakedLine(id)!;
    expect(createHash("sha256").update(raw).digest("hex").slice(0, 10)).toBe(line.v);
    expect(raw.length).toBe(line.bytes);
    expect(mesh.baked!.id).toBe(id);
    expect(mesh.triangles).toBe(line.triangles);
    expect(mesh.baked!.bytes.byteLength / mesh.baked!.stride).toBe(line.vertices);
    expect([mesh.min, mesh.max]).toEqual([line.min, line.max]);
    expect(modelBounds(sculpture(id))).toBe(line);
    // every part of it hangs on a group the entry has, and no index points past the end
    expect(mesh.nodes.every((n) => n.group < sculpture(id).groups.length && Number.isInteger(n.first) && n.count % 3 === 0)).toBe(true);
    expect(mesh.nodes.reduce((s, n) => s + n.count, 0)).toBe(mesh.indices.length);
    expect(mesh.indices.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(line.vertices);
    // what a phone's connection and a small graphics card can take
    expect(raw.length).toBeLessThan(1.6e6);
    expect(line.triangles).toBeLessThan(130_000);
  });

  it("its surfaces are ones the site has", () => {
    for (const k of made(id).mesh.baked!.skins) if (k.detail !== "none") expect(Object.keys(SKINS)).toContain(k.detail);
  });

  it.each([0.3, 0.85])("the printer finds paper and ink on it, opened to %s", (open) => {
    const { mesh } = made(id);
    const seen = lightSeen(mesh, poseSculpture(sculpture(id), at({ time: 0, open }), mesh), open > 0.5 ? 1 : 0);
    expect(seen.length).toBeGreaterThan(200);
    const [gain, contrast] = levelsOf(seen);
    expect(gain).toBeGreaterThanOrEqual(0.7);
    expect(gain).toBeLessThan(2.6);
    expect(contrast).toBeGreaterThanOrEqual(0.7);
    expect(contrast).toBeLessThanOrEqual(1.5);
    // with its exposure, some of it is lit well enough to be paper and some of it dark enough to be ink
    const toned = seen.map(([t]) => t * gain);
    expect(Math.max(...toned)).toBeGreaterThan(0.5);
    expect(Math.min(...toned)).toBeLessThan(0.34);
  });

  it("what frames it holds it: closed, half way and open, no part of it leaves its own hull", () => {
    const { mesh } = made(id);
    for (const n of mesh.nodes) {
      for (const pose of mesh.baked!.poses === 2 ? ([0, 1] as const) : ([0] as const)) {
        const hull = pose && n.morph ? n.morph.hull : n.hull;
        const box = (ps: readonly V3[]) => [0, 1, 2].map((k) => [Math.min(...ps.map((p) => p[k])), Math.max(...ps.map((p) => p[k]))]);
        const [h, p] = [box(hull), box(places(mesh, pose, n.first, n.count, Math.max(1, Math.floor(n.count / 400))))];
        for (let k = 0; k < 3; k++) {
          expect(p[k][0]).toBeGreaterThan(h[k][0] - 0.02);
          expect(p[k][1]).toBeLessThan(h[k][1] + 0.02);
        }
      }
    }
  });

  it("nothing of it jumps while it opens", () => {
    const { mesh } = made(id);
    const s = sculpture(id);
    const corners = (open: number) => {
      const p = poseSculpture(s, at({ open }), mesh);
      return mesh.nodes.map((n, i) => {
        const k = morphOf(n, p.open);
        return n.hull.map((h, j) => point(p.nodes[i], ...(h.map((x, c) => x + ((n.morph?.hull[j]?.[c] ?? x) - x) * k) as V3)));
      });
    };
    let was = corners(0.2);
    for (let open = 0.21; open <= 0.95; open += 0.01) {
      const now = corners(open);
      now.forEach((n, i) => n.forEach((p, j) => expect(Math.hypot(...p.map((x, k) => x - was[i][j][k]))).toBeLessThan(0.3)));
      was = now;
    }
  });
});

describe("its lamps", () => {
  it("a verse leaves it more of them than a model built from parts gets, a chorus the same, and the way from one to the other only goes up", () => {
    // (what sculptureSections gives a verse, a pre-chorus and a chorus)
    const [verse, chorus] = [{ open: 0.3, light: 0.4 }, { open: 0.95, light: 0.9 }];
    for (const id of IDS) {
      const s = sculpture(id);
      const { mesh } = made(id);
      const parts = sculptureMesh(s);
      const lamps = (m: SculptureMesh, more: Partial<PoseInput>) => {
        const p = poseSculpture(s, at(more), m);
        return p.keyPower + p.fill;
      };
      expect(lamps(mesh, verse)).toBeGreaterThan(lamps(parts, verse) * 1.4);
      const same = lamps(mesh, chorus) / lamps(parts, chorus);
      expect(same).toBeGreaterThanOrEqual(1);
      expect(same).toBeLessThan(1.02);
      expect(lamps(mesh, chorus)).toBeGreaterThan(lamps(mesh, verse) * 1.3);
      let was = 0;
      for (let t = 0; t <= 1.001; t += 0.05) {
        const now = lamps(mesh, { open: 0.3 + 0.65 * t, light: 0.4 + 0.5 * t });
        expect(now).toBeGreaterThan(was);
        was = now;
      }
    }
  });
});

describe("the list", () => {
  it("has a file for every line and a line for every file", () => {
    expect(readdirSync(PUBLIC).filter((f) => f.endsWith(".bin")).map((f) => f.slice(0, -4)).sort()).toEqual([...IDS].sort());
    for (const id of IDS) expect(LIBRARY_IDS).toContain(id);
  });

  it("every skin is there, under the address its fingerprint gives it", () => {
    for (const [name, k] of Object.entries(SKINS)) {
      const file = path.join(PUBLIC, "skins", `${name}.webp`);
      expect(existsSync(file)).toBe(true);
      expect(createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 10)).toBe(k.v);
      expect(k.slope).toBeGreaterThan(1);
    }
  });

  it("a model built for one song has no file: it is measured, and drawn, from its parts", () => {
    const p = parseSculpture({ name: "盒", parts: [{ shape: "box", size: [1, 2, 1], at: [0, 1, 0] }] });
    if (!p.ok) throw new Error("no model");
    expect(bakedNow(p.sculpture)).toBe("none");
    expect(modelBounds(p.sculpture)).toEqual(expect.objectContaining({ min: sculptureMesh(p.sculpture).min, max: sculptureMesh(p.sculpture).max }));
    expect(levelsOf([])).toEqual(PLAIN_LEVELS);
  });

  it("a file made for another rig is refused, not drawn wrongly", () => {
    const { raw } = made(IDS[0]);
    const s = sculpture(IDS[0]);
    expect(() => decodeBaked(new Uint8Array(inflateSync(raw)), { ...s, materials: {} })).toThrow(/another rig/);
    expect(() => decodeBaked(new Uint8Array(64), s)).toThrow();
  });
});

describe("fetching it", () => {
  const id = IDS[0];
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is asked for once, at the address its fingerprint gives it; meanwhile it is on its way, then it is there", async () => {
    vi.resetModules();
    const store = await import("./store");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return new Response(new Uint8Array(made(id).raw));
    });
    const s = sculpture(id);
    expect(store.bakedNow(s)).toBe("loading");
    const [a, b] = [store.loadBaked(s), store.loadBaked(s)];
    expect((await a)?.mesh.triangles).toBe(bakedLine(id)!.triangles);
    expect(await b).toBe(await a);
    expect(store.bakedNow(s)).toBe(await a);
    expect(asked).toEqual([bakedAddress(id)]);
    expect(bakedAddress(id)).toBe(`/models/${id}.bin?v=${bakedLine(id)!.v}`);
  });

  it("one that cannot be had is asked for twice, then the model is drawn from its parts for good", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const store = await import("./store");
    let asked = 0;
    vi.stubGlobal("fetch", async () => (asked++, new Response("no", { status: 404 })));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const got = store.loadBaked(sculpture(id));
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(await got).toBeNull();
    expect(asked).toBe(2);
    expect(store.bakedNow(sculpture(id))).toBe("none");
    expect(await store.loadBaked(sculpture(id))).toBeNull();
    expect(asked).toBe(2);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("the bench may hand one over itself", async () => {
    const model = { mesh: made(id).mesh, skins: new Map() };
    holdBaked(id, model);
    expect(bakedNow(sculpture(id))).toBe(model);
    expect(await loadBaked(sculpture(id))).toBe(model);
  });

  it("a picture made here shows the file's version, or none where the parts stood in", () => {
    holdBaked(id, { mesh: made(id).mesh, skins: new Map() });
    expect(drawnVersion(sculpture(id))).toBe(bakedLine(id)!.v);
    holdBaked(id, null);
    expect(drawnVersion(sculpture(id))).toBeUndefined();
    expect(drawnVersion({ ...sculpture(id), baked: undefined })).toBeUndefined();
    expect(drawnVersion(null)).toBeUndefined();
  });
});
