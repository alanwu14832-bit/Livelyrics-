// The design overview itself, mounted against a stand-in for the app's server (one song, kept the way the
// routes keep it): what it asks for, saves and says while a 音樂祭看板 is on the wall.

import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_BACKGROUND_ORIGIN, MAX_AI_BACKGROUND_CALLS, MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import type { Poster } from "@/lib/poster/spec";
import { channelName, type StageMessage } from "@/lib/stage/protocol";
import type { Asset, DesignPlan, Project } from "@/lib/types";
import { byTestId, choose, elements, mount, press, propsOf, settle, stubDocument, type FakeElement } from "../test-dom";
import { ProcessClient } from "./ProcessClient";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
// (its shared-element transition is Next's own React)
vi.mock("@/components/home/ProjectHeading", () => ({ ProjectHeading: () => null }));
// the stage: every frame is there after a moment and looks the same
vi.mock("./SectionPreview", () => ({ SectionPreview: () => null }));
const stage = vi.hoisted(() => ({ frameMs: 2 }));
vi.mock("@/components/stage/export/OfflineStage", () => ({
  OfflineStage: class {
    webgl = true;
    program = { state: "ready" };
    prepare = () => Promise.resolve();
    renderFrame = () => new Promise((r) => setTimeout(r, stage.frameMs));
    drawFull() {}
    destroy() {}
  },
}));

const poster = (over: Partial<Poster> = {}): Poster => ({ on: true, style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0, ...over });
const written = { version: 1, engine: "claude", model: "claude-opus-5-6", title: "雨窗", concept: "一扇窗", source: "vec3 scene(vec2 fc) { return uBg; }", sections: [], enabled: true, createdAt: "2026-12-22T10:00:00.000Z" } as unknown as NonNullable<DesignPlan["sceneProgram"]>;
const still = (id: string, extra: Partial<Asset> = {}): Asset => ({ id, kind: "image", name: id, mimeType: "image/jpeg", file: `${id}.jpg`, width: 1536, height: 864, bytes: 1000, createdAt: "2026-01-01T00:00:00.000Z", origin: AI_BACKGROUND_ORIGIN, ...extra });

const SONG = "/api/projects/p1";
const REVIEW = `${SONG}/visual-review`;
const picksOf = (p: Poster | null | undefined) => (p?.on ? { style: p.style, inks: p.inks, subject: p.subject, glyph: p.glyph, vary: p.vary } : null);

