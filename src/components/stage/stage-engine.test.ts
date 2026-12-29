// The whole live stage: what its parts do together, frame by frame (test-stage.ts).

import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizePoster } from "@/lib/poster/spec";
import { movedBy } from "@/lib/shift";
import type { Groove } from "@/lib/stage/groove";
import { DEFAULT_OVERRIDES, type StageState } from "@/lib/stage/protocol";
import { wordsMaskAt, type HandOver } from "@/lib/stage/scenes/words-mask";
import { SculpturePass } from "@/lib/stage/sculpture/gl";
import type { Project } from "@/lib/types";
import { AHEAD, AHEAD_SOFT } from "@/lib/type/sung";
import { composedSong, demoSong, modelSong, openExport, openStage, photoSong, pieceSong, placeAt, posterSong, type Letter, type Shot } from "./test-stage";

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});
const open = async (p: Project) => {
  const s = await openStage(p);
  close = s.close;
  return s;
};
const F = 1 / 30;
const zoomOf = (s: Shot) => (s.of("camera")?.uniforms.uZoom as number | undefined) ?? 1;
const text = (letters: Letter[], from = 0.02) => [...new Set(letters.filter((l) => l.alpha > from).map((l) => l.ch))].join("");
/** the letters that stand at less than `to` of the strongest one on the wall */
const dim = (letters: Letter[], to = 0.9) => letters.filter((l) => l.alpha < to * Math.max(...letters.map((m) => m.alpha)));
/** Where the eye of a 3D model's picture is: told as such, or as the turn and the way into its view. */
const eyeOf = ({ uEye, uView: v }: Record<string, unknown> = {}) =>
  (uEye as number[] | undefined) ?? (Array.isArray(v) ? [0, 4, 8].map((c) => -(v[c] * v[12] + v[c + 1] * v[13] + v[c + 2] * v[14])) : undefined);
/** How a frame stands: the camera (px at the edge of a full HD wall), the way round a 3D model (degrees), how far a 雕塑 is open. */
const stand = (s: Shot) => {
  const eye = eyeOf(s.all("model")[0]?.uniforms);
  const piece = s.draws.find((d) => d.program === "other" && "uWave" in d.uniforms && "uE" in d.uniforms)?.uniforms;
  return { zoom: 960 * (zoomOf(s) - 1), yaw: eye ? (Math.atan2(eye[0], eye[2]) * 180) / Math.PI : 0, open: (piece?.uE as number | undefined) ?? 0 };
};
type Stand = ReturnType<typeof stand>;
/** The largest change from one frame to the next, of each. */
const leaps = (seen: readonly Stand[]): Stand => {
  const most = { zoom: 0, yaw: 0, open: 0 };
  for (let i = 1; i < seen.length; i++) {
    const turn = Math.abs(seen[i].yaw - seen[i - 1].yaw) % 360;
    most.zoom = Math.max(most.zoom, Math.abs(seen[i].zoom - seen[i - 1].zoom));
    most.yaw = Math.max(most.yaw, Math.min(turn, 360 - turn));
    most.open = Math.max(most.open, Math.abs(seen[i].open - seen[i - 1].open));
  }
  return most;
};
/** (a hit alone opens a 雕塑 by up to 0.04 in a frame, and turns a model by a few hundredths of a degree) */
const steady = (seen: readonly Stand[], what: string) => {
  const most = leaps(seen);
  expect(most.zoom, `${what}: zoom`).toBeLessThan(4);
  expect(most.yaw, `${what}: yaw`).toBeLessThan(1);
  expect(most.open, `${what}: open`).toBeLessThan(0.05);
};

describe("歌詞偏移 (round 46)", () => {
  /** the frame a console sends `offset` s of 歌詞偏移 with, at the song's own time t */
  const at = (p: Project, t: number, offset: number): Partial<StageState> & { t: number } => ({ t: t + offset, ...(offset ? { offset } : {}), ...placeAt(movedBy(p, offset), t) });

  for (const [look, song] of [["電影感", demoSong], ["看板", () => posterSong("showtime")]] as const)
    it(`${look}: moves the words, and the drums stay where they are heard`, async () => {
      const p = song();
      const s = await open(p);
      const run = (offset: number) => {
        const seen: { beat: string; words: string }[] = [];
        for (let t = 16; t < 20.5; t += F) {
          const shot = s.frame(at(p, t, offset), F);
          const g = s.inside<Groove | null>("groove")!;
          seen.push({ beat: `${g.press.toFixed(3)} ${g.knock.toFixed(3)}`, words: text(shot.letters, 0.3) });
        }
        return seen;
      };
      run(0);
      const plain = run(0);
      const early = run(0.4);
      expect(early.map((x) => x.beat)).toEqual(plain.map((x) => x.beat));
      // (the first letters that only the line of 20 s has are up 0.4 s sooner)
      const [now, next] = [2, 3].map((i) => p.lyrics.lines[i].text);
      const fresh = [...next].filter((ch) => ch.trim() && !now.includes(ch));
      const first = (seen: typeof plain) => seen.findIndex((x, i) => i >= 30 && fresh.some((ch) => x.words.includes(ch)));
      expect(first(early)).toBeGreaterThan(60);
      // (a new line waits up to a tenth of a second for the old one: that is not the offset's)
      expect(Math.abs((first(plain) - first(early)) * F - 0.4)).toBeLessThan(0.12);
      expect(s.errors).toEqual([]);
    }, 60000);

  it("moved while the song plays, it does not make the picture jump", async () => {
    const p = modelSong();
    const s = await open(p);
    let was = 1;
    let most = 0;
    for (let t = 40; t < 48; t += F) {
      const zoom = zoomOf(s.frame(at(p, t, t < 42 ? 0 : t < 44 ? 0.75 : t < 46 ? 3 : -2), F));
      if (t > 41) most = Math.max(most, Math.abs(zoom - was));
      was = zoom;
    }
    // (half the width of a full HD wall: 960 px)
    expect(most * 960).toBeLessThan(4);
    expect(s.errors).toEqual([]);
  }, 60000);
});

describe("手動切換 (round 46)", () => {
  it("電影感: M in the middle of a sung line shows the whole line at once", async () => {
    const p = demoSong();
    const s = await open(p);
    let shot: Shot | null = null;
    for (let t = 15.5; t < 17.3; t += F) shot = s.frame({ t, ...placeAt(p, t) }, F);
    // (the line of 16 s, sung to about its middle)
    const all = text(shot!.letters);
    expect(dim(shot!.letters).length).toBeGreaterThan(0);
    for (let k = 0; k < 6; k++) shot = s.frame({ t: 17.3, ...placeAt(p, 17.3), mode: "live", playing: false }, F);
    expect(text(shot!.letters)).toBe(all);
    expect(dim(shot!.letters)).toEqual([]);
  }, 60000);

  it("看板: …and so does a sheet that had printed half of it", async () => {
    const p = posterSong("matrix");
    const s = await open(p);
    let shot: Shot | null = null;
    for (let t = 7.5; t < 8.6; t += F) shot = s.frame({ t, ...placeAt(p, t) }, F);
    const some = text(shot!.letters);
    for (let k = 0; k < 6; k++) shot = s.frame({ t: 8.6, ...placeAt(p, 8.6), mode: "live", playing: false }, F);
    const all = text(shot!.letters);
    expect(all.length).toBeGreaterThan(some.length);
    for (const ch of p.lyrics.lines[placeAt(p, 8.6).lineIndex!].text.replace(/\s/g, "")) expect(all).toContain(ch);
  }, 60000);

  it("a timecode that brings the lines has the wall of 跟音檔", async () => {
    const p = modelSong();
    const run = async (more: Partial<StageState>) => {
      const s = await open(p);
      const seen: string[] = [];
      for (let t = 24; t < 27; t += F) {
        const shot = s.frame({ t, ...placeAt(p, t), ...more }, F);
        const cam = shot.of("camera")?.uniforms;
        seen.push([cam?.uZoom, cam?.uLow, cam?.uHigh].flat().map((v) => (typeof v === "number" ? v.toFixed(4) : "-")).join(" ") + " " + shot.letters.map((l) => l.alpha.toFixed(2)).join(" "));
      }
      expect(s.errors).toEqual([]);
      await s.close();
      return seen;
    };
    const track = await run({});
    expect(new Set(track).size).toBeGreaterThan(20);
    expect(await run({ mode: "live", timed: true })).toEqual(track);
  }, 60000);
});

