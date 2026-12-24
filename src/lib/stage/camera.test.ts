// 律動 for the cinema look: what the music does to a finished picture, and that no light moves far enough to flash.

import { describe, expect, it } from "vitest";
import { cameraOf, Carried, clearOf, driven, GOES, hushGain, lampColour, lampLight, lampsAt, lightGain, LULL, NEAR, OneShot, pictureOf, punchOf, seen, sharesOf, struckBy, SURGE, surged, takes, TURN, underLens, UNSTRUCK, type CameraInput } from "./camera";
import { clockRate } from "./director";
import { accentsFrom, grooveFrom, LEVELS, REST, shareOf, STILL, type Groove } from "./groove";
import { compileForCpu, type Uniforms } from "./program/glsl-eval";
import { CAMERA_FRAGMENT, CAMERA_UNIFORMS, HUSH, HUSH_MOST, LAMPS, LIGHT_DOWN, LIGHT_UP } from "./scenes/camera";
import { FINISH_HIT } from "./scenes/finish";
import { LIT_ROOM } from "./sculpture/pose";

const at = (g: Partial<Groove>, over: Partial<CameraInput> = {}) => cameraOf({ groove: { ...STILL, ...g }, reactivity: 1, drive: 0, ...over });
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

describe("cameraOf", () => {
  it("is nothing without a sound, or where the designer wants none", () => {
    expect(cameraOf({ groove: null, reactivity: 1, drive: 3 })).toBeNull();
    expect(at({ stamp: 1, loud: 1 }, { reactivity: 0 })).toBeNull();
    // (between the hits of quiet music the picture is as it was made)
    expect(at({})).toMatchObject({ zoom: 1, light: 0, beam: 0, hush: 0, low: 0, high: 0, sway: 0, turn: [0, 0, 0] });
  });

  it("hands every hit on to what is lit in the picture, as much of it as the designer and the operator let through", () => {
    expect(at({ press: 0.8 })).toMatchObject({ low: seen(0.8), high: 0 });
    expect(at({ knock: -0.6 })).toMatchObject({ low: 0, high: seen(0.6) });
    expect(at({ press: 1, knock: 1 }, { level: "soft" })).toMatchObject({ low: LEVELS.soft, high: LEVELS.soft });
    expect(at({ press: 1 }, { reactivity: 0.1 })!.low).toBeCloseTo(0.61, 6);
    expect(at({ press: 7, knock: Number.NaN })).toMatchObject({ low: 1 });
  });

  it("comes a little nearer where the music is loud and before a louder section, never further than that, and never on a hit: that would pump", () => {
    const [rest, loud, lift] = [at({})!, at({ loud: 1 })!, at({ near: 1 })!];
    expect(loud.zoom).toBeCloseTo(1 + NEAR.loud, 6);
    expect(lift.zoom).toBeCloseTo(1 + NEAR.lift, 6);
    expect(rest.zoom).toBe(1);
    for (const hit of [{ stamp: 1 }, { shove: -1 }, { press: 1 }, { knock: 1 }]) expect(at(hit)!.zoom, JSON.stringify(hit)).toBe(1);
    const all = at({ loud: 9, stamp: 9, shove: -9, near: 9 })!;
    expect(all.zoom).toBeCloseTo(1 + NEAR.loud + NEAR.lift, 6);
    expect(all.zoom).toBeLessThan(1.06);
    expect(all.light).toBe(1);
  });

  it("opens its light from the other side with every pose, for a high hit as for a low one", () => {
    const sides = [1, 2, 3, 4].map((pose) => at({ pose, stamp: 1 })!.side);
    expect(sides).toEqual([1, -1, 1, -1]);
    expect(at({ shove: -0.7 })!.light).toBeCloseTo(seen(0.7), 6);
    // it keeps off the words as far as it is told to
    const over = { was: [0.1, 0.1, 0.3, 0.2], move: [0.4, 0.6] } as const;
    expect(at({ stamp: 1 }, { words: { lyricBox: [0.1, 0.2, 0.6, 0.8], lyricAmount: 5, lyricOver: over } })).toMatchObject({ box: [0.1, 0.2, 0.6, 0.8], boxAmount: 1, over });
    expect(at({ stamp: 1 })!.boxAmount).toBe(0);
  });

  it("is as bright as the eye takes it: a hit of a fifth is seen, a full one is no more than full", () => {
    expect([seen(0), seen(1), seen(7), seen(-1)]).toEqual([0, 1, 1, 0]);
    expect(seen(0.2)).toBeGreaterThan(0.35);
  });

  it("lets its lamps strike with every hit, hardest with the one that begins a bar, and swing away as they fade", () => {
    const [bar, kick, snare] = [at({ loud: 1, stamp: 1 })!, at({ loud: 1, press: 0.6 })!, at({ loud: 1, knock: -0.6 })!];
    expect(bar.beam).toBe(1);
    expect(kick.beam).toBeLessThan(bar.beam);
    expect(snare.beam).toBeLessThan(kick.beam);
    expect(snare.beam).toBeGreaterThan(0.35);
    expect(at({ stamp: 1 })!.beam).toBeLessThan(0.7);
    expect([bar.fan, at({ stamp: 0.25 })!.fan, kick.fan]).toEqual([0, 0.75, 1]);
    expect(at({ stamp: 1, loud: 1 }, { level: "soft" })!.beam).toBeCloseTo(LEVELS.soft, 6);
  });

  it("sends what can swing over with the beat, further where the music is loud, and sinks before a louder section", () => {
    expect(at({ sway: 1, loud: 1 })!.sway).toBe(1);
    expect(at({ sway: -1 })!.sway).toBeCloseTo(-0.4, 9);
    expect(at({ sway: 1, loud: 1 }, { level: "soft" })!.sway).toBeCloseTo(LEVELS.soft, 9);
    expect(at({ hush: 1 })!.hush).toBe(1);
    expect(at({ hush: 5 }, { level: "soft" })!.hush).toBeCloseTo(LEVELS.soft, 9);
  });

  it("puts its lamps out on the last beat before a louder section: what the drums still play there lights nothing", () => {
    const before = at({ loud: 1, lift: 0.75, near: 0.75, stamp: 0.4, press: 1, knock: 1 })!;
    expect([before.low, before.high]).toEqual([1, 1]);
    const on = at({ loud: 1, lift: 1, near: 1, hush: 0, stamp: 0.4, press: 1, knock: 1 })!;
    const soon = at({ loud: 1, lift: 1, near: 1, hush: 0.4, stamp: 0.4, press: 1, knock: 1 })!;
    // (what burns from the bar's first beat goes out with it, not in one step)
    expect([on.low, on.high]).toEqual([0, 0]);
    expect(on.light).toBe(before.light);
    expect([soon.low, soon.high, soon.light, soon.beam]).toEqual([0, 0, 0, 0]);
    // the camera has come near, and stays
    expect(soon.zoom).toBeCloseTo(on.zoom, 9);
    expect(soon.zoom).toBeGreaterThan(before.zoom);
    expect(soon.fan).toBe(before.fan);
  });

  it("lights no wall that is black on purpose, and as much of a picture as the operator leaves", () => {
    const hit = { stamp: 1, loud: 1, press: 1 };
    expect(at(hit, { picture: 0 })!.beam).toBe(0);
    expect(at(hit, { picture: 0.4 })!.beam).toBeCloseTo(0.16 * at(hit)!.beam, 9);
    expect(pictureOf("gradient", null, null)).toBe(1);
    expect(pictureOf("blackout", null, null)).toBe(0);
    expect(pictureOf("gradient", null, null, 0.3)).toBe(0.3);
    expect(pictureOf("gradient", null, null, 1.5)).toBe(1);
    // (into the black and out of it as far as the change has come)
    expect([0, 0.25, 1].map((p) => pictureOf("blackout", "gradient", p))).toEqual([1, 0.75, 0]);
    expect([0, 0.25, 1].map((p) => pictureOf("gradient", "blackout", p))).toEqual([0, 0.25, 1]);
  });

  it("turns the model with what has been struck, to and fro and never far", () => {
    let widest = 0;
    let last = 0;
    for (let drive = 0; drive < 40; drive += 0.05) {
      const [yaw, pitch, roll] = at({}, { drive })!.turn;
      widest = Math.max(widest, Math.abs(yaw));
      expect(Math.abs(yaw)).toBeLessThanOrEqual(TURN.yaw);
      expect(Math.abs(pitch)).toBeLessThanOrEqual(TURN.pitch);
      expect(roll).toBe(0);
      // (no leap: a full hit is worth 6° at most)
      expect(Math.abs(yaw - last)).toBeLessThan(0.05 * TURN.step * TURN.yaw + 1e-6);
      last = yaw;
    }
    expect(widest).toBeGreaterThan(0.95 * TURN.yaw);
    expect(at({}, { drive: Number.NaN })!.turn).toEqual([0, 0, 0]);
  });
});

