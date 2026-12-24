import { describe, expect, it } from "vitest";
import { parseHex } from "../color";
import { projectSafety } from "../safety";
import type { Asset } from "../../types";
import {
  BACKGROUND_FEATHER,
  BACKGROUND_MIN_AMOUNT,
  CLEAR_ATTACK,
  CLEAR_RELEASE,
  FADE_IN_SECONDS,
  LEGACY_BOX_MS,
  NO_CLEARANCE,
  NO_FADE,
  SWITCH_SECONDS,
  backgroundAmount,
  backgroundDraw,
  backgroundIndex,
  backgroundTint,
  backgroundUv,
  backgroundsCanShow,
  backgroundsKey,
  PLATE_EASE_SECONDS,
  stepPlate,
  clearanceUv,
  heldBackgrounds,
  initialBackground,
  initialLiveBackground,
  sceneLight,
  shouldMeasure,
  shownBackground,
  stageBackgrounds,
  stepBackground,
  stepClearance,
  stepFade,
  stepLiveBackground,
  type BackgroundFrame,
  type BackgroundState,
  type BackgroundStep,
  type Box,
  type Clearance,
  type LiveBackground,
} from "./background";

const still = (id: string, extra: Partial<Asset> = {}): Asset => ({
  id,
  kind: "image",
  name: `AI 背景圖 ${id}`,
  mimeType: "image/jpeg",
  file: `${id}.jpg`,
  width: 1376,
  height: 768,
  bytes: 1,
  createdAt: "",
  tags: ["AI 生成"],
  origin: "ai-background",
  ...extra,
});
const A = still("aaaaaaaaaaa1");
const B = still("bbbbbbbbbbb2");
const C = still("ccccccccccc3");
const PHOTO: Asset = { ...still("ddddddddddd4"), origin: undefined };

const frame = (o: Partial<BackgroundFrame> = {}): BackgroundFrame => ({
  current: { scene: "gradient", colorway: ["#000000", "#ff8000", "#0080ff"] },
  previous: null,
  progress: null,
  master: 1,
  color: parseHex,
  ...o,
});
const visible = (level = 1): BackgroundState => ({ fade: { id: A.id, level, rise: FADE_IN_SECONDS }, clearance: NO_CLEARANCE });
const PIXELS = { source: {} as TexImageSource, width: 1376, height: 768, version: 0 };

/** Run a step function over `seconds` at a fixed dt. */
function run<T>(state: T, seconds: number, dt: number, step: (s: T, dt: number) => T): T {
  let s = state;
  for (let i = 0; i < Math.round(seconds / dt); i++) s = step(s, dt);
  return s;
}

describe("AI 背景圖: the LED safety gate", () => {
  it("opens only with safe mode and its flash limiter on (the measured pass)", () => {
    expect(backgroundsCanShow({ on: true, flashLimit: true })).toBe(true);
    expect(backgroundsCanShow({ on: true, flashLimit: false })).toBe(false);
    expect(backgroundsCanShow({ on: false, flashLimit: true })).toBe(false);
    expect(backgroundsCanShow(null)).toBe(false);
    expect(backgroundsCanShow(undefined)).toBe(false);
  });
  it("reads a project's settings through projectSafety (missing = safe mode on, the default)", () => {
    expect(backgroundsCanShow(projectSafety({ output: undefined }))).toBe(true);
    expect(backgroundsCanShow(projectSafety({ output: { safety: { enabled: false } as never } }))).toBe(false);
    expect(backgroundsCanShow(projectSafety({ output: { safety: { enabled: true, flashLimit: false } as never } }))).toBe(false);
  });
});

