// The moment of the song the wall is drawn for (lead.ts), through the whole console: a fake <audio> that is
// analysed by a fake audio engine whose loudspeaker comes late.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quarterFrames } from "@/lib/midi/mtc";
import { defaultOutput } from "@/lib/output";
import { stageTime, type StageState } from "@/lib/stage/protocol";
import type { SyncEngine } from "@/lib/sync/engine";
import { framesToTc, tcToFrames } from "@/lib/sync/timecode";
import type { AudioAnalysis, Project } from "@/lib/types";
import { testLyrics, testPlan } from "./test-fixtures";

const RATE = 20;
/** 120 bpm from 0.5 s on; quiet, and loud from 20 s */
const analysis: AudioAnalysis = {
  duration: 40,
  sampleRate: 48000,
  bpm: 120,
  bpmConfidence: 0.9,
  beats: Array.from({ length: 79 }, (_, i) => 0.5 + i * 0.5),
  envelopeRate: RATE,
  energy: Array.from({ length: 40 * RATE }, (_, i) => (i < 20 * RATE ? 0.2 : 0.9)),
  onset: Array(40 * RATE).fill(0),
  brightness: Array(40 * RATE).fill(0.5),
  bass: Array(40 * RATE).fill(0.3),
  peaks: [],
  sections: [],
};

function project(): Project {
  return {
    id: "leadtest",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    status: "ready",
    meta: { title: "測試", artist: "樂團", duration: 40, fileName: "a.wav", mimeType: "audio/wav" },
    audioFile: "audio.wav",
    analysis,
    lyrics: testLyrics(),
    research: null,
    plan: testPlan(),
    assets: [],
    output: defaultOutput(),
  };
}

class FakeAudio {
  static last: FakeAudio;
  currentTime = 0;
  duration = 40;
  paused = true;
  ended = false;
  readyState = 4;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  volume = 1;
  muted = false;
  preload = "";
  src = "";
  error = null;
  private on = new Map<string, Set<() => void>>();
  constructor() {
    FakeAudio.last = this;
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.on.has(type)) this.on.set(type, new Set());
    this.on.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.on.get(type)?.delete(fn);
  }
  emit(type: string) {
    for (const fn of this.on.get(type) ?? []) fn();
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

let latency = 0;
class FakeContext {
  state = "running";
  sampleRate = 48000;
  destination = {};
  baseLatency = 0;
  get outputLatency() {
    return latency;
  }
  addEventListener() {}
  resume() {
    return Promise.resolve();
  }
  private node() {
    return { connect: () => {}, disconnect: () => {}, context: this };
  }
  createAnalyser() {
    return { ...this.node(), fftSize: 2048, frequencyBinCount: 1024, getFloatTimeDomainData: (a: Float32Array) => a.fill(0.2), getFloatFrequencyData: (a: Float32Array) => a.fill(-40) };
  }
  createMediaElementSource() {
    return this.node();
  }
  createMediaStreamSource() {
    return this.node();
  }
}

const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/** The computer's clock stands, and goes on by so many seconds when it is told to: the fake player's time is set by hand. */
function steadyClock(): (seconds: number) => void {
  let ms = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => ms);
  return (seconds) => {
    ms += seconds * 1000;
  };
}

beforeEach(() => {
  latency = 0;
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, open: () => null, confirm: () => true, localStorage: store, sessionStorage: store, devicePixelRatio: 1 });
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(project()), { status: 200 }));
  vi.resetModules();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function console_() {
  const { ConsoleController } = await import("./controller");
  const lead = await import("./lead");
  const c = new ConsoleController("leadtest");
  c.attach();
  await flush();
  expect(c.getSnapshot().load.status).toBe("ready");
  /** the state the wall gets while the player's clock stands at `t` (the fake one never runs by itself) */
  const at = async (t: number): Promise<StageState> => {
    FakeAudio.last.currentTime = t;
    FakeAudio.last.emit("seeked");
    await flush(45);
    return c.store.get();
  };
  return { c, lead, at };
}