describe("a scene's clock with the hits in it", () => {
  /** a drum of this weight every `every` seconds, and the clock of a scene it moves */
  const drummed = (every: number, weight: number) => {
    const accents = accentsFrom(Array.from({ length: 80 }, (_, i) => ({ t: 1 + i * every, weight, low: 1, high: 0 })), () => 1);
    return (t: number) => surged(t, struckBy(grooveFrom(accents, t) as Groove).ahead);
  };

  it("goes on by itself where the music does nothing, and as far as the operator lets it", () => {
    expect(surged(10, 4)).toBeCloseTo(14, 9);
    expect(surged(10, Number.NaN)).toBe(10);
    expect(takes(1, 1)).toBe(1);
    expect(takes(1, 0)).toBe(0);
    expect(takes(Number.NaN, 1)).toBe(0);
    // (跟著節奏動: less of it, or none, and on its way from one to the other)
    expect(takes(1, 1, "soft")).toBe(LEVELS.soft);
    expect(takes(1, 1, "off")).toBe(0);
    expect(takes(1, 1, 0.7)).toBe(0.7);
    expect([undefined, "soft", "off", 0.7, 3, Number.NaN].map((l) => shareOf(l as never))).toEqual([1, LEVELS.soft, 0, 0.7, 1, 0]);
    // (a beat's own punch reaches the picture until it is off altogether)
    expect([1, LEVELS.soft, 0].map(punchOf)).toEqual([1, 1, 0]);
    expect(punchOf(LEVELS.soft / 2)).toBeCloseTo(0.5, 9);
    expect(at({ stamp: 1, loud: 1 }, { level: "off" })).toBeNull();
    expect(struckBy(null)).toEqual(UNSTRUCK);
    for (const [clock, ahead] of [[3599, 40], [0, 9000], [3000, 7000.5], [10, -40]]) {
      const t = surged(clock, ahead);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(3600);
    }
  });

  it("gathers the movement on the hits: most of it falls in the tenth of a second after one, little just before", () => {
    for (const [every, weight] of [[0.5, 0.7], [0.34, 0.7], [0.75, 1], [0.5, 0.4]]) {
      const clock = drummed(every, weight);
      const hit = 1 + 20 * every;
      const after = clock(hit + 0.1) - clock(hit);
      const before = clock(hit - 0.001) - clock(hit - 0.101);
      expect(after / before, `${every} ${weight}`).toBeGreaterThan(weight > 0.5 ? 4.5 : 2.5);
      // it never stands still, and never runs back
      for (let t = hit; t < hit + every; t += 1 / 120) expect(clock(t + 1 / 120) - clock(t)).toBeGreaterThan((1 - LULL * weight) / 120 - 1e-9);
    }
  });

  it("is no quicker in slow music, up to twice as quick in fast music, and itself again when the drums stop", () => {
    const pace = (every: number, weight: number) => {
      const clock = drummed(every, weight);
      return (clock(1 + 40 * every) - clock(1 + 10 * every)) / (30 * every);
    };
    expect(pace(1, 1)).toBeCloseTo(1 + SURGE - LULL, 2);
    expect(pace(1.5, 1)).toBeLessThan(1.05);
    expect(pace(0.5, 0.7)).toBeGreaterThan(1.3);
    expect(pace(0.34, 0.8)).toBeLessThan(2.3);
    const clock = drummed(0.5, 1);
    const end = 1 + 79 * 0.5 + REST;
    expect(clock(end + 3) - clock(end + 1)).toBeCloseTo(2, 6);
  });

  it("a calm scene stays calm: it is pushed as much less as it is slower, and never runs backwards", () => {
    const accents = accentsFrom(Array.from({ length: 80 }, (_, i) => ({ t: 1 + i * 0.5, weight: 1, low: 1, high: 0 })), () => 1);
    const ahead = (t: number) => struckBy(grooveFrom(accents, t) as Groove).ahead;
    for (const speed of [0, 0.05, 0.12, 0.3, 0.6, 1]) {
      for (const energy of [0, 0.4, 1]) {
        const rate = clockRate(speed, energy);
        const k = takes(rate, 1);
        const clock = (t: number) => rate * t + k * ahead(t);
        for (let t = 10; t < 11; t += 1 / 120) expect(clock(t + 1 / 120) - clock(t), `${speed} ${energy}`).toBeGreaterThanOrEqual(-1e-9);
        // (over a phrase no more than about twice its own pace, whatever that is)
        expect(clock(20) - clock(10)).toBeLessThanOrEqual(2.2 * rate * 10 + 1e-9);
      }
    }
  });

  it("goes on from where it is when the scene takes another share of the hits", () => {
    let sum = driven(UNSTRUCK, { drive: 0, ahead: 0 }, { drive: 1, ahead: 0.6 });
    expect(sum).toEqual({ drive: 1, ahead: 0.6 });
    // (a section the music does nothing to: the hits are counted, the scene takes none of them)
    sum = driven(sum, { drive: 1, ahead: 0.6 }, { drive: 2, ahead: 1.2 }, 0);
    expect(sum).toEqual({ drive: 2, ahead: 0.6 });
    sum = driven(sum, { drive: 2, ahead: 1.2 }, { drive: 3, ahead: 1.8 }, 0.5);
    expect(sum.ahead).toBeCloseTo(0.9, 9);
  });

  it("does not leap when the song is moved, another one is loaded or a microphone takes over", () => {
    let sum = UNSTRUCK;
    sum = driven(sum, null, { drive: 40, ahead: 12 });
    expect(sum).toBe(UNSTRUCK);
    sum = driven(sum, { drive: 40, ahead: 12 }, { drive: 40.8, ahead: 12.4 });
    expect(sum.drive).toBeCloseTo(0.8, 9);
    expect(sum.ahead).toBeCloseTo(0.4, 9);
    // between two hits it rests
    sum = driven(sum, { drive: 40.8, ahead: 12.4 }, { drive: 40.8, ahead: 12.3 });
    expect(sum.ahead).toBeCloseTo(0.3, 9);
    // (back, far ahead, nothing heard)
    const far = { drive: 90, ahead: 30 };
    for (const [before, now] of [[{ drive: 40.8, ahead: 12.3 }, { drive: 3, ahead: 1 }], [{ drive: 3, ahead: 1 }, far], [far, null]] as const) sum = driven(sum, before, now);
    expect(sum.drive).toBeCloseTo(0.8, 9);
    expect(sum.ahead).toBeCloseTo(0.3, 9);
  });
});

