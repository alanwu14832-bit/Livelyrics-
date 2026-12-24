// Round 46: a section change lands with the music. Growing (or as loud) music: the new picture starts with the first beat
// and is most of the way there a tenth of a second later. Falling music lets go of the old one slowly.

import { describe, expect, it } from "vitest";
import { changeLabel } from "@/lib/console/labels";
import { section, testPlan } from "@/lib/console/test-fixtures";
import type { Asset, AudioAnalysis, Project, SectionDesign } from "../types";
import { ARRIVAL_SECONDS, changeAt, changeElapsed, changeName, changeProgress, FALL, riseInto, sectionChange, TRANSITION_SECONDS, type ChangeKind } from "./change";
import { SceneDirector, type SceneTarget } from "./director";
import { resolveMediaFrame } from "./media/model";
import { buildSceneClock, offlineSceneFrame, trackStateAt } from "./offline";
import { resolveLook } from "./resolve";

const KINDS: ChangeKind[] = ["cut", "fade", "flash", "wipe", "bloom"];
const into = (transitionIn: ChangeKind, from: number, to: number) =>
  testPlan([section("a", 0, 8, { energy: from }), section("b", 8, 24, { energy: to, transitionIn, scene: "grid" })]);
const smooth = (p: number) => p * p * (3 - 2 * p);

describe("which changes arrive and which let go", () => {
  it("music that grows or stays as loud arrives; music that falls takes its full time", () => {
    for (const kind of KINDS) {
      for (const to of [0.5, 0.5 - FALL + 0.02, 0.9]) expect(sectionChange(into(kind, 0.5, to), 1), `${kind} → ${to}`).toEqual({ seconds: ARRIVAL_SECONDS[kind], arrives: true });
      const falls = sectionChange(into(kind, 0.9, 0.4), 1);
      expect(falls, `${kind} falls`).toEqual(kind === "cut" ? { seconds: 0, arrives: true } : { seconds: TRANSITION_SECONDS[kind], arrives: false });
    }
  });

  it("a designed flash is only drawn, and only keeps its length, with LED 安全模式 off", () => {
    expect(sectionChange(into("flash", 0.4, 0.9), 1, true)).toEqual({ seconds: TRANSITION_SECONDS.flash, arrives: false });
    expect(sectionChange(into("flash", 0.4, 0.9), 1)).toEqual({ seconds: ARRIVAL_SECONDS.flash, arrives: true });
    expect(sectionChange(into("wipe", 0.4, 0.9), 1, true).arrives).toBe(true);
  });

  it("is quiet about plans it cannot read", () => {
    expect(sectionChange(null, 1).seconds).toBe(0);
    expect(sectionChange(into("wipe", 0.4, 0.9), 7).seconds).toBe(0);
    expect(sectionChange(into("wipe", 0.4, 0.9), null).seconds).toBe(0);
    const odd = { sections: [{ ...section("a", 0, 8), energy: undefined }, { ...section("b", 8, 9), energy: Number.NaN, transitionIn: "spin" }] } as unknown as { sections: SectionDesign[] };
    expect(riseInto(odd, 1)).toBe(0);
    expect(sectionChange(odd, 1)).toEqual({ seconds: ARRIVAL_SECONDS.fade, arrives: true });
  });
});

describe("how fast the new picture is there", () => {
  it("an arrival shows from its first frame, and most of it within a tenth of a second for a drop", () => {
    const there = (kind: ChangeKind, t: number) => changeAt(t / ARRIVAL_SECONDS[kind], true);
    for (const kind of ["flash", "wipe", "fade", "bloom"] as const) expect(there(kind, 1 / 30), kind).toBeGreaterThan(0.12);
    expect(there("flash", 0.1)).toBeGreaterThan(0.8);
    expect(there("wipe", 0.1)).toBeGreaterThan(0.6);
    expect(there("fade", 0.1)).toBeGreaterThan(0.4);
    // before round 46 a wipe was 3 % there at that moment
    expect(smooth(0.1 / TRANSITION_SECONDS.wipe)).toBeLessThan(0.04);
  });

  it("only ever goes one way, from nothing to all of it", () => {
    for (const arrives of [true, false]) {
      expect(changeProgress(0, arrives)).toBeCloseTo(0, 6);
      expect(changeProgress(1, arrives)).toBeCloseTo(1, 6);
      expect([changeProgress(-1, arrives), changeProgress(7, arrives), changeProgress(Number.NaN, arrives)].every((x) => x >= -1e-9 && x <= 1 + 1e-9)).toBe(true);
      let was = 0;
      for (let i = 0; i <= 200; i++) {
        const p = changeProgress(i / 200, arrives);
        expect(p).toBeGreaterThanOrEqual(was - 1e-9);
        was = p;
        // whoever draws with it eases it with a smoothstep of its own: what is seen is changeAt
        expect(smooth(p)).toBeCloseTo(changeAt(i / 200, arrives), 6);
      }
    }
  });

  it("and it can be told from it how long ago the change began", () => {
    for (const arrives of [true, false]) {
      for (let i = 0; i <= 60; i++) expect(changeElapsed(changeProgress(i / 60, arrives), 0.6, arrives), `${arrives}, ${i}`).toBeCloseTo(i / 100, 4);
      expect([changeElapsed(0, 0, arrives), changeElapsed(1, 0, arrives), changeElapsed(-3, 1, arrives)]).toEqual([0, 0, 0]);
    }
  });
});