describe("AI 背景圖: which assets the stage draws", () => {
  it("takes generated stills by their server-set origin, never by a user tag, and honours the off switch", () => {
    const list = stageBackgrounds({ assets: [A, PHOTO, still("eeeeeeeeeee5", { stageOff: true }), still("fffffffffff6", { mimeType: "video/mp4", kind: "video" }), B] });
    expect(list.map((a) => a.id)).toEqual([A.id, B.id]);
  });
  it("never throws on malformed project data", () => {
    expect(stageBackgrounds({ assets: [null, 3, "x", { origin: "ai-background" }, { id: "g", origin: "ai-background" }, A] })).toEqual([A]);
    expect(stageBackgrounds({ assets: { length: 2 } })).toEqual([]);
    expect(stageBackgrounds(null)).toEqual([]);
    expect(stageBackgrounds({})).toEqual([]);
  });
  it("keeps at most three", () => {
    expect(stageBackgrounds({ assets: [A, B, C, still("ggggggggggg7")] })).toHaveLength(3);
  });
  it("the render caches' key changes when a still is generated, deleted or switched off", () => {
    const base = backgroundsKey({ assets: [A, PHOTO] });
    expect(base).toBe(backgroundsKey({ assets: [A, PHOTO, null] }));
    expect(backgroundsKey({ assets: [A, PHOTO, B] })).not.toBe(base);
    expect(backgroundsKey({ assets: [PHOTO] })).not.toBe(base);
    expect(backgroundsKey({ assets: [{ ...A, stageOff: true }, PHOTO] })).not.toBe(base);
    expect(backgroundsKey({ assets: [PHOTO] })).toBe("");
    // round 36 / 35: the song's 底紋 / 主畫面 choice and the 後製 switch change the rendered frame too
    expect(backgroundsKey({ assets: [A, PHOTO], output: { backdrop: "plate" } })).not.toBe(base);
    expect(backgroundsKey({ assets: [A, PHOTO], output: { finish: false } })).not.toBe(base);
    expect(backgroundsKey({ assets: [A, PHOTO], output: {} })).toBe(base);
  });

  it("round 36: a change of 底紋 / 主畫面 eases on the live stage and settles exactly", () => {
    expect(stepPlate(null, true, 0.016)).toBe(1);
    expect(stepPlate(null, false, 0.016)).toBe(0);
    expect(stepPlate(0, true, 0)).toBe(1);
    let v = 0;
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) {
      v = stepPlate(v, true, 1 / 60);
      seen.push(v);
    }
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[0]).toBeLessThan(0.2);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(seen[Math.round(PLATE_EASE_SECONDS * 60)]).toBeGreaterThan(0.9);
    expect(v).toBe(1);
    for (let i = 0; i < 120; i++) v = stepPlate(v, false, 1 / 60);
    expect(v).toBe(0);
  });

  it("round 36: the draw carries how much the still is the main picture (0 unless the frame says so)", () => {
    const pixels = { source: {} as unknown as TexImageSource, version: 1, width: 1376, height: 768 };
    const state = { ...initialBackground(), fade: { id: A.id, level: 1, rise: 1 } };
    const frame = { current: { scene: "aurora", colorway: ["#000000", "#ff8800", "#ffee00"] }, previous: null, progress: null, master: 1, color: () => [1, 1, 1] as [number, number, number] };
    expect(backgroundDraw(A, pixels, 16 / 9, state, frame)?.plate).toBe(0);
    expect(backgroundDraw(A, pixels, 16 / 9, state, { ...frame, plate: 1 })?.plate).toBe(1);
    expect(backgroundDraw(A, pixels, 16 / 9, state, { ...frame, plate: 7 })?.plate).toBe(1);
    expect(backgroundDraw(A, pixels, 16 / 9, state, { ...frame, plate: Number.NaN })?.plate).toBe(0);
  });
});

describe("AI 背景圖: chosen by section, so changes land on section boundaries", () => {
  it("splits the song's sections into n runs", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => backgroundIndex(i, 8, 3))).toEqual([0, 0, 0, 1, 1, 1, 2, 2]);
    expect([0, 1, 2, 3, 4, 5].map((i) => backgroundIndex(i, 6, 2))).toEqual([0, 0, 0, 1, 1, 1]);
    expect([0, 1].map((i) => backgroundIndex(i, 2, 3))).toEqual([0, 1]);
    expect([0, 1, 2].map((i) => backgroundIndex(i, 3, 1))).toEqual([0, 0, 0]);
  });
  it("is stable outside the sections and on odd input", () => {
    expect(backgroundIndex(null, 8, 3)).toBe(0);
    expect(backgroundIndex(99, 8, 3)).toBe(2);
    expect(backgroundIndex(-3, 8, 3)).toBe(0);
    expect(backgroundIndex(Number.NaN, 8, 3)).toBe(0);
    expect(backgroundIndex(4, 0, 3)).toBe(0);
    expect(backgroundIndex(2, 8, 0)).toBe(-1);
  });
  it("depends on the section only (holding, looping, freezing or scrubbing inside a section keeps the still)", () => {
    const step = (sectionIndex: number, prev = initialBackground()) =>
      stepBackground(prev, { assets: [A, B, C], open: true, sectionIndex, sectionCount: 6, ready: () => true, textBox: null, showing: false, dt: 0 });
    expect(step(0).fade.id).toBe(A.id);
    expect(step(1).fade.id).toBe(A.id);
    expect(step(2).fade.id).toBe(B.id);
    expect(step(5).fade.id).toBe(C.id);
  });
});

