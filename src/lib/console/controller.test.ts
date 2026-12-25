// Integration test of the console controller in Node with a fake <audio>, fake window /
// storage and mocked fetch. Node's global BroadcastChannel carries the real messages.

import { defaultOutput } from "@/lib/output";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { channelName, createStageStore, initialStageState, showChannelName, songState, type LiveAudioFeatures, type StageMessage, type StageState } from "@/lib/stage/protocol";
import type { AudioAnalysis, DesignPlan, Lyrics, Project } from "@/lib/types";
import { StageEar } from "@/lib/stage/ear";
import { ConsoleController } from "./controller";
import { LOOP_LOOKAHEAD } from "./navigation";
import { section, testLyrics, testPlan } from "./test-fixtures";

class FakeAudio {
  static last: FakeAudio | null = null;
  preload = "";
  src = "";
  currentTime = 0;
  duration = 40;
  paused = true;
  ended = false;
  readyState = 4;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  error: { code: number } | null = null;
  private listeners = new Map<string, Set<() => void>>();
  constructor() {
    FakeAudio.last = this;
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
  load() {}
  removeAttribute() {}
  play() {
    this.paused = false;
    this.emit("play");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }
}

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

function makeProject(): Project {
  return {
    id: "ctrltest",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    status: "ready",
    meta: { title: "測試", artist: "樂團", duration: 40, fileName: "a.wav", mimeType: "audio/wav" },
    audioFile: "audio.wav",
    analysis: null,
    lyrics: testLyrics(),
    research: null,
    plan: testPlan(),
    assets: [],
    output: defaultOutput(),
  };
}

const fetchMock = vi.fn();
let listener: BroadcastChannel;
let received: StageMessage[] = [];
/** a test may serve another project (e.g. a different plan) */
let serve: () => Project = makeProject;

async function flush(ms = 20) {
  await new Promise((r) => setTimeout(r, ms));
}

function lastState(): StageState {
  const states = received.filter((m): m is Extract<StageMessage, { type: "state" }> => m.type === "state");
  if (states.length === 0) throw new Error("no state message");
  return states[states.length - 1].state;
}

beforeEach(() => {
  const win = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    open: vi.fn(() => null),
    confirm: vi.fn(() => true),
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
    devicePixelRatio: 1,
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return new Response(JSON.stringify({ ...makeProject(), updatedAt: "2026-02-02T00:00:00.000Z" }), { status: 200 });
    if (String(url).startsWith("/api/projects/ctrltest")) return new Response(JSON.stringify(serve()), { status: 200 });
    return new Response(JSON.stringify({ error: "找不到專案" }), { status: 404 });
  });
  received = [];
  listener = new BroadcastChannel(channelName("ctrltest"));
  listener.onmessage = (ev: MessageEvent<StageMessage>) => received.push(ev.data);
});

afterEach(() => {
  listener.close();
  vi.unstubAllGlobals();
  serve = makeProject;
});

async function ready(): Promise<ConsoleController> {
  const c = new ConsoleController("ctrltest");
  c.attach();
  await flush();
  expect(c.getSnapshot().load.status).toBe("ready");
  return c;
}

