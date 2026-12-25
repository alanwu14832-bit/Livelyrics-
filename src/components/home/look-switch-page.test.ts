// 整批換風格 on the two pages that have it, mounted on the small DOM against the app's own routes and a real
// data folder: what a run leaves behind when the connection goes, the page is left, or a list arrives late.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as BAND } from "@/app/api/bands/[id]/route";
import { POST as SWITCH } from "@/app/api/projects/[id]/poster/route";
import { GET as SONG, PATCH } from "@/app/api/projects/[id]/route";
import { GET as LIST } from "@/app/api/projects/route";
import { GET as SHOWS } from "@/app/api/shows/route";
import { BandClient } from "@/components/band/BandClient";
import { planHash } from "@/lib/plan-hash";
import { createBand } from "@/lib/server/band-storage";
import { offlineDesign } from "@/lib/server/designer/offline";
import { demoInput } from "@/lib/server/designer/testing/fixtures";
import { switchLook } from "@/lib/server/poster";
import { createProject, getProject, listProjects, updateProject } from "@/lib/server/storage";
import type { Poster } from "@/lib/poster/spec";
import type { DesignPlan, ProjectSummary } from "@/lib/types";
import { byTestId, elements, FakeElement, mount, press, settle, stubDocument } from "../test-dom";
import { isStill, lookOfSong, readUndo, writeUndo } from "./look-switch";
import { ProjectLibrary } from "./ProjectLibrary";

vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
// (Next's own React has the shared-element transition; the cards' springs need a layout)
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), ViewTransition: ({ children }: { children: unknown }) => children }));
vi.mock("motion/react", async () => {
  const { createElement: h, Fragment } = await import("react");
  const plain = ({ children }: { children?: unknown }) => h(Fragment, null, children as never);
  return { AnimatePresence: plain, MotionConfig: plain, motion: { li: ({ children }: { children?: unknown }) => h("li", null, children as never) } };
});
// the stage: every still takes a moment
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
vi.setConfig({ testTimeout: 30_000 });

const input = demoInput();
const bare: DesignPlan = { ...offlineDesign(input), poster: undefined };
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
let root: string;
let browser: ReturnType<typeof stubDocument>;
let page: Awaited<ReturnType<typeof mount>> | null = null;
/** the network: what was asked for, whether it is there, how long a switch takes, and who waits for the list */
const net = { down: false, ms: 0, asked: [] as string[], list: null as Promise<unknown> | null };

async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  const { pathname, href } = new URL(url, "http://localhost");
  net.asked.push(`${method} ${pathname}`);
  await Promise.resolve();
  if (net.down) throw new TypeError("Failed to fetch");
  const req = new Request(href, { method, headers: init.headers, body: init.body as string | undefined });
  const ctx = { params: Promise.resolve({ id: pathname.split("/")[3] ?? "" }) };
  if (pathname === "/api/projects") {
    const answer = await LIST(req, undefined as never);
    await net.list;
    return answer;
  }
  if (pathname === "/api/shows") return SHOWS(req, undefined as never);
  if (pathname.startsWith("/api/bands/")) return BAND(req, ctx);
  if (pathname.endsWith("/poster")) {
    if (net.ms) await new Promise((r) => setTimeout(r, net.ms));
    return SWITCH(req, ctx);
  }
  if (pathname.startsWith("/api/projects/")) return (method === "PATCH" ? PATCH : SONG)(req, ctx);
  return Response.json({ storage: { mode: "local" } });
}
const switches = () => net.asked.filter((a) => a.endsWith("/poster")).length;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-look-switch-"));
  for (const [key, value] of Object.entries({ LIVELYRICS_DATA_DIR: root, LIVELYRICS_STORAGE: "local", VERCEL: "", LIVELYRICS_PASSWORD: "", ANTHROPIC_API_KEY: "" })) vi.stubEnv(key, value);
  vi.spyOn(console, "info").mockImplementation(() => {});
  browser = stubDocument();
  vi.stubGlobal("fetch", serve);
  Object.assign(net, { down: false, ms: 0, asked: [], list: null });
  stage.frameMs = 2;
});
afterEach(async () => {
  await leave();
  // (a list that is still on its way arrives while there is a window)
  await settle(30);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});
