import { describe, expect, it } from "vitest";
import { createDemoProject } from "../demo";
import type { Asset, DesignPlan } from "../../types";
import { mediaLayerDraw, mediaVideoTime, printedTime } from "./draw";
import { beatAt, beatStarts, fitScale, framing, needsSeek, resolveMediaFrame, videoTimeAt, type MediaLayerState } from "./model";

const IMG: Asset = { id: "aaaaaaaaaaaa", kind: "image", name: "封面", mimeType: "image/png", file: "aaaaaaaaaaaa.png", width: 1000, height: 1000, bytes: 1, createdAt: "" };
const CLIP: Asset = { ...IMG, id: "bbbbbbbbbbbb", kind: "video", mimeType: "video/mp4", file: "bbbbbbbbbbbb.mp4", duration: 10 };
const assets = new Map([IMG, CLIP].map((a) => [a.id, a]));

function planWithMedia(): DesignPlan {
  const plan = structuredClone(createDemoProject().plan!);
  plan.sections[1].media = { assetId: IMG.id, treatment: "duotone", fit: "cover", opacity: 0.8, blend: "normal" };
  plan.sections[2].media = { assetId: CLIP.id, treatment: "beat-cut", fit: "cover", opacity: 1, blend: "normal" };
  plan.sections[2].transitionIn = "fade";
  plan.sections[3].media = { assetId: "gonegonegone", treatment: "full", fit: "cover", opacity: 1, blend: "normal" };
  return plan;
}

describe("beatAt", () => {
  const analysis = { ...createDemoProject().analysis!, beats: [1, 1.5, 2, 2.5], bpm: 120 };
  it("finds the beat and its phase on the grid, and extends it past both ends", () => {
    expect(beatAt(analysis, 1.75)).toEqual({ index: 1, phase: 0.5, start: 1.5 });
    const after = beatAt(analysis, 3.25)!;
    expect(after.index).toBe(4);
    expect(after.start).toBeCloseTo(3);
    const before = beatAt(analysis, 0.2)!;
    expect(before.index).toBeLessThan(0);
    expect(before.phase).toBeGreaterThanOrEqual(0);
    expect(beatAt(null, 1)).toBeNull();
    expect(beatAt({ ...analysis, beats: [], bpm: 60 }, 2.5)).toEqual({ index: 2, phase: 0.5, start: 2 });
  });
});

describe("beatStarts", () => {
  it("says when the beat of any index falls, as beatAt counts them: before the first, between, after the last", () => {
    const a = { duration: 60, bpm: 120, beats: [0.52, 1.03, 1.5, 2.01], energy: [], sections: [] } as never;
    const start = beatStarts(a)!;
    for (const t of [-3.1, -0.2, 0.1, 0.6, 1.2, 1.99, 2.4, 7.77, 31]) {
      const b = beatAt(a, t)!;
      expect(start(b.index), String(t)).toBeCloseTo(b.start, 9);
      expect(start(b.index), String(t)).toBeLessThanOrEqual(t + 1e-9);
      expect(start(b.index + 1), String(t)).toBeGreaterThan(t);
    }
  });
  it("a song with a tempo and no beats has a grid from its start; one with neither has none", () => {
    const tempo = { duration: 60, bpm: 100, beats: [], energy: [], sections: [] } as never;
    const start = beatStarts(tempo)!;
    for (const t of [0, 0.59, 0.6, 12.34]) expect(start(beatAt(tempo, t)!.index)).toBeCloseTo(beatAt(tempo, t)!.start, 9);
    expect(beatStarts({ duration: 60, bpm: 0, beats: [1], energy: [], sections: [] } as never)).toBeNull();
    expect(beatStarts(null)).toBeNull();
  });
});

