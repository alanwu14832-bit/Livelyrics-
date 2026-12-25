import { describe, expect, it } from "vitest";
import { compileForCpu, type Uniforms } from "../program/glsl-eval";
import { keyMomentOf, normalizeSceneProgram, sectionComposition } from "../program/model";
import { blendProgramDraw, cutsOver, programFrame, sameProgram } from "../program/runtime";
import { validateProgram } from "../program/validate";
import { createDemoProject } from "../demo";
import { resolveLook } from "../resolve";
import { trackStateAt } from "../offline";
import { NO_PLACE } from "../words-place";
import { LINE_PICKUP_SECONDS } from "../../timeline";
import type { DesignPlan, SectionDesign, SectionKind } from "../../types";
import { camera } from "./camera";
import { composeMonumentProgram, monumentDraw } from "./compose";
import { FORMS, FORM_IDS, FORM_KIT, type FormId } from "./forms";
import { hangLamps, MATERIAL_IDS, materialOf, tonesOf } from "./light";
import { BEHIND_FRAGMENT, GLASS_FRAGMENT, LAMPS, METAL_FRAGMENT, shapeFragment } from "./shader";
import { monumentKey, monumentName, normalizeMonument, storedMonument } from "./spec";
import { loopPose, monumentPose, monumentState, monumentTrack, settledPose, stepped, STRUCK } from "./state";

const sec = (kind: SectionKind, start: number, end: number, energy = 0.5): SectionDesign => ({ id: `s${start}`, kind, start, end, energy }) as unknown as SectionDesign;
const SONG = [sec("intro", 0, 12, 0.3), sec("verse", 12, 40, 0.4), sec("pre-chorus", 40, 52, 0.6), sec("chorus", 52, 78, 0.9), sec("verse", 78, 104, 0.45), sec("chorus", 104, 130, 0.9), sec("chorus", 130, 150, 0.9), sec("bridge", 150, 170, 0.5), sec("chorus", 170, 200, 1), sec("outro", 200, 222, 0.3)];

