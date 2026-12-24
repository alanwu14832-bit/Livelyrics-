// The whole live stage: what its parts do together, frame by frame (test-stage.ts).

import { afterEach, describe, expect, it } from "vitest";
import { movedBy } from "@/lib/shift";
import type { Groove } from "@/lib/stage/groove";
import { DEFAULT_OVERRIDES, type StageState } from "@/lib/stage/protocol";
import type { Project } from "@/lib/types";
import { AHEAD, AHEAD_SOFT } from "@/lib/type/sung";
import { demoSong, modelSong, openExport, openStage, photoSong, pieceSong, placeAt, posterSong, type Letter, type Shot } from "./test-stage";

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
});