describe("one rule for the wall, the export and what is said about it", () => {
  const project = (kind: ChangeKind, from: number, to: number, safe = true): Project =>
    ({
      id: "p",
      meta: { title: "t", artist: "", duration: 24, fileName: "a.wav", mimeType: "audio/wav" },
      plan: into(kind, from, to),
      lyrics: null,
      analysis: { duration: 24, sampleRate: 44100, bpm: 120, bpmConfidence: 1, beats: Array.from({ length: 48 }, (_, i) => i / 2), envelopeRate: 10, energy: Array(240).fill(0.5), onset: Array(240).fill(0.1), brightness: Array(240).fill(0.5), bass: Array(240).fill(0.3), peaks: [], sections: [] } as AudioAnalysis,
      output: { width: 1920, height: 1080, preset: "1080p", lyricSafe: { top: 0, right: 0, bottom: 0, left: 0 }, safety: { enabled: safe } },
    }) as unknown as Project;

  it("the live stage and the export are at the same moment of the change", () => {
    for (const [kind, from, to] of [["wipe", 0.4, 0.9], ["bloom", 0.4, 0.5], ["fade", 0.9, 0.3], ["flash", 0.3, 0.9]] as const) {
      const p = project(kind, from, to);
      const clock = buildSceneClock(p);
      const live = new SceneDirector();
      const target = (i: number, t: number): SceneTarget => {
        const l = resolveLook(p, { ...trackStateAt(p, t), sectionIndex: i }, t);
        return { scene: l.scene, params: l.params, colorway: l.colorway, lookKey: l.lookKey };
      };
      live.update({ target: target(0, 7.9), sectionKey: "0", transitionIn: "fade", now: 7900, dt: 1 / 30, frozen: false, energy: 0.5 } as Parameters<SceneDirector["update"]>[0]);
      for (let i = 0; i < 50; i++) {
        const t = 8 + i / 30;
        const look = resolveLook(p, trackStateAt(p, t), t);
        const a = live.update({ target: target(1, t), sectionKey: "1", transitionIn: look.transitionIn, change: look.change, anchor: t - 8, now: t * 1000, dt: 1 / 30, frozen: false, energy: 0.5 } as Parameters<SceneDirector["update"]>[0]).transition;
        const b = offlineSceneFrame(p, t, clock).transition;
        if (!a || !b) expect(Math.abs(t - 8 - look.change.seconds), `${kind} at ${t}`).toBeLessThan(1 / 20 + (a || b ? 0 : 9));
        else expect(a.progress, `${kind} at ${t}`).toBeCloseTo(b.progress, 6);
      }
    }
  });

  it("the media of a section come and go with it", () => {
    const p = project("wipe", 0.4, 0.9);
    p.plan!.sections[0].media = { assetId: "x", treatment: "full", fit: "cover", opacity: 1, blend: "normal" };
    p.plan!.sections[1].media = { assetId: "y", treatment: "full", fit: "cover", opacity: 1, blend: "normal" };
    const image = (id: string) => ({ id, name: id, file: `${id}.png`, kind: "image", mimeType: "image/png", width: 800, height: 450 }) as unknown as Asset;
    const assets = new Map([["x", image("x")], ["y", image("y")]]);
    const at = (t: number) => resolveMediaFrame(p.plan, assets, 1, t, ["#000000", "#ffffff", "#ff0000"]).current?.weight;
    expect(at(8.1)).toBeCloseTo(changeAt(0.1 / ARRIVAL_SECONDS.wipe, true), 6);
    expect(at(8.5)).toBe(1);
  });

  it("the consoles name it as it is", () => {
    const say = (kind: ChangeKind, from: number, to: number, safe = true) => changeLabel(into(kind, from, to), 1, safe);
    expect(say("cut", 0.4, 0.9)).toBe("第一拍切入");
    expect(say("flash", 0.4, 0.9)).toBe("第一拍切入");
    expect(say("wipe", 0.4, 0.9)).toBe("第一拍切入");
    expect(say("bloom", 0.4, 0.5)).toBe("第一拍展開");
    expect(say("wipe", 0.9, 0.4)).toBe("慢慢溶接");
    expect(say("flash", 0.4, 0.9, false)).toBe("閃白");
    expect(changeLabel(into("wipe", 0.4, 0.9), 0, true)).toBe("開場");
    expect(changeName({ seconds: 0, arrives: true })).toBe("第一拍切入");
  });
});