describe("ConsoleController", () => {
  it("lets the UI own notice lifetimes (no auto-dismiss, three at most)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const c = new ConsoleController("ctrltest");
      c.notify("a");
      c.setNoticeAutoDismiss(false);
      c.notify("b");
      c.notify("c");
      c.notify("d");
      vi.advanceTimersByTime(20000);
      expect(c.getSnapshot().notices.map((n) => n.message)).toEqual(["b", "c", "d"]);
      c.dismissNotice(c.getSnapshot().notices[0].id);
      expect(c.getSnapshot().notices.map((n) => n.message)).toEqual(["c", "d"]);
      c.setNoticeAutoDismiss(true);
      c.notify("e");
      vi.advanceTimersByTime(5000);
      expect(c.getSnapshot().notices.map((n) => n.message)).toEqual(["c", "d"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads the project and announces project + state on the channel", async () => {
    const c = await ready();
    expect(received.some((m) => m.type === "project" && m.project.id === "ctrltest")).toBe(true);
    expect(lastState().projectId).toBe("ctrltest");
    expect(c.getSnapshot().mode).toBe("track"); // most lines are timed
    c.detach();
  });

  it("re-sends the project when an output says hello and tracks pong status", async () => {
    const c = await ready();
    received = [];
    listener.postMessage({ type: "hello", from: "output", outputId: "o1" } satisfies StageMessage);
    await flush();
    expect(received.some((m) => m.type === "project")).toBe(true);
    listener.postMessage({ type: "pong", outputId: "o1", at: Date.now(), width: 1920, height: 1080, fullscreen: true } satisfies StageMessage);
    await flush();
    expect(c.getSnapshot().output).toMatchObject({ connected: true, width: 1920, height: 1080, fullscreen: true, count: 1 });
    c.detach();
  });

  it("TRACK: seeking maps song time to the active line and section, with the words moved by the offset", async () => {
    const c = await ready();
    c.seek(12.5);
    await flush();
    expect(FakeAudio.last!.currentTime).toBeCloseTo(12.5);
    expect(lastState()).toMatchObject({ lineIndex: 1, sectionIndex: 1, mode: "track" });
    c.setOffset(0.5);
    // the song stays where it is heard; on the wire the words' clock says so, and how much of it is the offset
    expect(c.songTime()).toBeCloseTo(12.5);
    await flush();
    expect(lastState()).toMatchObject({ t: 13, offset: 0.5 });
    expect(songState(lastState()).t).toBeCloseTo(12.5);
    c.jumpToLine(3);
    await flush();
    expect(FakeAudio.last!.currentTime).toBeCloseTo(15.501, 2); // line start 16 minus offset
    expect(lastState().lineIndex).toBe(3);
    c.next();
    await flush();
    expect(lastState().lineIndex).toBe(4);
    c.prev();
    await flush();
    expect(lastState().lineIndex).toBe(3);
    // the offset is remembered for this project
    expect(window.localStorage.getItem("livelyrics:console:ctrltest")).toContain('"offset":0.5');
    c.detach();
  });

  it("歌詞偏移 moves the words and leaves the drums: the beat is the song's at the moment that is heard", async () => {
    const beats = Array.from({ length: 80 }, (_, i) => i * 0.5);
    const flat = new Array<number>(800).fill(0.4);
    const analysis: AudioAnalysis = { duration: 40, sampleRate: 44100, bpm: 120, bpmConfidence: 0.9, beats, envelopeRate: 20, energy: flat, onset: flat, brightness: flat, bass: flat, peaks: [], sections: [] };
    serve = () => ({ ...makeProject(), analysis });
    const c = await ready();
    const el = FakeAudio.last!;
    const wall = (at: number) => {
      el.currentTime = at;
      el.emit("seeked");
      return c.store.get();
    };
    const plain = [10.1, 12.35, 23.9].map((at) => wall(at));
    void c.play();
    const playing = [10.1, 12.35, 23.9].map((at) => wall(at));
    for (const offset of [0.3, -0.7, 4]) {
      c.setOffset(offset);
      void c.play();
      [10.1, 12.35, 23.9].forEach((at, i) => {
        const state = wall(at);
        expect(state.offset).toBe(offset);
        expect(songState(state).t).toBeCloseTo(songState(playing[i]).t, 2);
        expect(state.audio.beatPhase).toBeCloseTo(playing[i].audio.beatPhase, 1);
        expect(state.audio.bar).toBe(playing[i].audio.bar);
      });
      c.pause();
      [10.1, 12.35, 23.9].forEach((at, i) => expect(songState(wall(at)).t).toBeCloseTo(plain[i].t, 6));
    }
    c.detach();
  });

  it("with a long offset the sections go with their words: jumps, a loop and 下一句 find them there", async () => {
    // (the file was timed to a recording whose intro is four seconds longer)
    const c = await ready();
    const el = FakeAudio.last!;
    c.setOffset(4);
    c.jumpToSection(1);
    await flush();
    expect(el.currentTime).toBeCloseTo(4.001, 3);
    expect(lastState()).toMatchObject({ sectionIndex: 1, lineIndex: 0 });
    c.next();
    await flush();
    expect(el.currentTime).toBeCloseTo(8.001, 3);
    expect(lastState().lineIndex).toBe(1);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(1);
    await c.play();
    el.currentTime = 20 - LOOP_LOOKAHEAD / 2; // section 1 is over at 24 on the file's clock, at 20 in this recording
    await flush(120);
    expect(el.currentTime).toBeLessThan(5);
    c.pause();
    // a click on the timeline outside the section ends the loop, one inside it does not
    c.seek(19.5);
    expect(c.getSnapshot().sectionLoop).toBe(1);
    c.seek(20.5);
    expect(c.getSnapshot().sectionLoop).toBeNull();
    await flush();
    expect(lastState().sectionIndex).toBe(2);
    c.stepSection(-1);
    expect(el.currentTime).toBeCloseTo(4.001, 3);
    c.detach();
  });

  it("there and back to 手動切換 with an offset: the line on the wall stays, and so does the song's place", async () => {
    const c = await ready();
    const el = FakeAudio.last!;
    c.setOffset(0.5);
    c.seek(11.8); // l1 is timed to 12
    await flush();
    expect(lastState().lineIndex).toBe(1);
    c.setMode("live");
    await flush();
    expect(lastState()).toMatchObject({ mode: "live", lineIndex: 1 });
    expect(lastState()).not.toHaveProperty("offset");
    // by hand the clock is the lines' own
    expect(lastState().t).toBeCloseTo(12.3, 2);
    c.setMode("track");
    await flush();
    expect(el.currentTime).toBeCloseTo(11.8, 2);
    expect(lastState()).toMatchObject({ mode: "track", lineIndex: 1, offset: 0.5 });
    expect(songState(lastState()).t).toBeCloseTo(11.8, 2);
    c.detach();
  });

  it("TRACK: play/pause follow the audio element", async () => {
    const c = await ready();
    await c.play();
    await flush();
    expect(c.getSnapshot().playing).toBe(true);
    expect(lastState().playing).toBe(true);
    c.spaceAction();
    await flush();
    expect(c.getSnapshot().playing).toBe(false);
    expect(lastState().playing).toBe(false);
    c.detach();
  });

  it("LIVE: cueing jumps the virtual clock and next/prev walk the lines", async () => {
    const c = await ready();
    c.setMode("live");
    c.cueLine(3);
    await flush();
    let s = lastState();
    expect(s.mode).toBe("live");
    expect(s.lineIndex).toBe(3);
    expect(s.playing).toBe(true);
    expect(s.t).toBeGreaterThanOrEqual(16);
    expect(s.t).toBeLessThan(16.5);
    c.spaceAction(); // LIVE: Space = next line
    await flush();
    expect(lastState().lineIndex).toBe(4);
    c.prev();
    c.prev();
    await flush();
    s = lastState();
    expect(s.lineIndex).toBe(2); // untimed line: the clock holds where it was
    c.clearLine();
    await flush();
    expect(lastState().lineIndex).toBeNull();
    c.next();
    await flush();
    expect(lastState().lineIndex).toBe(3);
    c.detach();
  });

  it("手動切換: the operator's choice becomes the starting mode of songs opened later", async () => {
    const c = await ready();
    expect(c.getSnapshot().mode).toBe("track");
    c.chooseMode("live");
    expect(c.getSnapshot().mode).toBe("live");
    c.detach();
    // another song opened for the first time (no per-song settings yet) starts by hand
    window.localStorage.removeItem("livelyrics:console:ctrltest");
    const d = await ready();
    expect(d.getSnapshot().mode).toBe("live");
    d.chooseMode("track");
    d.detach();
    window.localStorage.removeItem("livelyrics:console:ctrltest");
    const e = await ready();
    expect(e.getSnapshot().mode).toBe("track");
    e.detach();
  });

  it("hands keys pressed in the projection window (a presentation clicker) to the console view, once each", async () => {
    const c = await ready();
    const keys: string[] = [];
    const off = c.onRemoteKey((k) => keys.push(k.code));
    const output = new BroadcastChannel(channelName("ctrltest"));
    const key = { key: "PageDown", code: "PageDown", shiftKey: false, repeat: false };
    output.postMessage({ type: "key", outputId: "out1", id: "k1", key });
    output.postMessage({ type: "key", outputId: "out1", id: "k1", key }); // the same press twice
    output.postMessage({ type: "key", outputId: "out1", id: "k2", key: { ...key, code: "ArrowLeft", key: "ArrowLeft" } });
    output.postMessage({ type: "key", outputId: "out1", id: "k3", key: { key: 5 } }); // malformed: dropped
    await flush();
    expect(keys).toEqual(["PageDown", "ArrowLeft"]);
    off();
    output.postMessage({ type: "key", outputId: "out1", id: "k4", key });
    await flush();
    expect(keys).toHaveLength(2);
    output.close();
    c.detach();
  });

  it("手動切換 with the track on: the audio plays, the lyrics still wait for cues", async () => {
    const c = await ready();
    c.chooseMode("live");
    const el = FakeAudio.last!;
    expect(el.paused).toBe(true);
    c.setLiveAudio(true);
    await c.play();
    await flush();
    expect(el.paused).toBe(false);
    expect(c.getSnapshot().liveAudio).toBe(true);
    // the track moves on, the line on stage does not
    el.currentTime = 30;
    c.cueLine(1);
    await flush();
    expect(lastState().lineIndex).toBe(1);
    el.currentTime = 35;
    await flush(60);
    expect(lastState().lineIndex).toBe(1);
    // back to a silent 手動切換 (a live band)
    c.setLiveAudio(false);
    await flush();
    expect(el.paused).toBe(true);
    expect(c.getSnapshot().liveAudio).toBe(false);
    // play means the music: it turns the track back on
    await c.play();
    await flush();
    expect(el.paused).toBe(false);
    expect(c.getSnapshot().liveAudio).toBe(true);
    c.detach();
  });

  it("a track playing in 跟音檔 keeps playing when the operator switches to 手動切換", async () => {
    const c = await ready();
    c.chooseMode("track");
    c.setLiveAudio(false);
    await c.play();
    await flush();
    const el = FakeAudio.last!;
    expect(el.paused).toBe(false);
    c.chooseMode("live");
    await flush();
    expect(el.paused).toBe(false);
    expect(c.getSnapshot().liveAudio).toBe(true);
    expect(c.getSnapshot().mode).toBe("live");
    // a paused track stays paused: a silent LIVE for a live band
    c.pause();
    c.setLiveAudio(false);
    c.chooseMode("track");
    c.chooseMode("live");
    await flush();
    expect(el.paused).toBe(true);
    expect(c.getSnapshot().liveAudio).toBe(false);
    c.detach();
  });

  it("overrides are broadcast immediately and survive a re-attach", async () => {
    const c = await ready();
    c.toggleBlackout();
    c.sceneSlot(2);
    await flush();
    expect(lastState().overrides).toMatchObject({ blackout: true, scene: "motif" });
    c.detach();
    const again = new ConsoleController("ctrltest");
    again.attach();
    await flush();
    expect(again.getOverrides().blackout).toBe(true);
    again.setSceneOverride(null);
    again.resetOverrides();
    await flush();
    expect(lastState().overrides.blackout).toBe(false);
    again.detach();
  });

  it("plan edits re-broadcast the project and PATCH the server", async () => {
    const c = await ready();
    received = [];
    c.updateSection(0, { scene: "tunnel" });
    expect(c.getSnapshot().save.status).toBe("pending");
    await c.flushSave();
    const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
    expect(patch).toBeTruthy();
    const body = JSON.parse(String((patch![1] as RequestInit).body));
    expect(body.plan.sections[0].scene).toBe("tunnel");
    expect(c.getSnapshot().save.status).toBe("saved");
    await flush(150);
    expect(received.some((m) => m.type === "project" && m.project.plan?.sections[0].scene === "tunnel")).toBe(true);
    c.detach();
  });

  it("adopts the 排版 editor's type system from the channel and re-broadcasts it, without saving it again", async () => {
    const c = await ready();
    received = [];
    fetchMock.mockClear();
    const plan = c.getSnapshot().project!.plan!;
    const typeSystem = { voice: "ink" as const, params: { scaleContrast: 0.6, density: 0.35, verticalRatio: 0.85, gridColumns: 5, gridMargin: 0.6, motionSpeed: 0.3, motionIntensity: 0.4, texture: 0.65, ornament: 0.5 }, color: "solid" as const, fonts: { cjk: "lxgw-wenkai-tc" as const, latin: "playfair-display" as const }, weight: 700, ornaments: [], seal: "", rationale: "", lines: [] };
    const editor = new BroadcastChannel(channelName("ctrltest"));
    editor.postMessage({ type: "plan", projectId: "ctrltest", plan: { ...plan, typeSystem }, sender: "editor1" });
    await flush(60);
    expect(c.getSnapshot().project!.plan!.typeSystem?.voice).toBe("ink");
    expect(received.some((m) => m.type === "project" && m.project.plan?.typeSystem?.voice === "ink")).toBe(true);
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PATCH")).toBe(false);
    // a plan for another song is ignored
    editor.postMessage({ type: "plan", projectId: "other", plan: { ...plan, typeSystem: { ...typeSystem, voice: "glitch" } }, sender: "editor1" });
    await flush(40);
    expect(c.getSnapshot().project!.plan!.typeSystem?.voice).toBe("ink");
    // the console's own later edit keeps the adopted type system
    c.updateSection(0, { scene: "tunnel" });
    await c.flushSave();
    const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
    expect(JSON.parse(String((patch![1] as RequestInit).body)).plan.typeSystem.voice).toBe("ink");
    editor.close();
    c.detach();
  });

  const poster = { on: true, style: "print" as const, inks: "ember", subject: "padlock", glyph: "", vary: 0 };
  /** what the design overview posts on the song's own channel */
  const overviewPosts = async (plan: DesignPlan, act: () => Promise<unknown> = () => flush(60)) => {
    const overview = new BroadcastChannel(channelName("ctrltest"));
    overview.postMessage({ type: "plan", projectId: "ctrltest", plan });
    await act();
    overview.close();
  };
  const savedPlans = () => fetchMock.mock.calls.flatMap(([, init]) => ((init as RequestInit | undefined)?.method === "PATCH" ? [JSON.parse(String((init as RequestInit).body)).plan as DesignPlan] : []));

  it("a poster picked on the design overview reaches the projection at once; this console's own saves leave it out", async () => {
    const c = await ready();
    const plan = c.getSnapshot().project!.plan!;
    // an edit made here, not saved yet
    c.updateSection(0, { scene: "tunnel" });
    received = [];
    fetchMock.mockClear();
    await overviewPosts({ ...plan, poster });
    expect(c.getSnapshot().project!.plan!.poster).toEqual(poster);
    expect(received.some((m) => m.type === "project" && m.project.plan?.poster?.style === "print" && m.project.plan.sections[0].scene === "tunnel")).toBe(true);
    await c.flushSave();
    // (the server keeps the stored one: this window may not have heard of the last pick)
    expect(savedPlans()).toHaveLength(1);
    expect(savedPlans()[0]).not.toHaveProperty("poster");
    expect(savedPlans()[0].sections[0].scene).toBe("tunnel");
    // …and neither does the save on the way out
    c.updateSection(0, { scene: "waves" });
    c.detach();
    expect(savedPlans()[1]).not.toHaveProperty("poster");
    expect(savedPlans()[1].sections[0].scene).toBe("waves");
    await c.attach();
    // switched back to 電影感
    await flush();
    received = [];
    await overviewPosts({ ...plan, poster: { ...poster, on: false } });
    expect(received.some((m) => m.type === "project" && m.project.plan?.poster?.on === false)).toBe(true);
    c.detach();
  });

  it("the picture under a poster follows too (it may be what is printed), read from the server; a song without a poster keeps its own", async () => {
    const program = (title: string) => ({ version: 1, engine: "offline", title, concept: "", source: "x", sections: [], enabled: true }) as unknown as NonNullable<DesignPlan["sceneProgram"]>;
    const title = () => c.getSnapshot().project!.plan!.sceneProgram?.title;
    const reads = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === undefined).length;
    let stored: DesignPlan = { ...testPlan(), sceneProgram: program("夜車") };
    serve = () => ({ ...makeProject(), plan: stored });
    const c = await ready();
    const plan = c.getSnapshot().project!.plan!;
    c.updateSection(0, { scene: "tunnel" });
    fetchMock.mockClear();
    await overviewPosts({ ...plan, sceneProgram: program("雨傘") });
    expect([title(), reads()]).toEqual(["夜車", 0]);
    // the overview saved another model under its poster
    const own = { ...poster, subject: "own" };
    stored = { ...plan, poster: own, sceneProgram: program("雨傘") };
    await overviewPosts(stored);
    expect([title(), reads()]).toEqual(["雨傘", 1]);
    await c.flushSave();
    // the edit that was waiting does not write the old one back
    expect(savedPlans()[0]).toMatchObject({ sceneProgram: { title: "雨傘" }, sections: [{ scene: "tunnel" }, {}, {}] });
    // a window with an older copy picks an ink: the pick counts, not its copy, and it costs one read at most
    await overviewPosts({ ...plan, poster: { ...own, inks: "teal" } });
    await overviewPosts({ ...plan, poster: { ...own, inks: "moss" } });
    expect(c.getSnapshot().project!.plan!.poster?.inks).toBe("moss");
    expect([title(), reads()]).toEqual(["雨傘", 2]);
    c.detach();
  });

  it("in a show, on air or armed, the console hears of a poster on the song's own channel", async () => {
    for (const channel of [showChannelName("s1"), null]) {
      const c = new ConsoleController("ctrltest", { channel });
      c.attach();
      await flush();
      const plan = c.getSnapshot().project!.plan!;
      const onAir = channel ? spy(channel) : null;
      await overviewPosts({ ...plan, poster });
      expect(c.getSnapshot().project!.plan!.poster).toEqual(poster);
      if (onAir) expect(onAir.messages.some((m) => m.type === "project" && m.project.plan?.poster?.style === "print")).toBe(true);
      onAir?.ch.close();
      c.detach();
      // off the page: nothing is heard any more
      await overviewPosts({ ...plan, poster: { ...poster, inks: "teal" } });
      expect(c.getSnapshot().project!.plan!.poster).toEqual(poster);
    }
  });

  it("a poster that was saved while the console was loading the song is on it all the same", async () => {
    let answer = () => {};
    const slow = new Promise<void>((r) => (answer = r));
    fetchMock.mockImplementation(async () => {
      const read = JSON.stringify({ ...makeProject(), plan: { ...testPlan(), poster } });
      await slow;
      return new Response(read, { status: 200 });
    });
    const c = new ConsoleController("ctrltest");
    c.attach();
    await overviewPosts({ ...testPlan(), poster: { ...poster, inks: "teal" } }, async () => {
      await flush(30);
      answer();
      await flush(30);
    });
    expect(c.getSnapshot().project!.plan!.poster?.inks).toBe("teal");
    c.detach();
  });

  it("a re-design for the lyrics' new timing keeps the poster; one the operator asks for does not say so", async () => {
    const asked: unknown[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith("/process")) return new Response(JSON.stringify(serve()), { status: 200 });
      asked.push(JSON.parse(String(init!.body)));
      return new Response(`data: ${JSON.stringify({ type: "done", project: makeProject() })}\n\n`, { status: 200 });
    });
    const c = await ready();
    expect(await c.redesign("", { keepLook: true })).toBe(true);
    expect(await c.redesign("副歌更熱血")).toBe(true);
    expect(asked).toEqual([
      { steps: ["research", "design"], keepLook: true },
      { steps: ["research", "design"], instruction: "副歌更熱血" },
    ]);
    c.detach();
  });

  it("AI 背景圖 on / off reaches the projection at once, then saves each still; a failed save puts back the server's list", async () => {
    const still = (id: string) => ({ id, kind: "image" as const, name: id, mimeType: "image/jpeg", file: `${id}.jpg`, width: 1536, height: 864, bytes: 10, createdAt: "2026-01-01T00:00:00.000Z", origin: "ai-background" as const, tags: ["AI 生成"] });
    const upload = { id: "up1", kind: "image" as const, name: "封面", mimeType: "image/png", file: "up1.png", width: 10, height: 10, bytes: 10, createdAt: "2026-01-01T00:00:00.000Z" };
    serve = () => ({ ...makeProject(), assets: [still("ai1"), upload, still("ai2")] });
    const c = await ready();
    received = [];
    // the server answers each PATCH with the list as it now stands
    let stored = c.getSnapshot().project!.assets.map((a) => ({ ...a }));
    let failOn: string | null = null;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const m = /\/api\/projects\/ctrltest\/assets\/([a-z0-9]+)$/.exec(String(url));
      if (m && init?.method === "PATCH") {
        if (m[1] === failOn) return new Response("<html>502</html>", { status: 502, statusText: "Bad Gateway" });
        const body = JSON.parse(String(init.body)) as { stageOff: boolean };
        stored = stored.map((a) => {
          if (a.id !== m[1]) return a;
          const next = { ...a } as typeof a & { stageOff?: boolean };
          if (body.stageOff) next.stageOff = true;
          else delete next.stageOff;
          return next;
        });
        return new Response(JSON.stringify({ asset: stored.find((a) => a.id === m[1]), assets: stored }), { status: 200 });
      }
      return new Response(JSON.stringify(serve()), { status: 200 });
    });

    const off = c.setAiBackgrounds(false);
    // the projection hears it before any save answers
    await flush(5);
    const broadcast = received.filter((m): m is Extract<StageMessage, { type: "project" }> => m.type === "project").at(-1);
    expect(broadcast?.project.assets.filter((a) => a.origin === "ai-background").every((a) => a.stageOff === true)).toBe(true);
    expect(broadcast?.project.assets.find((a) => a.id === "up1")?.stageOff).toBeUndefined();
    expect(await off).toBe(true);
    const patches = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
    expect(patches.map(([u]) => String(u))).toEqual(["/api/projects/ctrltest/assets/ai1", "/api/projects/ctrltest/assets/ai2"]);
    expect(patches.every(([, init]) => JSON.parse(String((init as RequestInit).body)).stageOff === true)).toBe(true);
    expect(c.getSnapshot().project!.assets.filter((a) => a.stageOff).map((a) => a.id)).toEqual(["ai1", "ai2"]);

    // already off: nothing to save
    fetchMock.mockClear();
    expect(await c.setAiBackgrounds(false)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // turning on fails on the second still: the first one is on (the server's list), the second stays off
    failOn = "ai2";
    expect(await c.setAiBackgrounds(true)).toBe(false);
    expect(c.getSnapshot().project!.assets.map((a) => [a.id, a.stageOff === true])).toEqual([["ai1", false], ["up1", false], ["ai2", true]]);
    expect(c.getSnapshot().notices.at(-1)).toMatchObject({ tone: "error" });
    expect(c.getSnapshot().notices.at(-1)!.message).toMatch(/^AI 背景圖的舞台設定沒有存成功/);
    expect(c.getSnapshot().notices.at(-1)!.message).not.toMatch(/Bad Gateway|502/);
    c.detach();
  });

  it("reports a missing project", async () => {
    const c = new ConsoleController("missing");
    c.attach();
    await flush();
    expect(c.getSnapshot().load.status).toBe("not-found");
    c.detach();
  });
});