describe("AI 背景圖: fade in, and a dip through 0 on a change", () => {
  const dt = 1 / 60;
  it("settles at once on the first frame or a pre-roll start (dt 0)", () => {
    expect(stepFade(NO_FADE, A.id, 0)).toEqual({ id: A.id, level: 1, rise: FADE_IN_SECONDS });
    expect(stepFade(visible().fade, null, 0)).toEqual({ id: null, level: 0, rise: FADE_IN_SECONDS });
  });
  it("fades a still in over about 1 s when it first becomes available (no pop-in after load)", () => {
    const half = run(NO_FADE, 0.5, dt, (s, d) => stepFade(s, A.id, d));
    expect(half.id).toBe(A.id);
    expect(half.level).toBeCloseTo(0.5, 1);
    expect(run(half, 0.55, dt, (s, d) => stepFade(s, A.id, d)).level).toBe(1);
  });
  it("dips the old still to 0 and brings the new one up over about 0.5 s in all", () => {
    let s = visible().fade;
    const levels: Array<[string | null, number]> = [];
    for (let i = 0; i < 40; i++) {
      s = stepFade(s, B.id, dt);
      levels.push([s.id, s.level]);
    }
    // down over SWITCH_SECONDS with the old still, then up with the new one
    const switchAt = levels.findIndex(([id]) => id === B.id);
    expect(switchAt * dt).toBeCloseTo(SWITCH_SECONDS, 1);
    expect(levels.slice(0, switchAt).every(([id]) => id === A.id)).toBe(true);
    expect(levels[switchAt][1]).toBe(0);
    const full = levels.findIndex(([, l], i) => i > switchAt && l >= 1);
    expect(full * dt).toBeCloseTo(2 * SWITCH_SECONDS, 1);
    // never a jump: the opacity moves by at most dt / SWITCH_SECONDS a frame
    for (let i = 1; i < levels.length; i++) expect(Math.abs(levels[i][1] - levels[i - 1][1])).toBeLessThanOrEqual(dt / SWITCH_SECONDS + 1e-9);
  });
  it("a scrub back mid-dip brings the same still back up", () => {
    const mid = run(visible().fade, 0.1, dt, (s, d) => stepFade(s, B.id, d));
    expect(mid.id).toBe(A.id);
    const back = run(mid, 0.3, dt, (s, d) => stepFade(s, A.id, d));
    expect(back).toMatchObject({ id: A.id, level: 1 });
  });
  it("goes out over SWITCH_SECONDS when the still goes away, then shows nothing", () => {
    const out = run(visible().fade, SWITCH_SECONDS + 0.05, dt, (s, d) => stepFade(s, null, d));
    expect(out.id).toBeNull();
    expect(out.level).toBe(0);
  });
  it("a still that is not decoded yet is not chosen; it fades in once it is", () => {
    const base: BackgroundStep = { assets: [A], open: true, sectionIndex: 0, sectionCount: 1, ready: () => false, textBox: null, showing: false, dt };
    const waiting = run(initialBackground(), 0.5, dt, (s, d) => stepBackground(s, { ...base, dt: d }));
    expect(waiting.fade.id).toBeNull();
    const loaded = run(waiting, 0.25, dt, (s, d) => stepBackground(s, { ...base, ready: () => true, dt: d }));
    expect(loaded.fade.id).toBe(A.id);
    expect(loaded.fade.level).toBeCloseTo(0.25 / FADE_IN_SECONDS, 1);
  });
  it("a closed gate chooses nothing", () => {
    const s = stepBackground(visible(), { assets: [A], open: false, sectionIndex: 0, sectionCount: 1, ready: () => true, textBox: null, showing: false, dt: 0 });
    expect(s.fade.id).toBeNull();
    expect(shownBackground(s, [A])).toBeNull();
  });
});