describe("framing", () => {
  it("cover crops, contain letterboxes", () => {
    expect(fitScale(16 / 9, 1, "cover")).toEqual({ sx: 1, sy: 9 / 16 });
    expect(fitScale(16 / 9, 1, "contain")).toEqual({ sx: 16 / 9, sy: 1 });
    expect(fitScale(9 / 16, 1, "cover")).toEqual({ sx: 9 / 16, sy: 1 });
  });

  it("slow-drift zooms in over the section and stays inside the texture", () => {
    const at = (progress: number) => framing({ treatment: "slow-drift", fit: "cover", canvasAspect: 16 / 9, texAspect: 16 / 9, progress, beatIndex: 0, seed: 3 });
    const a = at(0);
    const b = at(1);
    expect(b.sx).toBeLessThan(a.sx);
    for (const f of [a, at(0.5), b]) {
      expect(Math.abs(f.ox)).toBeLessThanOrEqual((1 - f.sx) / 2 + 1e-9);
      expect(Math.abs(f.oy)).toBeLessThanOrEqual((1 - f.sy) / 2 + 1e-9);
    }
  });

  it("beat-cut changes the crop every beat, deterministically", () => {
    const f = (n: number) => framing({ treatment: "beat-cut", fit: "cover", canvasAspect: 16 / 9, texAspect: 16 / 9, progress: 0, beatIndex: n, seed: 9 });
    expect(f(1)).toEqual(f(1));
    expect(f(1)).not.toEqual(f(2));
    expect(f(4).sx).toBeGreaterThan(f(5).sx - 1e-9); // the downbeat pulls back to (nearly) the full frame
  });

  it("round 46: a beat-cut flashes on its beat by as much as 跟著節奏動 says; at 關 the cut stays and the flash goes", () => {
    const assetOf = { ...IMG };
    const layer = (treatment: "beat-cut" | "full"): MediaLayerState => ({
      asset: assetOf, media: { assetId: IMG.id, treatment, fit: "cover", opacity: 1, blend: "normal" }, sectionIndex: 1, sectionStart: 10, sectionEnd: 20, weight: 1, colorway: ["#000000", "#808080", "#ffffff"],
    });
    const src = { source: {} as TexImageSource, width: 1000, height: 1000, version: 1 };
    const draw = (index: number, reach?: number, treatment: "beat-cut" | "full" = "beat-cut") =>
      mediaLayerDraw(layer(treatment), 12, { index, phase: 0, start: 12 }, src, 16 / 9, () => [0, 0, 0], ...(reach == null ? [] : ([reach] as const)))!;
    expect(draw(4).punch).toBe(1);
    expect(draw(5).punch).toBeCloseTo(0.55, 9);
    expect(draw(4, 0.5).punch).toBeCloseTo(0.5, 9);
    expect(draw(4, 0).punch).toBe(0);
    expect(draw(5, 0).uv).toEqual(draw(5).uv);
    expect(draw(5, 0).uv).not.toEqual(draw(4, 0).uv);
    expect(draw(4, 1, "full").punch).toBe(0);
  });
});

