// 立體主角 (round 47): fetching a library model's Blender version. Which models have one ships with the site
// (list.ts: its size, its bounds, the version in its address), so a layout that asks how large a model
// is gets the same answer on the server and in every window, whether or not the file has arrived. The
// files are fetched once per window, ahead of the first frame that shows them.
//
// A hall's network drops out, crawls, or answers with a login page. So the wall waits for a file only a
// few seconds and then shows the model built from its parts, while the file goes on being asked for; when
// it comes, it takes over (gl.ts, renderer.ts).

import type { Sculpture, V3 } from "../spec";
import type { SculptureMesh } from "../mesh";
import { sculptureMesh } from "../mesh";
import { decodeBaked } from "./file";
import { bakedAddress, bakedLine } from "./list";
import SKINS from "./skins.json";

/** The model's size as it will be drawn: the Blender version's, else the one built from its parts. */
export function modelBounds(s: Sculpture): { min: V3; max: V3 } {
  return bakedLine(s.baked) ?? sculptureMesh(s);
}

/** How long the wall goes without a model whose file is on its way, from when it was first asked for. */
export const BAKED_WAIT_MS = 8_000;
/** A connection that brings nothing for so long is lost. One that still brings something may take its time. */
const SILENT_MS = 15_000;
/** The first one has to answer sooner, so that a second can still bring the model while the wall waits. */
const ANSWER_MS = 4_000;
/** The pauses after a lost connection. Once they are used up, whoever still needs the model has it asked for again, after a rest. */
const PAUSES_MS = [800, 2_000, 5_000, 10_000, 20_000, 30_000, 60_000];
const REST_MS = 60_000;
/** One try goes past what the browser has kept: a wrong answer in there looks the same as a lost connection. The others go on from what a cut download left in it. */
const PAST_CACHE = 3;
/** A model that is here waits no longer than this for its height maps: one that is late is put on when it comes. */
const MAPS_WAIT_MS = 2_500;

/** A model as the renderer takes it: its mesh and the height maps its materials are covered with. */
export interface BakedModel {
  mesh: SculptureMesh;
  skins: ReadonlyMap<string, ImageBitmap>;
}
interface Held {
  /** when it was first asked for (performance.now) */
  asked: number;
  /** …and since when it is being asked for this time */
  tried?: number;
  model?: BakedModel;
  /** its height maps are on their way: done when they are all here, or the last of them has been given up */
  maps?: Promise<unknown>;
  /** the model is here with all its height maps: nothing is left to ask for */
  whole?: boolean;
  /** there is no such file, or none this version of the site can read: its parts for good */
  gone?: boolean;
  trying?: Promise<void>;
  /** not asked for again before this */
  rest?: number;
}
const held = new Map<string, Held>();
const maps = new Map<string, Promise<ImageBitmap | null>>();

const MAPS = SKINS as Record<string, { v: string; slope: number } | undefined>;
/** How steep a height map is on average, its height taken as one repeat: a skin's bump is told against it. */
export const slopeOf = (name: string): number => MAPS[name]?.slope || 1;

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const over = setTimeout(done, signal?.aborted ? 0 : ms);
    signal?.addEventListener("abort", () => (clearTimeout(over), done()), { once: true });
  });
/** The pauses that are running now: the network's return ends them, and so does somebody who needs a file at once. */
const naps = new Set<() => void>();
const nap = (ms: number) =>
  new Promise<void>((done) => {
    const up = () => {
      clearTimeout(over);
      naps.delete(up);
      done();
    };
    const over = setTimeout(up, ms);
    naps.add(up);
  });
/** How often that has happened: whoever counts his tries then begins to count anew. */
let wakes = 0;
function askAgainNow() {
  wakes++;
  for (const h of held.values()) h.rest = 0;
  for (const up of [...naps]) up();
}
globalThis.addEventListener?.("online", askAgainNow);

/** An answer that is no use, and will be none later: no such file, or one that cannot be read. */
class Useless extends Error {}

async function bring(url: string, afresh: boolean, answer = SILENT_MS): Promise<Blob> {
  const stop = new AbortController();
  let silence: ReturnType<typeof setTimeout> | undefined;
  const heard = (ms = SILENT_MS) => {
    clearTimeout(silence);
    silence = setTimeout(() => stop.abort(new Error(`nothing came for ${ms / 1000} s`)), ms);
  };
  try {
    heard(answer);
    // (a login page in the file's place is not the file)
    const res = await fetch(url, { signal: stop.signal, redirect: "error", cache: afresh ? "reload" : "default" });
    if (res.status === 404 || res.status === 410) throw new Useless(`HTTP ${res.status}`);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const got: BlobPart[] = [];
    for (const from = res.body.getReader(); ; ) {
      heard();
      const { done, value } = await from.read();
      if (done) return new Blob(got);
      got.push(value);
    }
  } finally {
    clearTimeout(silence);
  }
}

/** Ask for a file until it comes: after a lost connection again and again, after an answer that is no use once more. */
async function until<T>(url: string, read: (file: Blob) => Promise<T>): Promise<T> {
  let useless = 0;
  let woken = wakes;
  for (let turn = 0; ; turn++) {
    try {
      const file = await bring(url, useless > 0 || turn === PAST_CACHE, turn ? SILENT_MS : ANSWER_MS);
      return await read(file).catch((e: unknown) => Promise.reject(new Useless(said(e))));
    } catch (e) {
      if (e instanceof Useless && ++useless === 2) throw e;
      // (somebody needs it at once, or the network is back: with the long pauses behind it, this one try would be all)
      if (woken !== wakes) [woken, turn] = [wakes, 0];
      if (turn === PAUSES_MS.length) throw new Error(said(e));
      await nap(PAUSES_MS[turn]);
    }
  }
}