describe("AI 背景圖: opacity follows the console's darkness and the look", () => {
  it("a blackout look shows no still", () => {
    expect(backgroundAmount(visible(), frame({ current: { scene: "blackout", colorway: ["#000000", "#ffffff", "#ffffff"] } }))).toBe(0);
    expect(backgroundDraw(A, PIXELS, 16 / 9, visible(), frame({ current: { scene: "blackout", colorway: ["#000", "#fff", "#fff"] } }))).toBeNull();
  });
  it("tweens across a transition into or out of blackout by its progress", () => {
    expect(sceneLight("blackout", "gradient", 0)).toBe(1);
    expect(sceneLight("blackout", "gradient", 0.5)).toBeCloseTo(0.5);
    expect(sceneLight("blackout", "gradient", 1)).toBe(0);
    expect(sceneLight("gradient", "blackout", 0.25)).toBeLessThan(0.25);
    expect(sceneLight("gradient", "blackout", 1)).toBe(1);
    expect(sceneLight("gradient", "nebula", 0.4)).toBe(1);
    const into = (p: number) => backgroundAmount(visible(), frame({ current: { scene: "blackout", colorway: ["#000", "#fff", "#fff"] }, previous: { scene: "gradient", colorway: ["#000", "#fff", "#fff"] }, progress: p }));
    expect(into(0)).toBe(1);
    expect(into(0.5)).toBeCloseTo(0.5);
    expect(into(1)).toBe(0);
  });
  it("the master intensity (畫面強度) dims it and 0 removes it; above 100 % it never brightens", () => {
    expect(backgroundAmount(visible(), frame({ master: 0 }))).toBe(0);
    expect(backgroundAmount(visible(), frame({ master: 0.4 }))).toBeCloseTo(0.4);
    expect(backgroundAmount(visible(), frame({ master: 1.5 }))).toBe(1);
    expect(backgroundDraw(A, PIXELS, 16 / 9, visible(), frame({ master: 0 }))).toBeNull();
    expect(backgroundDraw(A, PIXELS, 16 / 9, visible(), frame({ master: BACKGROUND_MIN_AMOUNT / 2 }))).toBeNull();
    expect(backgroundDraw(A, PIXELS, 16 / 9, visible(), frame({ master: 0.5 }))?.amount).toBeCloseTo(0.5);
  });
  it("the fade multiplies in (eased)", () => {
    expect(backgroundAmount(visible(0), frame())).toBe(0);
    expect(backgroundAmount(visible(0.5), frame())).toBeCloseTo(0.5);
    expect(backgroundAmount(visible(0.25), frame())).toBeLessThan(0.25);
  });
  it("tints with the look's primary and accent, tweened from the outgoing look's across a transition", () => {
    const prev = { scene: "gradient", colorway: ["#000000", "#000000", "#000000"] };
    const cur = { scene: "gradient", colorway: ["#000000", "#ffffff", "#ff0000"] };
    expect(backgroundTint(frame({ current: cur }))).toEqual({ primary: [1, 1, 1], accent: [1, 0, 0] });
    const mid = backgroundTint(frame({ current: cur, previous: prev, progress: 0.5 }));
    expect(mid.primary[0]).toBeCloseTo(0.5);
    expect(mid.accent).toEqual([expect.closeTo(0.5), 0, 0]);
    expect(backgroundTint(frame({ current: cur, previous: prev, progress: 0 })).primary).toEqual([0, 0, 0]);
  });
  it("no source draws nothing", () => {
    expect(backgroundDraw(A, { source: null, width: 0, height: 0, version: 0 }, 16 / 9, visible(), frame())).toBeNull();
  });
});