describe("videos", () => {
  it("loops from the section start, and jumps on every beat for beat-cut", () => {
    expect(videoTimeAt({ treatment: "full", t: 27, sectionStart: 24, duration: 10, beat: null, seed: 1 })).toBeCloseTo(3);
    expect(videoTimeAt({ treatment: "slow-drift", t: 36, sectionStart: 24, duration: 10, beat: null, seed: 1 })).toBeCloseTo(2);
    const b1 = { index: 10, phase: 0.2, start: 30 };
    const b2 = { index: 11, phase: 0.2, start: 30.5 };
    const v1 = videoTimeAt({ treatment: "beat-cut", t: 30.1, sectionStart: 24, duration: 10, beat: b1, seed: 1 });
    const v1b = videoTimeAt({ treatment: "beat-cut", t: 30.3, sectionStart: 24, duration: 10, beat: b1, seed: 1 });
    const v2 = videoTimeAt({ treatment: "beat-cut", t: 30.6, sectionStart: 24, duration: 10, beat: b2, seed: 1 });
    expect(((v1b - v1 + 10) % 10)).toBeCloseTo(0.2);
    expect(Math.abs(v2 - v1)).toBeGreaterThan(0.2);
    for (const v of [v1, v1b, v2]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(10);
    }
  });

  it("printed on a 音樂祭看板 a clip plays on from the section's start, twelve pictures a second, whatever its treatment", () => {
    const analysis = { ...createDemoProject().analysis!, beats: [], bpm: 150 };
    for (const treatment of ["beat-cut", "full", "slow-drift"] as const) {
      const layer = { asset: CLIP, media: { assetId: CLIP.id, treatment, fit: "cover", opacity: 1, blend: "normal" }, sectionIndex: 1, sectionStart: 24, sectionEnd: 40, weight: 1, colorway: ["#000", "#fff", "#888"] } as MediaLayerState;
      const seen: number[] = [];
      for (let k = 0; k < 90; k++) {
        const t = 24 + k / 30;
        // (live, the clip runs with the song: it must never be asked to stand still, or it would seek without end)
        expect(mediaVideoTime(layer, t, beatAt(analysis, t)!, true)).toBeCloseTo(t - 24, 9);
        const v = mediaVideoTime(layer, printedTime(t), beatAt(analysis, t)!, true);
        expect(v).toBeLessThanOrEqual(t - 24 + 1e-6);
        expect(t - 24 - v).toBeLessThan(1 / 12 + 1e-6);
        seen.push(Math.round(v * 1e6));
      }
      expect(new Set(seen).size).toBe(36);
      expect(mediaVideoTime({ ...layer, asset: IMG }, 30, beatAt(analysis, 30)!, true)).toBe(0);
    }
  });

  it("seeks only beyond ~80 ms of drift, wrap-aware", () => {
    expect(needsSeek(3.0, 3.05, 10)).toBe(false);
    expect(needsSeek(3.0, 3.2, 10)).toBe(true);
    expect(needsSeek(9.98, 0.01, 10)).toBe(false);
    expect(needsSeek(Number.NaN, 1, 10)).toBe(true);
  });
});

describe("resolveMediaFrame", () => {
  const plan = planWithMedia();
  const cw: [string, string, string] = ["#000000", "#ffffff", "#ff0000"];

  it("shows the section's media and ignores unknown assets", () => {
    const f = resolveMediaFrame(plan, assets, 1, 20, cw);
    expect(f.current?.asset.id).toBe(IMG.id);
    expect(f.current?.weight).toBe(1);
    expect(f.previous).toBeNull();
    const gone = resolveMediaFrame(plan, assets, 3, 47, cw);
    expect(gone.current).toBeNull();
    expect(resolveMediaFrame(null, assets, 1, 20, cw)).toEqual({ current: null, previous: null });
  });

  it("cross-fades from the previous section's media at a boundary (by song time)", () => {
    const start = plan.sections[2].start;
    const mid = resolveMediaFrame(plan, assets, 2, start + 0.5, cw);
    expect(mid.current?.asset.id).toBe(CLIP.id);
    expect(mid.previous?.asset.id).toBe(IMG.id);
    expect(mid.current!.weight + mid.previous!.weight).toBeCloseTo(1);
    const done = resolveMediaFrame(plan, assets, 2, start + 2, cw);
    expect(done.previous).toBeNull();
    expect(done.current?.weight).toBe(1);
    // leaving media for a section without any fades it out
    const out = resolveMediaFrame(plan, assets, 3, plan.sections[3].start + 0.3, cw);
    expect(out.current).toBeNull();
    expect(out.previous?.asset.id).toBe(CLIP.id);
    expect(out.previous!.weight).toBeGreaterThan(0);
  });

  it("cuts instantly when the section cuts in", () => {
    const p = planWithMedia();
    p.sections[2].transitionIn = "cut";
    const f = resolveMediaFrame(p, assets, 2, p.sections[2].start + 0.01, cw);
    expect(f.previous).toBeNull();
    expect(f.current?.weight).toBe(1);
  });
});
