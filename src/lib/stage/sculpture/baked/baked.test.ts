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
import { exposure, INK, levelsOf, lightSeen, measuredIn, PAPER, PLAIN_LEVELS, PRINT_GAIN } from "./print";
import SKINS from "./skins.json";
import { bakedAddress, bakedLine } from "./list";
import { BAKED_WAIT_MS, bakedNow, holdBaked, loadBaked, modelBounds, type BakedModel } from "./store";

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

/** (frame.ts printedModel turns the camera from sheet to sheet) */
const turned = (s: Sculpture, yaw: number, pitch: number): Sculpture => ({ ...s, camera: { ...s.camera, yaw: s.camera.yaw + yaw, pitch: s.camera.pitch + pitch } });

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

  it("is exposed so that a good third of what one sees of it is paper, and some of it ink, from every side a sheet shows", () => {
    const { mesh } = made(id);
    for (const left of [false, true])
      for (const [yaw, pitch] of [[0, 0], [-32, -8], [-32, 8], [32, -8], [32, 8]]) {
        const s = turned(sculpture(id), yaw, pitch);
        for (const [open, looks] of [[0.3, 0], [0.85, 1]] as const) {
          const where = `${left ? "left" : "right"} ${yaw}|${pitch}, opened to ${open}`;
          const [gain, contrast] = exposure(s, mesh, looks, left);
          expect(gain, where).toBeGreaterThanOrEqual(PRINT_GAIN.least);
          expect(gain, where).toBeLessThanOrEqual(PRINT_GAIN.most);
          // (looked at many times closer than the exposure does)
          const seen = lightSeen(mesh, measuredIn(s, mesh, open, left), looks, 30_000);
          const all = seen.reduce((sum, [, area]) => sum + area, 0);
          const share = (is: (tone: number) => boolean) => seen.reduce((sum, [t, area]) => sum + (is(PAPER.at * ((t * gain) / PAPER.at) ** contrast) ? area : 0), 0) / all;
          const paper = share((t) => t >= PAPER.at);
          if (gain > PRINT_GAIN.least && gain < PRINT_GAIN.most) expect(Math.abs(paper - PAPER.share), `${where}: ${paper}`).toBeLessThan(0.05);
          // (what is flat and faces the lamp is all paper, and may stay so; what shades itself has a little less)
          expect(paper, where).toBeGreaterThan(0.24);
          expect(paper, where).toBeLessThan(0.87);
          expect(share((t) => t <= INK.at), where).toBeGreaterThan(0.02);
        }
      }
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

describe("exposed for print", () => {
  it("as each sheet has it turned, whichever sheet was printed first", () => {
    const [id] = IDS;
    const [one, two] = [made(id).mesh, decodeBaked(new Uint8Array(inflateSync(made(id).raw)), sculpture(id))];
    const [a, b] = [turned(sculpture(id), -32, 8), turned(sculpture(id), 32, -8)];
    const first = [exposure(a, one, 0.4), exposure(b, one, 0.4)];
    const other = [exposure(b, two, 0.4), exposure(a, two, 0.4)].reverse();
    expect(first).toEqual(other);
    expect(first[0]).not.toEqual(first[1]);
  });
});

describe("fetching it", () => {
  const id = IDS.find((x) => made(x).mesh.baked!.skins.some((k) => k.detail in SKINS))!;
  const s = sculpture(id);
  type Answer = (init: RequestInit) => Response | Promise<Response>;
  const file: Answer = () => new Response(new Uint8Array(made(id).raw));
  const lost: Answer = () => Promise.reject(new TypeError("Failed to fetch"));
  const refused: Answer = () => new Response("no", { status: 404 });

  /** A store of its own, on our clock, and a network that gives these answers one after the other, the last one from then on. */
  async function network(...answers: Answer[]) {
    vi.resetModules();
    vi.useFakeTimers();
    let online = () => {};
    vi.stubGlobal("addEventListener", (type: string, heard: () => void) => type === "online" && (online = heard));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const began = performance.now();
    const asked: { url: string; at: number; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      asked.push({ url, at: Math.round(performance.now() - began), init });
      return answers[Math.min(asked.length, answers.length) - 1](init);
    });
    const store = await import("./store");
    /** The model, once it is unpacked (which takes real time, not ours). */
    const there = async (): Promise<BakedModel> => {
      for (let i = 0; i < 1000 && typeof store.bakedNow(s) !== "object"; i++) await breath();
      return store.bakedNow(s) as BakedModel;
    };
    return { store, asked, warn, there, back: () => online(), times: () => asked.map((x) => x.at / 1000) };
  }
  const real = setTimeout;
  const breath = () => new Promise((r) => real(r, 5));

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is asked for once, at the address its fingerprint gives it; meanwhile it is on its way, then it is there", async () => {
    const { store, asked, there } = await network(file);
    expect(store.bakedNow(s)).toBe("loading");
    const [a, b] = [store.loadBaked(s), store.loadBaked(s)];
    store.askBaked(s);
    const model = await there();
    expect(model.mesh.triangles).toBe(bakedLine(id)!.triangles);
    expect(await a).toBe(model);
    expect(await b).toBe(model);
    // (a page that asks for a password answers with a redirect: that is not the file)
    expect(asked).toEqual([{ url: bakedAddress(id), at: 0, init: expect.objectContaining({ redirect: "error", cache: "default" }) }]);
    expect(bakedAddress(id)).toBe(`/models/${id}.bin?v=${bakedLine(id)!.v}`);
  });

  it("one that is not there is asked for twice, then the model is drawn from its parts for good", async () => {
    const { store, asked, warn } = await network(refused);
    const got = store.loadBaked(s);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await got).toBeNull();
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(store.bakedNow(s)).toBe("none");
    expect(await store.loadBaked(s, 60_000, true)).toBeNull();
    expect(asked).toHaveLength(2);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("where the connection is lost the wall waits 8 s for it, the asking goes on, and it is there when it comes", async () => {
    const { store, asked, there, times } = await network(lost, lost, lost, lost, file);
    const got = store.loadBaked(s);
    await vi.advanceTimersByTimeAsync(BAKED_WAIT_MS - 1);
    expect(store.bakedNow(s)).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(await got).toBeNull();
    expect(store.bakedNow(s)).toBe("none");
    await vi.advanceTimersByTimeAsync(9_800);
    expect((await there()).mesh.triangles).toBe(bakedLine(id)!.triangles);
    expect(times()).toEqual([0, 0.8, 2.8, 7.8, 17.8]);
    // (after a cut download the browser goes on from what it has. One try goes past what it keeps: a wrong answer in there looks like a lost connection)
    expect(asked.map((x) => x.init.cache)).toEqual(["default", "default", "default", "reload", "default"]);
  });

  it("asked for in vain long enough it rests for a minute; the network's return, or a file that is being made, does not wait for that", async () => {
    const { store, asked, back, warn } = await network(lost);
    store.askBaked(s);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(asked).toHaveLength(3);
    back();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(4);
    // (from there on it counts anew: eight tries)
    await vi.advanceTimersByTimeAsync(130_000);
    expect(asked).toHaveLength(11);
    expect(warn).toHaveBeenCalledOnce();
    store.askBaked(s);
    expect(asked).toHaveLength(11);
    back();
    store.askBaked(s);
    expect(asked).toHaveLength(12);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(asked).toHaveLength(19);
    const got = store.loadBaked(s, 1_000, true);
    expect(asked).toHaveLength(20);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await got).toBeNull();
  });

  it("a video that is begun in a long pause gets more than the one try that ends it", async () => {
    let up = false;
    const { store, there, times } = await network((init) => (up ? file(init) : lost(init)));
    store.askBaked(s);
    // (tried in vain for 70 s: the next try would be in a minute, and the last)
    await vi.advanceTimersByTimeAsync(70_000);
    const before = times().length;
    const got = store.loadBaked(s, 60_000, true);
    await vi.advanceTimersByTimeAsync(5_000);
    up = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await got).toBe(await there());
    expect(times().slice(before)).toEqual([70, 70.8, 72.8, 77.8]);
  });

  it("a picture waits its time from when the file was last begun to be asked for, however long the page has been open", async () => {
    const { store } = await network(lost);
    store.askBaked(s);
    await vi.advanceTimersByTimeAsync(3_600_000);
    let done = false;
    const got = store.loadBaked(s, 20_000).finally(() => (done = true));
    await vi.advanceTimersByTimeAsync(19_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await got).toBeNull();
  });

  it("whoever gives up earlier is not kept waiting", async () => {
    const { store } = await network(() => new Promise(() => {}));
    const stop = new AbortController();
    let done = false;
    const got = store.loadBaked(s, 60_000, true, stop.signal).finally(() => (done = true));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(done).toBe(false);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(await got).toBeNull();
    // (…and one that had given up before it asked)
    expect(await Promise.race([store.loadBaked(s, 60_000, true, stop.signal), vi.advanceTimersByTimeAsync(1).then(() => "late")])).toBeNull();
  });

  it("a connection that brings nothing is given up after 15 s, the first one after 4 s, and a slow one that brings something is not", async () => {
    const silent: Answer = (init) => new Promise((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason)));
    const { raw } = made(id);
    const piece = Math.ceil(raw.length / 5);
    const slow: Answer = () => {
      let i = 0;
      return new Response(
        new ReadableStream({
          async pull(to) {
            await new Promise((r) => setTimeout(r, 12_000));
            to.enqueue(new Uint8Array(raw.subarray(i * piece, ++i * piece)));
            if (i === 5) to.close();
          },
        }),
      );
    };
    const { store, there, times } = await network(silent, silent, slow);
    store.askBaked(s);
    for (let i = 0; i < 90; i++) await vi.advanceTimersByTimeAsync(1_000);
    expect((await there()).mesh.triangles).toBe(bakedLine(id)!.triangles);
    // (4 s, and 0.8 s of rest: the second try begins while the wall still waits)
    expect(times()).toEqual([0, 4.8, 21.8]);
  });

  it("a height map that comes late is put on when it comes: the same mesh, another set of maps", async () => {
    const waiting: (() => void)[] = [];
    vi.stubGlobal("createImageBitmap", async () => ({ width: 8 }));
    const { store, there, asked } = await network(file, () => new Promise((give) => waiting.push(() => give(new Response("map")))));
    store.askBaked(s);
    for (let i = 0; i < 1000 && asked.length < 2; i++) await breath();
    await vi.advanceTimersByTimeAsync(2_500);
    const first = await there();
    expect(first.skins.size).toBe(0);
    waiting.forEach((give) => give());
    for (let i = 0; i < 1000 && store.bakedNow(s) === first; i++) await breath();
    const now = store.bakedNow(s) as BakedModel;
    expect(now.mesh).toBe(first.mesh);
    expect(now.skins).not.toBe(first.skins);
    expect([...now.skins.keys()].sort()).toEqual([...new Set(first.mesh.baked!.skins.map((k) => k.detail).filter((n) => n in SKINS))].sort());
  });

  it("a video and a picture wait for the height maps too, and one that hangs keeps no other off the model", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 8 }));
    const many = IDS.find((x) => new Set(made(x).mesh.baked!.skins.map((k) => k.detail).filter((n) => n in SKINS)).size > 1)!;
    const two = sculpture(many);
    const waiting: (() => void)[] = [];
    const { store, asked } = await network(
      () => new Response(new Uint8Array(made(many).raw)),
      () => new Promise((give) => waiting.push(() => give(new Response("map")))),
    );
    const maps = new Set(made(many).mesh.baked!.skins.map((k) => k.detail).filter((n) => n in SKINS)).size;
    let done = false;
    const got = store.loadBaked(two, 60_000, true).finally(() => (done = true));
    for (let i = 0; i < 1000 && asked.length < 1 + maps; i++) await breath();
    await vi.advanceTimersByTimeAsync(3_000);
    // (a wall has the model by now, without them)
    const first = store.bakedNow(two) as BakedModel;
    expect(first.skins.size).toBe(0);
    expect(store.allOf(first)).toBe(false);
    waiting[0]();
    for (let i = 0; i < 1000 && store.bakedNow(two) === first; i++) await breath();
    expect((store.bakedNow(two) as BakedModel).skins.size).toBe(1);
    expect(done).toBe(false);
    waiting.slice(1).forEach((give) => give());
    for (let i = 0; i < 1000 && !done; i++) await breath();
    const model = (await got)!;
    expect(model.skins.size).toBe(maps);
    expect(store.allOf(model)).toBe(true);
  });

  it("the bench may hand one over itself", async () => {
    const model = { mesh: made(id).mesh, skins: new Map() };
    holdBaked(id, model);
    expect(bakedNow(s)).toBe(model);
    expect(await loadBaked(s)).toBe(model);
    holdBaked(id, null);
    expect(bakedNow(s)).toBe("none");
    expect(await loadBaked(s)).toBeNull();
  });
});