describe("雕塑畫面: the curve over the song", () => {
  const track = monumentTrack(SONG);

  it("is one continuous curve: no step at a section boundary, no jump inside one", () => {
    let last = track.at(0);
    let most = 0;
    for (let t = 1 / 60; t < 222; t += 1 / 60) {
      const p = track.at(t);
      for (const k of ["open", "lit", "back", "surge"] as const) expect(Number.isFinite(p[k]) && p[k] >= 0 && p[k] <= 1).toBe(true);
      most = Math.max(most, Math.abs(p.open - last.open));
      last = p;
    }
    // the chorus opens over more than a second: never faster than about 3 % of the way in a frame
    expect(most).toBeLessThan(0.032);
  });

  it("opens once per chorus, holds, and the last one opens furthest", () => {
    let opened = 0;
    let up = false;
    for (let t = 0; t < 222; t += 0.05) {
      const o = track.at(t).open;
      if (!up && o > 0.7) {
        opened++;
        up = true;
      } else if (up && o < 0.35) up = false;
    }
    // two choruses in a row are one opening
    expect(opened).toBe(3);
    const peak = (a: number, b: number) => Math.max(...Array.from({ length: 200 }, (_, i) => track.at(a + ((b - a) * i) / 199).open));
    expect(peak(52, 78)).toBeLessThan(peak(170, 200));
    expect(peak(170, 200)).toBeGreaterThan(0.98);
    for (let t = 56; t < 78; t += 0.5) expect(track.at(t).open).toBeGreaterThan(0.75);
  });

  it("the air lights up with the opening, clears while the chorus holds, and is dark everywhere else", () => {
    const most = (a: number, b: number) => Math.max(...Array.from({ length: 300 }, (_, i) => track.at(a + ((b - a) * i) / 299).surge));
    expect(most(0, 51.9)).toBe(0);
    expect(most(52, 56)).toBeGreaterThan(0.9);
    // slow enough to be a swell, never a flash
    for (let t = 52; t < 56; t += 1 / 30) expect(Math.abs(track.at(t + 1 / 30).surge - track.at(t).surge)).toBeLessThan(0.06);
    expect(track.at(64).surge).toBeLessThan(0.08);
    expect(most(82, 103.9)).toBeLessThan(0.01);
  });

  it("gathers before a chorus and comes back down after it", () => {
    expect(track.at(41).open).toBeLessThan(0.2);
    expect(track.at(51.9).open).toBeGreaterThan(0.38);
    expect(track.at(51.9).open).toBeLessThan(0.55);
    expect(track.at(78 + 7).open).toBeLessThan(0.25);
    // a verse that runs straight into a chorus leans toward it at its end only
    expect(track.at(92).open).toBeLessThan(0.2);
    expect(track.at(103.9).open).toBeGreaterThan(0.28);
    // the bridge is lit from behind, the ending goes dark
    expect(track.at(165).back).toBeGreaterThan(0.7);
    expect(track.at(221.5).lit).toBeLessThan(0.45);
  });

  it("the same moment is the same pose however it is reached; a cue out of song order takes the section's own", () => {
    const plan = { sections: SONG } as unknown as DesignPlan;
    expect(monumentPose(plan, 3, 60)).toEqual(track.at(60));
    expect(monumentPose(plan, 3, 5)).toEqual(settledPose("chorus", 0.9));
    expect(monumentPose({ sections: [] } as unknown as DesignPlan, null, 3)).toEqual(settledPose("verse"));
  });

  it("a section that goes round comes after itself: no seam anywhere in it (round 46)", () => {
    // (循環段落 on a chorus used to fall shut in one frame at every pass, and to open again for a second and a half)
    const plan = { sections: SONG } as unknown as DesignPlan;
    SONG.forEach((s, i) => {
      const at = (t: number) => monumentPose(plan, i, t, true);
      const [end, start] = [at(s.end), at(s.start)];
      for (const k of ["open", "lit", "back", "surge"] as const) expect(start[k], `${s.kind} ${k}`).toBeCloseTo(end[k], 2);
      let last = start;
      for (let t = s.start; t <= s.end; t += 1 / 60) {
        const p = at(t);
        expect(Math.abs(p.open - last.open), `${s.kind} ${t}`).toBeLessThan(0.032);
        last = p;
      }
    });
    // a chorus that goes round is open all the while, one that only begins opens
    for (let t = 52; t < 78; t += 0.25) expect(monumentPose(plan, 3, t, true).open).toBeGreaterThan(0.75);
    expect(monumentPose(plan, 3, 52.05).open).toBeLessThan(0.55);
  });

  it("a section that is held stays as it ended, however far the song has gone on (round 46)", () => {
    // (it drifted into the next section for three quarters of a second, and then snapped to a pose of its own)
    const plan = { sections: SONG } as unknown as DesignPlan;
    SONG.forEach((s, i) => {
      const held = monumentPose(plan, i, s.end, true);
      for (const past of [0.02, 0.5, 0.74, 0.76, 3, 60]) expect(monumentPose(plan, i, s.end + past, true)).toEqual(held);
      expect(monumentPose(plan, i, s.start - 5, true)).toEqual(monumentPose(plan, i, s.start, true));
    });
    // (a section that has no length has no place in the curve: its own settled pose)
    const odd = { sections: [sec("chorus", 10, 10, 0.6)] } as unknown as DesignPlan;
    expect(monumentPose(odd, 0, 10, true)).toEqual(settledPose("chorus", 0.6));
  });

  it("a section that is on before its bar line, with a line that is sung into it, goes with the song (round 46)", () => {
    // (in the pickup it stood as the section ends, and three quarters of a second before the bar it was back in the song)
    const plan = { sections: SONG } as unknown as DesignPlan;
    SONG.forEach((s, i) => {
      for (let t = s.start - LINE_PICKUP_SECONDS; t < s.start + 3; t += 1 / 60) expect(monumentPose(plan, i, t), `${s.kind} ${t}`).toEqual(track.at(t));
      expect(monumentPose(plan, i, s.start - 3)).toEqual(settledPose(s.kind, s.energy));
    });
  });

  it("very short sections and a song without a chorus stay inside the range", () => {
    for (const list of [[sec("chorus", 0, 0.4)], [sec("verse", 0, 1), sec("chorus", 1, 1.5), sec("outro", 1.5, 2)], [sec("intro", 0, 30), sec("interlude", 30, 200)]]) {
      const tr = monumentTrack(list);
      for (let t = -1; t < 201; t += 0.37) expect(tr.at(t).open).toBeGreaterThanOrEqual(0);
    }
  });

  it("a loop file ends where it begins", () => {
    for (const k of ["quiet", "chorus", "phrase"] as const) {
      const a = loopPose(k, 0);
      const b = loopPose(k, 0.99999);
      expect(Math.abs(a.open - b.open)).toBeLessThan(0.002);
      expect(Math.abs(a.lit - b.lit)).toBeLessThan(0.002);
      expect(Math.abs(a.surge - b.surge)).toBeLessThan(0.002);
    }
    const st = monumentState(loopPose("phrase", 0.6), { clock: 0, beats: 0, energy: 0, bass: 0, seed: 7 });
    expect(st.open).toBeGreaterThan(0.7);
  });
});

