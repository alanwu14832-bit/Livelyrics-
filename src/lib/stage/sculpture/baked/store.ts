// 立體主角 (round 47): which library models have a Blender version, and fetching it. The list ships with
// the site (its size, its bounds, the version in its address), so a layout that asks how large a model
// is gets the same answer on the server and in every window, whether or not the file has arrived. The
// files are fetched once per window, ahead of the first frame that shows them.

import type { Sculpture, V3 } from "../spec";
import type { SculptureMesh } from "../mesh";
import { sculptureMesh } from "../mesh";
import { decodeBaked } from "./file";
import LIST from "./models.json";
import SKINS from "./skins.json";

export interface BakedLine {
  /** the file's own fingerprint: its address changes when it does */
  v: string;
  bytes: number;
  vertices: number;
  triangles: number;
  min: V3;
  max: V3;
}

const LINES = LIST as unknown as Record<string, BakedLine | undefined>;
export const bakedLine = (id: string | null | undefined): BakedLine | null => (id && Object.hasOwn(LINES, id) ? LINES[id]! : null);
export const bakedAddress = (id: string): string => `/models/${id}.bin?v=${bakedLine(id)?.v ?? "0"}`;

/** The model's size as it will be drawn: the Blender version's, else the one built from its parts. */
export function modelBounds(s: Sculpture): { min: V3; max: V3 } {
  return bakedLine(s.baked) ?? sculptureMesh(s);
}

/** How long a file may take before the show goes on with the model built from its parts. */
export const BAKED_WAIT_MS = 20_000;

/** A model as the renderer takes it: its mesh and the height maps its materials are covered with. */
export interface BakedModel {
  mesh: SculptureMesh;
  skins: ReadonlyMap<string, ImageBitmap>;
}
type Held = { state: "loading"; done: Promise<BakedModel | null> } | { state: "ready"; model: BakedModel } | { state: "failed" };
const held = new Map<string, Held>();
const maps = new Map<string, Promise<ImageBitmap | null>>();

const MAPS = SKINS as Record<string, { v: string; slope: number } | undefined>;
/** How steep a height map is on average, its height taken as one repeat: a skin's bump is told against it. */
export const slopeOf = (name: string): number => MAPS[name]?.slope || 1;

/** A height map (public/models/skins): one that cannot be had leaves the surface plain, nothing more. */
function skinImage(name: string): Promise<ImageBitmap | null> {
  const v = MAPS[name]?.v;
  if (!v || typeof createImageBitmap !== "function") return Promise.resolve(null);
  const seen = maps.get(name);
  if (seen) return seen;
  const got = fetch(`/models/skins/${name}.webp?v=${v}`, { signal: AbortSignal.timeout(BAKED_WAIT_MS) })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }))
    .catch(() => {
      maps.delete(name);
      return null;
    });
  maps.set(name, got);
  return got;
}
async function skinsOf(mesh: SculptureMesh): Promise<BakedModel["skins"]> {
  const names = [...new Set(mesh.baked!.skins.map((k) => k.detail))];
  const got = await Promise.all(names.map(skinImage));
  return new Map(names.flatMap((n, i) => (got[i] ? [[n, got[i]!] as const] : [])));
}

async function inflate(body: ReadableStream<Uint8Array> | null, blob: () => Promise<ArrayBuffer>): Promise<Uint8Array> {
  const source = body ?? new Blob([await blob()]).stream();
  // ("deflate" is the zlib format, as kit.py writes it)
  return new Uint8Array(await new Response(source.pipeThrough(new DecompressionStream("deflate") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());
}

async function fetchBaked(s: Sculpture): Promise<BakedModel> {
  const id = s.baked!;
  let last: unknown = null;
  for (let turn = 0; turn < 2; turn++) {
    if (turn) await new Promise((r) => setTimeout(r, 800));
    try {
      const res = await fetch(bakedAddress(id), { signal: AbortSignal.timeout(BAKED_WAIT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const mesh = decodeBaked(await inflate(res.body, () => res.arrayBuffer()), s);
      return { mesh, skins: await skinsOf(mesh) };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** What is known of a model's Blender version now. "none" = it has none (or it could not be had): the parts are drawn. */
export function bakedNow(s: Sculpture): BakedModel | "loading" | "none" {
  if (!s.baked || !bakedLine(s.baked)) return "none";
  const h = held.get(s.baked);
  return h?.state === "ready" ? h.model : h?.state === "failed" ? "none" : "loading";
}

/** Fetch it (once per window); resolves with the model, or null when the parts must do. */
export function loadBaked(s: Sculpture): Promise<BakedModel | null> {
  const id = s.baked;
  if (!id || !bakedLine(id)) return Promise.resolve(null);
  const h = held.get(id);
  if (h) return h.state === "loading" ? h.done : Promise.resolve(h.state === "ready" ? h.model : null);
  const done = fetchBaked(s).then(
    (model) => {
      held.set(id, { state: "ready", model });
      return model;
    },
    (e) => {
      console.warn(`[livelyrics] ${bakedAddress(id)}: ${e instanceof Error ? e.message : String(e)}`);
      held.set(id, { state: "failed" });
      return null;
    },
  );
  held.set(id, { state: "loading", done });
  return done;
}

/** (tests and the bench hand a file over themselves) */
export function holdBaked(id: string, model: BakedModel | null) {
  held.set(id, model ? { state: "ready", model } : { state: "failed" });
}