describe("the camera pass", () => {
  const W = 1920;
  const H = 1080;
  const UNIFORMS = {
    uRes: [W, H], uTime: 0, uClock: 0, uSongTime: 0, uSongProgress: 0, uSeed: 0, uBeat: 0, uBeatN: 0, uBar: 0, uTempo: 2, uPulse: 0, uEnergy: 0, uLevel: 0, uBass: 0, uOnset: 0, uIntensity: 1, uMaster: 1, uReact: 0,
    uSection: 0, uSectionKind: 0, uSectionEnergy: 0, uSectionProgress: 0, uMode: 0, uParams: [0.5, 0.5, 0.5, 0.5], uBg: [0, 0, 0], uPri: [1, 1, 1], uAcc: [1, 1, 1], uInk: [1, 1, 1], uPal: [[0, 0, 0]], uZone: [0, 0, 1, 1], uRelation: 0, uTypeBox: [0, 0, 0, 0], uTypeAmt: 0,
  } as unknown as Uniforms;
  const part = (re: RegExp) => {
    const code = CAMERA_FRAGMENT.match(re)?.[0];
    if (!code) throw new Error(`not found: ${re}`);
    return code;
  };

  it("knows the uniforms it is sent", () => {
    for (const u of CAMERA_UNIFORMS) expect(CAMERA_FRAGMENT).toMatch(new RegExp(`uniform \\w+ ${u};`));
  });

  it("moves no light by a tenth, wherever it is and however bright: nothing it does counts as a flash", () => {
    let up = 0;
    let down = 0;
    for (const side of [1, -1] as const)
      for (let l = 0; l <= 1.0001; l += 1 / 128)
        for (const u of [0, 0.25, 0.5, 0.75, 1])
          for (const v of [0, 0.5, 1]) {
            const by = linear(Math.min(1, l * lightGain(l, u, v, { light: 1, side }))) - linear(l);
            up = Math.max(up, by);
            down = Math.min(down, by);
          }
    expect(up).toBeLessThan(0.09);
    expect(down).toBeGreaterThan(-0.09);
    // …and it is seen: what is dark is lifted by half on its side, and dimmed on the other
    expect(lightGain(0.2, 1, 1, { light: 1, side: 1 })).toBeGreaterThan(1.4);
    expect(lightGain(0.2, 0, 0, { light: 1, side: 1 })).toBeLessThan(0.8);
    // (at the words it does nothing)
    expect(lightGain(0.2, 1, 1, { light: 1, side: 1 }, 0)).toBe(1);
  });

  it("is the same light in the shader as in its mirror", () => {
    for (const side of [1, -1] as const) {
      const code = [part(/float lightGain\([\s\S]*?\n\}/), "vec3 scene(vec2 fc) { vec2 uv = fc / uRes; return vec3(0.4 * lightGain(uv.x, vec2(uv.x, uv.y), 0.7)); }"].join("\n").replace(/uLight/g, "0.8").replace(/uSide/g, side.toFixed(1));
      const prog = compileForCpu(code, UNIFORMS);
      for (const [u, v] of [[0.1, 0.1], [0.3, 0.9], [0.5, 0.5], [0.72, 0.2], [0.98, 0.97]]) {
        const want = 0.4 * lightGain(u, u, v, { light: 0.8, side }, 0.7);
        for (const c of prog.scene([u * W, v * H]).color) expect(c, `${side} ${u} ${v}`).toBeCloseTo(want, 4);
      }
    }
  });

  it("its lamps light the dark, never by a tenth, less where there is light already, and not at the words", () => {
    const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const colour of [[1, 1, 1], [0.1, 0.5, 0.9], [0.9, 0.1, 0.1], [0, 0, 1], [0, 0, 0], [Number.NaN, 2, -1]] as [number, number, number][]) {
      const c = lampColour(colour);
      for (const x of c) expect(x).toBeGreaterThanOrEqual(0);
      expect(lum(c), `${colour}`).toBeLessThan(0.8 + 1e-6);
      expect(lum(c), `${colour}`).toBeGreaterThan(0.45);
    }
    let most = 0;
    let both = 0;
    let middle = 0;
    for (const aspect of [16 / 9, 9 / 16, 1, 4, 8])
      for (const side of [1, -1] as const)
        for (const fan of [0, 0.5, 1])
          for (let u = 0.01; u < 1; u += 0.02)
            for (let v = 0.02; v < 1; v += 0.04) {
              const d = { beam: 1, side, fan };
              const one = lampsAt(u, v, aspect, d);
              expect(one).toBeLessThanOrEqual(1.05);
              if (aspect === 16 / 9 && fan === 0 && v > 0.4 && v < 0.6) middle = Math.max(middle, 0.8 * lampLight(0.05, u, v, aspect, d));
              for (const l of [0, 0.1, 0.2, 0.35, 0.5, 0.8, 1]) {
                const by = 0.8 * lampLight(l, u, v, aspect, d);
                most = Math.max(most, by);
                // (with what the light does to the same pixel)
                both = Math.max(both, by + linear(Math.min(1, l * lightGain(l, u, v, { light: 1, side }))) - linear(l));
              }
            }
    expect(most).toBeLessThan(0.085);
    expect(both).toBeLessThan(0.1);
    // …and it is seen, also half way down the frame
    expect(middle).toBeGreaterThan(0.045);
    expect(lampLight(0.8, 0.6, 0.9, 16 / 9, { beam: 1, side: 1, fan: 0 })).toBeLessThan(0.2 * lampLight(0, 0.6, 0.9, 16 / 9, { beam: 1, side: 1, fan: 0 }));
    // the other side is the same picture the other way round
    for (const [u, v] of [[0.2, 0.8], [0.45, 0.4], [0.9, 0.1]]) expect(lampsAt(u, v, 2, { side: 1, fan: 0.3 })).toBeCloseTo(lampsAt(1 - u, v, 2, { side: -1, fan: 0.3 }), 9);
  });

  it("all the light the hits put on one bright field together stays under that tenth, with the last beat before a louder section or with the camera's side light", () => {
    const even = FINISH_HIT.most * FINISH_HIT.room;
    expect(LIT_ROOM.most + even + HUSH_MOST).toBeLessThan(0.1);
    expect(LIT_ROOM.most + even + LIGHT_UP.at).toBeLessThan(0.1);
    expect(LIT_ROOM.most + even + LIGHT_DOWN.at).toBeLessThan(0.1);
  });

  it("the shader's lamps are the mirror's", () => {
    for (const side of [1, -1] as const)
      for (const fan of [0, 0.6]) {
        const code = [part(/float lamps\([\s\S]*?\n\}/), "vec3 scene(vec2 fc) { return vec3(0.5 * lamps(fc / uRes)); }"].join("\n").replace(/uFan/g, fan.toFixed(2)).replace(/uSide/g, side.toFixed(1));
        const prog = compileForCpu(code, UNIFORMS);
        for (const [u, v] of [[0.1, 0.1], [0.3, 0.9], [0.5, 0.5], [0.66, 0.35], [0.98, 0.97]])
          for (const c of prog.scene([u * W, v * H]).color) expect(c, `${side} ${fan} ${u} ${v}`).toBeCloseTo(0.5 * lampsAt(u, v, W / H, { side, fan }), 3);
      }
  });

  it("leaves enough of the picture to be seen before a louder section, and none of its own light where nothing is asked", () => {
    expect(HUSH).toBeGreaterThan(0.4);
    expect(HUSH).toBeLessThan(0.75);
    // what is dark sinks as far as that, a large bright thing by no more light than a wall may lose without a flash
    expect(hushGain(0.1, 1)).toBeCloseTo(HUSH, 6);
    expect(hushGain(0.2, 1)).toBeCloseTo(HUSH, 6);
    expect(hushGain(0.6, 1)).toBeGreaterThan(0.9);
    for (let l = 0; l <= 1.0001; l += 1 / 64) {
      expect(hushGain(l, 0)).toBe(1);
      expect(linear(l) - linear(l * hushGain(l, 1)), `${l}`).toBeLessThan(HUSH_MOST * 1.15);
    }
    const code = [`vec3 scene(vec2 fc) { vec4 c = vec4(vec3(fc.x / uRes.x), 1.0); ${part(/float lit = dot[\s\S]*?;\n[^\n]*uHush[^\n]*/).replace(/uHush/g, "0.7")} return c.rgb; }`].join("\n");
    const prog = compileForCpu(code, UNIFORMS);
    for (const u of [0.05, 0.2, 0.31, 0.6, 0.95]) for (const c of prog.scene([u * W, 10]).color) expect(c, `${u}`).toBeCloseTo(u * hushGain(u, 0.7), 4);
    expect(lampLight(0, 0.5, 0.9, 16 / 9, { beam: 0, side: 1, fan: 0 })).toBe(0);
    expect(LAMPS.most).toBeLessThanOrEqual(0.1);
  });

  it("enlarges a picture without changing it: what is even stays even, and a ramp a ramp", () => {
    const sharp = part(/vec4 sharp\([\s\S]*?\n\}/);
    const of = (tex: string) => compileForCpu([`vec4 pic(vec2 uv) { return ${tex}; }`, sharp.replace(/TEX\(uSrc, /g, "pic("), "vec3 scene(vec2 fc) { return sharp((fc / uRes - 0.5) / 1.05 + 0.5).rgb; }"].join("\n"), UNIFORMS);
    const even = of("vec4(0.3, 0.6, 0.9, 1.0)");
    const ramp = of("vec4(uv.x, uv.y, 0.5, 1.0)");
    for (const [x, y] of [[13.5, 7.5], [700.5, 311.5], [1203.5, 902.5]]) {
      even.scene([x, y]).color.forEach((c, i) => expect(c).toBeCloseTo([0.3, 0.6, 0.9][i], 4));
      const [r, g] = ramp.scene([x, y]).color;
      expect(r).toBeCloseTo((x / W - 0.5) / 1.05 + 0.5, 3);
      expect(g).toBeCloseTo((y / H - 0.5) / 1.05 + 0.5, 3);
    }
  });
});

