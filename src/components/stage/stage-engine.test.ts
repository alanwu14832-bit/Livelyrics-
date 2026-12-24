// The whole live stage: what its parts do together, frame by frame (test-stage.ts).

import { afterEach, describe, expect, it } from "vitest";
import { movedBy } from "@/lib/shift";
import type { Groove } from "@/lib/stage/groove";
import type { StageState } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { demoSong, modelSong, openStage, placeAt, posterSong, type Letter, type Shot } from "./test-stage";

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