describe("AI 背景圖: cover-fit on every output shape", () => {
  const shapes: Array<[string, number]> = [
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["1:1", 1],
    ["32:9", 32 / 9],
  ];
  it("a still made for the output's shape fills it exactly", () => {
    for (const [name, aspect] of shapes) {
      const w = 1024;
      const h = Math.round(w / aspect);
      const uv = backgroundUv(aspect, w, h);
      expect(uv.sx, name).toBeCloseTo(1, 2);
      expect(uv.sy, name).toBeCloseTo(1, 2);
    }
  });
  it("a still of another shape is cropped around its centre, never stretched or letterboxed", () => {
    for (const [name, aspect] of shapes) {
      for (const [w, h] of [
        [1376, 768],
        [768, 1376],
        [1024, 1024],
        [1584, 672],
      ]) {
        const uv = backgroundUv(aspect, w, h);
        // the visible texture window never exceeds the image (≤ 1 on both axes) and fills one axis
        expect(Math.max(uv.sx, uv.sy), `${name} ${w}x${h}`).toBeCloseTo(1, 6);
        expect(Math.min(uv.sx, uv.sy), `${name} ${w}x${h}`).toBeLessThanOrEqual(1);
        // the screen's aspect is kept: the window's aspect in pixels equals the canvas'
        expect((uv.sx * w) / (uv.sy * h), `${name} ${w}x${h}`).toBeCloseTo(aspect, 3);
      }
    }
    expect(backgroundUv(16 / 9, 1376, 768).sx).toBeCloseTo(0.992, 3);
    expect(backgroundUv(9 / 16, 1376, 768).sx).toBeCloseTo(0.314, 3);
    expect(backgroundUv(32 / 9, 1376, 768).sy).toBeCloseTo(0.504, 3);
  });
  it("the draw carries the cover-fit for the output", () => {
    expect(backgroundDraw(A, { ...PIXELS, width: 768, height: 1376 }, 9 / 16, visible(), frame())?.uv).toEqual({ sx: 1, sy: expect.closeTo(0.992, 3) });
    expect(backgroundDraw(A, PIXELS, 16 / 9, visible(), frame())?.uv).toEqual({ sx: expect.closeTo(0.992, 3), sy: 1 });
  });
});