describe("OneShot", () => {
  const FRAME = 1 / 60;
  const near = { zoom: 1.04, hush: 0, turn: [2, -8, 1] as [number, number, number], sway: 0.6 };
  const far = { zoom: 1.004, hush: 0.7, turn: [-1, 7, -2] as [number, number, number], sway: -0.4 };
  const pose = (p: typeof near) => ({ ...at({ press: 0.4 })!, ...p });

  it("where the music's clock is cut, the camera goes to its new place from the old one, and is there after GOES", () => {
    const shot = new OneShot();
    expect(shot.go(pose(near), false, FRAME)).toMatchObject(near);
    // in the frame of the cut nothing that moves the picture has changed; the light a hit throws is the new one's
    const first = shot.go({ ...pose(far), low: 0.9 }, true, FRAME)!;
    expect(first).toMatchObject({ zoom: near.zoom, hush: near.hush, sway: near.sway, low: 0.9 });
    first.turn.forEach((a, i) => expect(a).toBeCloseTo(near.turn[i], 9));
    let was = first;
    let most = 0;
    for (let t = FRAME; t < GOES - 1e-6; t += FRAME) {
      const now = shot.go(pose(far), false, FRAME)!;
      most = Math.max(most, Math.abs(now.zoom - was.zoom));
      expect(now.zoom).toBeLessThanOrEqual(was.zoom + 1e-12);
      was = now;
    }
    // (a step of its own would be the whole way at once)
    expect(most).toBeLessThan((near.zoom - far.zoom) / 15);
    expect(shot.go(pose(far), false, FRAME)).toEqual(pose(far));
  });

  it("follows the music all the while: what it carries over is only the difference, and fades", () => {
    const shot = new OneShot();
    shot.go(pose(near), false, FRAME);
    shot.go(pose(far), true, FRAME);
    const mid = shot.go(pose(far), false, GOES / 2)!;
    expect(mid.zoom).toBeCloseTo((near.zoom + far.zoom) / 2, 6);
    // another cut half way starts from what is shown now
    expect(shot.go(pose(near), true, FRAME)!.zoom).toBeCloseTo(mid.zoom, 9);
  });

  it("goes to rest, and comes from it, in the same way: a band's camera takes over from the song's", () => {
    const shot = new OneShot();
    shot.go(pose(near), false, FRAME);
    const left = shot.go(null, true, FRAME)!;
    expect(left).toMatchObject({ zoom: near.zoom, low: 0, high: 0, beam: 0, light: 0 });
    for (let t = 0; t < GOES; t += FRAME) shot.go(null, false, FRAME);
    expect(shot.go(null, false, FRAME)).toBeNull();
    expect(shot.go(pose(near), true, FRAME)!.zoom).toBeCloseTo(1, 9);
  });

  it("does nothing where nothing was cut: a hit is answered in its own frame", () => {
    const shot = new OneShot();
    for (const p of [near, far, near]) expect(shot.go(pose(p), false, FRAME)).toEqual(pose(p));
  });

  it("goes there as well where the music sets in or stops altogether, though nothing cut the clock", () => {
    // (the first beat somebody counts, a section the music does nothing to: the model used to leap up to 21 px)
    const shot = new OneShot();
    for (let i = 0; i < 5; i++) expect(shot.go(null, false, FRAME)).toBeNull();
    const first = shot.go(pose(near), false, FRAME)!;
    expect(first).toMatchObject({ zoom: 1, sway: 0, share: 0, low: seen(0.4) });
    first.turn.forEach((a) => expect(a).toBeCloseTo(0, 9));
    for (let t = 0; t < GOES; t += FRAME) shot.go(pose(near), false, FRAME);
    expect(shot.go(pose(near), false, FRAME)).toEqual(pose(near));
    const gone = shot.go(null, false, FRAME)!;
    expect(gone).toMatchObject({ zoom: near.zoom, share: pose(near).share, low: 0 });
  });

  it("carries over how much of all this there is: a piece that stands less open where it is answered does not step", () => {
    const shot = new OneShot();
    shot.go({ ...pose(near), share: 1 }, false, FRAME);
    let was = 1;
    for (let t = 0; t < GOES + FRAME; t += FRAME) {
      const now = shot.go({ ...pose(near), share: 0.3 }, t === 0, FRAME)!.share;
      expect(now).toBeLessThanOrEqual(was + 1e-12);
      expect(was - now).toBeLessThan(0.05);
      was = now;
    }
    expect(was).toBe(0.3);
  });

  it("asked for one moment of the song it shows that moment, and nothing is on its way afterwards", () => {
    const shot = new OneShot();
    shot.go(pose(near), false, FRAME);
    shot.go(pose(far), true, FRAME);
    expect(shot.at(pose(near))).toEqual(pose(near));
    expect(shot.go(pose(far), false, FRAME)).toEqual(pose(far));
    shot.go(pose(near), true, FRAME);
    expect(shot.at(null)).toBeNull();
    // (it is known that there was nothing: the music sets in after it)
    expect(shot.go(pose(far), false, FRAME)!.zoom).toBe(1);
  });

  it("stands still with a picture that is held: no time goes by in it", () => {
    const shot = new OneShot();
    shot.go(pose(near), false, FRAME);
    const cut = shot.go(pose(far), true, FRAME)!;
    for (let i = 0; i < 30; i++) expect(shot.go(pose(far), false, 0)).toEqual(cut);
    expect(shot.go(pose(far), false, FRAME)!.zoom).toBeLessThan(cut.zoom);
  });
});