describe("雕塑畫面: what a plan stores", () => {
  it("keeps what it knows, repairs the rest, refuses an unknown form", () => {
    expect(normalizeMonument({ form: "ribbon", material: "gold", tone: 3, vary: [2, "x", -0.333, null] })).toEqual({ form: "ribbon", material: "silver", tone: "song", vary: [1, 0, -0.33, 0] });
    expect(normalizeMonument({ form: "cube" })).toBeNull();
    expect(normalizeMonument("ribbon")).toBeNull();
    const raw = { form: "lily", material: "pearl", mirror: true };
    expect(storedMonument(raw)).toBe(storedMonument(raw));
    expect(monumentName(raw)).toBe("珍珠海芋");
    expect(monumentKey(raw)).toBe("lily/pearl/song/l/0,0,0,0");
    expect(monumentKey(null)).toBe("");
  });

  it("a program with a piece survives normalization, without a model beside it, with the picture it replaced", () => {
    const old = composeMonumentProgram({ form: "ring", sections: SONG, seed: 5 });
    const p = normalizeSceneProgram({ ...composeMonumentProgram({ form: "veil", material: "copper", sections: SONG, seed: 5 }), sculpture: { library: "lantern" }, replaced: old }, { sections: SONG })!;
    expect((p.monument as { form: string }).form).toBe("veil");
    expect(p.sculpture).toBeUndefined();
    expect((p.replaced as { monument: { form: string } }).monument.form).toBe("ring");
    expect(p.title).toBe("玫瑰銅帷幕");
  });

  it("the words keep one side for the whole song, beside the piece", () => {
    for (const mirror of [false, true]) {
      const p = composeMonumentProgram({ form: "ribbon", sections: SONG, seed: 5, mirror });
      for (const s of p.sections) {
        if (mirror) expect(s.zone.x).toBeGreaterThan(0.5);
        else expect(s.zone.x + s.zone.w).toBeLessThan(0.5);
        // the lower part of the picture is the band's
        expect(s.zone.y + s.zone.h).toBeLessThan(0.66);
      }
      const plan = { sections: SONG, sceneProgram: normalizeSceneProgram(p, { sections: SONG }) } as unknown as DesignPlan;
      expect(sectionComposition(plan, 1)?.solid).toBe(true);
      expect(keyMomentOf(plan, 222)).toBeGreaterThan(52);
    }
  });

  it("the flat drawing for a machine that cannot draw the piece passes the validator", () => {
    const v = validateProgram(composeMonumentProgram({ form: "ribbon", sections: SONG, seed: 1 }).source);
    expect(v.ok ? [] : v.errors).toEqual([]);
  });

  it("a song's own variation is stable, and differs between songs", () => {
    expect(monumentDraw(11)).toEqual(monumentDraw(11));
    expect(monumentDraw(11).vary).not.toEqual(monumentDraw(12).vary);
    expect(monumentDraw(11, 1).vary).not.toEqual(monumentDraw(11).vary);
    const left = Array.from({ length: 400 }, (_, i) => monumentDraw(i * 7919).mirror).filter(Boolean).length;
    expect(left).toBeGreaterThan(60);
    expect(left).toBeLessThan(190);
  });
});

