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

/** the stage: how many pictures it made, what it draws the model from, and whether this computer can draw all of it */
const stage = vi.hoisted(() => ({ made: 0, from: "blender", partial: false }));
vi.mock("@/components/stage/export/OfflineStage", () => ({
  STILL_WAIT_MS: 20_000,
  OfflineStage: class {
    webgl = true;
    program = { state: "ready" };
    modelFrom = "";
    partial = false;
    prepare = () => Promise.resolve();
    renderFrame = async () => {
      stage.made++;
      this.modelFrom = stage.from;
      this.partial = stage.partial;
    };
    drawFull() {}
    destroy() {}
  },
}));
vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
const loadBaked = vi.fn();
const bakedNow = vi.fn();
const askBaked = vi.fn();
/** all its height maps are here */
const allOf = vi.fn();
vi.mock("@/lib/stage/sculpture/baked/store", async (original) => ({ ...(await original<object>()), loadBaked, bakedNow, askBaked, allOf }));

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
  askBaked.mockReset();
  allOf.mockReset();
  allOf.mockReturnValue(true);
  Object.assign(stage, { made: 0, from: "blender", partial: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

  it("is left as it is where the model's file or its height maps cannot be had, or it cannot be drawn", async () => {
    loadBaked.mockResolvedValue(null);
    expect(await (await here())(song(peony, {}))).toBe(false);
    loadBaked.mockResolvedValue({});
    allOf.mockReturnValue(false);
    expect(await (await here())(song(peony, {}))).toBe(false);
    vi.unstubAllGlobals();
    loadBaked.mockClear();
    expect(await (await here(false))(song(peony, {}))).toBe(false);
    expect(loadBaked).not.toHaveBeenCalled();
  });

  const whole = (plan: DesignPlan, id = "a", more: Partial<Project> = {}) => {
    const { meta, lyrics } = demoInput();
    return { id, plan, meta, lyrics, output: { width: 640, height: 360 }, ...more } as unknown as Project;
  };

  /** The design overview with the song's key still; what it showed, each thing once. */
  async function overview(webgl2 = true) {
    stubDocument();
    const { useKeyStill, keyStill } = await loaded(webgl2);
    const project = whole(peony);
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
    vi.useFakeTimers();
    loadBaked.mockResolvedValue(null);
    bakedNow.mockReturnValue("none");
    stage.from = "parts";
    const { page, seen, ask } = await overview();
    await settle(5_000);
    expect(seen).toEqual(["loading", "parts"]);
    // (whoever asks for it now gets this one)
    expect((await ask()).model).toBeUndefined();
    expect(stage.made).toBe(1);
    loadBaked.mockResolvedValue({});
    bakedNow.mockReturnValue({});
    stage.from = "blender";
    await settle(3_000);
    expect(seen).toEqual(["loading", "parts", now]);
    expect((await ask()).model).toBe(now);
    expect(stage.made).toBe(2);
    await page.unmount();
  });

  it.each([
    ["comes a few seconds after it", 6_000],
    ["does not come", Infinity],
  ])("made before its 立體主角 had come is made again with all of its surface, or without what is late: it %s", async (_, late) => {
    vi.useFakeTimers();
    loadBaked.mockResolvedValue(null);
    bakedNow.mockReturnValue("none");
    allOf.mockReturnValue(false);
    stage.from = "parts";
    const { page, seen } = await overview();
    await settle(5_000);
    loadBaked.mockResolvedValue({});
    bakedNow.mockReturnValue({});
    stage.from = "blender";
    await settle(Math.min(late, 9_000));
    // (it waits a moment, or this one would be the last, on a line that is only slow)
    expect(stage.made).toBe(1);
    if (late < Infinity) allOf.mockReturnValue(true);
    await settle(9_000);
    // (without all of it, it has no version, and is made again another day)
    expect(seen).toEqual(["loading", "parts", ...(late < Infinity ? [now] : [])]);
    expect(stage.made).toBe(2);
    await page.unmount();
  });

  it("made without its 立體主角's file: that is asked for again until it is there, as long as the page is open", async () => {
    vi.useFakeTimers();
    loadBaked.mockResolvedValue(null);
    bakedNow.mockReturnValue("none");
    stage.from = "parts";
    const { page, seen } = await overview();
    await settle(300_000);
    expect(seen).toEqual(["loading", "parts"]);
    loadBaked.mockResolvedValue({});
    bakedNow.mockReturnValue({});
    stage.from = "blender";
    await settle(20_000);
    expect(seen).toEqual(["loading", "parts", now]);
    await page.unmount();
    // …and no longer, and no more than ten minutes
    loadBaked.mockResolvedValue(null);
    bakedNow.mockReturnValue("none");
    stage.from = "parts";
    const left = await overview();
    await settle(30_000);
    await left.page.unmount();
    const open = await overview();
    const asked = async (ms: number) => {
      askBaked.mockClear();
      await settle(ms);
      return askBaked.mock.calls.length;
    };
    expect(await asked(550_000)).toBeGreaterThan(200);
    await asked(60_000);
    expect(await asked(300_000)).toBe(0);
    await open.page.unmount();
  });

  it("made again is the youngest on the page: it does not leave to make room for itself", async () => {
    stubDocument();
    const gone = vi.spyOn(URL, "revokeObjectURL");
    const { keyStill } = await loaded();
    loadBaked.mockResolvedValue(null);
    bakedNow.mockReturnValue("none");
    stage.from = "parts";
    const early = await keyStill(whole(peony));
    loadBaked.mockResolvedValue({});
    bakedNow.mockReturnValue({});
    stage.from = "blender";
    for (let i = 0; i < 7; i++) await keyStill(whole(peony, `other-${i}`));
    const still = await keyStill(whole(peony));
    expect([still.model, stage.made]).toEqual([now, 9]);
    expect(gone.mock.calls.flat()).not.toContain(still.url);
    // (the one it takes the place of may still be on the page)
    expect(gone.mock.calls.flat()).not.toContain(early.url);
    expect((await keyStill(whole(peony))).url).toBe(still.url);
    gone.mockRestore();
  });

  it("this computer could not draw all of is shown here, and never stored", async () => {
    stubDocument();
    const send = vi.fn(() => Promise.reject(new Error("no server")));
    vi.stubGlobal("fetch", send);
    const { keyStill, saveThumb, sendThumb, stillHelps } = await loaded();
    const good = song(peony, { model: "0123456789" }).thumb;
    expect(await stillHelps(whole(peony, "b", { thumb: good }))).toBe(true);
    Object.assign(stage, { from: "missing", partial: true });
    const still = await keyStill(whole(peony, "b", { thumb: good }));
    expect([still.partial, still.model]).toEqual([true, undefined]);
    // neither over the picture that is there nor where there is none
    for (const thumb of [good, undefined]) {
      expect(await sendThumb(whole(peony, "b", { thumb }), still)).toBeNull();
      expect(await saveThumb(whole(peony, "b", { thumb }), still)).toBeNull();
    }
    expect(send).not.toHaveBeenCalled();
    // …and the other songs' pictures are not tried for the same end
    expect(await stillHelps(whole(peony, "c", { thumb: good }))).toBe(false);
  });

  it("whose 立體主角 did not have all of its surface in time is stored where there is none, as one that is worth making again", async () => {
    stubDocument();
    const sent: ProjectThumb[] = [];
    vi.stubGlobal("Image", class { decode = () => Promise.resolve(); });
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => {
      sent.push((JSON.parse(init.body) as { thumb: ProjectThumb }).thumb);
      return new Response(JSON.stringify({ thumb: sent.at(-1) }), { headers: { "content-type": "application/json" } });
    });
    const { keyStill, sendThumb, stillHelps } = await loaded();
    allOf.mockReturnValue(false);
    const p = whole(peony, "d");
    const still = await keyStill(p);
    expect([still.partial, still.model]).toEqual([undefined, undefined]);
    expect(await sendThumb(whole(peony, "d", { thumb: song(peony, { model: "0123456789" }).thumb }), still)).toBeNull();
    await sendThumb(p, still);
    expect(sent.map(({ model, plan }) => ({ model, plan }))).toEqual([{ model: undefined, plan: planHash(peony) }]);
    // its surface has come since
    allOf.mockReturnValue(true);
    expect(await stillHelps(whole(peony, "d", { thumb: sent[0] }))).toBe(true);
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
