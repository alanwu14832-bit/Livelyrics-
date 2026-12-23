// The design overview itself, mounted against a stand-in for the app's server (one song, kept the way the
// routes keep it): what it asks for, saves and says while a 音樂祭看板 is on the wall.

import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_BACKGROUND_ORIGIN, MAX_AI_BACKGROUND_CALLS, MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { defaultOutput } from "@/lib/output";
import { planHash } from "@/lib/plan-hash";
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
const stage = vi.hoisted(() => ({ frameMs: 2, last: null as unknown }));
vi.mock("./title-glyphs", () => ({ renderTitleGlyphs: async () => ({ canvas: {}, layout: "card-1", fontsReady: true }), previewMaterial: () => {}, glyphsBase64: () => "" }));
vi.mock("@/components/stage/export/OfflineStage", () => ({
  OfflineStage: class {
    constructor(project: unknown) {
      stage.last = project;
    }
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
/** (the page looks at a program once per visit, and the tests share one visit: each song has its own) */
let songs = 0;
const still = (id: string, extra: Partial<Asset> = {}): Asset => ({ id, kind: "image", name: id, mimeType: "image/jpeg", file: `${id}.jpg`, width: 1536, height: 864, bytes: 1000, createdAt: "2026-01-01T00:00:00.000Z", origin: AI_BACKGROUND_ORIGIN, ...extra });

const SONG = "/api/projects/p1";
const REVIEW = `${SONG}/visual-review`;
const picksOf = (p: Poster | null | undefined) => (p?.on ? { style: p.style, inks: p.inks, subject: p.subject, glyph: p.glyph, vary: p.vary } : null);

function serve(over: { plan?: Partial<DesignPlan>; assets?: Asset[]; output?: Partial<Project["output"]> } = {}) {
  const sent: { method: string; path: string; body: Record<string, unknown>; keepalive: boolean }[] = [];
  const s = {
    song: {
      id: `p1`, createdAt: "", updatedAt: "", status: "ready", meta: { title: "夜雨", artist: "浮島", duration: 40, fileName: "a.wav", mimeType: "audio/wav" }, audioFile: "a.wav",
      analysis: null, lyrics: testLyrics(), research: null, plan: { ...testPlan(), sceneProgram: { ...written, createdAt: `${written.createdAt}/${++songs}` }, ...over.plan }, assets: over.assets ?? [], output: { ...defaultOutput(), ...over.output },
    } as unknown as Project,
    sent,
    /** how long an answer takes (ms, or until something happens), per "METHOD path"; a request reads and writes the song when it is done */
    slow: {} as Record<string, number | Promise<unknown>>,
    motion: { pending: null as { still: string; startedAt: string } | null, calls: 0 },
    calls: 0,
    review: { auto: false, verdict: "keep", change: {} as Partial<Poster> },
    refuse: "",
    /** what a run says on its way, and why it fails */
    log: [] as string[],
    fail: "",
    to: (method: string, path: string) => sent.filter((r) => r.method === method && r.path === path),
    /** the posters that were saved, alone or inside a plan */
    posters: () => sent.filter((r) => r.method === "PATCH" && r.body.poster).map((r) => r.body.poster as Poster),
  };
  const plan = () => s.song.plan!;
  let saves = 0;
  const store = (change: Partial<Project>) => {
    s.song = { ...s.song, ...change, updatedAt: `save-${++saves}` };
  };
  const stamp = () => JSON.stringify([plan().sceneProgram?.source, picksOf(plan().poster as Poster)]);
  const backgrounds = () => ({ enabled: true, provider: "gemini", material: { supported: true }, kept: s.song.assets.length, maxKept: MAX_AI_BACKGROUNDS, calls: s.calls, maxCalls: MAX_AI_BACKGROUND_CALLS, running: false, assets: s.song.assets });
  const motion = () => ({ enabled: true, provider: "gemini", supported: true, seconds: 8, resolution: "720p", calls: s.motion.calls, maxCalls: 4, ...(s.motion.pending ? { pending: s.motion.pending } : {}), assets: s.song.assets });
  const refused = (error: string): [number, unknown] => [409, { error }];
  const answers: Record<string, (body: Record<string, unknown>) => [number, unknown]> = {
    "GET /api/status": () => [200, { claude: true, model: "m", dataDir: "", storage: { mode: "local", cloudConfigured: false, missing: [], onVercel: false }, auth: false }],
    [`GET ${SONG}`]: () => [200, s.song],
    [`PATCH ${SONG}`]: (body) => {
      if (body.poster && s.refuse) return refused(s.refuse);
      // (a plan without a poster keeps the stored one)
      if (body.plan) store({ plan: { ...(plan().poster ? { poster: plan().poster } : {}), ...(body.plan as DesignPlan) } });
      if (body.poster) store({ plan: { ...plan(), poster: body.poster as Poster } });
      // (the card's picture: only one of the plan that is stored, and no work on the song)
      const thumb = body.thumb as Project["thumb"];
      if (thumb?.plan === planHash(plan())) s.song = { ...s.song, thumb };
      return [200, s.song];
    },
    [`GET ${REVIEW}`]: () => [200, { enabled: true, eligible: !!picksOf(plan().poster as Poster) || plan().sceneProgram?.engine === "claude", auto: s.review.auto, running: false, stamp: stamp(), frames: [{ state: "chorus", sectionId: "s1", t: 12 }] }],
    [`POST ${SONG}/process`]: () => [200, s.song],
    [`GET ${SONG}/ai-backgrounds`]: () => [200, backgrounds()],
    [`POST ${SONG}/ai-backgrounds`]: () => {
      const id = `ai${++s.calls}`;
      store({ assets: [...s.song.assets, still(id)] });
      return [200, { ...backgrounds(), created: id }];
    },
    [`GET ${SONG}/ai-motion`]: () => [200, motion()],
    [`POST ${SONG}/ai-motion/check`]: () => {
      const of = s.motion.pending!.still;
      s.motion.pending = null;
      store({ assets: [...s.song.assets, still("clip", { kind: "video", mimeType: "video/mp4", motionOf: of })] });
      return [200, { ...motion(), created: "clip" }];
    },
  };
  /** Claude looks at what was stored when it was asked; its word is kept whichever look is on by then. */
  const look = async (body: Record<string, unknown>, wait: Promise<unknown>): Promise<[number, unknown]> => {
    if (body.stamp !== stamp()) return refused("專屬畫面已經更新，請重新整理頁面後再看成品。");
    const seen = plan().poster as Poster | undefined;
    s.review.auto = false;
    await wait;
    const now = seen?.on ? { ...(plan().poster as Poster), ...s.review.change } : plan().poster;
    const review = { verdict: s.review.verdict, notes: "很好讀。", frames: 1, at: `t${sent.length}`, of: seen?.on ? picksOf({ ...(now as Poster), on: true }) : null };
    store({ plan: { ...plan(), poster: now, sceneProgram: { ...plan().sceneProgram!, review: review as never } } });
    return [200, { project: s.song }];
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${url}`;
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    sent.push({ method: init.method ?? "GET", path: url, body, keepalive: init.keepalive === true });
    const slow = s.slow[key] ?? 0;
    const wait = typeof slow === "number" ? new Promise((r) => setTimeout(r, slow)) : slow;
    if (key !== `POST ${REVIEW}` && slow) await wait;
    const [status, data] = key === `POST ${REVIEW}` ? await look(body, wait) : (answers[key]?.(body) ?? [404, { error: `找不到 ${key}` }]);
    if (key.endsWith("/process")) {
      const events = [...s.log.map((message) => ({ type: "log", step: "design", message })), s.fail ? { type: "error", message: s.fail } : { type: "done", project: data }];
      return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { status });
    }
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
/** Let the page work until something is true (or a second has passed: the expectation that follows says what is missing). */
async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await settle(10);
}
/** An answer that comes when the test says so. */
function held() {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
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
    // (long enough that a busy machine leaves the page within the first one)
    s.slow[`POST ${SONG}/ai-backgrounds`] = 600;
    await press(button(host, "生成 3 張"));
    await leave();
    await settle(1500);
    expect(s.to("POST", `${SONG}/ai-backgrounds`)).toHaveLength(1);
  });
});

describe("「電影感的設定」 leaves the wall alone", () => {
  it("「重新產生畫面」 asks for 電影感 only", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    await openCinema(host);
    await press(byTestId(host, "scene-regenerate"));
    await press(byTestId(host, "scene-regenerate-go"));
    await settle(30);
    expect(s.to("POST", `${SONG}/process`).map((r) => r.body)).toEqual([{ steps: ["scene"], scene: "cinema" }]);
  });

  it("a switch in it is saved without the poster", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    await openCinema(host);
    const toggle = byTestId(host, "scene-toggle")!;
    await settleAfter(() => (propsOf(toggle).onClick as ((e: unknown) => void) | undefined)?.({ preventDefault: () => {} }));
    const saved = s.sent.find((r) => r.method === "PATCH" && r.body.plan);
    expect((saved?.body.plan as DesignPlan).sceneProgram!.enabled).toBe(false);
    expect(saved!.body.plan).not.toHaveProperty("poster");
  });
});

describe("「電影感的設定」 says what of it is on the wall", () => {
  const typeSystem = { voice: "ink", params: {}, color: "solid", fonts: { cjk: "noto-sans-tc", latin: "space-grotesk" }, weight: 700, ornaments: [], seal: "", rationale: "", lines: [] } as unknown as DesignPlan["typeSystem"];
  const found = (host: FakeElement, attribute: string) => elements(host).find((e) => e.hasAttribute(attribute)) ?? null;

  it("the song's own model is what the poster prints: the sentence says so, and an open console hears of another one", async () => {
    const heard: StageMessage[] = [];
    const channel = new BroadcastChannel(channelName("p1"));
    channel.onmessage = (e: MessageEvent<StageMessage>) => heard.push(e.data);
    try {
      serve({ plan: { poster: poster({ subject: "own" }), sceneProgram: { ...written, engine: "offline", sculpture: { library: "tram" } } as unknown as DesignPlan["sceneProgram"] } });
      const host = await open();
      expect(byTestId(host, "cinema-note")?.textContent).toContain("看板的主角用的是這裡的「立體主角」");
      await openCinema(host);
      await press(byTestId(host, "sculpture-open"));
      await press(byTestId(host, "sculpture-umbrella"));
      await settle(30);
      expect(byTestId(host, "kv-concept")?.textContent).toContain("主角是「雨傘」");
      const program = heard.flatMap((m) => (m.type === "plan" ? [m.plan.sceneProgram?.sculpture as { library?: string }] : [])).at(-1);
      expect(program?.library).toBe("umbrella");
    } finally {
      channel.close();
    }
  });

  it("字卡質感 is not sold while a poster prints the title flat, and a stored one is not called in use", async () => {
    const material = still("m1", { titleCard: "card-1", name: "鏽鐵" });
    const song = (on: boolean) => serve({ plan: { poster: poster({ on }), typeSystem }, assets: [material], output: { titleCard: true } });
    song(true);
    let host = await open();
    expect(byTestId(host, "cinema-note")?.textContent).toContain("「歌名字卡」");
    await openCinema(host);
    expect(propsOf(found(host, "data-title-material-start")!).disabled).toBe(true);
    expect(found(host, "data-title-material-poster")?.textContent).toContain("看板的歌名只用墨色印");
    expect(found(host, "data-title-material-card")?.textContent).toContain("現在牆上的看板不會用到它");
    await leave();
    song(false);
    host = await open();
    expect(propsOf(found(host, "data-title-material-start")!).disabled).toBe(false);
    expect(found(host, "data-title-material-poster")).toBeNull();
    expect(found(host, "data-title-material-card")?.textContent).toContain("舞台和匯出的影片會用它顯示歌名");
  });

  it("a still is bought with the real reason why it will not show; one the poster prints needs no question", async () => {
    serve({ plan: { poster: poster() } });
    let host = await open();
    await openCinema(host);
    await press(button(host, "生成 1 張"));
    expect(host.textContent).toContain("牆上是看板，這張不會自動出現，仍要生成？");
    expect(host.textContent).not.toContain("LED 安全保護關閉中");
    await leave();
    const s = serve({ plan: { poster: poster({ subject: "still" }) }, assets: [still("kept")] });
    host = await open();
    expect(byTestId(host, "cinema-note")?.textContent).toContain("看板的主角用的是這裡的「AI 背景圖」");
    expect(byTestId(host, "kv-concept")?.textContent).toContain("主角是「AI 背景圖」");
    await openCinema(host);
    await press(button(host, "生成 1 張"));
    await settle(30);
    expect(s.to("POST", `${SONG}/ai-backgrounds`)).toHaveLength(1);
  });
});

describe("「重新設計」 with a 音樂祭看板 on the wall", () => {
  const chips = (host: FakeElement) => elements(elements(host).find((e) => e.getAttribute("aria-label") === "常用指示")!).filter((e) => e.tagName === "BUTTON").map((e) => e.textContent);

  it("offers instructions that change the poster; 電影感 keeps its own", async () => {
    serve({ plan: { poster: poster({ inks: "acid" }) } });
    let host = await open();
    expect(chips(host)).toEqual(["副歌更熱血一點", "整體更安靜、留白多一點", "換成撕紙拼貼", "換成橘火", "減少歌詞，讓畫面當主角", "換一個新方向"]);
    await leave();
    serve({ plan: { poster: poster({ on: false }) } });
    host = await open();
    expect(chips(host)).toContain("主歌用直排歌詞");
  });

  it("says so when an instruction changed nothing on the wall", async () => {
    const s = serve({ plan: { poster: poster() } });
    s.log = ["字體改成明體", "已依指示調整。這個指示只改了電影感；牆上的看板沒有變，風格與墨色可以在「畫面風格」直接換。"];
    const host = await open();
    await press(button(host, "重新設計"));
    await settle(30);
    const done = elements(host).map((e) => e.textContent).find((t) => t.startsWith("設計完成"));
    expect(done).toContain("這個指示只改了電影感；牆上的看板沒有變，風格與墨色可以在「畫面風格」直接換。");
    expect(done).not.toContain("已依指示調整。");
  });

  it("a redrawn 電影感 picture is not announced as a new design of the wall", async () => {
    serve({ plan: { poster: poster() } });
    const host = await open();
    await openCinema(host);
    await press(byTestId(host, "scene-regenerate"));
    await press(byTestId(host, "scene-regenerate-go"));
    await settle(30);
    const said = elements(host).map((e) => e.textContent);
    expect(said.some((t) => t.startsWith("電影感的畫面換好了") && t.includes("牆上還是同一張看板"))).toBe(true);
    expect(said.some((t) => t.startsWith("設計完成"))).toBe(false);
  });

  it("a run started by a timing banner says that the look stays, also when it is retried", async () => {
    const s = serve({ plan: { poster: poster() } });
    s.fail = "雲端逾時";
    page = await mount(createElement(ProcessClient, { id: "p1", run: true, steps: ["design", "scene"], keepLook: true }));
    await settle(60);
    const asked = () => s.to("POST", `${SONG}/process`).map((r) => r.body);
    expect(asked()).toEqual([{ steps: ["design", "scene"], keepLook: true }]);
    await press(button(page.host, "重試"));
    await settle(30);
    expect(asked()[1]).toMatchObject({ keepLook: true });
  });
});

describe("看成品 on the overview", () => {
  it("a pick made a moment ago is what the designer is shown", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    s.slow[`PATCH ${SONG}`] = 30;
    await choose(byTestId(host, "poster-inks-teal"));
    await choose(byTestId(host, "poster-style-wave"));
    await settle(150);
    await press(byTestId(host, "poster-review-ask"));
    await settle(80);
    expect(s.to("POST", REVIEW)).toHaveLength(1);
    expect(byTestId(host, "poster-review")?.textContent).toContain("設計師看過 1 張實際畫面，沒有修改");
    expect(s.song.plan!.poster).toMatchObject({ inks: "teal", style: "wave" });
  });

  it("…also when the button is pressed before the pick is saved", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    await choose(byTestId(host, "poster-inks-teal"));
    await press(byTestId(host, "poster-review-ask"));
    await settle(40);
    expect(s.to("POST", REVIEW)).toEqual([]);
    saving.release();
    await until(() => !!byTestId(host, "poster-review")?.textContent.includes("沒有修改"));
    expect((s.song.plan!.sceneProgram!.review as unknown as { of: Poster }).of.inks).toBe("teal");
  });

  it("the button appears once a poster has been switched on over a picture Claude did not write", async () => {
    const s = serve({ plan: { poster: poster({ on: false }), sceneProgram: { ...written, engine: "offline" } } });
    const host = await open();
    s.slow[`PATCH ${SONG}`] = 40;
    await looks(host, "音樂祭看板");
    await settle(150);
    expect(byTestId(host, "poster-review-ask")).not.toBeNull();
  });

  it("a poster the designer changed goes to an open console and its projection", async () => {
    const s = serve({ plan: { poster: poster() } });
    s.review = { auto: true, verdict: "revised", change: { inks: "moss" } };
    const heard: StageMessage[] = [];
    const channel = new BroadcastChannel(channelName("p1"));
    channel.onmessage = (e: MessageEvent<StageMessage>) => heard.push(e.data);
    try {
      const host = await open(200);
      expect(byTestId(host, "poster-panel")?.getAttribute("data-poster")).toBe("print/moss/umbrella/0");
      expect(heard.some((m) => m.type === "plan" && (m.plan.poster as Poster).inks === "moss")).toBe(true);
    } finally {
      channel.close();
    }
  });

  it("the look can be switched while Claude looks at the 電影感 picture: its answer is kept and shown there", async () => {
    const s = serve({ plan: { poster: poster({ on: false }) } });
    s.review.auto = true;
    const claude = held();
    s.slow[`POST ${REVIEW}`] = claude.wait;
    const host = await open();
    await until(() => s.to("POST", REVIEW).length === 1);
    await looks(host, "音樂祭看板");
    await until(() => byTestId(host, "poster-review-ask") != null);
    expect(s.song.plan!.poster?.on).toBe(true);
    // the other look's button waits, and says for what; the picks do not
    expect(propsOf(byTestId(host, "poster-review-ask")!).disabled).toBe(true);
    expect(byTestId(host, "poster-review")?.textContent).toBe("正在請設計師看電影感的畫面，看完才能看這張看板。");
    await choose(byTestId(host, "poster-inks-teal"));
    claude.release();
    await settle(60);
    expect(alertText(host)).toBe("");
    // nobody looked at this poster
    expect(byTestId(host, "poster-review")).toBeNull();
    expect(byTestId(host, "poster-panel")?.getAttribute("data-poster")).toBe("print/teal/umbrella/0");
    await looks(host, "電影感");
    await until(() => byTestId(host, "scene-review") != null);
    expect(byTestId(host, "scene-review")?.textContent).toContain("沒有修改");
  });

  it("while Claude looks at the poster its picks wait, and the look can still be switched", async () => {
    const s = serve({ plan: { poster: poster() } });
    s.review.auto = true;
    const claude = held();
    s.slow[`POST ${REVIEW}`] = claude.wait;
    const host = await open();
    await until(() => byTestId(host, "poster-review")?.getAttribute("data-review-phase") === "sending");
    await choose(byTestId(host, "poster-inks-teal"));
    expect(s.posters()).toEqual([]);
    await looks(host, "電影感");
    await until(() => byTestId(host, "scene-review") != null);
    expect(byTestId(host, "scene-review")?.textContent).toBe("正在請設計師看音樂祭看板，看完才能看這個畫面。");
    claude.release();
    await settle(60);
    expect(s.song.plan!.poster).toMatchObject({ on: false, inks: "ember" });
    expect(s.song.plan!.sceneProgram!.review?.verdict).toBe("keep");
    // (that was the poster, not this picture)
    expect(byTestId(host, "scene-review")).toBeNull();
  });

  it("a look asked for is called off, unpaid, when the look is switched while its frames are being rendered", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    stage.frameMs = 80;
    await press(byTestId(host, "poster-review-ask"));
    await until(() => byTestId(host, "poster-review")?.getAttribute("data-review-phase") === "rendering");
    // (asked for by hand: what is being shown to the designer waits, too)
    expect(propsOf(elements(byTestId(host, "poster-inks-teal")!).find((e) => e.tagName === "INPUT")!).disabled).toBe(true);
    await looks(host, "電影感");
    await settle(250);
    expect(s.to("POST", REVIEW)).toEqual([]);
    expect(byTestId(host, "scene-review")).toBeNull();
    await looks(host, "音樂祭看板");
    await settle(250);
    expect(byTestId(host, "poster-review")).toBeNull();
    expect(propsOf(byTestId(host, "poster-review-ask")!).disabled).toBeFalsy();
  });

  it("when another window changed the song since, the designer is shown what is stored, and so is the operator", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    s.song = { ...s.song, updatedAt: "elsewhere", plan: { ...s.song.plan!, poster: poster({ inks: "moss" }) } };
    await press(byTestId(host, "poster-review-ask"));
    await until(() => byTestId(host, "poster-review")?.getAttribute("data-review-verdict") === "keep");
    expect((stage.last as Project).plan!.poster?.inks).toBe("moss");
    expect(byTestId(host, "poster-panel")?.getAttribute("data-poster")).toBe("print/moss/umbrella/0");
    expect(s.to("POST", REVIEW)).toHaveLength(1);
  });

  it("once something was picked by hand no look starts by itself", async () => {
    const s = serve({ plan: { poster: poster() } });
    s.review.auto = true;
    stage.frameMs = 60;
    const host = await open(20);
    await choose(byTestId(host, "poster-inks-lavender"));
    await settle(400);
    expect(s.to("POST", REVIEW)).toEqual([]);
    expect(s.song.plan!.poster?.inks).toBe("lavender");
    // the button is still there for the operator
    expect(propsOf(byTestId(host, "poster-review-ask")!).disabled).toBeFalsy();
  });

  it("the line under the picture is only about that picture", async () => {
    const review = (of: unknown) => ({ ...written, review: { verdict: "keep", notes: "", frames: 3, at: "t", ...(of === undefined ? {} : { of }) } }) as unknown as DesignPlan["sceneProgram"];
    const at = async (p: Poster, of: unknown) => {
      serve({ plan: { poster: p, sceneProgram: review(of) } });
      const host = await open();
      const said = { poster: byTestId(host, "poster-review")?.textContent ?? null, cinema: byTestId(host, "scene-review")?.textContent ?? null };
      await leave();
      return said;
    };
    const line = "看成品：設計師看過 3 張實際畫面，沒有修改。";
    expect(await at(poster(), picksOf(poster()))).toEqual({ poster: line, cinema: null });
    // another style was picked since
    expect(await at(poster({ style: "monolith" }), picksOf(poster()))).toEqual({ poster: null, cinema: null });
    // a look at the 電影感 picture, or one from before there were posters
    expect(await at(poster(), null)).toEqual({ poster: null, cinema: null });
    expect(await at(poster(), undefined)).toEqual({ poster: null, cinema: null });
    expect(await at(poster({ on: false }), null)).toEqual({ poster: null, cinema: line });
    expect(await at(poster({ on: false }), undefined)).toEqual({ poster: null, cinema: line });
    expect(await at(poster({ on: false }), picksOf(poster()))).toEqual({ poster: null, cinema: null });
  });
});

describe("saving picks", () => {
  it("says so while a pick is on its way, and when it is there", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    expect(byTestId(host, "poster-save")?.textContent).toBe("");
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    await choose(byTestId(host, "poster-inks-teal"));
    expect(byTestId(host, "poster-save")?.textContent).toBe("儲存中…");
    saving.release();
    await settle(20);
    expect(byTestId(host, "poster-save")?.textContent).toBe("已儲存");
  });

  it("the newest pick is sent at once when the page is closed in the middle of a save, and only once", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    await choose(byTestId(host, "poster-inks-teal"));
    await choose(byTestId(host, "poster-inks-moss"));
    const sent = () => s.to("PATCH", SONG).filter((r) => r.body.poster).map((r) => [(r.body.poster as Poster).inks, r.keepalive]);
    expect(sent()).toEqual([["teal", true]]);
    browser.emit("pagehide");
    expect(sent()).toEqual([["teal", true], ["moss", true]]);
    // (the browser may bring the page back)
    saving.release();
    await settle(40);
    expect(sent()).toHaveLength(2);
    expect(byTestId(host, "poster-save")?.textContent).toBe("已儲存");
  });

  it("…and when the page is left it follows the save before it; a console opened meanwhile hears of it", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    await choose(byTestId(host, "poster-inks-teal"));
    await choose(byTestId(host, "poster-inks-moss"));
    await leave();
    const heard: StageMessage[] = [];
    const channel = new BroadcastChannel(channelName("p1"));
    channel.onmessage = (e: MessageEvent<StageMessage>) => heard.push(e.data);
    try {
      saving.release();
      await settle(60);
      expect(s.posters().map((p) => p.inks)).toEqual(["teal", "moss"]);
      expect(s.song.plan!.poster?.inks).toBe("moss");
      expect(heard.flatMap((m) => (m.type === "plan" ? [(m.plan.poster as Poster).inks] : []))).toEqual(["moss"]);
    } finally {
      channel.close();
    }
  });

  it("another answer that arrives before the pick is stored does not put the old poster back", async () => {
    const s = serve({ plan: { poster: poster(), sceneProgram: { ...written, engine: "offline" } } });
    const host = await open();
    await openCinema(host);
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    // the switch is saved with the poster of before…
    await settleAfter(() => (propsOf(byTestId(host, "scene-toggle")!).onClick as ((e: unknown) => void) | undefined)?.({ preventDefault: () => {} }));
    delete s.slow[`PATCH ${SONG}`];
    const slow = held();
    vi.stubGlobal("fetch", ((through: typeof fetch) => async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH" && String(init.body).includes("teal")) await slow.wait;
      return through(url, init);
    })(fetch));
    await choose(byTestId(host, "poster-inks-teal"));
    // …and answered while the pick is still on its way
    saving.release();
    await settle(30);
    expect(s.song.plan!.sceneProgram!.enabled).toBe(false);
    expect(byTestId(host, "poster-panel")?.getAttribute("data-poster")).toBe("print/teal/umbrella/0");
    slow.release();
    await settle(30);
    expect(s.song.plan!.poster?.inks).toBe("teal");
  });

  it("a run of the song waits for the last pick", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    const saving = held();
    s.slow[`PATCH ${SONG}`] = saving.wait;
    await choose(byTestId(host, "poster-inks-teal"));
    await choose(byTestId(host, "poster-inks-moss"));
    await press(elements(host).find((e) => e.tagName === "BUTTON" && e.textContent.trim() === "重新設計") ?? null);
    expect(s.to("POST", `${SONG}/process`)).toEqual([]);
    saving.release();
    await until(() => s.to("POST", `${SONG}/process`).length === 1);
    expect(s.sent.flatMap((r) => (r.body.poster ? [(r.body.poster as Poster).inks] : r.path.endsWith("/process") ? ["run"] : []))).toEqual(["teal", "moss", "run"]);
  });

  it("a pick refused while the song is being processed is put back, with the server's reason", async () => {
    const s = serve({ plan: { poster: poster() } });
    const host = await open();
    s.refuse = "這首歌正在處理中，完成後再換看板。";
    await choose(byTestId(host, "poster-inks-teal"));
    await settle(30);
    expect(alertText(byTestId(host, "poster-panel")!)).toContain("這首歌正在處理中，完成後再換看板。");
    expect(byTestId(host, "poster-panel")?.getAttribute("data-poster")).toBe("print/ember/umbrella/0");
  });
});