describe("雕塑畫面: the stage", () => {
  const demo = createDemoProject();
  const project = { ...demo, plan: { ...demo.plan!, sceneProgram: composeMonumentProgram({ form: "ring", sections: demo.plan!.sections, seed: 3 }) } };
  const at = (t: number) => programFrame({ project, look: resolveLook(project, trackStateAt(project, t), t), t, beat: 0.25, beatIndex: 9, master: 1, place: NO_PLACE, typeAmt: 0 })!;

  it("every frame carries the piece and its pose; a section change is one moving object", () => {
    const s = project.plan.sections[1];
    const a = at(s.start - 0.1);
    const b = at(s.start + 0.1);
    expect(a.monument?.piece.form).toBe("ring");
    expect(sameProgram({ program: a }, { program: b })).toBe(true);
    const m = blendProgramDraw(a, b, 0.5);
    expect(m.monument!.pose.open).toBeGreaterThanOrEqual(Math.min(a.monument!.pose.open, b.monument!.pose.open));
    expect(m.monument!.pose.open).toBeLessThanOrEqual(Math.max(a.monument!.pose.open, b.monument!.pose.open));
  });

  it("has its place for the whole song: where the words go to the other side it is not cut, and it does not go dark (round 46)", () => {
    const s = project.plan.sections[project.plan.sections.findIndex((x) => x.kind === "chorus")];
    const LEFT: [number, number, number, number] = [0.08, 0.3, 0.46, 0.8];
    const RIGHT: [number, number, number, number] = [0.54, 0.3, 0.92, 0.8];
    const [a, b] = [{ ...at(s.start - 8), zone: LEFT, master: 0.8 }, { ...at(s.start + 6), zone: RIGHT, master: 0.8 }];
    const [from, to] = [a.monument!.pose.open, b.monument!.pose.open];
    expect(to - from).toBeGreaterThan(0.2);
    // (a jump into the chorus: the piece opens on the way there, with the beat as well as where the music lets go)
    for (const cut of [0, 0.5]) {
      let was = from;
      for (let i = 0; i <= 60; i++) {
        const m = blendProgramDraw(a, b, i / 60, cut);
        expect(m.monument!.pose.open - was).toBeGreaterThanOrEqual(-1e-9);
        expect(m.monument!.pose.open - was).toBeLessThan(0.05);
        expect(m.master).toBeCloseTo(0.8, 9);
        was = m.monument!.pose.open;
      }
      expect(was).toBe(to);
    }
    // (any other picture is there whole with the beat: what is opposite the words lands where it will stand)
    expect(cutsOver(a, b, 0)).toBe(false);
    const [was, is] = [a, b].map((d) => ({ ...d, monument: null }));
    expect(cutsOver(was, is, 0)).toBe(true);
  });

  it("the picture that leaves goes as its section left it, and a frozen one stands at its own moment (round 46)", () => {
    const i = project.plan.sections.findIndex((s) => s.kind === "chorus");
    const s = project.plan.sections[i];
    const look = resolveLook(project, { ...trackStateAt(project, s.end + 0.5), sectionIndex: i }, s.end + 0.5);
    const of = (t: number, more: { leaving?: boolean; at?: number; kept?: boolean } = {}) => programFrame({ project, look, t, beat: 0.25, beatIndex: 9, master: 1, place: NO_PLACE, typeAmt: 0, ...more })!;
    const end = of(s.end).monument!.pose;
    // (without that it already fell shut under the change that takes it away)
    expect(of(s.end + 0.5).monument!.pose.open).toBeLessThan(end.open - 0.01);
    expect(of(s.end + 0.5, { leaving: true }).monument!.pose).toEqual(end);
    expect(of(s.end + 30, { kept: true }).monument!.pose).toEqual(of(s.end, { kept: true }).monument!.pose);
    const still = of(s.end + 9, { at: s.start + 5 });
    const there = of(s.start + 5);
    expect(still.monument!.pose).toEqual(there.monument!.pose);
    expect([still.songTime, still.songProgress, still.sectionProgress]).toEqual([there.songTime, there.songProgress, there.sectionProgress]);
  });

  it("the light runs with the beats and the slow phase never jumps", () => {
    const st = (clock: number, beats: number) => monumentState(settledPose("chorus"), { clock, beats, energy: 0.4, bass: 0.2, seed: 1 });
    expect(st(0, 0).wave).toBe(0);
    expect(st(0, 8).wave).toBe(0);
    expect(st(0, 4).wave).toBe(0.5);
    expect(st(22, 0).phase).toBeCloseTo(0, 6);
    expect(st(-3, -1).phase).toBeGreaterThanOrEqual(0);
  });

  it("律動: a hit lights the air and the lamps, opens the folds a little and swings the lamps on; the beat sends the piece over and back", () => {
    type Hits = { low: number; high: number; share: number; turn: [number, number, number]; sway: number };
    const of = (hits?: Hits | null, beats = 3) => monumentState(settledPose("verse", 0.4), { clock: 9, beats, energy: 0.4, bass: 0.2, seed: 1, hits });
    const rest = of(null);
    const kick = of({ low: 1, high: 0, share: 1, turn: [8, 1, 0], sway: 1 });
    const snare = of({ low: 0, high: 1, share: 1, turn: [-8, 0, 0], sway: -1 });
    const between = of({ low: 0, high: 0, share: 1, turn: [0, 0, 0], sway: 0 });
    expect(of()).toEqual(rest);
    expect(kick.surge).toBeGreaterThan(rest.surge + 0.15);
    expect(snare.surge).toBeGreaterThan(rest.surge);
    expect(kick.kick).toBeGreaterThan(rest.kick);
    // (the lamps go to and fro: a tenth of a turn's radian each way)
    expect(kick.swing - rest.swing).toBeCloseTo(0.096, 3);
    expect(snare.swing - rest.swing).toBeCloseTo(-0.096, 3);
    for (const s of [kick, snare, between]) expect([s.lit, s.back, s.phase]).toEqual([rest.lit, rest.back, rest.phase]);
    expect([between.hit, snare.hit, kick.hit]).toEqual([0, 0.7, 1]);
    // between two hits it stands a little less open than its section has it; a full one opens it that far, never further
    expect(kick.open).toBeCloseTo(rest.open, 9);
    expect(between.open).toBeCloseTo(rest.open * (1 - STRUCK.open), 9);
    expect(snare.open).toBeGreaterThan(between.open);
    expect([rest.turn, kick.turn, snare.turn]).toEqual([0, STRUCK.turn, -STRUCK.turn]);
    // the run of light is where it was on every beat, and further on just after it
    expect(kick.wave).toBeCloseTo(rest.wave, 9);
    expect(of(null, 3.25).wave).toBeCloseTo(3.25 / 8, 9);
    expect(of({ low: 0, high: 0, share: 1, turn: [0, 0, 0], sway: 0 }, 3.25).wave).toBeCloseTo((4 - 0.75 ** 3) / 8, 9);
    const wild = of({ low: 9, high: 9, share: 1, turn: [0, 0, 0], sway: 40 });
    expect(wild.surge).toBeLessThanOrEqual(1);
    expect(wild.turn).toBeLessThanOrEqual(1.2 * STRUCK.turn);
  });

  it("律動 turned down or off while the piece is up: nothing of it steps", () => {
    const pose = settledPose("chorus", 0.8);
    // (just after a beat, where a struck run of light is furthest ahead of an even one)
    const of = (share: number) => monumentState(pose, { clock: 9, beats: 11.35, energy: 0.4, bass: 0.2, seed: 1, hits: share > 0 ? { low: 0, high: 0, share, turn: [0, 0, 0], sway: 0 } : null });
    let was = of(1);
    for (let k = 1; k <= 18; k++) {
      const now = of(Math.max(0, 1 - k / 18));
      expect(Math.abs(now.open - was.open)).toBeLessThan(0.005);
      expect(Math.abs(now.wave - was.wave)).toBeLessThan(0.004);
      was = now;
    }
    // (in one frame it would have been a twenty-fifth of the way and more than a tenth of a beat's run)
    expect(of(0).open - of(1).open).toBeGreaterThan(0.03);
    expect(of(1).wave - of(0).wave).toBeGreaterThan(0.03);
  });

  it("the beats as something struck goes through them: never back, on the beat where the beat is", () => {
    let before = stepped(-0.01);
    for (let b = 0; b <= 9; b += 1 / 48) {
      const x = stepped(b);
      expect(x).toBeGreaterThanOrEqual(before - 1e-9);
      expect(x - b).toBeGreaterThanOrEqual(-1e-9);
      expect(x - b).toBeLessThan(0.4);
      before = x;
    }
    for (const b of [0, 1, 7, 128]) expect(stepped(b)).toBe(b);
    expect(stepped(2 + 1 / 3)).toBeGreaterThan(2.7);
  });

  it("turned by the beat, what stands before its middle goes one way and what stands behind it the other", () => {
    const at = (turn: number, p: number[]) => {
      const { vp } = camera({ phase: 0.3, open: 1, turn }, 16 / 9, false);
      const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
      return (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w;
    };
    const middle = [0.1, 0.1, 0];
    expect(at(3, middle)).toBeCloseTo(at(0, middle), 6);
    const front = at(3, [0.1, 0.1, 2]) - at(0, [0.1, 0.1, 2]);
    const back = at(3, [0.1, 0.1, -2]) - at(0, [0.1, 0.1, -2]);
    expect(Math.sign(front)).toBe(-Math.sign(back));
    expect(Math.abs(front)).toBeGreaterThan(0.01);
    expect(Math.abs(front)).toBeLessThan(0.06);
    expect(camera({ phase: 0.3, open: 1 }, 1.6, false).vp).toEqual(camera({ phase: 0.3, open: 1, turn: 0 }, 1.6, false).vp);
  });

  it("the tall canvas seats the piece in the half the words leave", () => {
    const y = (mirror: boolean) => {
      const { vp } = camera({ phase: 0, open: 1 }, 9 / 16, mirror);
      const p = [2.7, 0.5, 0];
      const c = [0, 1, 2, 3].map((r) => vp[r] * p[0] + vp[4 + r] * p[1] + vp[8 + r] * p[2] + vp[12 + r]);
      return { x: c[0] / c[3], y: c[1] / c[3] };
    };
    expect(y(false).y).toBeLessThan(-0.2);
    expect(y(true).y).toBeGreaterThan(0.2);
    expect(Math.abs(y(false).x)).toBeLessThan(0.25);
  });
});

describe("雕塑畫面: the light", () => {
  it("the song's colours tint the lamps and never drown the silver", () => {
    const vivid = tonesOf("song", { bg: [0.05, 0.02, 0.02], primary: [0.95, 0.2, 0.15], accent: [0.2, 0.6, 0.95] });
    expect(Math.min(...vivid.key)).toBeGreaterThan(0.75);
    expect(Math.max(...vivid.haze)).toBeLessThan(0.02);
    // a palette without colour takes the cold light
    expect(tonesOf("song", { bg: [0, 0, 0], primary: [0.8, 0.8, 0.8], accent: [0.5, 0.5, 0.5] })).toBe(tonesOf("ice", { bg: [0, 0, 0], primary: [1, 0, 0], accent: [1, 0, 0] }));
  });

  it("hangs every lamp squarely, for every form and material, and a bridge puts the light behind", () => {
    const t = tonesOf("ice", { bg: [0, 0, 0], primary: [1, 1, 1], accent: [1, 1, 1] });
    for (const f of FORM_IDS)
      for (const id of MATERIAL_IDS) {
        const l = hangLamps(t, materialOf(id), { phase: 0.3, open: 1, swing: 0.13, level: 1 }, FORMS[f].key);
        for (let i = 0; i < LAMPS; i++) {
          const v = (a: Float32Array) => [a[i * 4], a[i * 4 + 1], a[i * 4 + 2]];
          const [d, u, s] = [v(l.dir), v(l.axis), v(l.side)];
          const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          expect(dot(d, d)).toBeCloseTo(1, 4);
          expect(dot(u, u)).toBeCloseTo(1, 4);
          expect(Math.abs(dot(d, u))).toBeLessThan(1e-4);
          expect(Math.abs(dot(d, s))).toBeLessThan(1e-4);
          expect(l.color[i * 4 + 3]).toBeGreaterThan(0.02);
        }
      }
    const front = hangLamps(t, materialOf("silver"), { phase: 0, open: 0.2, swing: 0, level: 1, back: 0 });
    const back = hangLamps(t, materialOf("silver"), { phase: 0, open: 0.2, swing: 0, level: 1, back: 1 });
    expect(back.color[0]).toBeLessThan(front.color[0] * 0.4);
    expect(back.color[16]).toBeGreaterThan(front.color[16] * 1.5);
  });

  it("the shaders carry no leftover template marks", () => {
    for (const src of [METAL_FRAGMENT, GLASS_FRAGMENT, BEHIND_FRAGMENT, ...FORM_IDS.map((f) => shapeFragment(f)), shapeFragment("far")]) {
      expect(src).not.toMatch(/undefined|NaN|\$\{/);
      expect(src.startsWith("#version 300 es")).toBe(true);
    }
  });
});

// The shapes, evaluated on the CPU: every state and variation is finite and keeps to its side of the picture.
describe("雕塑畫面: the shapes", () => {
  const U = { uRes: [4, 4], uParams: [0, 0, 0, 0], uBg: [0, 0, 0], uPri: [0, 0, 0], uAcc: [0, 0, 0], uInk: [0, 0, 0], uPal: [[0, 0, 0]], uZone: [0, 0, 0, 0], uTypeBox: [0, 0, 0, 0], uMaster: 1 } as unknown as Uniforms;
  // positions come back through scene()'s clamped 0..1 colour: ±40 units fit
  const eva = (f: FormId, e: number, ph: number, v: number[], part: number) => {
    const kit = FORM_KIT.replace(/const float (?:PI|TAU) = [\d.]+;\n/g, "").replace("float gPart = 0.0;", `float gPart = ${part.toFixed(1)};`);
    const n = (x: number) => x.toFixed(4);
    const c = compileForCpu(`const float uPh = ${n(ph)};\nconst float uE = ${n(e)};\nconst vec4 uV = vec4(${v.map(n).join(", ")});\nconst float uKick = 0.5;\n${kit}\n${FORMS[f].glsl}\nvec3 scene(vec2 fc) { return mid(fc.x, fc.y) / 80.0 + 0.5; }`, U);
    return (s: number, a: number) => c.scene([s, a]).color.map((x) => (x - 0.5) * 80) as [number, number, number];
  };
  /** the words' box of a chorus (fractions, y down), a little inside: a soft rim may touch it */
  const Z = composeMonumentProgram({ form: "ribbon", sections: SONG, seed: 1, mirror: false }).sections[3].zone;
  const inWords = (x: number, y: number) => x > Z.x && x < Z.x + Z.w - 0.015 && y > Z.y && y < Z.y + Z.h - 0.015;

  it.each(FORM_IDS)("%s", (f) => {
    const parts = FORMS[f].parts ?? 1;
    for (const e of [0, 0.45, 1])
      for (const [ph, v] of [[0.1, [0, 0, 0, 0]], [0.45, [1, -1, 1, -1]], [0.8, [-1, 1, -1, 1]]] as const) {
        const { vp } = camera({ phase: ph, open: e }, 16 / 9, false);
        let seen = 0;
        let right = 0;
        let words = 0;
        for (let part = 0; part < parts; part++) {
          const mid = eva(f, e, ph, [...v], part);
          for (let i = 0; i <= 28; i++)
            for (let j = 0; j <= 8; j++) {
              const p = mid((i / 28) * 1.98 - 0.99, (j / 8) * 1.98 - 0.99);
              expect(p.every((x) => Number.isFinite(x) && Math.abs(x) < 39)).toBe(true);
              const c = [0, 1, 2, 3].map((r) => vp[r] * p[0] + vp[4 + r] * p[1] + vp[8 + r] * p[2] + vp[12 + r]);
              if (c[3] < 0.6) continue;
              const x = c[0] / c[3] / 2 + 0.5;
              const y = 0.5 - c[1] / c[3] / 2;
              if (x < 0 || x > 1 || y < 0 || y > 1) continue;
              seen++;
              if (x > 0.45) right++;
              if (inWords(x, y)) words++;
            }
        }
        const total = 29 * 9 * parts;
        // it is there, it is on its side, and the words' place is free
        expect(seen / total).toBeGreaterThan(0.2);
        expect(right / seen).toBeGreaterThan(0.4);
        expect(words / seen).toBeLessThan(0.03);
      }
  });

  it("both ends of an open sheet round off: nobody looks in between its two skins", () => {
    for (const f of FORM_IDS) expect(shapeFragment(f).includes("both ends swell and round off")).toBe(!FORMS[f].closed);
    expect(shapeFragment("far")).toContain("both ends swell and round off");
  });

  it("a closed band closes, and the slow phase returns", () => {
    for (const f of FORM_IDS) {
      const a = eva(f, 0.6, 0, [0.3, -0.2, 0.5, 0.1], 0);
      const b = eva(f, 0.6, 1, [0.3, -0.2, 0.5, 0.1], 0);
      for (const [s, t] of [[-0.8, 0.4], [0.1, -0.7], [0.7, 0.9]]) a(s, t).forEach((x, i) => expect(Math.abs(x - b(s, t)[i])).toBeLessThan(0.02));
      if (FORMS[f].closed) for (const t of [-0.8, 0, 0.8]) a(-1, t).forEach((x, i) => expect(Math.abs(x - a(1, t)[i])).toBeLessThan(0.02));
    }
  });
});