/** A height map (public/models/skins): one that cannot be had leaves the surface plain, nothing more. */
function skinImage(name: string): Promise<ImageBitmap | null> {
  const v = MAPS[name]?.v;
  if (!v || typeof createImageBitmap !== "function") return Promise.resolve(null);
  const seen = maps.get(name);
  if (seen) return seen;
  const got = until(`/models/skins/${name}.webp?v=${v}`, (b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" })).catch(() => {
    maps.delete(name);
    return null;
  });
  maps.set(name, got);
  return got;
}

async function inflate(file: Blob): Promise<Uint8Array> {
  // ("deflate" is the zlib format, as kit.py writes it)
  return new Uint8Array(await new Response(file.stream().pipeThrough(new DecompressionStream("deflate") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());
}

/** The model, and the height maps it still lacks. */
async function fetchBaked(s: Sculpture, h: Held): Promise<void> {
  const mesh = h.model?.mesh ?? (await until(bakedAddress(s.baked!), async (file) => decodeBaked(await inflate(file), s)));
  const got = new Map(h.model?.skins);
  const put = () => (h.model = { mesh, skins: new Map(got) });
  const each = detailsOf(mesh).map(async (n) => {
    const map = got.get(n) ?? (await skinImage(n));
    if (!map || got.has(n)) return;
    got.set(n, map);
    if (h.model) put();
  });
  h.maps = Promise.all(each).then(() => {
    h.maps = undefined;
    h.whole = got.size === each.length;
    // (one that could not be had: whoever still draws the model has it asked for again, after a rest)
    if (!h.whole) h.rest = performance.now() + REST_MS;
  });
  await Promise.race([h.maps, pause(MAPS_WAIT_MS)]);
  if (!h.model) put();
}

/** The height maps a model is covered with. */
const detailsOf = (mesh: SculptureMesh) => [...new Set(mesh.baked!.skins.map((k) => k.detail))].filter((n) => MAPS[n]);
/** It has them all. */
export const allOf = ({ mesh, skins }: BakedModel): boolean => detailsOf(mesh).every((n) => skins.has(n));

/** Have it fetched, unless it is here, or somebody is at it, or there is none. */
export function askBaked(s: Sculpture): void {
  const id = s.baked;
  if (!id || !bakedLine(id)) return;
  let h = held.get(id);
  if (!h) held.set(id, (h = { asked: performance.now() }));
  if (h.whole || h.gone || h.trying || h.maps || performance.now() < (h.rest ?? 0)) return;
  const it = h;
  it.tried = performance.now();
  it.trying = fetchBaked(s, it)
    .catch((e: unknown) => {
      console.warn(`[livelyrics] ${bakedAddress(id)}: ${said(e)}`);
      if (e instanceof Useless) it.gone = true;
      else it.rest = performance.now() + REST_MS;
    })
    .finally(() => (it.trying = undefined));
}

/**
 * What is known of a model's Blender version now. "none" = its parts are drawn: it has none, or it could not
 * be had, or not yet (the wall does not wait longer; the file may still come, and is given here from then on).
 */
export function bakedNow(s: Sculpture): BakedModel | "loading" | "none" {
  if (!s.baked || !bakedLine(s.baked)) return "none";
  const h = held.get(s.baked);
  if (h?.model) return h.model;
  return !h || (h.trying && performance.now() - h.asked < BAKED_WAIT_MS) ? "loading" : "none";
}

/** How long ago a model was first asked for (ms). */
export function askedSince(s: Sculpture): number {
  const h = s.baked ? held.get(s.baked) : undefined;
  return h ? performance.now() - h.asked : 0;
}

/**
 * Ask for it and wait, for its height maps too: the model, or null when its parts must do. The wall's patience runs from
 * when the model was first asked for, that of a picture (`patience`) from when it was last begun to be asked for (a page
 * may have been open for hours), and `afresh` = from now: a video file is made once, and does not take an earlier failure
 * for an answer. Whoever gives up earlier (`signal`) is not kept waiting.
 */
export async function loadBaked(s: Sculpture, patience?: number, afresh = false, signal?: AbortSignal): Promise<BakedModel | null> {
  if (afresh) askAgainNow();
  askBaked(s);
  const h = s.baked ? held.get(s.baked) : undefined;
  if (!h) return null;
  const from = afresh ? performance.now() : patience == null ? h.asked : (h.tried ?? h.asked);
  const within = (done: Promise<unknown>) => Promise.race([done, pause(from + (patience ?? BAKED_WAIT_MS) - performance.now(), signal)]);
  if (h.trying && !h.model) await within(h.trying);
  if (h.model && h.maps) await within(h.maps);
  return h.model ?? null;
}

/** (tests and the bench hand a file over themselves; null = it cannot be had) */
export function holdBaked(id: string, model: BakedModel | null) {
  held.set(id, model ? { asked: 0, model, whole: true } : { asked: 0, gone: true });
}