describe("Carried", () => {
  const FRAME = 1 / 60;

  it("numbers read off the song's clock go to their new place from the old one, all of them together", () => {
    const c = new Carried();
    expect(c.go([0.2, 0.9], false, FRAME)).toEqual([0.2, 0.9]);
    expect(c.go([0.201, 0.9], false, FRAME)).toEqual([0.201, 0.9]);
    let was = c.go([0.7, 0.1], true, FRAME);
    expect(was[0]).toBeCloseTo(0.201, 9);
    expect(was[1]).toBeCloseTo(0.9, 9);
    let most = 0;
    for (let t = FRAME; t < GOES + FRAME; t += FRAME) {
      const now = c.go([0.7, 0.1], false, FRAME);
      expect(now[0]).toBeGreaterThanOrEqual(was[0] - 1e-12);
      expect(now[1]).toBeLessThanOrEqual(was[1] + 1e-12);
      most = Math.max(most, now[0] - was[0]);
      was = now;
    }
    expect(was).toEqual([0.7, 0.1]);
    expect(most).toBeLessThan(0.499 / 15);
    // (without a cut it is where it is said to be)
    expect(c.go([0, 0], false, FRAME)).toEqual([0, 0]);
  });

  it("another cut half way starts from what is shown", () => {
    const c = new Carried();
    c.go([0], false, FRAME);
    c.go([1], true, FRAME);
    const mid = c.go([1], false, GOES / 2);
    expect(mid[0]).toBeCloseTo(0.5, 6);
    expect(c.go([0.2], true, FRAME)[0]).toBeCloseTo(mid[0], 9);
  });

  it("has nothing to come from in its first frame, after a picture without numbers, and in a picture with others", () => {
    const c = new Carried();
    expect(c.go([0.4], true, FRAME)).toEqual([0.4]);
    c.at(null);
    expect(c.go([0.9], true, FRAME)).toEqual([0.9]);
    expect(c.go([0.1, 0.2], true, FRAME)).toEqual([0.1, 0.2]);
    c.go([0.5, 0.5], true, FRAME);
    expect(c.at([0.6, 0.7])).toEqual([0.6, 0.7]);
    expect(c.go([0.6, 0.7], false, FRAME)).toEqual([0.6, 0.7]);
  });
});