/** A BroadcastChannel spy (like the output window) on any channel. */
function spy(name: string) {
  const ch = new BroadcastChannel(name);
  const messages: StageMessage[] = [];
  ch.onmessage = (ev: MessageEvent<StageMessage>) => messages.push(ev.data);
  return { ch, messages, of: <T extends StageMessage["type"]>(type: T) => messages.filter((m): m is Extract<StageMessage, { type: T }> => m.type === type) };
}

describe("ConsoleController in the show console (phase 2b)", () => {
  it("drives an injected channel and stays silent (no channel, no heartbeat, no session) while preloaded", async () => {
    const show = spy("livelyrics:show:s1");
    try {
      const c = new ConsoleController("ctrltest", { channel: null, consoleId: "console-a" });
      c.attach();
      await flush(1150); // past a heartbeat
      expect(c.getSnapshot().load.status).toBe("ready");
      expect(FakeAudio.last!.preload).toBe("auto"); // the audio is preloaded, not played
      expect(FakeAudio.last!.paused).toBe(true);
      expect(received).toEqual([]);
      expect(show.messages).toEqual([]);
      expect(window.sessionStorage.getItem("livelyrics:console-session:ctrltest")).toBeNull();
      show.ch.postMessage({ type: "hello", from: "output", outputId: "o1" } satisfies StageMessage);
      await flush();
      expect(show.messages).toEqual([]); // nobody answers from a silent controller

      c.setChannel("livelyrics:show:s1", { transition: { kind: "fade", ms: 800 } });
      await flush();
      const [take] = show.of("project");
      expect(take).toMatchObject({ project: { id: "ctrltest" }, transition: { kind: "fade", ms: 800 }, sender: "console-a" });
      expect(show.of("state").at(-1)).toMatchObject({ sender: "console-a", state: { projectId: "ctrltest", t: 0, playing: false } });
      expect(received).toEqual([]); // never on the song's own channel

      // later broadcasts (an edit, a hello) carry no transition
      show.ch.postMessage({ type: "hello", from: "output", outputId: "o1" } satisfies StageMessage);
      await flush();
      expect(show.of("project")).toHaveLength(2);
      expect(show.of("project")[1].transition).toBeUndefined();
      c.detach();
    } finally {
      show.ch.close();
    }
  });

  it("defaults to the per-song channel and opens a given output target", async () => {
    const open = vi.fn(() => null);
    vi.stubGlobal("window", { ...window, open });
    const c = new ConsoleController("ctrltest", { output: { url: "/s/show1/output", name: "livelyrics-output-show-show1" } });
    c.attach();
    await flush();
    expect(received.some((m) => m.type === "project")).toBe(true);
    c.openOutput();
    expect(open).toHaveBeenCalledWith("", "livelyrics-output-show-show1", expect.any(String));
    c.detach();
  });

  it("announces the preload on air and again after a hello", async () => {
    const show = spy("livelyrics:show:s2");
    try {
      const c = new ConsoleController("ctrltest", { channel: "livelyrics:show:s2", consoleId: "k" });
      c.attach();
      await flush();
      const next = { ...makeProject(), id: "nextsong" };
      c.setPreload(next);
      await flush();
      expect(show.of("preload")).toHaveLength(1);
      expect(show.of("preload")[0]).toMatchObject({ project: { id: "nextsong" }, sender: "k" });
      show.ch.postMessage({ type: "hello", from: "output", outputId: "o2" } satisfies StageMessage);
      await flush();
      expect(show.of("preload")).toHaveLength(2);
      c.detach();
    } finally {
      show.ch.close();
    }
  });

  it("counts another console only when it is another console window", async () => {
    const name = "livelyrics:show:s3";
    const a = new ConsoleController("ctrltest", { channel: name, consoleId: "same" });
    const b = new ConsoleController("ctrltest", { channel: name, consoleId: "same" });
    a.attach();
    b.attach();
    await flush(60);
    b.seek(12);
    await flush(60);
    expect(a.getSnapshot().otherConsole).toBe(false);
    expect(b.getSnapshot().otherConsole).toBe(false);
    const c = new ConsoleController("ctrltest", { channel: name, consoleId: "other" });
    c.attach();
    await flush(60);
    expect(a.getSnapshot().otherConsole).toBe(true); // c's state reached a
    a.seek(5);
    await flush(60);
    expect(c.getSnapshot().otherConsole).toBe(true); // and a's reached c
    for (const x of [a, b, c]) x.detach();
  });

  it("detaching stops its audio and goes quiet", async () => {
    const c = await ready();
    await c.play();
    const el = FakeAudio.last!;
    expect(el.paused).toBe(false);
    c.detach();
    expect(el.paused).toBe(true);
    await flush(); // what was posted before the detach (its last, held frame) arrives
    expect(lastState().playing).toBe(false);
    received = [];
    await flush(1150); // past a heartbeat
    expect(received).toEqual([]);
  });

  it("a show take starts clean; a reload restores overrides, position, hold and loop", async () => {
    const c = await ready();
    c.seek(10);
    c.toggleBlackout();
    c.toggleHold();
    c.toggleLoop();
    await flush();
    c.detach();
    const again = new ConsoleController("ctrltest");
    again.attach();
    await flush();
    FakeAudio.last!.emit("loadedmetadata");
    expect(again.getSnapshot()).toMatchObject({ sectionHold: 1, sectionLoop: 1 });
    expect(again.getOverrides().blackout).toBe(true);
    expect(FakeAudio.last!.currentTime).toBeCloseTo(10, 1);
    again.detach();
    const take = new ConsoleController("ctrltest", { resume: false });
    take.attach();
    await flush();
    FakeAudio.last!.emit("loadedmetadata");
    expect(take.getSnapshot()).toMatchObject({ sectionHold: null, sectionLoop: null });
    expect(take.getOverrides().blackout).toBe(false);
    expect(FakeAudio.last!.currentTime).toBe(0);
    take.detach();
  });
});