describe("where the song's clock is cut (round 46)", () => {
  it("a loop's seam and a jump: the picture goes on from where it stands", async () => {
    const p = modelSong();
    const s = await open(p);
    const chorus = p.plan!.sections.find((x) => x.kind === "chorus")!;
    let was = 1;
    let most = 0;
    const run = (from: number, to: number, looping = false) => {
      for (let t = from; t < to - 1e-6; t += F) {
        const zoom = zoomOf(s.frame({ t, ...placeAt(p, t), ...(looping ? { looping } : {}) }, F));
        if (from !== chorus.end - 3) most = Math.max(most, Math.abs(zoom - was));
        was = zoom;
      }
    };
    run(chorus.end - 3, chorus.end, true);
    run(chorus.start, chorus.start + 3, true);
    run(12, 14);
    expect(most * 960).toBeLessThan(4);
    expect(s.errors).toEqual([]);
  }, 60000);
});

describe("a song's own picture where the clock is cut, held or frozen (round 46)", () => {
  const D = 1 / 60;
  const chorusOf = (p: Project) => p.plan!.sections.findIndex((x) => x.kind === "chorus");

  for (const [name, song] of [["雕塑", pieceSong], ["3D 模型", modelSong]] as const) {
    it(`${name}: 循環段落, a jump inside the section, and the section's first line cued again`, async () => {
      const p = song();
      const s = await open(p);
      const i = chorusOf(p);
      const { start, end } = p.plan!.sections[i];
      const seen: Stand[] = [];
      const play = (from: number, to: number, more: Partial<StageState> = {}) => {
        for (let t = from; t < to - 1e-6; t += D) seen.push(stand(s.frame({ t, ...placeAt(p, t), ...more }, D)));
      };
      play(end - 2, end, { looping: true, among: [i, i] });
      const [seam] = [seen.length];
      play(start, start + 2, { looping: true, among: [i, i] });
      steady(seen, "the seam");
      // (it had opened by the end of the chorus, and it is as open when the chorus comes round)
      if (name === "雕塑") for (const k of [seam - 1, seam, seam + 60]) expect(seen[k].open).toBeGreaterThan(0.6);
      play(end - 1.5, end - 0.5);
      steady(seen, "a jump");
      play(start + 0.01, start + 1.5, { mode: "live" });
      steady(seen, "a cue");
      expect(s.errors).toEqual([]);
    }, 60000);

    it(`${name}: 凍結畫面 holds it as it stands, three frames after a jump, and lets it go on from there`, async () => {
      const p = song();
      const s = await open(p);
      const seen: Stand[] = [];
      const play = (from: number, to: number, freeze = false) => {
        for (let t = from; t < to - 1e-6; t += D) seen.push(stand(s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, freeze } }, D)));
      };
      play(37, 39);
      play(25, 25 + 3 * D);
      const held = seen.length;
      play(25 + 3 * D, 27, true);
      const still = leaps(seen.slice(held + 1));
      expect([still.zoom, still.yaw, still.open]).toEqual([0, 0, 0]);
      const on = seen.length;
      play(27, 28);
      steady(seen.slice(on - 1), "let go");
      expect(s.errors).toEqual([]);
    }, 60000);
  }

  it("凍結畫面 while the song goes on: in every section a 雕塑 stands as that section leaves it", async () => {
    // (the chorus it went on into stood shut, as the verse had ended, and the quiet part after it open)
    const p = pieceSong();
    const s = await open(p);
    const seen: (Stand & { t: number })[] = [];
    for (let t = 12; t < 72; t += F) seen.push({ t, ...stand(s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, freeze: t >= 15 } }, F)) });
    p.plan!.sections.slice(1).forEach(({ kind, start, end }) => {
      // (a change of section takes a second; after it the piece stands still)
      const there = seen.filter((x) => x.t >= Math.max(start + 1.1, 15.1) && x.t < end);
      expect(leaps(there).open, kind).toBe(0);
      if (kind === "chorus") expect(there[0].open, kind).toBeGreaterThan(0.7);
      else expect(there[0].open, kind).toBeLessThan(0.4);
    });
    expect(s.errors).toEqual([]);
  }, 60000);

  it("凍結畫面, then back to an earlier section: that one stands as it begins, and runs on from there", async () => {
    // (it stood as it ends, and ran backwards when it was let go: a build that was drawn in shrank again)
    const p = composedSong();
    const s = await open(p);
    const at = (t: number, freeze: boolean) => {
      const u = s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, freeze } }, F).all("program").at(-1)!.uniforms;
      return { section: u.uSectionProgress as number, song: u.uSongTime as number };
    };
    for (let t = 44; t < 45; t += F) at(t, false);
    const held = at(45, true);
    for (const to of [60, 25, 9])
      for (let k = 0; k < 30; k++) {
        const now = at(to, true);
        expect(now.section, `gone to ${to}, frame ${k}`).toBeLessThan(0.01);
        // (the song stands where it was held: what is read off its clock does not leap)
        expect(now.song, `gone to ${to}, frame ${k}`).toBe(held.song);
      }
    // (…and back where it was frozen, it stands as it was)
    for (let k = 0; k < 90; k++) at(45, true);
    expect(at(45, true)).toEqual(held);
    for (let k = 0; k < 90; k++) at(9, true);
    let was = 0;
    for (let k = 0; k < 45; k++) {
      const now = at(9 + k * F, false).section;
      expect(now).toBeGreaterThanOrEqual(was - 1e-9);
      was = now;
    }
    const { start, end } = p.plan!.sections[1];
    expect(was).toBeCloseTo((9 + 44 * F - start) / (end - start), 2);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("…and a 3D 模型 does not turn there: it stands by the song's clock, which is held", async () => {
    // (on the same side of the wall; on the other one it stands turned the other way)
    const p = modelSong();
    const s = await open(p);
    const seen: Stand[] = [];
    const show = (t: number, freeze: boolean) => seen.push(stand(s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, freeze } }, F)));
    for (let t = 19; t < 20; t += F) show(t, false);
    show(20, true);
    const held = seen.length;
    for (let k = 0; k < 60; k++) show(3, true);
    expect(leaps(seen.slice(held - 1)).yaw).toBeLessThan(1e-9);
    expect(leaps(seen.slice(0, held - 1)).yaw).toBeGreaterThan(1e-3);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("…and a 3D 模型 does not turn on with a song it has stopped following", async () => {
    const p = modelSong();
    const s = await open(p);
    const i = chorusOf(p);
    const { start } = p.plan!.sections[i];
    const seen: Stand[] = [];
    for (let t = start - 12; t < start + 6; t += F) seen.push(stand(s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, freeze: t >= start - 9 } }, F)));
    const still = seen.slice(Math.ceil(3 / F) + 2);
    expect(still.length).toBeGreaterThan(400);
    expect(leaps(still).yaw).toBeLessThan(1e-9);
    expect(leaps(seen.slice(0, 80)).yaw).toBeGreaterThan(1e-3);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("手動切換: a 雕塑 whose chorus is cued with a line that is sung into it gathers, and opens with the bar", async () => {
    // (it stood open through the pickup, fell shut in one frame three quarters of a second before the bar, and opened again)
    const p = pieceSong();
    const s = await open(p);
    const i = chorusOf(p);
    const { start } = p.plan!.sections[i];
    const seen: Stand[] = [];
    const play = (from: number, to: number) => {
      for (let t = from; t < to - 1e-6; t += D) seen.push(stand(s.frame({ t, lineIndex: placeAt(p, t).lineIndex, sectionIndex: i, mode: "live" }, D)));
    };
    play(start + 6, start + 8);
    const cue = seen.length;
    play(start - 1.4, start + 3);
    steady(seen, "cued again");
    expect(seen[cue - 1].open).toBeGreaterThan(0.6);
    expect(seen[cue + Math.round(1.4 / D)].open).toBeLessThan(0.55);
    expect(seen.at(-1)!.open).toBeGreaterThan(0.6);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("保持段落: a 雕塑 stays as the section left it, however far the song runs on", async () => {
    const p = pieceSong();
    const s = await open(p);
    const i = chorusOf(p);
    const { end } = p.plan!.sections[i];
    const seen: Stand[] = [];
    for (let t = end - 1; t < end + 2; t += D) seen.push(stand(s.frame({ t, lineIndex: placeAt(p, t).lineIndex, sectionIndex: i, sectionHeld: true }, D)));
    steady(seen, "held");
    expect(Math.min(...seen.map((x) => x.open))).toBeGreaterThan(0.6);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("雕塑: pressing 循環段落 or 保持段落 early in a section moves nothing, and neither does letting the loop go", async () => {
    // (with the key the piece went over to the curve of a section that comes after itself: a verse opened and shut
    // again, an outro fell shut; let go in the first second of the next round, a chorus closed by half)
    const p = pieceSong();
    const secs = p.plan!.sections;
    const opens = async (from: number, to: number, key: (t: number) => Partial<StageState>) => {
      const s = await open(p);
      const seen: number[] = [];
      for (let k = 0; from + k * F < to - 1e-6; k++) {
        const t = from + k * F;
        seen.push(stand(s.frame({ t, ...placeAt(p, t), ...key(t) }, F)).open);
      }
      expect(s.errors).toEqual([]);
      await s.close();
      close = null;
      return seen;
    };
    for (let i = 1; i < secs.length; i++) {
      const { start, kind } = secs[i];
      const plain = await opens(start - 1, start + 4, () => ({}));
      for (const [name, on] of [["循環段落", { looping: true, among: [0, i] }], ["保持段落", { sectionHeld: true }]] as [string, Partial<StageState>][]) {
        const pressed = await opens(start - 1, start + 4, (t) => (t >= start + 0.6 ? on : {}));
        // (the camera's carry starts from the frame before: what the piece moves in one frame)
        expect(Math.max(...pressed.map((x, k) => Math.abs(x - plain[k]))), `${name}, ${kind} at ${start} s`).toBeLessThan(0.02);
      }
    }
    const i = chorusOf(p);
    const { start, end } = secs[i];
    const s = await open(p);
    const seen: Stand[] = [];
    const play = (from: number, to: number, more: Partial<StageState>) => {
      for (let t = from; t < to - 1e-6; t += F) seen.push(stand(s.frame({ t, ...placeAt(p, t), ...more }, F)));
    };
    play(end - 3, end, { looping: true, among: [0, i] });
    const seam = seen.length;
    play(start, start + 0.5, { looping: true, among: [i, i] });
    play(start + 0.5, start + 6, { among: [i, secs.length - 1] });
    expect(Math.min(...seen.slice(seam - 1).map((x) => x.open))).toBeGreaterThan(0.7);
    expect(s.errors).toEqual([]);
  }, 120000);

  for (const style of ["print", "collage"] as const)
    it(`看板 ${style}: 循環段落 pressed after the chorus's last bar line resizes no row before the word that takes its sheet away`, async () => {
      // (that bar's growth is held back, for the sheet is about to go; the key made up for it in one frame, off the beat)
      const base = posterSong(style);
      const word = 39;
      const p = { ...base, lyrics: { ...base.lyrics, lines: base.lyrics.lines.map((l, i) => (i === 8 ? { ...l, start: word } : l)) } };
      const run = async (press: number) => {
        const s = await open(p);
        const seen: string[] = [];
        for (let k = 0; 35 + k * F < word - 1e-6; k++) {
          const t = 35 + k * F;
          const shot = s.frame({ t, ...placeAt(p, t), ...(t >= press ? { looping: true, among: [0, 2] } : {}) }, F);
          seen.push(JSON.stringify([shot.draws.map((d) => [d.program, d.uniforms]), shot.letters], (_, v) => (typeof v === "number" ? Number(v.toFixed(4)) : v)));
        }
        expect(s.errors).toEqual([]);
        await s.close();
        close = null;
        return seen;
      };
      const plain = await run(Infinity);
      const pressed = await run(38.4);
      expect(plain.length).toBeGreaterThan(110);
      expect(pressed.findIndex((x, k) => x !== plain[k]), "the first frame that is another one").toBe(-1);
      // (the rows do take new shares on the bar before it)
      expect(new Set(plain.map((x) => /"uWarpShown\[0\]":\[[^\]]*\]/.exec(x)?.[0])).size).toBeGreaterThan(1);
    }, 60000);

  it("手動切換: the first beat that is told after a silence moves nothing at once", async () => {
    const p = modelSong();
    const s = await open(p);
    const seen: Stand[] = [];
    const none = { level: 0, bass: 0, onset: 0, beatPhase: 1 };
    for (let k = 0; k < 360; k++) {
      const beats = ((k - 240) * D) / 0.5;
      const audio = k < 240 ? none : { ...none, beatPhase: beats - Math.floor(beats), clock: true, bar: Math.floor(beats) % 4, expect: 0.8 };
      seen.push(stand(s.frame({ mode: "live", t: 30, ...placeAt(p, 30), audio } as Partial<StageState> & { t: number }, D)));
    }
    steady(seen, "the first told beat");
    // (it does take the beat, once it is there)
    expect(Math.max(...seen.slice(280).map((x) => x.zoom)) - seen[239].zoom).toBeGreaterThan(4);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("the scene key of the section itself takes the song's own picture away by a fade, and 0 gives it back by one", async () => {
    const p = pieceSong();
    const s = await open(p);
    const own = p.plan!.sections[placeAt(p, 18).sectionIndex!].scene;
    const rows: { faded: boolean; piece: boolean }[] = [];
    for (let k = 0; k < 180; k++) {
      const t = 18 + k * D;
      const shot = s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, scene: k >= 60 && k < 120 ? own : null } }, D);
      rows.push({ faded: !!shot.of("composite"), piece: stand(shot).open > 0 });
    }
    const about = (k: number) => rows.slice(k, k + 45).filter((x) => x.faded).length;
    expect(rows[59]).toEqual({ faded: false, piece: true });
    for (const k of [60, 120]) {
      expect(about(k)).toBeGreaterThan(30);
      expect(about(k)).toBeLessThan(40);
    }
    // (gone in the end, and back in the end)
    expect(rows[110]).toEqual({ faded: false, piece: false });
    expect(rows[179]).toEqual({ faded: false, piece: true });
    expect(s.errors).toEqual([]);
  }, 60000);

  it("循環段落 on a 看板: the words of the sections around it stay away", async () => {
    // (a word at the very end of the verse, whose sheet stands for a breath, and the next section's first one before the chorus is over)
    const base = posterSong("print");
    const line = (id: string, text: string, start: number, end: number) => ({ id, text, start, end });
    const p = { ...base, lyrics: { ...base.lyrics, lines: [line("a", "把燈調暗", 23.2, 23.6), line("b", "等待有人", 26, 29), line("c", "跟著我唱", 34, 37), line("d", "再靠近一點", 39.2, 44)] } };
    const s = await open(p);
    const i = chorusOf(p);
    const { start, end } = p.plan!.sections[i];
    const words = (more: Partial<StageState>) => {
      const seen = new Set<string>();
      // (twice round, and only the second time is looked at: the first has the song before it)
      for (const round of [0, 1]) for (let t = round ? start : end - 3; t < end - 1e-6; t += F) for (const ch of text(s.frame({ t, ...placeAt(p, t), lineIndex: t >= 26 && t < 29 ? 1 : t >= 34 && t < 37 ? 2 : null, ...more }, F).letters, 0.3)) if (round) seen.add(ch);
      return [...seen].join("");
    };
    const round = words({ looping: true, among: [i, i] });
    for (const ch of "等待有人跟著我唱") expect(round).toContain(ch);
    for (const ch of "把燈調暗再靠近") expect(round).not.toContain(ch);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("the exported file moves as the live stage does, also where a section lets go", async () => {
    const p = modelSong();
    const secs = p.plan!.sections;
    const at = secs.find((x, i) => i > 0 && secs[i - 1].energy - x.energy >= 0.12)!.start;
    const from = at - 0.8;
    const n = 100;
    const file: Stand[] = [];
    const e = await openExport(p);
    for (let k = 0; k < n; k++) file.push(stand(await e.frame(from + k * D, 60)));
    expect(e.errors).toEqual([]);
    await e.close();
    const live: Stand[] = [];
    const s = await open(p);
    // (…which has played for three seconds before)
    for (let k = -180; k < n; k++) {
      const now = stand(s.frame({ t: from + k * D, ...placeAt(p, from + k * D) }, D));
      if (k >= 0) live.push(now);
    }
    // (the way round the model goes by the stage's own clock as well, and that of a file begins with the song)
    expect(leaps(file).zoom).toBeLessThan(4);
    expect(Math.max(...file.map((x, k) => Math.abs(x.zoom - live[k].zoom)))).toBeLessThan(0.5);
    expect(s.errors).toEqual([]);
  }, 60000);
});

describe("立體主角 opens behind a section's first beat (round 47)", () => {
  /** how far the petals have come open: the furthest of its parts on their way from the closed shape to the open one */
  const petals = (s: Shot) => Math.max(...s.all("model").map((d) => (d.uniforms.uMorph as number | undefined) ?? 0));
  const p = modelSong("peony");
  const i = p.plan!.sections.findIndex((x) => x.kind === "chorus");
  const { start } = p.plan!.sections[i];
  const before = i - 1;

  it("in the exported file as on the stage that plays the song", async () => {
    modelSong("peony");
    const times = Array.from({ length: 90 }, (_, k) => start - 0.5 + k / 30);
    const e = await openExport(p);
    const file: number[] = [];
    for (const t of times) file.push(petals(await e.frame(t, 30)));
    expect(e.errors).toEqual([]);
    await e.close();
    const s = await open(p);
    const live = times.map((t) => petals(s.frame({ t, ...placeAt(p, t) }, F)));
    expect(s.errors).toEqual([]);
    live.forEach((x, k) => expect(x, `${times[k]}`).toBeCloseTo(file[k], 4));
    // on the beat it stands as the verse had it, half a bar later it is on its way, and with the next bar it is open
    // (the petals take their turns: the first ones are ahead of the whole)
    expect(live[15]).toBeCloseTo(live[14], 2);
    expect(live[45]).toBeGreaterThan(0.25);
    expect(live[45]).toBeLessThan(0.9);
    expect(live[76]).toBeGreaterThan(0.99);
  }, 60000);

  it("手動切換: one that is cued by hand as well, wherever the song's clock is, and 凍結畫面 holds it half open", async () => {
    modelSong("peony");
    const s = await open(p);
    // (the band is at another place of the song than its clock)
    const show = (n: number, sectionIndex: number, freeze = false) =>
      Array.from({ length: n }, () => petals(s.frame({ t: 60, lineIndex: null, sectionIndex, mode: "live", playing: false, overrides: { ...DEFAULT_OVERRIDES, freeze } }, F)));
    const verse = show(60, before).at(-1)!;
    const way = show(30, i);
    expect(way[0]).toBeCloseTo(verse, 2);
    way.forEach((x, k) => k && expect(x - way[k - 1], `frame ${k}`).toBeGreaterThanOrEqual(-1e-6));
    expect(way.at(-1)!).toBeGreaterThan(0.25);
    expect(way.at(-1)!).toBeLessThan(0.9);
    const held = show(45, i, true);
    expect(Math.max(...held) - Math.min(...held)).toBeLessThan(1e-6);
    expect(held[0]).toBeCloseTo(way.at(-1)!, 1);
    const on = show(45, i);
    on.forEach((x, k) => expect(x - (k ? on[k - 1] : held[0]), `frame ${k}`).toBeLessThan(0.05));
    expect(on.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("跟音檔: a chorus that is chosen while the song is paused opens as well, by the wall's own time", async () => {
    modelSong("peony");
    const s = await open(p);
    let verse = 0;
    for (let t = start - 2; t < start - 1; t += F) verse = petals(s.frame({ t, ...placeAt(p, t) }, F));
    const way = Array.from({ length: 75 }, () => petals(s.frame({ t: start + 0.001, ...placeAt(p, start + 0.001), playing: false }, F)));
    expect(way[0]).toBeCloseTo(verse, 1);
    way.forEach((x, k) => k && expect(x - way[k - 1], `frame ${k}`).toBeGreaterThanOrEqual(-1e-6));
    expect(way[30]).toBeLessThan(0.95);
    expect(way.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("跟音檔: gone back to a verse, or to the chorus's own start, it goes on from how it stands", async () => {
    modelSong("peony");
    const s = await open(p);
    const play = (from: number, seconds: number) => Array.from({ length: Math.round(seconds / F) }, (_, k) => petals(s.frame({ t: from + k * F, ...placeAt(p, from + k * F) }, F)));
    const wide = play(start, 4).at(-1)!;
    expect(wide).toBeGreaterThan(0.99);
    expect(Math.min(...play(start, 3))).toBeGreaterThan(0.99);
    const verse = p.plan!.sections.findIndex((x) => x.kind === "verse");
    const back = play(p.plan!.sections[verse].start, 1);
    expect(back[0]).toBeGreaterThan(0.95);
    back.forEach((x, k) => k && expect(back[k - 1] - x, `frame ${k}`).toBeLessThan(0.35));
    expect(back.at(-1)!).toBeLessThan(0.2);
    // …and from there straight to the chorus: from shut
    const on = play(start, 2.2);
    expect(on[0]).toBeLessThan(back.at(-1)! + 0.05);
    on.forEach((x, k) => k && expect(x - on[k - 1], `frame ${k}`).toBeLessThan(0.1));
    expect(on.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("跟音檔: 凍結畫面 let go of while the song has run on: it goes on from where it was held", async () => {
    modelSong("peony");
    const s = await open(p);
    const play = (from: number, n: number, freeze: boolean) => Array.from({ length: n }, (_, k) => petals(s.frame({ t: from + k * F, ...placeAt(p, from + k * F), overrides: { ...DEFAULT_OVERRIDES, freeze } }, F)));
    play(start - 1, 30, false);
    const held = play(start, 24, false).at(-1)!;
    expect(held).toBeGreaterThan(0.1);
    expect(held).toBeLessThan(0.95);
    play(start + 24 * F, 90, true);
    const on = play(start + 114 * F, 45, false);
    on.forEach((x, k) => expect(x - (k ? on[k - 1] : held), `frame ${k}`).toBeLessThan(0.1));
    expect(on.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("手動切換: a chorus that was cued too early and is taken back closes from where it stands, and one that is cued again goes on from there", async () => {
    modelSong("peony");
    const s = await open(p);
    const show = (n: number, sectionIndex: number) => Array.from({ length: n }, () => petals(s.frame({ t: 60, lineIndex: null, sectionIndex, mode: "live", playing: false }, F)));
    show(60, before);
    const early = show(22, i).at(-1)!;
    expect(early).toBeGreaterThan(0.1);
    expect(early).toBeLessThan(0.95);
    const back = show(8, before);
    back.forEach((x, k) => expect(x - (k ? back[k - 1] : early), `frame ${k}`).toBeLessThan(0.05));
    const again = show(75, i);
    expect(Math.abs(again[0] - back.at(-1)!)).toBeLessThan(0.1);
    again.forEach((x, k) => k && expect(x - again[k - 1], `frame ${k}`).toBeGreaterThanOrEqual(-1e-6));
    expect(again.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("a window that is opened while the song stands at the chorus's start sees it open, and one that is opened in 手動切換 finds it open", async () => {
    modelSong("peony");
    const paused = await open(p);
    const way = Array.from({ length: 75 }, () => petals(paused.frame({ t: start + 0.001, ...placeAt(p, start + 0.001), playing: false }, F)));
    expect(way[0]).toBeLessThan(0.2);
    way.forEach((x, k) => k && expect(x - way[k - 1], `frame ${k}`).toBeGreaterThanOrEqual(-1e-6));
    expect(way.at(-1)!).toBeGreaterThan(0.99);
    expect(paused.errors).toEqual([]);
    await paused.close();
    const cued = await open(p);
    expect(petals(cued.frame({ t: 60, lineIndex: null, sectionIndex: i, mode: "live", playing: false }, F))).toBeGreaterThan(0.99);
    expect(cued.errors).toEqual([]);
  }, 60000);

  it("凍結畫面: a chorus that comes to a frozen stage stands open there, as nothing on it would open one, and stays open when it is let go of", async () => {
    modelSong("peony");
    const s = await open(p);
    const held = (more: Partial<StageState> & { t: number }, n: number, freeze = true) => Array.from({ length: n }, () => petals(s.frame({ playing: false, ...more, overrides: { ...DEFAULT_OVERRIDES, freeze } }, F)));
    // 手動切換: cued by hand
    const [verse, chorus] = [before, i].map((sectionIndex) => ({ t: 60, lineIndex: null, sectionIndex, mode: "live" }) as const);
    expect(held(verse, 30, false).at(-1)!).toBeLessThan(0.2);
    held(verse, 5);
    expect(held(chorus, 60).at(-1)!).toBeGreaterThan(0.99);
    expect(Math.min(...held(chorus, 45, false))).toBeGreaterThan(0.99);
    // 跟音檔: the song runs into it, and goes on once the wall does
    const play = (from: number, n: number, freeze: boolean) => Array.from({ length: n }, (_, k) => petals(s.frame({ t: from + k * F, ...placeAt(p, from + k * F), overrides: { ...DEFAULT_OVERRIDES, freeze } }, F)));
    expect(play(start - 3, 45, false).at(-1)!).toBeLessThan(0.2);
    expect(play(start - 3 + 45 * F, 75, true).at(-1)!).toBeGreaterThan(0.99);
    expect(Math.min(...play(start - 3 + 120 * F, 45, false))).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  /** how the subject stands on the wall (the one that comes, where two are on it): how tall it is, how bright its key lamp and how open */
  const stands = () => {
    const got: { tall: number; light: number; open: number }[] = [];
    const draw = SculpturePass.prototype.draw;
    vi.spyOn(SculpturePass.prototype, "draw").mockImplementation(function (this: SculpturePass, ...x: Parameters<typeof draw>) {
      const out = draw.apply(this, x);
      const { box, keyPower, parts } = (this as unknown as { pose: { box: number[]; keyPower: number; parts: number } }).pose;
      got.push({ tall: box[3] - box[1], light: keyPower, open: parts });
      return out;
    });
    return (frame: () => unknown) => {
      got.length = 0;
      frame();
      return got[0];
    };
  };
  const sections = p.plan!.sections;
  const last = sections.map((x) => x.kind).lastIndexOf("chorus");
  /** the song with its breakdown in the dark (全黑) */
  const dark = { ...p, plan: { ...p.plan!, sections: sections.map((x, k) => (k === last - 1 ? { ...x, scene: "blackout" as const } : x)) } } as Project;

  it("after a black section: as the exported file has it, in a window that was there all along and in one that is opened in the dark", async () => {
    modelSong("peony");
    const from = sections[last].start;
    const times = Array.from({ length: 75 }, (_, k) => from + k * F);
    const e = await openExport(dark);
    const file: number[] = [];
    for (const t of times) file.push(petals(await e.frame(t, 30)));
    expect(e.errors).toEqual([]);
    await e.close();
    expect(file[0]).toBeLessThan(0.2);
    expect(file.at(-1)!).toBeGreaterThan(0.99);
    // (the one has seen the chorus before the dark as well)
    for (const first of [sections[last - 1].start - 1, from - 1]) {
      const s = await open(dark);
      const seen: number[] = [];
      for (let k = Math.round((first - from) / F); k < 0; k++) seen.push(petals(s.frame({ t: from + k * F, ...placeAt(dark, from + k * F) }, F)));
      expect(Math.max(...seen) > 0.99).toBe(first < sections[last - 1].start);
      expect(seen.at(-1)).toBe(-Infinity);
      times.forEach((t, k) => expect(petals(s.frame({ t, ...placeAt(dark, t) }, F)), `from ${first}: ${t}`).toBeCloseTo(file[k], 4));
      expect(s.errors).toEqual([]);
      await s.close();
    }
  }, 60000);

  it.each(["live", "track"] as const)("%s: a black section cued by mistake and taken back before the wall is dark leaves the chorus open", async (mode) => {
    modelSong("peony");
    const s = await open(dark);
    const live = mode === "live";
    const show = (n: number, k: number) => Array.from({ length: n }, (_, x) => petals(s.frame({ t: live ? 60 : sections[k].start + x * F, lineIndex: null, sectionIndex: k, mode, playing: !live }, F)));
    expect(show(90, last).at(-1)!).toBeGreaterThan(0.99);
    show(6, last - 1);
    expect(Math.min(...show(60, last))).toBeGreaterThan(0.99);
    // (…and one that has been dark opens it anew)
    expect(show(90, last - 1).at(-1)).toBe(-Infinity);
    expect(show(90, last)[0]).toBeLessThan(0.2);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("設計總覽: every chorus that is looked at opens, whatever was looked at before it", async () => {
    modelSong("peony");
    const s = await open(p);
    const subject = stands();
    s.engine.setApart(true);
    const look = (k: number, seconds: number) =>
      Array.from({ length: Math.round(seconds / F) }, (_, n) => {
        const length = sections[k].end - sections[k].start;
        const t = sections[k].start + ((n * F) % length);
        return subject(() => s.frame({ t, lineIndex: null, sectionIndex: k, among: [k, k], looping: n * F >= length }, F)).open;
      });
    for (const k of [i, last, i]) {
      const length = sections[k].end - sections[k].start;
      const way = look(k, length + 1);
      expect(way[0], `section ${k}`).toBeLessThan(0.2);
      expect(way[30], `section ${k}`).toBeLessThan(0.95);
      // (…and going round, it stays open)
      expect(Math.min(...way.slice(75)), `section ${k}`).toBeGreaterThan(0.99);
    }
    expect(s.errors).toEqual([]);
  }, 60000);

  it("跟音檔: a chorus somebody has jumped to waits for the song to be loaded before it opens", async () => {
    modelSong("peony");
    const s = await open(p);
    let verse = 0;
    for (let t = start - 2; t < start - 1; t += F) verse = petals(s.frame({ t, ...placeAt(p, t) }, F));
    const at = sections[last].start + 0.001;
    const loads = Array.from({ length: 45 }, () => petals(s.frame({ t: at, ...placeAt(p, at), playing: false, starting: true }, F)));
    loads.forEach((x, k) => expect(x, `frame ${k}`).toBeCloseTo(verse, 1));
    const way = Array.from({ length: 75 }, (_, k) => petals(s.frame({ t: at + k * F, ...placeAt(p, at + k * F) }, F)));
    expect(way[0]).toBeCloseTo(verse, 1);
    expect(way[20]).toBeLessThan(0.9);
    expect(way.at(-1)!).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);

  it.each(["live", "track"] as const)("%s: a section cued by mistake and taken back at once: the chorus goes on from what the wall had come to", async (mode) => {
    modelSong("peony");
    // (every section has its words, and so the subject, on the same side)
    const { zone } = p.plan!.sceneProgram!.sections[i];
    const s = await open({ ...p, plan: { ...p.plan!, typeSystem: { ...p.plan!.typeSystem!, sections: sections.map((x) => ({ sectionId: x.id, zone })) } } } as Project);
    const subject = stands();
    const live = mode === "live";
    const show = (n: number, k: number) => Array.from({ length: n }, (_, x) => subject(() => s.frame({ t: live ? 60 : sections[k].start + x * F, lineIndex: null, sectionIndex: k, mode, playing: !live }, F)));
    for (const wrong of [i + 1, before]) {
      const was = show(120, i).at(-1)!;
      expect(was.open).toBeGreaterThan(0.99);
      // (an eighth of a second: the wall is on its way to the other section, whose own size and light were never on it)
      const gone = show(4, wrong).at(-1)!;
      const back = show(60, i);
      for (const what of ["tall", "light", "open"] as const) {
        expect(Math.min(...back.map((x) => x[what])), `section ${wrong}: ${what}`).toBeGreaterThan(Math.min(was[what], gone[what]) * 0.97);
        expect(back.at(-1)![what], `section ${wrong}: ${what}`).toBeCloseTo(was[what], 1);
      }
    }
    expect(s.errors).toEqual([]);
  }, 60000);

  it("保持段落 and 循環段落: what is open stays open", async () => {
    modelSong("peony");
    const s = await open(p);
    const { end } = p.plan!.sections[i];
    const seen: number[] = [];
    // held past its end, and then round and round
    for (let t = end - 1; t < end + 2; t += F) seen.push(petals(s.frame({ t, lineIndex: null, sectionIndex: i, sectionHeld: true }, F)));
    for (let round = 0; round < 2; round++) for (let t = start; t < start + 3; t += F) seen.push(petals(s.frame({ t, lineIndex: null, sectionIndex: i, looping: true, among: [i, i] }, F)));
    expect(Math.min(...seen)).toBeGreaterThan(0.99);
    expect(s.errors).toEqual([]);
  }, 60000);
});

describe("看板 whose subject is still on its way (round 47)", () => {
  it("the song's character has the sheet, once and on one flat ground, and the subject's shape and copies come with the subject", async () => {
    const p = demoSong({ poster: normalizePoster({ on: true, style: "print", inks: "signal", subject: "guitar", glyph: "弦", vary: 1 }) ?? undefined });
    const sheet = (s: Shot) => s.draws.find((d) => "uShape" in d.uniforms && "uCopies" in d.uniforms)!.uniforms;
    const times = Array.from({ length: 70 }, (_, k) => 2 + k);
    // (the file never comes)
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    const s = await open(p);
    // (the character is there once its face is, which the first frame asks for)
    expect(sheet(s.frame({ t: 1, ...placeAt(p, 1), lineIndex: null }, 1 / 240)).uGlyphOn).toBe(0);
    await new Promise((r) => setTimeout(r, 0));
    const waiting = times.map((t) => sheet(s.frame({ t, ...placeAt(p, t), lineIndex: null }, 1 / 240)));
    for (const u of waiting) expect([u.uPicOn, u.uGlyphOn, u.uShape, u.uCopies]).toEqual([0, 1, 0, 1]);
    // it is here: the next sheets are its own
    modelSong("guitar");
    const there = times.map((t) => sheet(s.frame({ t, ...placeAt(p, t), lineIndex: null }, 1 / 240)));
    expect(there.some((u) => (u.uShape as number) > 0 || (u.uCopies as number) > 1)).toBe(true);
    expect(s.errors).toEqual([]);
  }, 60000);
});

describe("a computer that cannot draw all of a picture (round 47)", () => {
  const cinema = modelSong("lantern");
  const wall = posterSong("print");
  const sheet = { ...cinema, plan: { ...cinema.plan!, poster: { ...wall.plan!.poster!, subject: "model" } } } as Project;
  for (const [name, p, pass, from] of [
    ["電影感, the pass that lays the 立體主角 over the picture", cinema, "lay", "missing"],
    ["看板, the sheet with the subject on it", sheet, "poster", "missing"],
    ["看板, a sheet without one", wall, "poster", "none"],
    ["電影感, the pass that writes the words", cinema, "type", "blender"],
    ["看板, the pass that writes the words", wall, "type", "none"],
    ["雕塑, the piece itself", pieceSong(), "monument", "none"],
  ] as const) {
    it(`${name}: the picture is known to lack it`, async () => {
      for (const refused of [[], [pass]]) {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const e = await openExport(p, refused);
        close = e.close;
        await e.frame(24.5);
        expect([e.stage.partial, e.stage.modelFrom]).toEqual(refused.length ? [true, from] : [false, p === cinema || p === sheet ? "blender" : "none"]);
        await e.close();
        close = null;
      }
    });
  }
});

describe("where the words change sides (round 46)", () => {
  // what stands opposite them is in one half of the wall or in the other: a chorus used to open on its old side, and to
  // be on the other a few frames after the beat, large and lit by then
  const N = 60;
  const zone = (shot: Shot) => {
    const seen = shot.all("program");
    expect(seen.length).toBe(1);
    const { uZone, uMode } = seen[0].uniforms as { uZone: number[]; uMode: number };
    return { zone: uZone, middle: (uZone[0] + uZone[2]) / 2, mode: uMode };
  };
  const goes = async (p: Project, frame: (t: number) => Promise<Shot> | Shot) => {
    const secs = p.plan!.sections;
    let changes = 0;
    for (let i = 1; i < secs.length; i++) {
      const rows: ReturnType<typeof zone>[] = [];
      // (the picture has stood for a second before the change; frame N is on the first beat. A file is played up to where it begins.)
      await frame(secs[i].start - (N + 1) / 60);
      for (let k = -N; k < N * 1.5; k++) rows.push(zone(await frame(secs[i].start + k / 60)));
      const over = rows.findIndex((x) => x.middle < 0.5 !== rows[0].middle < 0.5);
      if (over < 0) continue;
      changes++;
      const what = `${secs[i - 1].kind} → ${secs[i].kind}`;
      // one cut, from the one box to the other
      rows.forEach((x, k) => expect(x.zone, `${what}, frame ${k - N}`).toEqual(k < over ? rows[0].zone : rows.at(-1)!.zone));
      // (…and what comes is there as it is going to be: it does not light up, and then grow, where it lands)
      if (secs[i].energy > secs[i - 1].energy) expect([over - N, rows[over].mode], what).toEqual([0, rows.at(-1)!.mode]);
      // (where the music lets go, with the state that has closed)
      else expect(rows[over - 1].mode === rows[over].mode, what).toBe(false);
    }
    expect(changes).toBeGreaterThan(2);
  };

  it("on the stage", async () => {
    const p = composedSong();
    const s = await open(p);
    await goes(p, (t) => s.frame({ t, ...placeAt(p, t + 1e-6) }));
    expect(s.errors).toEqual([]);
  }, 60000);

  it("and in the exported file", async () => {
    const p = composedSong();
    const e = await openExport(p);
    close = e.close;
    await e.frame(p.plan!.sections[1].start - 2);
    await goes(p, (t) => e.frame(t + 1e-6));
    expect(e.errors).toEqual([]);
  }, 60000);

  // …and it is lit there: the last line's dark used to stand over it for half a second after its words were gone
  const line = (id: string, text: string, start: number, end: number) => ({ id, text, start, end });
  const sung = () => {
    const p = composedSong();
    return { ...p, lyrics: { ...p.lyrics, lines: [line("a", "把燈調暗等你回來", 20.5, 24), line("b", "跟著我唱這一句", 24, 27), line("c", "沒有人說話", 44.5, 48), line("d", "再靠近一點", 50, 53)] } } as Project;
  };
  /** how much of the light the picture keeps off a place, for the words that are up and for those before them */
  const dark = (shot: Shot, uv: [number, number]) => {
    const u = shot.all("program")[0].uniforms as Record<string, number[]> & { uTypeAmt: number };
    return wordsMaskAt(uv, 0.05, u.uTypeBox, u.uTypeAmt, 16 / 9, { was: u.uTypeWas as unknown as HandOver["was"], move: u.uTypeMove as unknown as HandOver["move"] });
  };
  const clears = async (p: Project, frame: (t: number) => Promise<Shot> | Shot) => {
    for (const [at, own] of [[24, true], [48, false]] as const) {
      let last: Shot | null = null;
      for (let k = 90; k > 0; k--) last = await frame(at - k / 60);
      const box = (last!.all("program")[0].uniforms as { uTypeBox: number[] }).uTypeBox;
      const there: [number, number] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
      expect(dark(last!, there), `${at}, before`).toBeGreaterThan(0.95);
      for (let k = 0; k < 40; k++) {
        const now = await frame(at + k / 60);
        expect(dark(now, there), `${at}, frame ${k}`).toBeLessThan(0.02);
        // (the line that begins on the beat has its own place)
        const mine = (now.all("program")[0].uniforms as { uTypeBox: number[] }).uTypeBox;
        if (own && k > 20) expect(dark(now, [(mine[0] + mine[2]) / 2, (mine[1] + mine[3]) / 2])).toBeGreaterThan(0.6);
      }
    }
  };

  it("the last line's dark goes with the first beat, on the stage", async () => {
    const p = sung();
    const s = await open(p);
    await clears(p, (t) => s.frame({ t, ...placeAt(p, t + 1e-6) }));
    expect(s.errors).toEqual([]);
  }, 60000);

  it("…and in the exported file", async () => {
    const p = sung();
    const e = await openExport(p);
    close = e.close;
    await clears(p, (t) => e.frame(t + 1e-6));
    expect(e.errors).toEqual([]);
  }, 60000);

  // a singer often comes in a little after the bar, and the last line is up until then: nothing arrives with that word,
  // and the light goes from the one line to the other as it does anywhere else in the song
  const PLACES = Array.from({ length: 576 }, (_, i): [number, number] => [((i % 32) + 0.5) / 32, (Math.floor(i / 32) + 0.5) / 18]);
  const late = (kind: "bloom" | "wipe", at: number, end: number | null): Project => {
    const p = composedSong();
    const sections = p.plan!.sections.map((x, i) => (i === 2 ? { ...x, transitionIn: kind } : x));
    return { ...p, plan: { ...p.plan!, sections }, lyrics: { ...p.lyrics, lines: [{ ...line("a", "把燈調暗等你回來", 20.5, at), end }, line("b", "跟著我唱這一句", at, 27)] } } as Project;
  };
  const relieved = async (at: number, frame: (t: number) => Promise<Shot> | Shot) => {
    const seen: number[][] = [];
    for (let k = -30; k < 45; k++) {
      const shot = await frame(at + k / 60);
      seen.push(PLACES.map((uv) => dark(shot, uv)));
    }
    const step = Math.max(...seen.slice(1).flatMap((x, k) => x.map((v, i) => Math.abs(v - seen[k][i]))));
    // (some of the wall is given back, and some of it taken)
    const all = seen.at(-1)!.map((v, i) => v - seen[0][i]);
    return { step, back: Math.min(...all), taken: Math.max(...all) };
  };
  for (const [kind, at, end] of [["bloom", 24.3, 24.3], ["wipe", 24.2, null]] as const)
    it(`${kind}: a line that begins ${Math.round((at - 24) * 1000)} ms after the bar takes over from the last one without a blink`, async () => {
      const p = late(kind, at, end);
      const s = await open(p);
      const live = await relieved(at, (t) => s.frame({ t, ...placeAt(p, t + 1e-6) }));
      expect(s.errors).toEqual([]);
      await s.close();
      const e = await openExport(p);
      close = e.close;
      const file = await relieved(at, (t) => e.frame(t + 1e-6));
      expect(e.errors).toEqual([]);
      for (const x of [live, file]) {
        expect(x.back).toBeLessThan(-0.9);
        expect(x.taken).toBeGreaterThan(0.9);
        expect(x.step).toBeLessThan(0.4);
      }
    }, 60000);

  it("a picture that leaves goes with the words it had, in the exported file as on the stage", async () => {
    // (a 3D model that changes sides is two pictures under the change: the one that left had the new line's dark in the file)
    const base = modelSong();
    const sections = base.plan!.sections.map((x, i) => (i === 3 ? { ...x, energy: 0.8, transitionIn: "fade" as const } : x));
    const p = { ...base, plan: { ...base.plan!, sections }, lyrics: { ...base.lyrics, lines: [line("a", "一起唱到天亮", 36, 40), line("b", "安靜的時候你在", 40, 44)] } } as Project;
    const seen = async (frame: (t: number) => Promise<Shot> | Shot) => {
      const rows: number[][][] = [];
      for (let k = -60; k < 45; k++) {
        const shot = await frame(40 + k / 60);
        if (k >= -1) rows.push(shot.all("program").map((_, i) => PLACES.filter((_uv, n) => n % 7 === 0).map((uv) => dark({ ...shot, all: (pass) => shot.all(pass).slice(i, i + 1) }, uv))));
      }
      return rows;
    };
    const s = await open(p);
    for (let t = 38; t < 39; t += F) s.frame({ t, ...placeAt(p, t) }, F);
    const live = await seen((t) => s.frame({ t, ...placeAt(p, t + 1e-6) }));
    expect(s.errors).toEqual([]);
    await s.close();
    const e = await openExport(p);
    close = e.close;
    await e.frame(38);
    const file = await seen((t) => e.frame(t + 1e-6));
    expect(e.errors).toEqual([]);
    expect(live.filter((x) => x.length === 2).length).toBeGreaterThan(30);
    live.forEach((pictures, k) => {
      expect(file[k].length, `frame ${k - 1}`).toBe(pictures.length);
      pictures.forEach((x, i) => x.forEach((v, n) => expect(Math.abs(v - file[k][i][n]), `frame ${k - 1}, picture ${i}, place ${n}`).toBeLessThan(0.03)));
    });
  }, 60000);
});

describe("the operator's keys (round 46)", () => {
  /** how much of the words the type pass leaves on the wall (its own rule for a change that fades in) */
  const kept = (s: Shot) => {
    const u = s.of("type")!.uniforms;
    if (!u.uTransition) return 1;
    const x = Math.min(1, Math.max(0, (u.uTransitionP as number) / 0.75));
    return x * x * (3 - 2 * x);
  };

  for (const [when, key] of [
    ["in the first line of a chorus", 25.2],
    ["while that chorus is still arriving", 24.15],
  ] as const)
    it(`a scene key ${when} leaves the words alone`, async () => {
      const p = demoSong();
      const s = await open(p);
      let was = 1;
      let least = 0;
      let faded = 0;
      for (let t = 23; t < key + 0.8; t += F) {
        const shot = s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, scene: t >= key ? "nebula" : null } }, F);
        if (t >= 24 && t < key + 0.8) {
          const now = kept(shot);
          if (t >= key) least = Math.min(least, now - was);
          was = now;
        }
        if (t >= key && shot.of("composite")) faded++;
      }
      // (the picture did fade, and the line that is being sung never lost anything)
      expect(faded).toBeGreaterThan(10);
      expect(least).toBeGreaterThan(-0.01);
      expect(was).toBe(1);
      expect(s.errors).toEqual([]);
    }, 60000);
});

describe("跟著節奏動 changed while the song plays (round 46)", () => {
  type Level = "full" | "soft" | "off";
  const set = (p: Project, level: Level) => ({ ...p, output: { ...p.output, groove: level === "full" ? undefined : level } }) as Project;
  const D = 1 / 60;

  for (const [from, to] of [
    ["full", "off"],
    ["off", "full"],
    ["full", "soft"],
  ] as const)
    it(`電影感, ${from} → ${to} in the middle of a sung line: no word steps`, async () => {
      const p = demoSong();
      const s = await open(set(p, from));
      // (the strength of the words that are still to be sung, and of those that have been)
      const seen: { waits: number; sung: number }[] = [];
      let level: Level = from;
      for (let t = 15.5; t < 17.4; t += D) {
        if (t >= 17 && level !== to) s.setProject(set(p, (level = to)));
        const alphas = s.frame({ t, ...placeAt(p, t) }, D).letters.map((l) => l.alpha);
        if (t > 16.95) seen.push({ waits: Math.min(...alphas), sung: Math.max(...alphas) });
      }
      const ahead = { full: AHEAD, soft: AHEAD_SOFT, off: 1 };
      expect(seen[0].waits).toBeCloseTo(ahead[from], 2);
      expect(seen.at(-1)!.waits).toBeCloseTo(ahead[to], 2);
      seen.slice(1).forEach((now, i) => expect(Math.abs(now.waits - seen[i].waits)).toBeLessThan(0.04));
      expect(Math.min(...seen.map((x) => x.sung))).toBe(1);
      expect(s.errors).toEqual([]);
    }, 60000);

  /** how far every number the picture is drawn with lies apart in two frames */
  const apart = (a: Shot, b: Shot) => {
    const of = (s: Shot) => new Map(s.draws.flatMap((d) => Object.entries(d.uniforms).map(([name, v]) => [`${d.program}.${name}`, [v].flat()] as const)));
    const there = of(b);
    return new Map([...of(a)].map(([name, v]) => [name, Math.max(...v.map((n, k) => Math.abs(n - (there.get(name)?.[k] ?? n))))] as const));
  };

  for (const [name, song] of [
    ["看板", () => posterSong("print")],
    ["雕塑", pieceSong],
  ] as const)
    it(`${name}: the picture slides over to it`, async () => {
      const p = song();
      // (just after a beat of the chorus)
      const press = 34.2;
      const run = async (levelAt: (t: number) => Level) => {
        let level = levelAt(0);
        const s = await open(set(p, level));
        const shots: Shot[] = [];
        for (let t = press - 3; t < press + 0.4; t += D) {
          if (levelAt(t) !== level) s.setProject(set(p, (level = levelAt(t))));
          const shot = s.frame({ t, ...placeAt(p, t) }, D);
          if (t >= press) shots.push(shot);
        }
        expect(s.errors).toEqual([]);
        await s.close();
        return shots;
      };
      const before = await run(() => "full");
      const after = await run(() => "soft");
      const slid = await run((t) => (t < press ? "full" : "soft"));
      const way = [...apart(before[0], after[0])].filter(([, d]) => d > 0.01);
      expect(way.length).toBeGreaterThan(6);
      // the first frame goes a small part of the way…
      const first = apart(before[0], slid[0]);
      for (const [what, d] of way) expect(first.get(what)! / d, what).toBeLessThan(0.2);
      // …and after a third of a second it is all there (but the scene's own clock, which has heard more until then)
      const last = apart(after[20], slid[20]);
      for (const [what, d] of way) if (!/uPh$|uEye|uFar/.test(what)) expect(last.get(what)! / d, what).toBeLessThan(0.1);
    }, 60000);
});

describe("a scene key over a 雕塑 or a 看板 (round 46)", () => {
  /** what the camera and the finish do to the picture in this frame */
  const lit = (s: Shot) => {
    const f = s.of("finish")?.uniforms;
    const n = (x: unknown) => (typeof x === "number" ? x : 0);
    return { way: 960 * (zoomOf(s) - 1), glow: n(f?.uGlow), grade: n(f?.uGrade), burn: n(f?.uHit) };
  };
  type Lit = ReturnType<typeof lit>;

  for (const [name, song] of [["雕塑", pieceSong], ["看板", () => posterSong("showtime")]] as const)
    it(`${name}: the camera and the finish of the scene come with it, and go with it`, async () => {
      const p = song();
      const s = await open(p);
      const D = 1 / 60;
      const seen: { t: number; now: Lit }[] = [];
      for (let t = 28; t < 32; t += D) seen.push({ t, now: lit(s.frame({ t, ...placeAt(p, t), overrides: { ...DEFAULT_OVERRIDES, scene: t >= 29 && t < 30.5 ? "nebula" : null } }, D)) });
      const at = (t: number) => seen.find((x) => x.t >= t)!.now;
      // the song's own picture is neither enlarged nor finished once more…
      for (const t of [28.9, 31.9]) expect(at(t)).toEqual({ way: 0, glow: 0, grade: 0, burn: 0 });
      // …the scene is, in the first frame of neither key
      expect(at(30.4).way).toBeGreaterThan(8);
      expect(at(30.4).glow).toBeGreaterThan(0.8);
      expect(at(30.4).grade).toBeCloseTo(1);
      const step = (key: keyof Lit) => Math.max(...seen.slice(1).map((x, i) => Math.abs(x.now[key] - seen[i].now[key])));
      expect(step("way")).toBeLessThan(2);
      expect(step("glow")).toBeLessThan(0.08);
      expect(step("grade")).toBeLessThan(0.08);
      expect(s.errors).toEqual([]);
    }, 60000);
});

describe("a photograph in 避開歌詞 (round 46)", () => {
  const smooth = (a: number, b: number, x: number) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  /** the media pass's own `boxMask` */
  const clear = (u: number, v: number, b: number[]) => {
    const h = [0.5 * (b[2] - b[0]) + 0.04, 0.5 * (b[3] - b[1]) + 0.06];
    const dx = Math.abs(u - 0.5 * (b[0] + b[2])) * (16 / 9) - h[0] * (16 / 9) + 0.06;
    const dy = Math.abs(v - 0.5 * (b[1] + b[3])) - h[1] + 0.06;
    return 1 - smooth(-0.02, 0.16, Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 0.06);
  };
  /** how far the photograph is gone at 32 × 18 places of the wall */
  const gone = (s: Shot): number[] => {
    const u = s.of("media")!.uniforms as { uLyricBox: number[]; uWas: number[]; uMove: number[]; uLyricAmt: number };
    return Array.from({ length: 576 }, (_, i) => {
      const at = [((i % 32) + 0.5) / 32, (Math.floor(i / 32) + 0.5) / 18] as const;
      const here = clear(...at, u.uLyricBox) * u.uMove[0];
      const was = clear(...at, u.uWas) * u.uMove[1];
      return (here + was - here * was) * u.uLyricAmt;
    });
  };
  /** the most that any place of the wall changes in one frame, while three lines follow one another in different places */
  const most = async (p: Project, frame: (t: number) => Shot | Promise<Shot>) => {
    let was: number[] | null = null;
    let step = 0;
    let boxes = 0;
    let box = "";
    for (let k = 0; k < 830; k++) {
      const shot = await frame(10 + k / 60);
      const now = gone(shot);
      if (was) step = Math.max(step, ...now.map((x, i) => Math.abs(x - was![i])));
      was = now;
      const b = (shot.of("media")!.uniforms.uLyricBox as number[]).map((v) => v.toFixed(3)).join();
      if (b !== box) boxes++;
      box = b;
    }
    return { step, boxes };
  };

  it("makes way from one line to the next, and no place of the wall blinks", async () => {
    const p = photoSong("mask-lyrics");
    const s = await open(p);
    const live = await most(p, (t) => s.frame({ t, ...placeAt(p, t) }, 1 / 60));
    expect(s.errors).toEqual([]);
    await s.close();
    const e = await openExport(p);
    close = e.close;
    const file = await most(p, (t) => e.frame(t));
    expect(e.errors).toEqual([]);
    for (const x of [live, file]) {
      expect(x.boxes).toBeGreaterThan(2);
      expect(x.step).toBeLessThan(0.35);
    }
  }, 90000);

  it("leaves with an arriving section as it was, and does not light up where the last words stood", async () => {
    for (const kind of ["flash", "bloom"] as const) {
      const base = photoSong("mask-lyrics");
      const line = (id: string, words: string, start: number, end: number) => ({ id, text: words, start, end });
      const sections = base.plan!.sections.map((x, i) => (i === 2 ? { ...x, transitionIn: kind } : x));
      const p = { ...base, plan: { ...base.plan!, sections }, lyrics: { ...base.lyrics, lines: [line("a", "把燈調暗等你回來", 20.5, 24), line("b", "跟著我唱這一句", 26, 29)] } } as Project;
      /** the most of the photograph there is in the middle of the last line, before the bar and after it, and beside it */
      const under = async (frame: (t: number) => Shot | Promise<Shot>) => {
        let box: number[] = [];
        const most = { before: 0, after: 0, beside: 0 };
        for (let k = -60; k < 40; k++) {
          const shot = await frame(24 + k / 60);
          const u = shot.of("media")?.uniforms as { uLyricBox: number[]; uWas: number[]; uMove: number[]; uLyricAmt: number; uWA?: number; uWB?: number } | undefined;
          if (!u) continue;
          if (k < 0) box = u.uLyricBox;
          const at = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const;
          const here = clear(...at, u.uLyricBox) * u.uMove[0];
          const was = clear(...at, u.uWas) * u.uMove[1];
          const weight = (u.uWA ?? 0) + (u.uWB ?? 0);
          const there = weight * (1 - (here + was - here * was) * u.uLyricAmt);
          if (k === -1) most.before = there;
          if (k >= 0) [most.after, most.beside] = [Math.max(most.after, there), Math.max(most.beside, weight)];
        }
        return most;
      };
      const s = await open(p);
      const live = await under((t) => s.frame({ t, ...placeAt(p, t + 1e-6) }));
      expect(s.errors).toEqual([]);
      await s.close();
      const e = await openExport(p);
      close = e.close;
      await e.frame(22);
      const file = await under((t) => e.frame(t + 1e-6));
      expect(e.errors).toEqual([]);
      for (const x of [live, file]) {
        expect(x.before, kind).toBeLessThan(0.05);
        expect(x.beside, kind).toBeGreaterThan(0.6);
        expect(x.after, kind).toBeLessThan(0.25);
      }
      await e.close();
    }
  }, 90000);
});