describe("clearOf", () => {
  it("is the camera's own way round the words, laid on afterwards (the export draws a moment with them and without)", () => {
    const over = { was: [0.1, 0.1, 0.3, 0.2], move: [0.4, 0.6] } as const;
    const words = { lyricBox: [0.1, 0.2, 0.6, 0.8] as [number, number, number, number], lyricAmount: 0.7, lyricOver: over };
    const hit = { stamp: 1, press: 0.4 };
    expect({ ...at(hit)!, ...clearOf(words) }).toEqual(at(hit, { words }));
    expect({ ...at(hit, { words })!, ...clearOf(null) }).toEqual(at(hit));
  });
});

describe("underLens", () => {
  it("finds in the picture what the camera will show at a place on the wall", () => {
    const box = [0.1, 0.2, 0.7, 0.9];
    expect(underLens(box, 1)).toEqual(box);
    const under = underLens(box, 1.06);
    // (the camera pass takes a pixel of the wall from (uv - 0.5) / zoom + 0.5 of the picture)
    under.forEach((v, i) => expect((v - 0.5) * 1.06 + 0.5).toBeCloseTo(box[i], 9));
    expect(underLens([0.5, 0.5, 0.5, 0.5], 1.1)).toEqual([0.5, 0.5, 0.5, 0.5]);
  });
});