describe("ConsoleController section hold / loop / jumps (phase 2b)", () => {
  it("TRACK hold keeps the section while the lyrics follow time", async () => {
    const c = await ready();
    c.seek(8.5);
    await flush();
    expect(lastState()).toMatchObject({ sectionIndex: 1, lineIndex: 0 });
    expect(lastState().sectionHeld).toBeUndefined();
    c.toggleHold();
    await flush();
    expect(c.getSnapshot().sectionHold).toBe(1);
    c.seek(26.5);
    await flush();
    expect(lastState()).toMatchObject({ sectionIndex: 1, lineIndex: 4, sectionHeld: true });
    // release: the section at the current time
    c.toggleHold();
    await flush();
    expect(c.getSnapshot().sectionHold).toBeNull();
    expect(lastState().sectionIndex).toBe(2);
    expect(lastState().sectionHeld).toBeUndefined();
    c.detach();
  });

  it("LIVE hold follows cues; jumping to another section releases it", async () => {
    const c = await ready();
    c.setMode("live");
    c.cueLine(0);
    c.toggleHold();
    c.cueLine(4);
    await flush();
    expect(lastState()).toMatchObject({ mode: "live", lineIndex: 4, sectionIndex: 1, sectionHeld: true });
    c.jumpToSection(2);
    await flush();
    expect(c.getSnapshot().sectionHold).toBeNull();
    expect(lastState()).toMatchObject({ lineIndex: 4, sectionIndex: 2 });
    c.detach();
  });

  it("TRACK loop seeks back to the section start at its end; seeking out ends it", async () => {
    const c = await ready();
    c.seek(10);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(1);
    await c.play();
    const el = FakeAudio.last!;
    el.currentTime = 23.995; // the playhead reaches the end of section 1 (8-24)
    await flush(80);
    expect(el.currentTime).toBeCloseTo(8.001, 2);
    expect(c.getSnapshot().sectionLoop).toBe(1);
    // the 下一句 marker already shows the loop's first line near the end
    el.currentTime = 20.5;
    expect(c.upcomingLine()).toBe(0);
    c.seek(30);
    expect(c.getSnapshot().sectionLoop).toBeNull();
    c.detach();
  });

  it("tells the wall while a section goes round, as long as it is the song that brings it round", async () => {
    const c = await ready();
    c.seek(10);
    await flush();
    expect(lastState().looping).toBeUndefined();
    c.toggleLoop();
    await flush();
    expect(lastState()).toMatchObject({ mode: "track", looping: true });
    c.toggleLoop();
    await flush();
    expect(lastState().looping).toBeUndefined();
    c.detach();
  });

  it("TRACK loop on the last section plays on after the song ends", async () => {
    const c = await ready();
    c.seek(30);
    c.toggleLoop();
    await c.play();
    const el = FakeAudio.last!;
    el.currentTime = 40;
    el.paused = true;
    el.emit("ended");
    await flush();
    expect(el.currentTime).toBeCloseTo(24.001, 2);
    expect(el.paused).toBe(false);
    c.detach();
  });

  it("LIVE loop wraps from the section's last line to its first", async () => {
    const c = await ready();
    c.setMode("live");
    c.cueLine(1);
    c.toggleLoop(); // section 1: lines 0..3
    expect(c.getSnapshot().sectionLoop).toBe(1);
    c.cueLine(3);
    expect(c.upcomingLine()).toBe(0);
    c.next();
    await flush();
    expect(lastState().lineIndex).toBe(0);
    c.next();
    await flush();
    expect(lastState().lineIndex).toBe(1);
    // a cue outside the section ends the loop
    c.cueLine(4);
    expect(c.getSnapshot().sectionLoop).toBeNull();
    c.detach();
  });

  it("LIVE loop parks the clock before the section's end", async () => {
    // section 1 is 8-15; after l1 (12) the next timed line is l3 at 16, in section 2
    const plan = testPlan([section("s0", 0, 8), section("s1", 8, 15), section("s2", 15, 40)]);
    serve = () => ({ ...makeProject(), plan });
    const c = await ready();
    c.setMode("live");
    c.cueLine(1);
    expect(c.songTime(Date.now() + 10000)).toBeCloseTo(16, 2); // it would run into section 2
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(1);
    expect(c.songTime(Date.now() + 10000)).toBeCloseTo(14.95, 2); // parked inside section 1
    c.cueLine(1);
    expect(c.songTime(Date.now() + 10000)).toBeCloseTo(14.95, 2);
    c.toggleLoop();
    c.cueLine(1);
    expect(c.songTime(Date.now() + 10000)).toBeCloseTo(16, 2);
    c.detach();
  });

  it("section jumps: TRACK seeks, LIVE cues the first line and shows the section at once", async () => {
    // section 2 starts at 26.5: l4 (26) is a pickup sung into it
    const plan = testPlan([section("s0", 0, 8), section("s1", 8, 26.5), section("s2", 26.5, 40)]);
    serve = () => ({ ...makeProject(), plan });
    const c = await ready();
    c.jumpToSection(2);
    await flush();
    expect(FakeAudio.last!.currentTime).toBeCloseTo(26.501, 2);
    expect(lastState().sectionIndex).toBe(2);
    c.setMode("live");
    c.jumpToSection(2);
    await flush();
    let s = lastState();
    expect(s.lineIndex).toBe(4);
    expect(s.t).toBeLessThan(26.5); // the clock sits on the pickup line...
    expect(s.sectionIndex).toBe(2); // ...and the section shows anyway
    c.jumpToSection(0); // an instrumental intro: no line, the clock from its start
    await flush();
    s = lastState();
    expect(s).toMatchObject({ lineIndex: null, sectionIndex: 0 });
    expect(s.t).toBeLessThan(0.5);
    c.stepSection(1);
    await flush();
    expect(lastState()).toMatchObject({ lineIndex: 0, sectionIndex: 1 });
    c.stepSection(-1);
    c.stepSection(-1); // already at the first: stays
    await flush();
    expect(lastState().sectionIndex).toBe(0);
    c.detach();
  });
});