function serve(over: { plan?: Partial<DesignPlan>; assets?: Asset[]; output?: Partial<Project["output"]> } = {}) {
  const sent: { method: string; path: string; body: Record<string, unknown>; keepalive: boolean }[] = [];
  const s = {
    song: {
      id: `p1`, createdAt: "", updatedAt: "", status: "ready", meta: { title: "夜雨", artist: "浮島", duration: 40, fileName: "a.wav", mimeType: "audio/wav" }, audioFile: "a.wav",
      analysis: null, lyrics: testLyrics(), research: null, plan: { ...testPlan(), sceneProgram: written, ...over.plan }, assets: over.assets ?? [], output: { ...defaultOutput(), ...over.output },
    } as unknown as Project,
    sent,
    /** how long an answer takes, per "METHOD path"; a request reads and writes the song when it is done */
    slow: {} as Record<string, number>,
    motion: { pending: null as { still: string; startedAt: string } | null, calls: 0 },
    calls: 0,
    review: { auto: false, verdict: "keep", change: {} as Partial<Poster> },
    refuse: "",
    to: (method: string, path: string) => sent.filter((r) => r.method === method && r.path === path),
    /** the posters that were saved, alone or inside a plan */
    posters: () => sent.filter((r) => r.method === "PATCH" && r.body.poster).map((r) => r.body.poster as Poster),
  };
  const plan = () => s.song.plan!;
  const stamp = () => JSON.stringify([plan().sceneProgram?.source, picksOf(plan().poster as Poster)]);
  const backgrounds = () => ({ enabled: true, provider: "gemini", kept: s.song.assets.length, maxKept: MAX_AI_BACKGROUNDS, calls: s.calls, maxCalls: MAX_AI_BACKGROUND_CALLS, running: false, assets: s.song.assets });
  const motion = () => ({ enabled: true, provider: "gemini", supported: true, seconds: 8, resolution: "720p", calls: s.motion.calls, maxCalls: 4, ...(s.motion.pending ? { pending: s.motion.pending } : {}), assets: s.song.assets });
  const refused = (error: string): [number, unknown] => [409, { error }];
  const answers: Record<string, (body: Record<string, unknown>) => [number, unknown]> = {
    "GET /api/status": () => [200, { claude: true, model: "m", dataDir: "", storage: { mode: "local", cloudConfigured: false, missing: [], onVercel: false }, auth: false }],
    [`GET ${SONG}`]: () => [200, s.song],
    [`PATCH ${SONG}`]: (body) => {
      if (body.poster && s.refuse) return refused(s.refuse);
      // (a plan without a poster keeps the stored one)
      if (body.plan) s.song = { ...s.song, plan: { poster: plan().poster, ...(body.plan as DesignPlan) } };
      if (body.poster) s.song = { ...s.song, plan: { ...plan(), poster: body.poster as Poster } };
      return [200, s.song];
    },
    [`GET ${REVIEW}`]: () => [200, { enabled: true, eligible: !!picksOf(plan().poster as Poster) || plan().sceneProgram?.engine === "claude", auto: s.review.auto, running: false, stamp: stamp(), frames: [{ state: "chorus", sectionId: "s1", t: 12 }] }],
    [`POST ${SONG}/process`]: () => [200, s.song],
    [`GET ${SONG}/ai-backgrounds`]: () => [200, backgrounds()],
    [`POST ${SONG}/ai-backgrounds`]: () => {
      const id = `ai${++s.calls}`;
      s.song = { ...s.song, assets: [...s.song.assets, still(id)] };
      return [200, { ...backgrounds(), created: id }];
    },
    [`GET ${SONG}/ai-motion`]: () => [200, motion()],
    [`POST ${SONG}/ai-motion/check`]: () => {
      const of = s.motion.pending!.still;
      s.motion.pending = null;
      s.song = { ...s.song, assets: [...s.song.assets, still("clip", { kind: "video", mimeType: "video/mp4", motionOf: of })] };
      return [200, { ...motion(), created: "clip" }];
    },
  };
  /** Claude looks at what was stored when it was asked; its word is kept whichever look is on by then. */
  const look = async (body: Record<string, unknown>, wait: number): Promise<[number, unknown]> => {
    if (body.stamp !== stamp()) return refused("專屬畫面已經更新，請重新整理頁面後再看成品。");
    const seen = plan().poster as Poster | undefined;
    s.review.auto = false;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const now = seen?.on ? { ...(plan().poster as Poster), ...s.review.change } : plan().poster;
    const review = { verdict: s.review.verdict, notes: "很好讀。", frames: 1, at: `t${sent.length}`, of: seen?.on ? picksOf({ ...(now as Poster), on: true }) : null };
    s.song = { ...s.song, plan: { ...plan(), poster: now, sceneProgram: { ...plan().sceneProgram!, review: review as never } } };
    return [200, { project: s.song }];
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${url}`;
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    sent.push({ method: init.method ?? "GET", path: url, body, keepalive: init.keepalive === true });
    const wait = s.slow[key] ?? 0;
    if (key !== `POST ${REVIEW}` && wait) await new Promise((r) => setTimeout(r, wait));
    const [status, data] = key === `POST ${REVIEW}` ? await look(body, wait) : (answers[key]?.(body) ?? [404, { error: `找不到 ${key}` }]);
    if (key.endsWith("/process")) return new Response(`data: ${JSON.stringify({ type: "done", project: data })}\n\n`, { status });
    return new Response(JSON.stringify(data), { status });
  });
  return s;
}

let page: Awaited<ReturnType<typeof mount>> | null = null;
let browser: ReturnType<typeof stubDocument>;
const open = async (wait = 60) => {
  page = await mount(createElement(ProcessClient, { id: "p1", run: false, aiBackgroundsEnabled: true }));
  await settle(wait);
  return page.host;
};
const leave = async () => {
  await page?.unmount();
  page = null;
};
const button = (host: FakeElement, text: string) => elements(host).find((e) => e.tagName === "BUTTON" && e.textContent.trim().startsWith(text)) ?? null;
const looks = (host: FakeElement, label: string) => press(elements(byTestId(host, "poster-panel")!).find((e) => e.getAttribute("role") === "radio" && e.textContent === label) ?? null);
const openCinema = (host: FakeElement) => {
  const details = elements(byTestId(host, "cinema-settings")!).find((e) => e.tagName === "DETAILS")!;
  details.open = true;
  return settleAfter(() => (propsOf(details).onToggle as (e: unknown) => void)({ currentTarget: details }));
};
async function settleAfter(fn: () => void) {
  const { act } = await import("react");
  await act(async () => fn());
  await settle(30);
}
const alertText = (host: FakeElement) => elements(host).filter((e) => e.getAttribute("role") === "alert").map((e) => e.textContent).join("");

beforeEach(() => {
  browser = stubDocument();
  stage.frameMs = 2;
});
afterEach(async () => {
  await leave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("paid pictures (AI 背景圖, 動態背景) go on whichever look is on the wall", () => {
  it("a clip that is being made is fetched, with 「電影感的設定」 closed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const s = serve({ plan: { poster: poster() }, assets: [still("ai1")] });
    s.motion.pending = { still: "ai1", startedAt: new Date().toISOString() };
    const host = await open();
    expect(byTestId(host, "poster-panel")?.getAttribute("data-look")).toBe("poster");
    await settle(9000);
    expect(s.to("POST", `${SONG}/ai-motion/check`)).toHaveLength(1);
    expect(s.song.assets.map((a) => a.id)).toEqual(["ai1", "clip"]);
  });

  it("a batch of stills started in 電影感 is finished after a press on 音樂祭看板", async () => {
    const s = serve({ plan: { poster: poster({ on: false }) } });
    const host = await open();
    const count = elements(byTestId(host, "ai-backgrounds")!).find((e) => e.tagName === "SELECT")!;
    await settleAfter(() => (propsOf(count).onChange as (e: unknown) => void)({ target: { value: "3" } }));
    s.slow[`POST ${SONG}/ai-backgrounds`] = 40;
    await press(button(host, "生成 3 張"));
    await looks(host, "音樂祭看板");
    await settle(250);
    expect(byTestId(host, "poster-panel")?.getAttribute("data-look")).toBe("poster");
    expect(s.to("POST", `${SONG}/ai-backgrounds`).map((r) => r.body.expectCalls)).toEqual([0, 1, 2]);
    // …and the page has them
    await openCinema(host);
    expect(elements(host).filter((e) => e.hasAttribute("data-ai-still"))).toHaveLength(3);
  });

  it("leaving the page still buys nothing more", async () => {
    const s = serve({ plan: { poster: poster({ on: false }) } });
    const host = await open();
    const count = elements(byTestId(host, "ai-backgrounds")!).find((e) => e.tagName === "SELECT")!;
    await settleAfter(() => (propsOf(count).onChange as (e: unknown) => void)({ target: { value: "3" } }));
    s.slow[`POST ${SONG}/ai-backgrounds`] = 30;
    await press(button(host, "生成 3 張"));
    await leave();
    await settle(120);
    expect(s.to("POST", `${SONG}/ai-backgrounds`)).toHaveLength(1);
  });
});
