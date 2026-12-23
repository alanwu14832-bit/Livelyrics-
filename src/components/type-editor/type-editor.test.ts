// The 排版 editor, mounted against a stand-in for the app's server, for a song with a 音樂祭看板.

import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import type { Poster } from "@/lib/poster/spec";
import { channelName } from "@/lib/stage/protocol";
import type { DesignPlan, Project } from "@/lib/types";
import { byTestId, mount, press, propsOf, settle, stubDocument } from "../test-dom";
import { TypeEditorClient } from "./TypeEditorClient";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/home/ProjectHeading", () => ({ ProjectHeading: ({ accessory }: { accessory?: unknown }) => accessory ?? null }));
vi.mock("./TypePreview", () => ({ TypePreview: () => null }));
vi.mock("./RecipeThumbs", () => ({ RecipeThumbs: () => null }));

const poster: Poster = { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 };

/** The song as the server keeps it: a plan without a poster keeps the stored one. */
function serve(plan: Partial<DesignPlan>, slow: Promise<unknown> = Promise.resolve()) {
  const s = {
    song: { id: "p1", updatedAt: "", status: "ready", meta: { title: "夜雨", artist: "", duration: 40 }, lyrics: testLyrics(), analysis: null, assets: [], output: defaultOutput(), plan: { ...testPlan(), ...plan } } as unknown as Project,
    plans: [] as DesignPlan[],
  };
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
    const read = s.song;
    if (init.method === "PATCH") {
      const sent = (JSON.parse(String(init.body)) as { plan: DesignPlan }).plan;
      s.plans.push(sent);
      s.song = { ...s.song, plan: { poster: s.song.plan!.poster, ...sent } };
      return new Response(JSON.stringify(s.song));
    }
    await slow;
    return new Response(JSON.stringify(read));
  });
  return s;
}

let page: Awaited<ReturnType<typeof mount>> | null = null;
const open = async () => {
  page = await mount(createElement(TypeEditorClient, { id: "p1", initial: null }));
  await settle(30);
  return page.host;
};

beforeEach(() => void stubDocument());
afterEach(async () => {
  await page?.unmount();
  page = null;
  vi.unstubAllGlobals();
});

describe("排版 of an older design with a 音樂祭看板", () => {
  it("「開始調整」 says what it does to 電影感, and 復原 takes it back, also on the server", async () => {
    const s = serve({ poster });
    const host = await open();
    expect(host.textContent).toContain("電影感的歌詞也會跟著改");
    expect(propsOf(byTestId(host, "undo")!).disabled).toBe(true);
    await press(byTestId(host, "create-poster-lines"));
    expect(byTestId(host, "type-editor")).not.toBeNull();
    await settle(800);
    expect(s.plans).toHaveLength(1);
    expect(s.plans[0].typeSystem?.voice).toBe("title-sequence");
    expect(s.plans[0]).not.toHaveProperty("poster");
    await press(byTestId(host, "undo"));
    expect(byTestId(host, "create-poster-lines")).not.toBeNull();
    await settle(800);
    expect(s.plans[1]).toHaveProperty("typeSystem", null);
    expect(s.song.plan!.poster).toEqual(poster);
    expect(byTestId(host, "save-status")?.textContent).toBe("已儲存");
    await press(byTestId(host, "redo"));
    expect(byTestId(host, "type-editor")).not.toBeNull();
  });

  it("a poster saved while the song was being read is the one it shows and sends on", async () => {
    let answer = () => {};
    serve({ poster }, new Promise<void>((r) => (answer = r)));
    const channel = new BroadcastChannel(channelName("p1"));
    const heard: Poster[] = [];
    channel.onmessage = (e: MessageEvent<{ type: string; plan?: DesignPlan }>) => {
      if (e.data.type === "plan") heard.push(e.data.plan!.poster as Poster);
    };
    try {
      const host = await open();
      channel.postMessage({ type: "plan", projectId: "p1", plan: { ...testPlan(), poster: { ...poster, inks: "teal" } } });
      await settle(20);
      answer();
      await settle(30);
      await press(byTestId(host, "create-poster-lines"));
      await settle(30);
      expect(heard.map((p) => p.inks)).toEqual(["teal"]);
    } finally {
      channel.close();
    }
  });
});