describe("the moment the wall is drawn for", () => {
  it("is ahead of the player by what the screen takes, with its line, section and beat; at rest it is the song's own", async () => {
    const { c, lead, at } = await console_();
    // l1 starts at 12 s (nothing is sung from 11 s on), the second section at 8 s
    expect((await at(11.95)).t).toBeCloseTo(11.95, 6);
    expect((await at(11.95)).lineIndex).toBeNull();
    c.play();
    let s = await at(11.95);
    expect(s.playing).toBe(true);
    expect(s.t).toBeCloseTo(11.95 + lead.DRAW_DELAY, 6);
    expect(s.lineIndex).toBeNull();

    lead.setScreenDelay(0.1);
    s = await at(11.95);
    expect(s.t).toBeCloseTo(11.95 + lead.DRAW_DELAY + 0.1, 6);
    expect(s.lineIndex).toBe(1);
    // (12.083 s: 0.083 s into a beat of half a second)
    expect(s.audio.beatPhase).toBeCloseTo(0.166, 2);
    // the console's own clock, its marks and its seeking stay with the sound
    expect(c.songTime()).toBeCloseTo(11.95, 6);
    expect((await at(7.9)).sectionIndex).toBe(1);
    // how loud it is comes from the song where the microphone of the engine cannot have heard it yet
    expect((await at(19.95)).audio.level).toBeCloseTo(0.9, 6);

    c.pause();
    expect((await at(11.95)).t).toBeCloseTo(11.95, 6);
    c.detach();
  });

  it("waits for a loudspeaker that comes late, and says so", async () => {
    const { c, lead, at } = await console_();
    latency = 0.2;
    const pass = steadyClock();
    c.play();
    await at(11.5);
    pass(0.6);
    const s = await at(12.1);
    expect(s.playing).toBe(true);
    expect(s.t).toBeCloseTo(12.1 + lead.DRAW_DELAY - 0.2, 6);
    // the line that has begun in the player is not heard yet
    expect(s.lineIndex).toBeNull();
    expect(c.getSnapshot().soundDelayMs).toBe(200);
    // a projector that is as late as the loudspeaker cancels it out
    lead.setScreenDelay(0.2);
    expect((await at(12.1)).t).toBeCloseTo(12.1 + lead.DRAW_DELAY, 6);
    c.detach();
  });

  it("stays on the frame that was gone to until a late loudspeaker is heard: no blink of the section before", async () => {
    const { c, lead, at } = await console_();
    latency = 0.2;
    const pass = steadyClock();
    await at(3);
    c.play();
    pass(1);
    expect((await at(4)).t).toBeCloseTo(4 + lead.DRAW_DELAY - 0.2, 6);
    // the operator goes to the second section, which starts at 8 s
    let s = await at(8.01);
    expect([s.t, s.sectionIndex, s.playing, s.starting]).toEqual([8.01, 1, false, true]);
    pass(0.1);
    s = await at(8.11);
    expect([s.t, s.sectionIndex, s.playing, s.starting]).toEqual([8.01, 1, false, true]);
    pass(0.1);
    s = await at(8.21);
    expect(s.t).toBeCloseTo(8.21 + lead.DRAW_DELAY - 0.2, 6);
    expect([s.sectionIndex, s.playing, "starting" in s]).toEqual([1, true, false]);
    // stopped, it is the player's own time, and a pause
    c.pause();
    s = await at(8.21);
    expect([s.t, s.playing, "starting" in s]).toEqual([8.21, false, false]);
    c.detach();
  });

  it("says that a song which loads the part it was sent to is about to run on, not paused", async () => {
    const { c, lead, at } = await console_();
    c.play();
    FakeAudio.last.readyState = 2;
    let s = await at(11.95);
    // (it stands on the frame it will run on from)
    expect(s.t).toBeCloseTo(11.95 + lead.DRAW_DELAY, 6);
    expect([s.playing, s.starting]).toEqual([false, true]);
    FakeAudio.last.readyState = 4;
    s = await at(11.95);
    expect([s.playing, "starting" in s]).toEqual([true, false]);
    FakeAudio.last.readyState = 2;
    c.pause();
    s = await at(11.95);
    expect([s.playing, "starting" in s]).toEqual([false, false]);
    c.detach();
  });

  it("a song that is stopped stays on the frame it was on; sent somewhere, it is exactly there", async () => {
    const { c, lead, at } = await console_();
    lead.setScreenDelay(0.2);
    c.play();
    // the second line starts at 12 s: on the wall it has come, in the loudspeaker it is a tenth of a second off
    let s = await at(11.9);
    const shown = s.t;
    expect(shown).toBeCloseTo(11.9 + lead.DRAW_DELAY + 0.2, 6);
    expect([s.lineIndex, s.playing]).toEqual([1, true]);
    c.pause();
    s = await at(11.9);
    expect(s.t).toBeCloseTo(shown, 6);
    expect([s.lineIndex, s.playing]).toEqual([1, false]);
    // (the playhead is the song's own, and it runs on from there)
    expect(c.songTime()).toBeCloseTo(11.9, 6);
    c.play();
    expect((await at(11.9)).t).toBeCloseTo(shown, 6);
    c.pause();
    c.seek(11.9);
    await flush(45);
    s = c.store.get();
    expect(s.t).toBeCloseTo(11.9, 6);
    expect(s.lineIndex).toBeNull();
    // moved by somebody else while it rests (a key of the keyboard, the lock screen): there as well
    expect((await at(20)).t).toBeCloseTo(20, 6);
    c.detach();
  });

  it("the keys mean what is on the wall: 下一句 is the line after the one that is seen, 循環段落 the section that is seen", async () => {
    const { c, lead, at } = await console_();
    lead.setScreenDelay(0.2);
    c.play();
    await at(11.9);
    expect(c.upcomingLine()).toBe(3);
    // (also between two frames: nobody has to wait for the next one)
    FakeAudio.last.currentTime = 25.9;
    expect(c.upcomingLine()).toBeNull();
    FakeAudio.last.currentTime = 11.9;
    c.next();
    expect(FakeAudio.last.currentTime).toBeCloseTo(16, 1);
    await at(7.9);
    c.toggleLoop();
    expect(c.getSnapshot().sectionLoop).toBe(1);
    c.detach();
  });

  it("pressed twice with a loudspeaker that comes late, 下一句 goes on by two lines", async () => {
    const { c } = await console_();
    latency = 0.2;
    c.play();
    c.seek(8.5);
    c.next();
    expect(FakeAudio.last.currentTime).toBeCloseTo(12, 1);
    c.next();
    expect(FakeAudio.last.currentTime).toBeCloseTo(16, 1);
    c.detach();
  });

  it("a looped section that is fetched again does not step back at its seam", async () => {
    const { c, lead, at } = await console_();
    lead.setScreenDelay(0.2);
    c.setLoop(1);
    c.play();
    const next = (await at(23.9)).t;
    expect(next).toBeGreaterThanOrEqual(8);
    FakeAudio.last.readyState = 2;
    const s = await at(8.001);
    expect([s.playing, s.starting, s.sectionIndex]).toEqual([false, true, 1]);
    expect(s.t).toBeGreaterThanOrEqual(next);
    expect(s.t).toBeLessThan(8.3);
    c.detach();
  });

  it("手動切換 over the track: the wall is fed while the words wait for a cue, and is told how far the beat is ahead of the sound", async () => {
    const { c, lead } = await console_();
    lead.setScreenDelay(0.1);
    await c.play();
    expect(c.store.get().audio).not.toHaveProperty("ahead");
    c.setMode("live");
    expect(FakeAudio.last.paused).toBe(false);
    const sent = c.store.get().sentAt;
    await flush(120);
    expect(c.store.get().sentAt).toBeGreaterThan(sent);
    expect(c.store.get().audio.ahead).toBeCloseTo(0.1 + lead.DRAW_DELAY, 6);
    // a loudspeaker that is later than the screen: both are told when they are heard
    latency = 0.3;
    await flush(60);
    expect(c.store.get().audio).not.toHaveProperty("ahead");
    c.pause();
    await flush(60);
    const last = c.store.get().sentAt;
    await flush(120);
    expect(c.store.get().sentAt).toBe(last);
    c.detach();
  });

  it("a microphone that is opened after the taps keeps the beat they count, and 清除 takes the bar away", async () => {
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }), enumerateDevices: async () => [] } });
    const { c, lead } = await console_();
    c.setMode("live");
    const now = vi.spyOn(performance, "now");
    try {
      for (const ms of [50_000, 50_500, 51_000]) {
        now.mockReturnValue(ms);
        c.tap();
      }
      await c.enableMic("line-in");
      expect(c.getSnapshot().mic.status).toBe("on");
      now.mockReturnValue(51_300);
      await flush(80);
      let audio = c.store.get().audio;
      expect(audio.bar).toBe(2);
      expect(audio.beatPhase).toBeCloseTo((0.3 + lead.DRAW_DELAY) / 0.5, 2);
      expect(audio.ahead).toBeCloseTo(lead.DRAW_DELAY, 6);
      c.resetTap();
      await flush(80);
      audio = c.store.get().audio;
      expect(audio).not.toHaveProperty("bar");
    } finally {
      now.mockRestore();
      c.detach();
    }
  });

  it("an input that is pulled out is said at once, and the wall stops waiting for it", async () => {
    const gone = new Set<() => void>();
    const track = { stop: () => {}, addEventListener: (type: string, fn: () => void) => void (type === "ended" && gone.add(fn)), removeEventListener: (_: string, fn: () => void) => void gone.delete(fn) };
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }), enumerateDevices: async () => [] } });
    const { c } = await console_();
    c.setMode("live");
    await c.enableMic("line-in");
    expect(c.getSnapshot().mic.status).toBe("on");
    for (const fn of [...gone]) fn();
    expect(c.getSnapshot().mic).toMatchObject({ status: "error", deviceId: "line-in" });
    expect(c.getSnapshot().mic.error).toMatch(/已中斷/);
    expect(c.getSnapshot().notices.at(-1)).toMatchObject({ tone: "error" });
    expect(c.store.get().audio).toMatchObject({ level: 0, bass: 0, onset: 0 });
    const sent = c.store.get().sentAt;
    await flush(120);
    expect(c.store.get().sentAt).toBe(sent); // nothing left to be told about
    // switched on again, and off by hand: no word about that
    await c.enableMic("line-in");
    const said = c.getSnapshot().notices.length;
    c.disableMic();
    for (const fn of [...gone]) fn();
    expect(c.getSnapshot().mic.status).toBe("off");
    expect(c.getSnapshot().notices.length).toBe(said);
    c.detach();
  });

  it("goes round a looped section without a glimpse of the next", async () => {
    const { c, lead, at } = await console_();
    lead.setScreenDelay(0.2);
    c.setLoop(1);
    c.play();
    const s = await at(23.9);
    expect(s.sectionIndex).toBe(1);
    expect(s.t).toBeGreaterThanOrEqual(8);
    expect(s.t).toBeLessThan(8.3);
    c.detach();
  });

  it("a window that opens later is told what the console has heard, and a wall that only counts how loud its section should be", async () => {
    const { c } = await console_();
    const { channelName, parseStageMessage } = await import("@/lib/stage/protocol");
    const window_ = new BroadcastChannel(channelName("leadtest"));
    const got: unknown[] = [];
    window_.onmessage = (ev: MessageEvent<unknown>) => void got.push(parseStageMessage(ev.data));
    const opens = async () => {
      got.length = 0;
      window_.postMessage({ type: "hello", from: "output", outputId: "w" });
      await flush(60);
      return got.find((m) => (m as { type?: string } | null)?.type === "project");
    };
    const now = vi.spyOn(performance, "now");
    try {
      // the song itself plays: its hits are known to every window
      expect(await opens()).not.toHaveProperty("ear");
      expect(c.store.get().audio).not.toHaveProperty("expect");
      c.setMode("live");
      for (const ms of [50_000, 50_500, 51_000]) {
        now.mockReturnValue(ms);
        c.tap();
      }
      const index = c.store.get().sectionIndex!;
      expect(c.store.get().audio.expect).toBe(c.getSnapshot().project!.plan!.sections[index].energy);
      const heard = c.store.ear.memory();
      expect(heard?.id).toBe("leadtest");
      expect(await opens()).toMatchObject({ ear: { id: "leadtest", since: heard!.since } });
    } finally {
      now.mockRestore();
      window_.close();
      c.detach();
    }
  });

  it("手動切換: the tapped beat is early by the screen's delay, the clock that waits for cues is not", async () => {
    const { c, lead } = await console_();
    c.setMode("live");
    const now = vi.spyOn(performance, "now");
    try {
      for (const ms of [50_000, 50_500, 51_000]) {
        now.mockReturnValue(ms);
        c.tap();
      }
      now.mockReturnValue(51_300);
      const t = c.store.get().t;
      lead.setScreenDelay(0.1);
      const s = c.store.get();
      expect(s.audio.clock).toBe(true);
      expect(s.audio.beatPhase).toBeCloseTo((0.3 + lead.DRAW_DELAY + 0.1) / 0.5, 6);
      expect(s.t).toBeCloseTo(t, 6);
    } finally {
      now.mockRestore();
      c.detach();
    }
  });
});

