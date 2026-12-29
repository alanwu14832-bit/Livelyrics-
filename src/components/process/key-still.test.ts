// 主視覺 and 作品庫 (round 47): is a song's picture worth making again on this computer, and when its model comes late?

import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planHash } from "@/lib/plan-hash";
import { bakedLine } from "@/lib/stage/sculpture/baked/list";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import { offlineDesign } from "@/lib/server/designer/offline";
import { demoInput } from "@/lib/server/designer/testing/fixtures";
import type { DesignPlan, Project, ProjectThumb } from "@/lib/types";
import { mount, settle, stubDocument } from "../test-dom";

/** the stage: how many pictures it made, and what it draws the model from */
const stage = vi.hoisted(() => ({ made: 0, from: "blender" }));
vi.mock("@/components/stage/export/OfflineStage", () => ({
  STILL_WAIT_MS: 20_000,
  OfflineStage: class {
    webgl = true;
    program = { state: "ready" };
    modelFrom = "";
    prepare = () => Promise.resolve();
    renderFrame = async () => {
      stage.made++;
      this.modelFrom = stage.from;
    };
    drawFull() {}
    destroy() {}
  },
}));
vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
const loadBaked = vi.fn();
const bakedNow = vi.fn();
vi.mock("@/lib/stage/sculpture/baked/store", async (original) => ({ ...(await original<object>()), loadBaked, bakedNow }));

const base: DesignPlan = { ...offlineDesign(demoInput()), poster: undefined };
const peony: DesignPlan = { ...base, sceneProgram: composeSculptureProgram({ model: "peony", sections: base.sections, seed: 1 })! };
const none: DesignPlan = { ...base, sceneProgram: undefined };
const now = bakedLine("peony")!.v;
const song = (plan: DesignPlan, thumb?: Partial<ProjectThumb>): Project => ({ id: "a", plan, ...(thumb ? { thumb: { url: "data:image/jpeg;base64,AAAA", plan: planHash(plan), ...thumb } } : {}) }) as Project;

/** The page's own module, in a browser that can, or cannot, draw a model made in Blender. */
async function loaded(webgl2 = true) {
  vi.resetModules();
  if (webgl2) vi.stubGlobal("WebGL2RenderingContext", class {});
  return import("./key-still");
}
const here = async (webgl2?: boolean) => (await loaded(webgl2)).stillHelps;

beforeEach(() => {
  loadBaked.mockReset();
  loadBaked.mockResolvedValue({});
  bakedNow.mockReset();
  bakedNow.mockReturnValue({});
  Object.assign(stage, { made: 0, from: "blender" });
});
afterEach(() => vi.unstubAllGlobals());

describe("a song's picture", () => {
  it("is made where there is none of the design as it is, whatever this computer can draw", async () => {
    const helps = await here(false);
    for (const plan of [none, peony]) {
      expect(await helps(song(plan))).toBe(true);
      expect(await helps(song(plan, { plan: "older" }))).toBe(true);
      expect(await helps(song(plan, { url: "data:image/png;base64,AAAA", kind: "frame" }))).toBe(true);
    }
    expect(loadBaked).not.toHaveBeenCalled();
  });

  it("is made again for its 立體主角, but only once per version of that", async () => {
    const helps = await here();
    expect(await helps(song(peony, {}))).toBe(true);
    expect(await helps(song(peony, { model: "0123456789" }))).toBe(true);
    expect(await helps(song(peony, { model: now }))).toBe(false);
    expect(await helps(song(none, {}))).toBe(false);
    // (the wall shows no model: nothing about the picture has changed)
    expect(await helps(song({ ...peony, sceneProgram: { ...peony.sceneProgram!, enabled: false } }, {}))).toBe(false);
  });

  it("is left as it is where the model's file cannot be had, or not be drawn", async () => {
    loadBaked.mockResolvedValue(null);
    expect(await (await here())(song(peony, {}))).toBe(false);
    vi.unstubAllGlobals();
    loadBaked.mockClear();
    expect(await (await here(false))(song(peony, {}))).toBe(false);
    expect(loadBaked).not.toHaveBeenCalled();
  });

  /** The design overview with the song's key still; what it showed, each thing once. */
  async function overview(webgl2 = true) {
    stubDocument();
    const { useKeyStill, keyStill } = await loaded(webgl2);
    const input = demoInput();
    const project = { id: "a", plan: peony, meta: input.meta, lyrics: input.lyrics, output: { width: 640, height: 360 } } as unknown as Project;
    const seen: string[] = [];
    const page = await mount(
      createElement(function Overview() {
        const s = useKeyStill(project);
        const now = s.status === "ready" ? (s.still.model ?? "parts") : s.status;
        if (seen.at(-1) !== now) seen.push(now);
        return null;
      }),
    );
    return { page, seen, ask: () => keyStill(project) };
  }

  it("made before its 立體主角 had come stays until that has come, and is made again then", async () => {
    let come: (file: unknown) => void = () => {};
    loadBaked.mockImplementation((_: unknown, patience: number) => (patience > 20_000 ? new Promise((r) => (come = r)) : Promise.resolve(null)));
    bakedNow.mockReturnValue("none");
    stage.from = "parts";
    const { page, seen, ask } = await overview();
    await settle(50);
    expect(seen).toEqual(["loading", "parts"]);
    // (whoever asks for it now gets this one)
    expect((await ask()).model).toBeUndefined();
    expect(stage.made).toBe(1);
    loadBaked.mockResolvedValue({});
    bakedNow.mockReturnValue({});
    stage.from = "blender";
    come({});
    await settle(50);
    expect(seen).toEqual(["loading", "parts", now]);
    expect((await ask()).model).toBe(now);
    expect(stage.made).toBe(2);
    await page.unmount();
  });

  it("made of the model's parts on a computer that can draw no other is final", async () => {
    stage.from = "parts";
    const { page, seen, ask } = await overview();
    await settle(50);
    expect(seen).toEqual(["loading", "parts"]);
    await ask();
    expect(stage.made).toBe(1);
    await page.unmount();
  });
});
