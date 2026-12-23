// The console's lyric list, mounted with a stand-in for the controller.

import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConsoleController } from "@/lib/console/controller";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import { createStageStore, initialStageState } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { byTestId, elements, mount, press, stubDocument } from "../test-dom";
import { LyricsList } from "./LyricsList";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
beforeEach(() => void stubDocument());
afterEach(() => vi.unstubAllGlobals());

it("the 「歌詞時間改了」 banner asks for new sections and keeps the look", async () => {
  const redesign = vi.fn(async () => true);
  const controller = { id: "p1", store: createStageStore(initialStageState("p1")), upcomingLine: () => null, redesign } as unknown as ConsoleController;
  const project = { id: "p1", status: "ready", meta: { title: "夜雨", artist: "", duration: 40 }, lyrics: testLyrics(), analysis: null, assets: [], output: defaultOutput(), plan: testPlan(), timingChange: { baseline: [], lines: 4, shift: 3, at: "" } } as unknown as Project;
  const page = await mount(createElement(LyricsList, { controller, project, mode: "live", selectedIndex: null, duration: 40 }));
  await press(elements(byTestId(page.host, "timing-changed")!).find((e) => e.tagName === "BUTTON") ?? null);
  expect(redesign).toHaveBeenCalledWith("", { keepLook: true });
  await page.unmount();
});