const leave = async () => {
  await page?.unmount();
  page = null;
};

/** A band with designed songs in 電影感, each card with its still; their ids as the page lists them (the newest first). */
async function bandWith(...titles: string[]): Promise<{ band: string; ids: string[] }> {
  const band = (await createBand("浮島")).id;
  const ids: string[] = [];
  for (const title of titles) {
    const tempPath = path.join(root, `${ids.length}.part`);
    await fs.writeFile(tempPath, "x");
    const { id } = await createProject({ meta: { ...input.meta, title }, analysis: input.analysis, bandId: band, audio: { tempPath, ext: "wav" } });
    await updateProject(id, (p) => {
      p.lyrics = input.lyrics;
      p.plan = bare;
      p.status = "ready";
    });
    await updateProject(id, (p) => void (p.thumb = { url: JPEG, plan: planHash(p.plan) }), { keepDate: true });
    ids.unshift(id);
    await new Promise((r) => setTimeout(r, 3));
  }
  return { band, ids };
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 1600 && !ok(); i++) await settle(5);
  if (!ok()) throw new Error(`waited in vain: ${page?.host.textContent.slice(0, 300)}`);
};
const open = async (tree: ReturnType<typeof createElement>) => {
  page = await mount(tree);
  await until(() => !!byTestId(page!.host, "look-switch-open"));
  return page.host;
};
const openBand = (band: string) => open(createElement(BandClient, { id: band }));
const report = () => byTestId(page!.host, "look-switch-report")?.textContent ?? "";
const button = (text: string) => elements(page!.host).find((e) => e.tagName === "BUTTON" && e.textContent.trim().startsWith(text)) ?? null;
const there = () => elements(byTestId(page!.host, "look-switch-songs") ?? new FakeElement("ul", null)).filter((e) => e.hasAttribute("data-there")).length;
const done = () => until(() => byTestId(page!.host, "look-switch")?.getAttribute("data-phase") === "done");
const start = async (host: FakeElement) => {
  await press(byTestId(host, "look-switch-open"));
  await press(byTestId(host, "look-switch-run"));
};
const stored = async (ids: string[]): Promise<ProjectSummary[]> => {
  const all = await listProjects();
  return ids.map((id) => all.find((p) => p.id === id)!);
};
const looks = async (ids: string[]) => (await stored(ids)).map(lookOfSong).join(" ");
/** a pick on the song's design overview */
const pickByHand = async (id: string, over: Partial<Poster>) => {
  const poster = { ...(await getProject(id))!.plan!.poster!, ...over };
  const answer = await PATCH(new Request(`http://localhost/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ poster }) }), { params: Promise.resolve({ id }) });
  expect(answer.status).toBe(200);
};
/** the button that has the focus, by its words */
const focused = () => {
  const el = (document as unknown as { activeElement: FakeElement }).activeElement;
  return page!.host.contains(el) ? el.textContent.trim() : "(the page)";
};

describe("整批換風格 on a band's page", () => {
  it("the connection goes in the middle: the page and the report stay, 繼續 does the rest", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁", "戊");
    const host = await openBand(band);
    net.ms = 20;
    await start(host);
    await until(() => there() === 2);
    net.down = true;
    await done();
    await settle(50);
    // (the third song was on its way)
    expect(report()).toMatch(/^換了 [23] 首，還有 [23] 首沒有換。/);
    expect(host.textContent).toContain("無法連線到伺服器");
    expect(host.textContent).not.toContain("無法載入樂團");
    // nothing at all this time: the way back that is offered here is this press's, not an earlier one's
    await press(byTestId(host, "look-switch-run"));
    await start(host);
    await done();
    expect(report()).toContain("一首歌都沒有換。");
    expect(button("復原")).toBeNull();
    net.down = false;
    await press(button("繼續換剩下的"));
    await done();
    await until(() => /^[23] 首歌都換成看板了。$/.test(report()));
    expect(await looks(ids)).toBe("poster poster poster poster poster");
    await press(button("復原"));
    await until(() => report().includes("換回原本的畫面了"));
    expect((await looks(ids)).split(" ").filter((l) => l === "cinema").length).toBeGreaterThanOrEqual(2);
    expect(button("復原")).toBeNull();
  });

  it("a song the lost connection never reached and somebody gave a poster by hand later is theirs", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    const host = await openBand(band);
    net.ms = 20;
    await start(host);
    await until(() => there() === 1);
    net.down = true;
    await done();
    net.down = false;
    const rest = (await stored(ids)).filter((p) => lookOfSong(p) === "cinema").map((p) => p.id);
    expect(rest.length).toBeGreaterThanOrEqual(2);
    await switchLook(rest[0], "poster");
    await pickByHand(rest[0], { style: "wave" });
    await leave();
    const again = await openBand(band);
    await press(byTestId(again, "look-switch-open"));
    expect(byTestId(again, "look-switch")!.textContent).toContain(`上次把 ${ids.length - rest.length} 首換成看板`);
    await press(button("復原"));
    await until(() => report().includes("換回原本的畫面了"));
    expect((await stored(ids)).filter((p) => lookOfSong(p) === "poster").map((p) => p.id)).toEqual([rest[0]]);
  });

  it("停止, then 繼續: the numbers go on, and 復原 covers both goes", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁", "戊");
    const host = await openBand(band);
    net.ms = 20;
    await start(host);
    await until(() => there() === 1);
    await press(byTestId(host, "look-switch-stop"));
    expect(report()).toBe("換完這首就停。");
    await done();
    expect(report()).toBe("換了 2 首，還有 3 首沒有換。");
    await press(button("繼續換剩下的 3 首"));
    await done();
    expect(report()).toBe("5 首歌都換成看板了。");
    await press(button("復原"));
    await until(() => report() === "5 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema cinema cinema");
  });

  it("a song whose answer got lost did change: it is asked once more, counts, and 復原 takes it back", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙");
    const host = await openBand(band);
    let n = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const answer = await serve(url, init);
      if (url.endsWith("/poster") && ++n === 2) throw new TypeError("Failed to fetch");
      return answer;
    });
    await start(host);
    await until(() => report() === "3 首歌都換成看板了。");
    expect(host.textContent).not.toContain("無法連線到伺服器");
    await press(button("復原"));
    await until(() => report() === "3 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema");
  });

  it("復原 is for the last press: not for an earlier one, nor for a song another window had switched", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    // this page read its list before somebody put a poster on 甲 elsewhere
    const host = await openBand(band);
    await switchLook(ids[3], "poster");
    await start(host);
    await until(() => report() === "4 首歌都換成看板了。");
    await press(byTestId(host, "look-switch-run"));
    await leave();
    // …tomorrow: the way back is still there, for the three
    const again = await openBand(band);
    await press(byTestId(again, "look-switch-open"));
    expect(byTestId(again, "look-switch")!.textContent).toContain("上次把 3 首換成看板");
    await press(button("復原"));
    await until(() => report() === "3 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema poster");
    // a new press has its own way back
    await press(byTestId(again, "look-switch-run"));
    await switchLook(ids[0], "poster");
    await start(again);
    await done();
    await press(button("復原"));
    await until(() => report().includes("換回原本"));
    expect(await looks(ids)).toBe("poster cinema cinema poster");
  });

  it("a poster somebody picked after the run is theirs, if only another 排法 of it: 復原 leaves it on the wall", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    const host = await openBand(band);
    await start(host);
    await done();
    await press(byTestId(host, "look-switch-run"));
    const inks = (await stored(ids))[1].look!.inks === "acid" ? "moss" : "acid";
    await pickByHand(ids[1], { style: "wave", inks, subject: "none", glyph: "", vary: 1 });
    await pickByHand(ids[2], { vary: (await getProject(ids[2]))!.plan!.poster!.vary + 1 });
    await leave();
    const again = await openBand(band);
    await press(byTestId(again, "look-switch-open"));
    expect(byTestId(again, "look-switch")!.textContent).toContain("上次把 2 首換成看板");
    await press(button("復原"));
    await until(() => report() === "2 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema poster poster cinema");
  });

  it("…also while the sheet stands open here and the pick is made in another window: it says whose poster stays", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙");
    const host = await openBand(band);
    await start(host);
    await done();
    await pickByHand(ids[1], { subject: "none", glyph: "雨" });
    await press(button("復原"));
    await until(() => report() === "2 首歌都換回原本的畫面了。");
    expect(byTestId(host, "look-switch")!.textContent).toContain("〈乙〉：之後又挑過看板，留著沒有動。");
    expect(button("繼續")).toBeNull();
    expect(await looks(ids)).toBe("cinema poster cinema");
    // every one of them: nothing is left to take back
    await press(byTestId(host, "look-switch-run"));
    await start(host);
    await done();
    for (const id of ids) await pickByHand(id, { style: "wave", glyph: "" });
    await press(button("復原"));
    await until(() => report() === "沒有換回來。");
    expect(await looks(ids)).toBe("poster poster poster");
  });

  it("a press that came to nothing offers no way back of its own, whichever way it went; the one before it stays", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙");
    const host = await openBand(band);
    await start(host);
    await done();
    await press(byTestId(host, "look-switch-run"));
    // all three have to go the other way, and nothing answers
    net.down = true;
    await start(host);
    await done();
    expect(report()).toContain("一首歌都沒有換。");
    expect(button("復原")).toBeNull();
    net.down = false;
    await press(byTestId(host, "look-switch-run"));
    await press(byTestId(host, "look-switch-open"));
    expect(byTestId(host, "look-switch")!.textContent).toContain("上次把 3 首換成看板");
    await press(button("復原"));
    await until(() => report() === "3 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema");
  });

  it("the answer of the first song gets lost and the connection with it: when it is back the numbers are right, and the song can go back", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    const host = await openBand(band);
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const answer = await serve(url, init);
      if (!url.endsWith("/poster") || net.asked.filter((a) => a.endsWith("/poster")).length > 1) return answer;
      net.down = true;
      throw new TypeError("Failed to fetch");
    });
    await start(host);
    await done();
    expect(report()).toContain("一首歌都沒有換。");
    expect(button("復原")).toBeNull();
    net.down = false;
    browser.emit("online");
    await until(() => report().startsWith("換了 1 首，還有 3 首沒有換。"));
    expect(await looks(ids)).toBe("poster cinema cinema cinema");
    await press(button("復原"));
    await until(() => report() === "1 首歌換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema cinema");
  });

  it("two windows, one each way: 復原 in the first leaves the way back of the second", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    const host = await openBand(band);
    await start(host);
    await done();
    // the other window sends two of them back to 電影感 meanwhile
    const later = { look: "cinema" as const, given: { [ids[0]]: "cinema", [ids[1]]: "cinema" } };
    for (const id of ids.slice(0, 2)) await switchLook(id, "cinema");
    writeUndo(later);
    await press(button("復原"));
    await done();
    expect(await looks(ids)).toBe("cinema cinema cinema cinema");
    expect(readUndo()).toEqual(later);
  });

  it("繼續 does not forget why a song was refused before", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁");
    // 丁 was sent to be designed again elsewhere since the page read its list, and is in the middle of it by the time it reads it again
    const why = "這首歌正在處理中，完成後再換畫面風格。";
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === `/api/projects/${ids[0]}/poster`) return Response.json({ error: why }, { status: 409 });
      const answer = await serve(url, init);
      if (url !== "/api/projects" || !switches()) return answer;
      return Response.json(((await answer.json()) as ProjectSummary[]).map((p) => (p.id === ids[0] ? { ...p, status: "processing" } : p)));
    });
    const host = await openBand(band);
    net.ms = 20;
    await start(host);
    await until(() => there() === 1);
    await press(byTestId(host, "look-switch-stop"));
    await done();
    await settle(20);
    expect(byTestId(host, "look-switch")!.textContent).toContain(`〈丁〉：${why}`);
    // (it is not asked again while it is being processed)
    await press(button("繼續換剩下的 2 首") ?? button("繼續換剩下的 1 首"));
    await done();
    await until(() => report() === "換了 3 首，還有 1 首沒有換。");
    expect(byTestId(host, "look-switch")!.textContent).toContain(`〈丁〉：${why}`);
    expect(button("繼續")).toBeNull();
    expect(await looks(ids)).toBe("cinema poster poster poster");
  });

  it("the page is reloaded in the middle of a run: 復原 is this run's, with the song that was on its way", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁", "戊");
    // yesterday's run gave 甲 its poster
    const { project } = await switchLook(ids[4], "poster");
    writeUndo({ look: "poster", given: { [project.id]: `@${project.updatedAt}` } });
    const host = await openBand(band);
    net.ms = 20;
    await start(host);
    await until(() => there() === 2);
    const found = readUndo();
    await leave();
    await settle(100);
    // (what a page finds that was loaded at that moment: nothing of the run that was cut off wrote afterwards)
    writeUndo(found);
    const again = await openBand(band);
    await press(byTestId(again, "look-switch-open"));
    expect(byTestId(again, "look-switch")!.textContent).toContain("4 首是看板，1 首是電影感");
    expect(byTestId(again, "look-switch")!.textContent).toContain("上次把 3 首換成看板");
    await press(button("復原"));
    await until(() => report() === "3 首歌都換回原本的畫面了。");
    expect(await looks(ids)).toBe("cinema cinema cinema cinema poster");
  });

  it("the focus stays in the sheet when a step takes its button away", async () => {
    const { band } = await bandWith("甲", "乙", "丙");
    const host = await openBand(band);
    byTestId(host, "look-switch-open")!.focus();
    await press(byTestId(host, "look-switch-open"));
    expect(focused()).toBe("取消");
    net.ms = 20;
    const main = byTestId(host, "look-switch-run")!;
    main.focus();
    await press(main);
    expect(focused()).toBe("正在換…");
    // somebody stands on 停止, and the run ends by itself
    byTestId(host, "look-switch-stop")!.focus();
    await done();
    expect(focused()).toBe("完成");
    button("復原")!.focus();
    await press(button("復原"));
    expect(focused()).toBe("正在換…");
    await done();
    await press(byTestId(host, "look-switch-run"));
    // …and with every song on 看板 the main button is off until 復原 is pressed
    await start(host);
    await done();
    await press(byTestId(host, "look-switch-run"));
    await press(byTestId(host, "look-switch-open"));
    await press(button("音樂祭看板"));
    expect(byTestId(host, "look-switch-run")!.hasAttribute("disabled")).toBe(true);
    button("復原")!.focus();
    await press(button("復原"));
    expect(focused()).toBe("正在換…");
    await done();
    expect(focused()).toBe("完成");
  });

  it("leaving the page stops the run after the song it is at; coming back finds it as it is, with the way back", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙", "丁", "戊", "己");
    const host = await openBand(band);
    net.ms = 60;
    await start(host);
    await until(() => there() === 1);
    await leave();
    const asked = switches();
    // …and back before the last song has answered
    const again = await openBand(band);
    const both = "poster poster cinema cinema cinema cinema";
    for (let i = 0; i < 100 && (await looks(ids)) !== both; i++) await settle(20);
    await settle(200);
    expect(switches()).toBe(asked);
    expect(await looks(ids)).toBe(both);
    await press(byTestId(again, "look-switch-open"));
    expect(byTestId(again, "look-switch")!.textContent).toContain("2 首是看板，4 首是電影感");
    expect(byTestId(again, "look-switch")!.textContent).toContain("上次把 2 首換成看板");
  });

  it("there, back and there again while the stills are being made: in the end every card has a real one", async () => {
    const { band, ids } = await bandWith("甲", "乙", "丙");
    await updateProject(ids[1], (p) => void (p.status = "error"), { keepDate: true });
    const host = await openBand(band);
    stage.frameMs = 150;
    await start(host);
    await done();
    // the first poster still is being drawn when 復原 passes that song
    await until(() => net.asked.filter((a) => /^GET \/api\/projects\/./.test(a)).length > 0);
    await settle(20);
    await press(button("復原"));
    await until(() => report().includes("換回原本"));
    expect((await stored(ids)).map((p) => p.thumb)).toEqual([JPEG, JPEG, JPEG]);
    await settle(200);
    await press(byTestId(host, "look-switch-run"));
    await start(host);
    await done();
    for (let i = 0; i < 40 && !(await stored(ids)).every((p) => isStill(p.thumb)); i++) await settle(100);
    expect((await stored(ids)).map((p) => [lookOfSong(p), isStill(p.thumb)])).toEqual(ids.map(() => ["poster", true]));
  });

  it("ten cards get their stills, though the connection goes for a moment and a song is opened in between", async () => {
    const { band, ids } = await bandWith(..."一二三四五六七八九十");
    const host = await openBand(band);
    stage.frameMs = 60;
    await start(host);
    await done();
    await press(byTestId(host, "look-switch-run"));
    const made = async () => (await stored(ids)).filter((p) => isStill(p.thumb)).length;
    for (let i = 0; i < 100 && (await made()) < 2; i++) await settle(20);
    net.down = true;
    await settle(150);
    net.down = false;
    expect(await made()).toBeLessThan(10);
    // the window stays in front all the time: it goes on by itself
    const some = await made();
    for (let i = 0; i < 100 && (await made()) < some + 2; i++) await settle(50);
    expect(await made()).toBeGreaterThanOrEqual(some + 2);
    // a song is opened, then back to the list: the others are still owed their pictures, however many
    await leave();
    await openBand(band);
    for (let i = 0; i < 100 && (await made()) < 10; i++) await settle(50);
    expect(await made()).toBe(10);
  });
});

describe("整批換風格 on the library", () => {
  it("a list that was asked for before the run does not undo what the run has shown; one is read when it is through", async () => {
    const { ids } = await bandWith("甲", "乙", "丙", "丁");
    const host = await open(createElement(ProjectLibrary));
    // the window comes back to the front: the list is asked for, and takes its time
    let arrive = () => {};
    net.list = new Promise<void>((r) => (arrive = r));
    await settle();
    browser.emit("focus");
    await settle(20);
    net.ms = 40;
    await start(host);
    await until(() => there() === 1);
    const reads = () => net.asked.filter((a) => a === "GET /api/projects").length;
    const before = reads();
    browser.emit("focus");
    arrive();
    net.list = null;
    await settle(20);
    expect(there()).toBeGreaterThanOrEqual(1);
    expect(reads()).toBe(before);
    await done();
    await settle(20);
    expect(report()).toBe("4 首歌都換成看板了。");
    expect(reads()).toBe(before + 1);
    expect(await looks(ids)).toBe("poster poster poster poster");
  });

  it("says which songs it leaves alone, and is not there for a single one", async () => {
    const { ids } = await bandWith("甲", "乙", "丙");
    // 丙 is being designed right now
    let busy = [ids[0]];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const answer = await serve(url, init);
      if (url !== "/api/projects") return answer;
      return Response.json(((await answer.json()) as ProjectSummary[]).map((p) => (busy.includes(p.id) ? { ...p, status: "processing" } : p)));
    });
    const host = await open(createElement(ProjectLibrary));
    await press(byTestId(host, "look-switch-open"));
    expect(byTestId(host, "look-switch")!.textContent).toContain("作品庫有 2 首設計好的歌：0 首是看板，2 首是電影感。");
    expect(byTestId(host, "look-switch")!.textContent).toContain("有 1 首正在處理，這次不會換。");
    await press(byTestId(host, "look-switch-run"));
    await done();
    expect(await looks(ids)).toBe("cinema poster poster");
    await leave();
    busy = ids.slice(0, 2);
    page = await mount(createElement(ProjectLibrary));
    await until(() => page!.host.textContent.includes("甲"));
    expect(byTestId(page.host, "look-switch-open")).toBeNull();
  });
});