describe("AI 背景圖: the words' clearance", () => {
  const dt = 1 / 60;
  const LINE: Box = [0.3, 0.45, 0.7, 0.55];
  it("attacks fast: more than half within 3 frames at 60 fps, full within 0.25 s", () => {
    let c: Clearance = NO_CLEARANCE;
    c = stepClearance(c, LINE, true, dt);
    expect(c.box).toEqual(LINE);
    c = run(c, 2 / 60, dt, (s, d) => stepClearance(s, LINE, true, d));
    expect(c.amount).toBeGreaterThan(0.5);
    c = run(c, 0.25, dt, (s, d) => stepClearance(s, LINE, true, d));
    expect(c.amount).toBeGreaterThan(0.99);
  });
  it("releases slowly over the held box after the line ends (like the scene's knockout)", () => {
    const on: Clearance = { box: LINE, amount: 1 };
    const after = run(on, CLEAR_RELEASE, dt, (s, d) => stepClearance(s, null, false, d));
    expect(after.box).toEqual(LINE);
    expect(after.amount).toBeCloseTo(Math.exp(-1), 2);
    const later = run(after, 2, dt, (s, d) => stepClearance(s, null, false, d));
    expect(later.amount).toBe(0);
    expect(later.box).toEqual(LINE);
  });
  it("never clears without a box: no fallback to the whole placement area", () => {
    const c = run(NO_CLEARANCE, 1, dt, (s, d) => stepClearance(s, null, true, d));
    expect(c.amount).toBe(0);
    expect(clearanceUv(c)).toEqual({ box: [0, 0, 0, 0], amount: 0 });
    expect(stepClearance(NO_CLEARANCE, [0.5, 0.5, 0.4, 0.6], true, dt).amount).toBe(0);
    expect(stepClearance(NO_CLEARANCE, [Number.NaN, 0, 1, 1], true, dt).amount).toBe(0);
  });
  it("a new line elsewhere is covered at once; the old place lets the still back in slowly", () => {
    const TOP: Box = [0.3, 0.1, 0.7, 0.2];
    let c: Clearance = { box: LINE, amount: 1 };
    c = run(c, 0.15, dt, (s, d) => stepClearance(s, TOP, true, d));
    // the top edge reached the new line (attack); the bottom edge has gone less than half its way (release)
    expect(c.box![1]).toBeLessThan(0.12);
    expect(c.box![3]).toBeGreaterThan(0.2 + (0.55 - 0.2) / 2);
    c = run(c, 3, dt, (s, d) => stepClearance(s, TOP, true, d));
    c.box!.forEach((v, i) => expect(v).toBeCloseTo(TOP[i], 3));
  });
  it("snaps to a new box when nothing was cleared, and on dt 0", () => {
    expect(stepClearance({ box: LINE, amount: 0 }, [0.1, 0.1, 0.2, 0.2], true, dt).box).toEqual([0.1, 0.1, 0.2, 0.2]);
    expect(stepClearance({ box: LINE, amount: 0.5 }, [0.1, 0.1, 0.2, 0.2], true, 0)).toEqual({ box: [0.1, 0.1, 0.2, 0.2], amount: 1 });
    expect(CLEAR_ATTACK).toBeLessThan(CLEAR_RELEASE);
  });
  it("where a section arrives the last words' place is the still's again in that frame", () => {
    const s = { assets: [A], open: true, sectionIndex: 0, sectionCount: 2, ready: () => true, textBox: null, showing: false, dt };
    const up: BackgroundState = { ...visible(), clearance: { box: LINE, amount: 1 } };
    expect(stepBackground(up, { ...s, arrives: true }).clearance.amount).toBe(0);
    expect(stepBackground(up, s).clearance.amount).toBeGreaterThan(0.9);
    // (the still itself goes its own way, and a line that begins on the beat has its place at once)
    expect(stepBackground(up, { ...s, arrives: true }).fade).toEqual(stepBackground(up, s).fade);
    const TOP: Box = [0.3, 0.1, 0.7, 0.2];
    expect(stepBackground(up, { ...s, textBox: TOP, showing: true, arrives: true }).clearance).toEqual({ box: TOP, amount: 1 });
  });
  it("…unless the section brings another still: the one that goes keeps their place as it goes", () => {
    const step = { open: true, sectionCount: 2, ready: () => true, textBox: null, showing: false };
    const twoStills = (ready: (a: Asset) => boolean = () => true) => ({ ...step, assets: [A, B], sectionIndex: 1, ready });
    let s: BackgroundState = { ...visible(), clearance: { box: LINE, amount: 1 } };
    expect(s.fade.id).toBe(A.id);
    // (the first half second of the section: `arrives` is true for the first of it)
    const seen: { id: string | null; cleared: number }[] = [];
    for (let i = 0; i < 60; i++) {
      s = stepBackground(s, { ...twoStills(), dt, arrives: i < 6 });
      seen.push({ id: s.fade.id, cleared: s.clearance.amount });
    }
    const leaving = seen.filter((x) => x.id === A.id);
    expect(leaving.length).toBeGreaterThan(5);
    // (it lets the place back in slowly, as after any line; it never shows there in one frame)
    leaving.forEach((x, i) => expect(leaving[i - 1]?.cleared ?? 1).toBeGreaterThanOrEqual(x.cleared));
    leaving.forEach((x, i) => expect((leaving[i - 1]?.cleared ?? 1) - x.cleared).toBeLessThan(0.08));
    expect(leaving.at(-1)!.cleared).toBeGreaterThan(0.3);
    expect(seen.at(-1)!.id).toBe(B.id);
    // (a still that is not loaded yet changes nothing: the one there goes out as well)
    expect(stepBackground({ ...visible(), clearance: { box: LINE, amount: 1 } }, { ...twoStills((a) => a.id !== B.id), dt, arrives: true }).clearance.amount).toBeGreaterThan(0.9);
  });
  it("goes to the shader in uv (y up), grown by the feather so full clearance starts outside the text box", () => {
    const uv = clearanceUv({ box: LINE, amount: 1 });
    const f = BACKGROUND_FEATHER;
    expect(uv.amount).toBe(1);
    uv.box.forEach((v, i) => expect(v).toBeCloseTo([0.3 - f, 1 - 0.55 - f, 0.7 + f, 1 - 0.45 + f][i], 9));
  });
  it("the DOM box is re-measured on a new line at once, else at most every LEGACY_BOX_MS", () => {
    expect(shouldMeasure(null, 0, 3)).toBe(true);
    expect(shouldMeasure({ at: 1000, line: 3 }, 1000 + LEGACY_BOX_MS - 1, 3)).toBe(false);
    expect(shouldMeasure({ at: 1000, line: 3 }, 1000 + LEGACY_BOX_MS, 3)).toBe(true);
    expect(shouldMeasure({ at: 1000, line: 3 }, 1001, 4)).toBe(true);
    expect(shouldMeasure({ at: 1000, line: 3 }, 500, 3)).toBe(true);
  });
});