describe("ConsoleController: whose lines are played (round 46)", () => {
  /** l4 (26 s) is sung half a second before the bar line of its section. */
  const pickup = () => testPlan([section("s0", 0, 8), section("s1", 8, 26.5), section("s2", 26.5, 34), section("s3", 34, 40)]);
  /** l3 is sung on into the section after its own, l4 comes later in it */
  const sungOver = (): Lyrics => ({ ...testLyrics(), lines: testLyrics().lines.map((l, i) => (i === 3 ? { ...l, start: 22, end: 27.4 } : i === 4 ? { ...l, start: 30, end: 33 } : l)) });
  const heardAt = (c: ConsoleController, t: number) => {
    FakeAudio.last!.currentTime = t;
    FakeAudio.last!.emit("seeked");
    return c.store.get();
  };

  it("循環段落: the word that leads into the next section is not heard to go on, and the wall is told which lines count", async () => {
    serve = () => ({ ...makeProject(), plan: pickup() });
    for (const offset of [0, 0.3, -0.3]) {
      const c = await ready();
      c.setOffset(offset);
      // (so small an offset moves the words and leaves the sections; the word is heard from 25.7, 26 or 26.3 s on)
      const at = (t: number) => heardAt(c, t);
      expect(at(26.4)).toMatchObject({ lineIndex: 4, sectionIndex: 1 });
      expect(at(26.4)).not.toHaveProperty("among");
      at(10);
      c.toggleLoop();
      expect(c.getSnapshot().sectionLoop).toBe(1);
      expect(at(17)).toMatchObject({ lineIndex: 3, among: [0, 1], looping: true });
      expect(at(26.4)).toMatchObject({ lineIndex: null, sectionIndex: 1, among: [0, 1] });
      c.toggleLoop();
      expect(at(26.4)).toMatchObject({ lineIndex: 4 });
      expect(at(26.4)).not.toHaveProperty("among");
      // the section that word leads into keeps it, however it is reached
      at(30);
      c.toggleLoop();
      expect(at(26.6)).toMatchObject({ lineIndex: 4, sectionIndex: 2, among: [0, 2] });
      c.toggleLoop(); // (a loop that is on is there again when the console is reloaded)
      c.detach();
    }
  });

  it("循環段落: a line that is sung over from the section before is sung to its end, and is not there when the section comes round", async () => {
    serve = () => ({ ...makeProject(), plan: pickup(), lyrics: sungOver() });
    const c = await ready();
    expect(heardAt(c, 26.8)).toMatchObject({ lineIndex: 3, sectionIndex: 2 });
    // (the key is pressed in the middle of it: the words stay on the wall)
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(2);
    expect(c.store.get()).toMatchObject({ lineIndex: 3, sectionIndex: 2 });
    expect(heardAt(c, 27.2)).toMatchObject({ lineIndex: 3, among: [0, 2] });
    expect(heardAt(c, 30.5)).toMatchObject({ lineIndex: 4, among: [0, 2] });
    await c.play();
    const el = FakeAudio.last!;
    el.currentTime = 33.99;
    await flush(80);
    expect(el.currentTime).toBeCloseTo(26.501, 2);
    expect(c.store.get()).toMatchObject({ lineIndex: null, sectionIndex: 2, among: [2, 2] });
    expect(heardAt(c, 27.2)).toMatchObject({ lineIndex: null, among: [2, 2] });
    expect(heardAt(c, 30.5)).toMatchObject({ lineIndex: 4, among: [2, 2] });
    // off again: nobody has sung it in this round either
    heardAt(c, 26.9);
    c.toggleLoop();
    expect(c.store.get()).toMatchObject({ lineIndex: null, among: [2, 3] });
    expect(heardAt(c, 27.2)).toMatchObject({ lineIndex: null, among: [2, 3] });
    c.detach();
  });

  it("循環段落: the song's last section goes round from its end without the words that were sung over into it", async () => {
    const lines = testLyrics().lines.map((l, i) => (i === 4 ? { ...l, start: 31, end: 35.5 } : l));
    serve = () => ({ ...makeProject(), plan: pickup(), lyrics: { ...testLyrics(), lines } });
    const c = await ready();
    heardAt(c, 35);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(3);
    expect(c.store.get()).toMatchObject({ lineIndex: 4, sectionIndex: 3 });
    await c.play();
    const el = FakeAudio.last!;
    el.currentTime = 40;
    el.paused = true;
    el.emit("ended");
    expect(el.currentTime).toBeCloseTo(34.001, 2);
    expect(c.store.get()).toMatchObject({ lineIndex: null, sectionIndex: 3, among: [3, 3] });
    c.detach();
  });

  it("循環段落: on a wall that is drawn ahead of the sound, the words sung over into it are gone from the moment the picture goes round", async () => {
    vi.resetModules();
    const lead = await import("./lead");
    const { ConsoleController: Ahead } = await import("./controller");
    serve = () => ({ ...makeProject(), plan: pickup(), lyrics: sungOver() });
    lead.setScreenDelay(0.3);
    const c = new Ahead("ctrltest");
    c.attach();
    await flush();
    heardAt(c as unknown as ConsoleController, 30);
    c.toggleLoop();
    await c.play();
    const el = FakeAudio.last!;
    // the sound is a quarter of a second before the end, the wall is round already
    el.currentTime = 33.75;
    await flush(80);
    expect(el.currentTime).toBe(33.75);
    expect(c.store.get().t).toBeLessThan(27.4);
    expect(c.store.get()).toMatchObject({ lineIndex: null, sectionIndex: 2, among: [2, 2] });
    lead.setScreenDelay(0);
    c.detach();
  });

  it("下一句, 上一句 and M go by the line on the wall: none is passed over because a loop, or a jump, keeps it off", async () => {
    const start = (id: string) => sungOver().lines.find((l) => l.id === id)!.start!;
    for (const offset of [0, 0.3]) {
      // …the next section's word, half a second before the bar line where the loop goes round
      serve = () => ({ ...makeProject(), plan: pickup(), lyrics: { ...testLyrics(), lines: [...testLyrics().lines, { id: "l5", text: "再一次", start: 31, end: 33 }] } });
      const looped = async () => {
        const c = await ready();
        c.setOffset(offset);
        heardAt(c, 10);
        c.toggleLoop();
        expect(heardAt(c, 26.4)).toMatchObject({ lineIndex: null, sectionIndex: 1 });
        return c;
      };
      let c = await looped();
      c.next();
      expect(c.store.get().lineIndex, `next, ${offset}`).toBe(4);
      c.setLoop(null); // (a loop that is on is there again when the console is reloaded)
      c.detach();
      // (between two lines it is the one just sung that is sung again)
      c = await looped();
      c.prev();
      expect(c.store.get().lineIndex, `prev, ${offset}`).toBe(3);
      c.setLoop(null); // (a loop that is on is there again when the console is reloaded)
      c.detach();
      c = await looped();
      c.setMode("live");
      c.setLoop(null);
      c.next();
      expect(c.store.get().lineIndex, `M, then the next line, ${offset}`).toBe(4);
      c.setMode("track");
      c.detach();
    }
    // …the last word of the section before the one somebody went to
    serve = () => ({ ...makeProject(), plan: pickup(), lyrics: sungOver() });
    const c = await ready();
    c.setOffset(0);
    c.jumpToSection(2);
    expect(heardAt(c, 27)).toMatchObject({ lineIndex: null });
    c.prev();
    expect(c.store.get()).toMatchObject({ lineIndex: 3 });
    expect(FakeAudio.last!.currentTime).toBeCloseTo(start("l3"), 2);
    c.detach();
  });

  it("a loop is left by going to a line of another section, not by when that line is sung", async () => {
    serve = () => ({ ...makeProject(), plan: pickup() });
    const c = await ready();
    heardAt(c, 30);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(2);
    // its own first line, which is sung before its bar line
    c.jumpToLine(4);
    expect(FakeAudio.last!.currentTime).toBeCloseTo(26.001, 3);
    expect(c.getSnapshot().sectionLoop).toBe(2);
    expect(c.store.get().lineIndex).toBe(4);
    c.toggleLoop();
    // the same line from the section before, inside of which it is sung
    heardAt(c, 10);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(1);
    c.jumpToLine(4);
    expect(FakeAudio.last!.currentTime).toBeCloseTo(26.001, 3);
    expect(c.getSnapshot().sectionLoop).toBeNull();
    expect(c.store.get().lineIndex).toBe(4);
    c.detach();
  });

  it("a section that somebody goes to begins with its own words, until the song has left it or another moment is asked for", async () => {
    serve = () => ({ ...makeProject(), plan: pickup(), lyrics: sungOver() });
    const c = await ready();
    const go = () => {
      c.jumpToSection(2);
      expect(FakeAudio.last!.currentTime).toBeCloseTo(26.501, 3);
      return c.store.get();
    };
    // (the last word of the section before is still being sung there)
    expect(heardAt(c, 26.6)).toMatchObject({ lineIndex: 3, sectionIndex: 2 });
    expect(go()).toMatchObject({ lineIndex: null, sectionIndex: 2, among: [2, 3] });
    expect(heardAt(c, 27)).toMatchObject({ lineIndex: null, among: [2, 3] });
    expect(heardAt(c, 31)).toMatchObject({ lineIndex: 4, among: [2, 3] });
    // the song goes on
    expect(heardAt(c, 34.5)).not.toHaveProperty("among");
    expect(heardAt(c, 27)).toMatchObject({ lineIndex: 3 });
    // a moment of the song is a moment of the song
    go();
    c.seek(27);
    expect(c.store.get()).toMatchObject({ lineIndex: 3 });
    expect(c.store.get()).not.toHaveProperty("among");
    // by hand, and back
    go();
    c.setMode("live");
    expect(c.store.get()).not.toHaveProperty("among");
    c.setMode("track");
    expect(heardAt(c, 27)).not.toHaveProperty("among");
    c.detach();
  });

  it("手動切換: a word before the bar line of the section that is on does not take the wall back to the one before", async () => {
    serve = () => ({ ...makeProject(), plan: pickup() });
    const c = await ready();
    c.setMode("live");
    c.jumpToSection(2);
    expect(c.store.get()).toMatchObject({ lineIndex: 4, sectionIndex: 2 });
    // the operator sends its first line once more
    c.cueLine(4);
    expect(c.store.get()).toMatchObject({ lineIndex: 4, sectionIndex: 2 });
    // sung on from the section before it is where the song is
    c.cueLine(3);
    expect(c.store.get().sectionIndex).toBe(1);
    c.cueLine(4);
    expect(c.store.get()).toMatchObject({ lineIndex: 4, sectionIndex: 1 });
    c.detach();
  });
});