describe("a timecode that brings the song", () => {
  /** MTC, 25 fps, from so many seconds before (or in) the song on, on the clock of the test. */
  function runMtc(engine: SyncEngine, at: number): () => void {
    const first = tcToFrames({ hours: 1, minutes: 0, seconds: 0, frames: 0 }, 25) + Math.round(at * 25);
    const t0 = Date.now();
    const send = () => {
      const now = Date.now();
      const frame = first + Math.max(0, Math.floor((((now - t0) / 1000) * 25 - 1.75) / 2) * 2);
      quarterFrames(framesToTc(frame, 25), 25).forEach((b, k) => engine.handle({ type: "mtcQuarterFrame", piece: b >> 4, value: b & 0x0f }, now - (7 - k) * 10));
    };
    send();
    const timer = setInterval(send, 80);
    return () => clearInterval(timer);
  }
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  async function chased(screen: number) {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date", "performance"], now: 1_800_000_000_000 });
    const { ConsoleController } = await import("./controller");
    const lead = await import("./lead");
    lead.setScreenDelay(screen);
    const c = new ConsoleController("leadtest");
    c.attach();
    await pass(50);
    expect(c.getSnapshot().load.status).toBe("ready");
    c.sync.setSource("mtc");
    return { c, ahead: lead.DRAW_DELAY + screen };
  }
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is waited for on the song's first frame, and starts it once, as far ahead as it is drawn later", async () => {
    for (const screen of [0, 0.1]) {
      const { c, ahead } = await chased(screen);
      const stop = runMtc(c.sync, -2);
      await pass(500);
      expect(c.isFollowingTimecode()).toBe(true);
      let back = 0;
      let last = -1;
      let ran: number | null = null;
      for (let k = 0; k < 150; k++) {
        await pass(1000 / 60);
        const state = c.store.get();
        const t = stageTime(state, Date.now());
        const song = (c.sync.timecode(Date.now())?.position ?? 0) - 3600;
        if (t < last - 0.004) back++;
        last = t;
        if (state.playing) {
          ran ??= song;
          expect(Math.abs(t - (song + ahead))).toBeLessThan(0.03);
        } else expect(t).toBe(0);
      }
      expect(back).toBe(0);
      // (a console tells it 30 times a second)
      expect(ran).toBeGreaterThan(-ahead - 0.001);
      expect(ran).toBeLessThan(-ahead + 0.05);
      stop();
      c.detach();
      vi.useRealTimers();
    }
  });

  it("the line that is on the wall stays when it breaks off, also one the wall showed ahead of the sound", async () => {
    // (the line at 12 s; the wall has it 0.23 s before that, and nothing from 11 s on until then)
    for (const at of [11.7, 11.85, 11.95, 12.05]) {
      const { c } = await chased(0.2);
      c.setMode("live");
      const stop = runMtc(c.sync, at - 1);
      await pass(1000);
      expect(c.isFollowingTimecode()).toBe(true);
      const shown = c.store.get().lineIndex;
      expect(shown).toBe(at > 12 - 0.23 ? 1 : null);
      stop();
      c.sync.setSource("manual");
      await pass(50);
      expect(c.isFollowingTimecode()).toBe(false);
      expect(c.store.get().lineIndex).toBe(shown);
      expect(c.upcomingLine()).toBe(shown == null ? 1 : 2);
      c.detach();
      vi.useRealTimers();
    }
  });
});