describe("AI 背景圖: the stage and the export step the same way", () => {
  it("the same inputs at the same frame rate give the same frames (one source of truth)", () => {
    const sections = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5];
    const boxes: Array<Box | null> = [null, [0.3, 0.4, 0.7, 0.5], [0.3, 0.4, 0.7, 0.5], null, [0.2, 0.7, 0.8, 0.8], null];
    const play = () => {
      let s = initialBackground();
      const out: Array<{ id: string | null; amount: number; box: number[]; clear: number }> = [];
      for (let f = 0; f < 600; f++) {
        const sectionIndex = sections[Math.floor(f / 50)] ?? 5;
        const textBox = boxes[Math.floor(f / 100)] ?? null;
        s = stepBackground(s, { assets: [A, B, C], open: true, sectionIndex, sectionCount: 6, ready: () => true, textBox, showing: !!textBox, dt: f === 0 ? 0 : 1 / 30 });
        const d = backgroundDraw(shownBackground(s, [A, B, C]) ?? A, PIXELS, 16 / 9, s, frame());
        out.push({ id: s.fade.id, amount: d?.amount ?? 0, box: d?.lyricBox ?? [], clear: d?.lyricAmount ?? 0 });
      }
      return out;
    };
    const live = play();
    expect(play()).toEqual(live);
    // every still shows, changes only around section changes, and the opacity never jumps
    expect(new Set(live.map((f) => f.id))).toEqual(new Set([A.id, B.id, C.id]));
    for (let i = 1; i < live.length; i++) expect(Math.abs(live[i].amount - live[i - 1].amount)).toBeLessThan(0.25);
  });
});

