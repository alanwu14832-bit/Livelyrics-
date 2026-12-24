// The console's 設計 tab, mounted with a stand-in for the controller: what it offers and says while a
// 音樂祭看板 is on the wall.

import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsoleController } from "@/lib/console/controller";
import { section, testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import type { Poster } from "@/lib/poster/spec";
import { createStageStore, initialStageState } from "@/lib/stage/protocol";
import type { DesignPlan, Project, SectionDesign } from "@/lib/types";
import { byTestId, elements, mount, propsOf, settle, stubDocument, type FakeElement } from "../test-dom";
import { DesignTab } from "./DesignTab";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));

const poster: Poster = { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 };
const review = (of: unknown) => ({ version: 1, engine: "claude", title: "雨窗", concept: "", source: "x", sections: [], enabled: true, check: { summary: "畫面自我檢查：通過 6／6 項" }, review: { verdict: "keep", notes: "", frames: 3, at: "", of } }) as unknown as DesignPlan["sceneProgram"];

/** A design from before 字體藝術: every section has its own 歌詞呈現, and there is no type system. */
const old = (over: Partial<DesignPlan> = {}): DesignPlan => ({ ...testPlan([section("s0", 0, 20, { lyricStyle: "vertical" }), section("s1", 20, 40, { lyricStyle: "word-pop" })]), ...over });

let page: Awaited<ReturnType<typeof mount>> | null = null;
/** Mount the tab; the stand-in applies a section edit the way the console does. */
async function open(plan: DesignPlan) {
  let project = { id: "p1", status: "ready", meta: { title: "夜雨", artist: "", duration: 40 }, lyrics: testLyrics(), analysis: null, assets: [], output: defaultOutput(), plan } as unknown as Project;
  const edits: Partial<SectionDesign>[] = [];
  const tab = () => createElement(DesignTab, { controller, project, shown: project, redesigning: false, onRedesign: () => {} });
  const controller = {
    id: "p1",
    store: createStageStore(initialStageState("p1")),
    updateSection: (index: number, patch: Partial<SectionDesign>) => {
      edits.push(patch);
      project = { ...project, plan: { ...project.plan!, sections: project.plan!.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) } };
    },
  } as unknown as ConsoleController;
  page = await mount(tab());
  const host = page.host;
  const choices = () => elements(host).filter((e) => e.tagName === "SELECT").map((e) => ({ el: e, options: e.options.map((o) => o.textContent) }));
  return {
    host,
    edits,
    /** the 顯示／不顯示 pickers, one per section */
    shown: () => choices().filter((c) => c.options.includes("不顯示")),
    pick: async (el: FakeElement, value: string) => {
      (propsOf(el).onChange as (e: unknown) => void)({ target: { value }, currentTarget: { value } });
      await page!.render(tab());
      await settle();
    },
  };
}

beforeEach(() => void stubDocument());
afterEach(async () => {
  await page?.unmount();
  page = null;
  vi.unstubAllGlobals();
});

describe("設計 tab with a 音樂祭看板 on the wall", () => {
  it("an older design offers only what the poster listens to, and showing a section brings its own 歌詞呈現 back", async () => {
    const { host, shown, pick, edits } = await open(old({ poster }));
    expect(host.textContent).not.toContain("歌詞呈現");
    expect(host.textContent).not.toContain("歌詞位置");
    expect(host.textContent).not.toContain("字級");
    expect(shown().map((c) => c.options)).toEqual([["顯示", "不顯示"], ["顯示", "不顯示"]]);
    await pick(shown()[0].el, "hidden");
    await pick(shown()[0].el, "show");
    expect(edits).toEqual([{ lyricStyle: "hidden" }, { lyricStyle: "vertical" }]);
  });

  it("without a poster the same design keeps all three", async () => {
    const { host } = await open(old());
    for (const label of ["歌詞呈現", "歌詞位置", "字級"]) expect(host.textContent).toContain(label);
  });

  it("repeats what 看成品 said only of the picture on the wall, and the self-check only of 電影感", async () => {
    const seen = { style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 };
    const said = async (p: Poster | null, of: unknown) => {
      const { host } = await open(old({ poster: p, sceneProgram: review(of) }));
      const out = [byTestId(host, "design-scene-review") != null, byTestId(host, "design-scene-check") != null];
      await page!.unmount();
      page = null;
      return out;
    };
    expect(await said(poster, seen)).toEqual([true, false]);
    expect(await said({ ...poster, vary: 1 }, seen)).toEqual([false, false]);
    expect(await said(poster, null)).toEqual([false, false]);
    expect(await said(null, null)).toEqual([true, true]);
  });
});
