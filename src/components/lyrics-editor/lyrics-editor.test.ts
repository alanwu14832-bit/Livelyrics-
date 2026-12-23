// The lyric editor, mounted against a stand-in for the app's server.

import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import type { Project } from "@/lib/types";
import { elements, mount, settle, stubDocument } from "../test-dom";
import { LyricsEditorClient } from "./LyricsEditorClient";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, prefetch: () => {} }) }));
vi.mock("@/components/home/ProjectHeading", () => ({ ProjectHeading: () => null }));
beforeEach(() => void stubDocument());
afterEach(() => vi.unstubAllGlobals());

it("the 「歌詞時間改了」 banner leads to a re-design that keeps the look", async () => {
  const project = { id: "p1", updatedAt: "", status: "ready", meta: { title: "夜雨", artist: "", duration: 40 }, lyrics: testLyrics(), research: { brief: "" }, analysis: null, assets: [], output: defaultOutput(), plan: testPlan(), timingChange: { baseline: [], lines: 4, shift: 3, at: "" } } as unknown as Project;
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(project)));
  const page = await mount(createElement(LyricsEditorClient, { id: "p1" }));
  await settle(30);
  const links = elements(page.host).filter((e) => e.tagName === "A" && e.textContent.includes("重新設計"));
  expect(links.map((a) => a.getAttribute("href"))).toEqual(["/p/p1/process?run=1&steps=design%2Cscene&keepLook=1"]);
  await page.unmount();
});
