// The projection window of a show, mounted with a stand-in for its stage: what it hears of a band while an item is
// on its way to the wall (round 46), and which project it shows.

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { StageEar } from "@/lib/stage/ear";
import { initialStageState, listen, type StageMessage, type StageState, type StageStore } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { elements, mount, settle, stubDocument } from "../test-dom";
import { ProjectionOutput } from "./ProjectionOutput";

const on = vi.hoisted(() => ({ project: null as unknown, store: null as unknown }));
vi.mock("@/lib/fonts", async () => ({ ...(await import("@/lib/font-meta")), fontVariables: "" }));
vi.mock("./StageView", () => ({ StageView: (p: { project: unknown; store: unknown }) => (Object.assign(on, p), null) }));
vi.mock("./warm", () => ({ warmFonts: () => Promise.resolve(), ProjectWarmer: class { warm() {} destroy() {} dispose() {} } }));

const T0 = 1_700_000_000_000;
const stage = () => on as { project: Project | null; store: StageStore };
const song = (id: string, title = id): Project => ({ id, updatedAt: "", status: "ready", meta: { title, artist: "", duration: 40 }, lyrics: testLyrics(), plan: testPlan(), analysis: null, assets: [] }) as unknown as Project;

/** The channel, with the console at its other end. */
class Wire {
  static open: Wire | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    Wire.open = this;
  }
  postMessage() {}
  close() {}
}
const send = (msg: StageMessage) => act(async () => Wire.open?.onmessage?.({ data: structuredClone(msg) }));

/** What a console hears of its band at `at` ms: a drum twice a second. */
const heard = (id: string, at: number): StageState => {
  const since = (at % 500) / 1000;
  const n = Math.floor(at / 500);
  const ring = Math.exp(-since / 0.07);
  return { ...initialStageState(id), mode: "live", sentAt: T0 + at, lineStartedAt: T0, audio: { level: 0.6, bass: n % 2 ? 0.1 : 0.8 * ring, onset: 0.9 * ring, beatPhase: 0 } };
};
const shown = (ear: StageEar, at: number) => {
  const g = ear.read((T0 + at) / 1000);
  return { pose: g?.pose, hits: g?.accents.map((a) => [a.t, a.side]), bars: ear.counts?.bars.starts };
};

let page: Awaited<ReturnType<typeof mount>> | null = null;
let at = 0;
/** The console sends what it hears for `ms`; `ear` hears it as the console does. */
async function play(id: string, ms: number, ear: StageEar) {
  for (const end = at + ms; at < end; at += 33) {
    const s = heard(id, at);
    listen(ear, s);
    await send({ type: "state", state: s });
    await settle(33);
  }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(T0);
  at = 0;
  stubDocument({ setInterval: (f: () => void, ms: number) => setInterval(f, ms), clearInterval: (id: never) => clearInterval(id), close: () => {} });
  vi.stubGlobal("BroadcastChannel", Wire);
  vi.stubGlobal("getComputedStyle", (el: { style: { opacity?: string } }) => ({ opacity: el.style.opacity ?? "0" }));
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  page = await mount(createElement(ProjectionOutput, { channel: "show" }));
});
afterEach(async () => {
  await page?.unmount();
  page = null;
  Object.assign(on, { project: null, store: null });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the waiting pill", () => {
  it("is on the wall for the first five seconds, and never again", async () => {
    const pill = () => elements(page!.host).find((e) => e.hasAttribute("data-waiting-hint"))?.getAttribute("data-waiting-hint");
    expect(pill()).toBe("on");
    await settle(4900);
    expect(pill()).toBe("on");
    await settle(200);
    expect(pill()).toBe("off");
    for (let i = 0; i < 6; i++) {
      await settle(10_000);
      expect(pill()).toBe("off");
    }
  });
});

describe("a band and two windows", () => {
  it("a window that opens in the middle of a song goes on from what the console has heard", async () => {
    const console1 = new StageEar();
    for (; at < 6000; at += 33) listen(console1, heard("a", at));
    vi.setSystemTime(T0 + at);
    await send({ type: "project", project: song("a"), ear: console1.memory()! });
    await settle(1);
    expect(stage().project?.id).toBe("a");
    await play("a", 2000, console1);
    expect(console1.counts!.bars.starts.length).toBeGreaterThan(2);
    expect(shown(stage().store.ear, at)).toEqual(shown(console1, at));
  });

  it("a take: everything the next band plays while the wall fades is heard, and the one that leaves is not disturbed", async () => {
    const first = new StageEar();
    await send({ type: "project", project: song("a") });
    await settle(1);
    await play("a", 3000, first);
    const leaving = shown(stage().store.ear, at);
    expect(leaving).toEqual(shown(first, at));
    // on air: the next one, which plays from the first moment
    const next = new StageEar();
    await send({ type: "project", project: song("b"), transition: { kind: "fade", ms: 1600 } });
    await play("b", 700, next);
    expect(stage().project?.id).toBe("a");
    expect(shown(stage().store.ear, at).pose).toBe(leaving.pose);
    await play("b", 2500, next);
    expect(stage().project?.id).toBe("b");
    expect(shown(next, at).hits!.length).toBeGreaterThan(5);
    expect(shown(stage().store.ear, at)).toEqual(shown(next, at));
  });

  it("the same song taken once more begins anew", async () => {
    const first = new StageEar();
    await send({ type: "project", project: song("a") });
    await settle(1);
    await play("a", 3000, first);
    const again = new StageEar();
    await send({ type: "project", project: song("a"), transition: { kind: "fade", ms: 800 } });
    await play("a", 3000, again);
    expect(shown(stage().store.ear, at)).toEqual(shown(again, at));
  });
});

describe("an edit during a take", () => {
  it("is shown: under black if the wall is still fading out, at once if it is fading in", async () => {
    await send({ type: "project", project: song("a") });
    await settle(1);
    await send({ type: "project", project: song("b", "one"), transition: { kind: "fade", ms: 800 } });
    await settle(100);
    await send({ type: "project", project: song("b", "two") });
    expect(stage().project?.id).toBe("a");
    await settle(330);
    expect(stage().project?.meta.title).toBe("two");
    // (the fade in has begun, or waits for the fonts)
    await send({ type: "project", project: song("b", "three") });
    await settle(1);
    expect(stage().project?.meta.title).toBe("three");
    await settle(1500);
    expect(stage().project?.meta.title).toBe("three");
  });
});
