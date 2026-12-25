// The console's lyric list, mounted with a stand-in for the controller.

import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConsoleController } from "@/lib/console/controller";
import { projectInTime } from "@/lib/console/hooks";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import { createStageStore, initialStageState } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { byTestId, elements, mount, press, settle, stubDocument } from "../test-dom";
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

it("歌詞偏移: the list shows when a line comes on the song's own clock, and not before the song begins", async () => {
  const controller = { id: "p1", store: createStageStore(initialStageState("p1")), upcomingLine: () => null } as unknown as ConsoleController;
  const lyrics = testLyrics();
  const project = { id: "p1", status: "ready", meta: { title: "夜雨", artist: "", duration: 40 }, lyrics, analysis: null, assets: [], output: defaultOutput(), plan: testPlan() } as unknown as Project;
  const times = async (snap: { mode: "track" | "live"; offset: number }) => {
    const page = await mount(createElement(LyricsList, { controller, project: projectInTime(snap, project), mode: snap.mode, selectedIndex: null, duration: 40 }));
    const got = elements(page.host).filter((e) => !elements(e).some((c) => c !== e) && /^\d+:\d\d\.\d$/.test(e.textContent ?? "")).map((e) => e.textContent!);
    // (next/link looks once more a moment later)
    await settle(5);
    await page.unmount();
    return got;
  };
  // each section's start, and its lines under it
  const plain = ["0:00.0", "0:08.0", "0:08.0", "0:12.0", "0:16.0", "0:24.0", "0:26.0"];
  expect(await times({ mode: "track", offset: 0 })).toEqual(plain);
  // (a small offset leaves the sections where the music changes)
  expect(await times({ mode: "track", offset: 0.3 })).toEqual(["0:00.0", "0:08.0", "0:07.7", "0:11.7", "0:15.7", "0:24.0", "0:25.7"]);
  // 手動切換 has no offset, and nothing is ever before 0:00
  expect(await times({ mode: "live", offset: 0.3 })).toEqual(plain);
  expect((await times({ mode: "track", offset: 9 }))[0]).toBe("0:00.0");
});