describe("sharesOf", () => {
  it("one picture alone is all of what it is", () => {
    expect(sharesOf("scene", null, null)).toEqual({ scene: 1, film: 1, laid: 1 });
    expect(sharesOf("piece", null, null)).toEqual({ scene: 0, film: 1, laid: 1 });
    expect(sharesOf("sheet", null, null)).toEqual({ scene: 0, film: 0, laid: 0 });
    expect(sharesOf("black", null, null)).toEqual({ scene: 1, film: 1, laid: 1 });
    // …and so are two of a kind
    for (const kind of ["scene", "piece", "sheet"] as const) for (const p of [0, 0.3, 1]) expect(sharesOf(kind, kind, p)).toEqual(sharesOf(kind, null, null));
  });

  it("what only the one of two gets comes and goes along the change, softly", () => {
    for (const [now, before] of [["scene", "piece"], ["scene", "sheet"], ["piece", "scene"], ["sheet", "scene"], ["sheet", "piece"]] as const) {
      const [from, to] = [sharesOf(before, null, null), sharesOf(now, null, null)];
      for (const key of ["scene", "film", "laid"] as const) {
        expect(sharesOf(now, before, 0)[key]).toBeCloseTo(from[key]);
        expect(sharesOf(now, before, 1)[key]).toBeCloseTo(to[key]);
        for (let p = 0; p < 1; p += 1 / 36) expect(Math.abs(sharesOf(now, before, p + 1 / 36)[key] - sharesOf(now, before, p)[key])).toBeLessThan(0.05);
      }
    }
  });

  it("a black wall is as the picture beside it: nothing comes up on it that the picture has not", () => {
    for (const p of [0.01, 0.5, 0.99]) {
      expect(sharesOf("black", "piece", p).scene).toBeCloseTo(0);
      expect(sharesOf("piece", "black", p).scene).toBeCloseTo(0);
      expect(sharesOf("scene", "black", p).scene).toBeCloseTo(1);
      expect(sharesOf("sheet", "black", p).film).toBeCloseTo(0);
    }
    // (a photograph that is printed on a sheet is not seen before the sheet)
    expect(sharesOf("sheet", "black", 0).laid).toBe(0);
    expect(sharesOf("black", "sheet", 0).laid).toBe(0);
  });
});