describe("AI 背景圖 live: a still that leaves the stage fades out (never a one-frame drop)", () => {
  const dt = 1 / 60;
  // the engine's calls, frame by frame: two stills over two sections, the first section on screen
  const step = (live: LiveBackground, assets: Asset[], open = true): LiveBackground =>
    stepLiveBackground(live, { assets, open, sectionIndex: 0, sectionCount: 2, ready: () => true, textBox: null, showing: false, dt });
  const amount = (live: LiveBackground) => (live.shown ? (backgroundDraw(live.shown, PIXELS, 16 / 9, live, frame())?.amount ?? 0) : 0);
  const settled = () => run(initialLiveBackground(), 1.2, dt, (s) => step(s, [A, B]));
  /** opacity per frame after the list changes, with the still on screen and what stays loaded */
  function after(start: LiveBackground, assets: Asset[], open = true, frames = 45) {
    const out: Array<{ id: string | null; amount: number; held: string[] }> = [];
    let live = start;
    for (let f = 0; f < frames; f++) {
      live = step(live, assets, open);
      out.push({ id: live.shown?.id ?? null, amount: amount(live), held: heldBackgrounds(open ? assets : [], live).map((a) => a.id) });
    }
    return out;
  }
  const maxStep = (xs: number[], from = 1) => Math.max(...xs.map((x, i) => Math.abs(x - (i ? xs[i - 1] : from))));

  it("starts from the still on screen at full opacity", () => {
    const live = settled();
    expect(live.shown?.id).toBe(A.id);
    expect(amount(live)).toBe(1);
  });

  it("the still on screen switched off or deleted while another remains: it dips out, then the other comes up", () => {
    const start = settled();
    // the plain lookup loses it at once: what the live step exists for
    expect(shownBackground(step(start, [B]), [B])).toBeNull();
    const frames = after(start, [B]);
    expect(frames[0]).toMatchObject({ id: A.id });
    expect(frames[0].amount).toBeGreaterThan(0.9);
    const out = frames.findIndex((f) => f.id !== A.id);
    expect(out * dt).toBeCloseTo(SWITCH_SECONDS, 1);
    // A stays loaded exactly while it is on screen
    expect(frames.slice(0, out).every((f) => f.held.includes(A.id))).toBe(true);
    expect(frames.slice(out).every((f) => f.id === B.id && !f.held.includes(A.id))).toBe(true);
    // down to nothing and back up, at most 0.1 of full opacity a frame (eased, 0.25 s each way)
    expect(Math.min(...frames.map((f) => f.amount))).toBe(0);
    expect(frames.at(-1)!.amount).toBe(1);
    expect(maxStep(frames.map((f) => f.amount))).toBeLessThanOrEqual(1.5 * (dt / SWITCH_SECONDS) + 1e-9);
  });

  it("the last still switched off or deleted: it dips out to nothing, then nothing is held", () => {
    const frames = after(settled(), []);
    expect(frames[0].id).toBe(A.id);
    expect(frames[0].amount).toBeGreaterThan(0.9);
    const out = frames.findIndex((f) => f.id === null);
    expect(out * dt).toBeCloseTo(SWITCH_SECONDS, 1);
    expect(frames.slice(out).every((f) => f.amount === 0 && f.held.length === 0)).toBe(true);
    expect(maxStep(frames.map((f) => f.amount))).toBeLessThanOrEqual(1.5 * (dt / SWITCH_SECONDS) + 1e-9);
  });

  it("the gate closes (閃爍限制 off): the still on screen dips out the same way, and is then unloaded", () => {
    const frames = after(settled(), [A, B], false);
    expect(frames[0]).toMatchObject({ id: A.id, held: [A.id] });
    expect(frames[0].amount).toBeGreaterThan(0.9);
    const out = frames.findIndex((f) => f.id === null);
    expect(out * dt).toBeCloseTo(SWITCH_SECONDS, 1);
    expect(frames.slice(out).every((f) => f.amount === 0 && f.held.length === 0)).toBe(true);
    expect(maxStep(frames.map((f) => f.amount))).toBeLessThanOrEqual(1.5 * (dt / SWITCH_SECONDS) + 1e-9);
  });

  it("switched back on mid-dip, it comes back up from where it was", () => {
    let live = settled();
    for (let f = 0; f < 6; f++) live = step(live, [B]);
    const low = amount(live);
    expect(live.shown?.id).toBe(A.id);
    expect(low).toBeGreaterThan(0);
    expect(low).toBeLessThan(1);
    const back = after(live, [{ ...A }, B]);
    expect(back.every((f) => f.id === A.id)).toBe(true);
    expect(maxStep(back.map((f) => f.amount), low)).toBeLessThanOrEqual(1.5 * (dt / SWITCH_SECONDS) + 1e-9);
    expect(back.at(-1)!.amount).toBe(1);
  });

  it("holds only a still that left the list, never a second copy of one still in it", () => {
    expect(heldBackgrounds([A, B], { shown: A }).map((a) => a.id)).toEqual([A.id, B.id]);
    expect(heldBackgrounds([B], { shown: A }).map((a) => a.id)).toEqual([B.id, A.id]);
    expect(heldBackgrounds([B], { shown: null }).map((a) => a.id)).toEqual([B.id]);
  });

  it("steps exactly like the export while the list does not change", () => {
    let live = initialLiveBackground();
    let plain = initialBackground();
    for (let f = 0; f < 240; f++) {
      const s: BackgroundStep = { assets: [A, B, C], open: true, sectionIndex: Math.floor(f / 40) % 3, sectionCount: 3, ready: () => true, textBox: f % 90 < 45 ? [0.3, 0.4, 0.7, 0.5] : null, showing: f % 90 < 45, dt: f ? dt : 0 };
      live = stepLiveBackground(live, s);
      plain = stepBackground(plain, s);
      expect({ fade: live.fade, clearance: live.clearance }).toEqual(plain);
      expect(live.shown).toBe(shownBackground(plain, [A, B, C]));
    }
  });
});