describe("ConsoleController: what the band is heard as (round 46)", () => {
  it("a wall that is told the beat and hears nothing is told how loud its section should be, however slowly the last sound dies", async () => {
    const c = await ready();
    c.setMode("live");
    c.cueLine(1);
    const expected = (level: number, clock = true) =>
      (c as unknown as { expected(a: LiveAudioFeatures): LiveAudioFeatures }).expected({ level, bass: 0, onset: 0, beatPhase: 0, clock });
    for (const level of [0, 6e-10, 2e-53]) expect(expected(level).expect).toBe(0.5);
    // (it hears the band, or nobody gives a beat)
    expect(expected(0.3)).not.toHaveProperty("expect");
    expect(expected(0, false)).not.toHaveProperty("expect");
    c.detach();
  });

  it("reloaded in the middle of a song it is told by the wall what it has missed, and tells the next window", async () => {
    /** what a wall has heard of song `id` by now */
    const heard = (id: string) => {
      const wall = createStageStore(initialStageState(id));
      const now = Date.now();
      for (let i = 0; i < 300; i++) {
        const struck = i % 15 === 0;
        wall.set({ ...initialStageState(id), mode: "live", sentAt: now - 10_000 + i * 33, audio: { level: 0.5, bass: struck ? 0.8 : 0.1, onset: struck ? 0.9 : 0.05, beatPhase: 0 } });
      }
      return wall.ear.memory()!;
    };
    const c = await ready();
    c.setMode("live");
    // (it has only begun to listen)
    const own = c.store.ear.memory()!.since;
    expect(c.store.ear.read(Date.now() / 1000)?.pose ?? 0).toBe(0);
    // not a word about this song
    listener.postMessage({ type: "ear", outputId: "w1", ear: heard("another") });
    await flush();
    expect(c.store.ear.memory()).toMatchObject({ id: "ctrltest", since: own });
    const ear = heard("ctrltest");
    expect(ear.since).toBeLessThan(own - 5);
    listener.postMessage({ type: "ear", outputId: "w1", ear });
    await flush();
    expect(c.store.ear.memory()).toMatchObject({ id: "ctrltest", since: ear.since });
    const wall = new StageEar();
    wall.recall(ear);
    const now = Date.now() / 1000;
    expect(wall.read(now)!.pose).toBeGreaterThan(3);
    expect(c.store.ear.read(now)!.pose).toBe(wall.read(now)!.pose);
    // a window that opens now is given all of it
    received = [];
    listener.postMessage({ type: "hello", from: "output", outputId: "w2" });
    await flush(60);
    const project = received.find((m) => m.type === "project");
    expect(project).toMatchObject({ ear: { id: "ctrltest", since: ear.since } });
    // one that has heard less of it changes nothing
    listener.postMessage({ type: "ear", outputId: "w2", ear: { ...ear, since: ear.since + 5 } });
    await flush();
    expect(c.store.ear.memory()!.since).toBe(ear.since);
    c.detach();
  });
});
