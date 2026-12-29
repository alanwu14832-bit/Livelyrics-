// 作品庫 (round 47), the page itself on the small DOM, against the app's own routes and a real data folder: which
// pictures it makes anew after a 立體主角 got a new file, and how many at each visit. Only the renderer is not real.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as SONG, PATCH } from "@/app/api/projects/[id]/route";
import { GET as LIST } from "@/app/api/projects/route";
import { planHash } from "@/lib/plan-hash";
import { offlineDesign } from "@/lib/server/designer/offline";
import { demoInput } from "@/lib/server/designer/testing/fixtures";
import { createProject, listProjects, updateProject } from "@/lib/server/storage";
import { bakedLine } from "@/lib/stage/sculpture/baked/list";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import type { DesignPlan, Project, ProjectThumb, SceneProgram } from "@/lib/types";
import { mount, settle, stubDocument } from "../test-dom";
import { BACKFILL_MAX } from "./thumb-backfill";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), ViewTransition: ({ children }: { children: unknown }) => children }));
vi.mock("motion/react", async () => {
  const { createElement: h, Fragment } = await import("react");
  const plain = ({ children }: { children?: unknown }) => h(Fragment, null, children as never);
  return { AnimatePresence: plain, MotionConfig: plain, motion: { li: ({ children }: { children?: unknown }) => h("li", null, children as never) } };
});
/** the stage: whose stills it has made, and whether this computer can have the model's file */
const stage = vi.hoisted(() => ({ made: [] as string[], file: true, maps: true }));
vi.mock("@/components/stage/export/OfflineStage", () => ({
  STILL_WAIT_MS: 20_000,
  OfflineStage: class {
    webgl = true;
    program = { state: "ready" };
    modelFrom = "blender";
    constructor(private readonly project: Project) {}
    prepare = () => Promise.resolve();
    renderFrame = async () => void stage.made.push(this.project.meta.title);
    drawFull() {}
    destroy() {}
  },
}));
vi.mock("@/lib/stage/sculpture/baked/store", async (original) => ({
  ...(await original<typeof import("@/lib/stage/sculpture/baked/store")>()),
  loadBaked: async () => (stage.file ? {} : null),
  allOf: () => stage.maps,
}));
vi.setConfig({ testTimeout: 60_000 });

const input = demoInput();
const base: DesignPlan = { ...offlineDesign(input), poster: undefined };
const peony = composeSculptureProgram({ model: "peony", sections: base.sections, seed: 1 })!;
const now = bakedLine("peony")!.v;
let root: string;
let browser: ReturnType<typeof stubDocument>;
let page: Awaited<ReturnType<typeof mount>> | null = null;

async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const { pathname, href } = new URL(url, "http://localhost");
  const method = init.method ?? "GET";
  const req = new Request(href, { method, headers: init.headers, body: init.body as string | undefined });
  if (pathname === "/api/projects") return LIST(req, undefined as never);
  if (pathname.startsWith("/api/projects/")) return (method === "PATCH" ? PATCH : SONG)(req, { params: Promise.resolve({ id: pathname.split("/")[3] }) });
  return Response.json({ storage: { mode: "local" } });
}
const leave = async () => {
  await page?.unmount();
  page = null;
  await settle(20);
};
/** The library is opened, as after a click on a link of the app; with `load` as a new page. */
async function open(load = false): Promise<void> {
  await leave();
  if (load) vi.resetModules();
  stage.made = [];
  page = await mount(createElement((await import("./ProjectLibrary")).ProjectLibrary, {}));
  await quiet();
}
/** …until nothing has been made for longer than the page waits before it begins */
async function quiet(): Promise<void> {
  for (let count = -1, since = Date.now(); Date.now() - since < 1_600; await settle(20)) if (stage.made.length !== count) [count, since] = [stage.made.length, Date.now()];
}
let files = 0;
async function songs(count: number, name: string, sceneProgram: SceneProgram, thumb?: Partial<ProjectThumb>): Promise<void> {
  for (let i = 0; i < count; i++) {
    const tempPath = path.join(root, `${files++}.part`);
    await fs.writeFile(tempPath, "x");
    const { id } = await createProject({ meta: { ...input.meta, title: `${name}${i}` }, analysis: input.analysis, audio: { tempPath, ext: "wav" } });
    await updateProject(id, (p) => {
      p.lyrics = input.lyrics;
      p.plan = { ...base, sceneProgram };
      p.status = "ready";
    });
    if (thumb) await updateProject(id, (p) => void (p.thumb = { url: "data:image/jpeg;base64,/9j/4AAQ", plan: planHash(p.plan), ...thumb }), { keepDate: true });
  }
}
const made = (name: string) => stage.made.filter((title) => title.startsWith(name)).length;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-backfill-"));
  for (const [key, value] of Object.entries({ LIVELYRICS_DATA_DIR: root, LIVELYRICS_STORAGE: "local", VERCEL: "", LIVELYRICS_PASSWORD: "", ANTHROPIC_API_KEY: "" })) vi.stubEnv(key, value);
  vi.spyOn(console, "info").mockImplementation(() => {});
  browser = stubDocument();
  vi.stubGlobal("fetch", serve);
  vi.stubGlobal("WebGL2RenderingContext", class {});
  stage.file = stage.maps = true;
});
afterEach(async () => {
  await leave();
  await settle(30);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe("the library after a 立體主角 has got a new file", () => {
  it("makes a few old pictures anew at each visit, and a song designed meanwhile gets its own at once", async () => {
    await songs(2 * BACKFILL_MAX + 3, "old", peony, { model: "0123456789" });
    await open(true);
    expect(made("old")).toBe(BACKFILL_MAX);
    // the window is looked at again and again
    for (let i = 0; i < 3; i++) {
      browser.emit("focus");
      await settle(300);
    }
    await songs(2, "new", peony);
    browser.emit("focus");
    await quiet();
    expect([made("old"), made("new")]).toEqual([BACKFILL_MAX, 2]);
    await open();
    expect([made("old"), made("new")]).toEqual([BACKFILL_MAX, 0]);
    await open(true);
    expect(made("old")).toBe(3);
    await open(true);
    expect(stage.made).toEqual([]);
    expect((await listProjects()).map((p) => p.thumbModel)).toEqual(Array(2 * BACKFILL_MAX + 5).fill(now));
  });

  it("leaves alone what no new picture would change: the model's file cannot be had here, or the song does not show it", async () => {
    await songs(3, "off", { ...peony, enabled: false }, {});
    await songs(3, "old", peony, {});
    stage.file = false;
    await open(true);
    expect(stage.made).toEqual([]);
    stage.file = true;
    // the file is here, but not the maps of its surfaces: a picture made now would only be made again
    stage.maps = false;
    await open(true);
    expect(stage.made).toEqual([]);
    stage.maps = true;
    await open(true);
    expect([made("off"), made("old")]).toEqual([0, 3]);
  });
});
