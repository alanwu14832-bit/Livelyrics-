// 立體主角 made in Blender whose file comes late (round 47): what the wall shows meanwhile, how it changes over, and how
// long a video and a still wait for it. The next song's file is in warm.test.ts, the loader itself in baked.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPreview, runExport } from "@/components/export/runExport";
import { normalizePoster } from "@/lib/poster/spec";
import { StageRenderer } from "@/lib/stage/gl/renderer";
import type { StageOverrides } from "@/lib/stage/protocol";
import { askBaked } from "@/lib/stage/sculpture/baked/store";
import { SculpturePass } from "@/lib/stage/sculpture/gl";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import type { Project } from "@/lib/types";
import { demoSong, figureSong, fileComes, modelFile, openExport, openStage, placeAt } from "./test-stage";

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});

/** A network that answers nothing. (What hangs is let go when nobody waits for it.) */
const silent = (_url: string, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason)));

const F = 1 / 30;
/** A wall in a hall whose network answers nothing. Its clock goes with its frames, and by `look` ms each time somebody looks at it. */
async function wall(p: Project, look = 0) {
  vi.stubGlobal("fetch", silent);
  const s = await openStage(p);
  close = s.close;
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => (now += look));
  let t = 10;
  /** What the subject is made from in each frame, and how much of it is there. */
  const run = (song: Project, seconds: number, overrides: Partial<StageOverrides> = {}) =>
    Array.from({ length: Math.round(seconds / F) }, () => {
      now += F * 1000;
      t = t + F < 60 ? t + F : 10;
      const shot = s.frame({ projectId: song.id, t, ...placeAt(song, t), overrides } as Parameters<typeof s.frame>[0], F);
      return { from: s.inside<StageRenderer>("renderer").sculptureFrom, show: (shot.of("lay")?.uniforms.uShow as number | undefined) ?? 0 };
    });
  return { ...s, run };
}

/** The model of a song with one (figureSong). */
const modelOf = (p: Project) => storedSculpture(p.plan!.sceneProgram!.sculpture)!;
type Seen = { from: string; show: number };
/** Nothing of it appears, goes or changes over in one frame. */
function smooth(seen: readonly Seen[]) {
  // (going, in 0.4 s, is the quickest of it)
  for (let i = 1; i < seen.length; i++) {
    expect(Math.abs(seen[i].show - seen[i - 1].show), `frame ${i}`).toBeLessThan(0.13);
    if (seen[i].from !== seen[i - 1].from) expect(Math.max(seen[i].show, seen[i - 1].show), `frame ${i}`).toBeLessThan(0.1);
  }
}

describe("on the wall", () => {
  it("its parts give way to the one made in Blender without a jump, also when that comes while they are still coming up", async () => {
    const p = figureSong("umbrella");
    const s = await wall(p);
    const seen = s.run(p, 8.2);
    expect(seen.at(-1)!.from).toBe("parts");
    expect(seen.at(-1)!.show).toBeGreaterThan(0.02);
    expect(seen.at(-1)!.show).toBeLessThan(0.5);
    fileComes("umbrella");
    seen.push(...s.run(p, 3));
    smooth(seen);
    // (they come up whole first)
    const over = seen.findIndex((x) => x.from === "blender");
    expect(Math.max(...seen.slice(0, over).map((x) => x.show))).toBeGreaterThan(0.95);
    expect(seen.at(-1)).toEqual({ from: "blender", show: 1 });
    expect(s.errors).toEqual([]);
  }, 60000);

  const a = { id: "song-a" };
  for (const [what, id, away] of [
    ["黑場", "paper-boat", { blackout: true }],
    ["a scene that is black", "crane", { scene: "blackout" }],
    ["another song", "balloon", null],
  ] as const)
    it(`one whose file came while nobody saw it stands there from the first frame as Blender made it: after ${what}`, async () => {
      const p = figureSong(id, a);
      const other = demoSong({}, { id: "song-b" });
      const s = await wall(p);
      expect(s.run(p, 9.5).at(-1)).toEqual({ from: "parts", show: 1 });
      if (!away) s.setProject(other);
      const gone = (seconds: number) => s.run(away ? p : other, seconds, away ?? {});
      gone(1);
      fileComes(id);
      gone(1.5);
      if (!away) s.setProject(p);
      for (const x of s.run(p, 0.5)) expect(x).toEqual({ from: "blender", show: 1 });
      expect(s.errors).toEqual([]);
    }, 60000);

  it("…also when others have been looked into meanwhile, whose files are as late", async () => {
    const p = figureSong("peony", { id: "song-a" });
    const s = await wall(p);
    expect(s.run(p, 9.5).at(-1)).toEqual({ from: "parts", show: 1 });
    for (const id of ["keys", "candles", "lantern"]) {
      const other = figureSong(id, { id });
      s.setProject(other);
      s.run(other, 1.2);
    }
    s.setProject(p);
    s.run(p, 3);
    fileComes("peony");
    const seen = s.run(p, 2);
    smooth(seen);
    expect([seen[0].from, seen.at(-1)]).toEqual(["parts", { from: "blender", show: 1 }]);
    expect(s.errors).toEqual([]);
  }, 60000);

  it("the next song's parts, when nobody had the time to put them together, do not hold up its first frame: they come a moment later", async () => {
    const [p, next] = [demoSong({}, { id: "song-a" }), figureSong("tree", { id: "song-b" })];
    const s = await wall(p, 0.2);
    askBaked(modelOf(next));
    s.run(p, 9);
    s.setProject(next);
    const seen = s.run(next, 2);
    expect(seen.findIndex((x) => x.show > 0)).toBeGreaterThan(4);
    smooth(seen.slice(1));
    expect(seen.at(-1)).toEqual({ from: "parts", show: 1 });
    expect(s.errors).toEqual([]);
  }, 60000);

  // (print leaves out the people in a tram: its mesh there is not the one 電影感 draws)
  const sheet = demoSong({ poster: normalizePoster({ on: true, style: "print", inks: "signal", subject: "tram", glyph: "弦", vary: 1 }) ?? undefined });
  for (const [look, id, p] of [["電影感", "door", figureSong("door")], ["看板", "tram", sheet]] as const)
    it(`${look}: what the parts and then the file need is made between two frames, one thing at a time, none of it in a frame that shows them`, async () => {
      /** what was made before each frame, and in it */
      let made: string[][] = [];
      let drawing = 0;
      const over = (of: object, name: string, by: (was: () => unknown) => unknown) => {
        const all = of as Record<string, (...x: unknown[]) => unknown>;
        const was = all[name];
        vi.spyOn(all, name).mockImplementation(function (this: unknown, ...x: unknown[]) {
          return by(() => was.apply(this, x));
        });
      };
      over(StageRenderer.prototype, "idle", (was) => {
        made.push([]);
        return was();
      });
      for (const name of ["draw", "tone"])
        over(SculpturePass.prototype, name, (was) => {
          drawing++;
          try {
            return was();
          } finally {
            drawing--;
          }
        });
      for (const name of ["upload", "pair", "measure"])
        over(SculpturePass.prototype, name, (was) => {
          const done = was();
          if (done && (name !== "pair" || !pairs.has(done))) made.at(-1)!.push(`${name}${drawing ? " in a frame" : ""}`);
          if (name === "pair" && done) pairs.add(done);
          return done;
        });
      const pairs = new Set<unknown>();
      const s = await wall(p);
      // (a window's own first frame has everything to make)
      s.run(p, 1);
      made = [];
      // (not every sheet of a 看板 has its subject on it)
      const from = () => new Set(s.run(p, 14).map((x) => x.from).filter(Boolean));
      expect([...from()]).toEqual(["parts"]);
      fileComes(id);
      expect([...from()].at(-1)).toBe("blender");
      expect(Math.max(...made.map((x) => x.length))).toBe(1);
      // (how light or dark it is to be printed is measured in two poses, and only for what is printed)
      expect(made.flat()).toEqual(["upload", "pair", ...(look === "看板" ? ["measure", "measure"] : []), "upload"]);
      expect(s.errors).toEqual([]);
    }, 60000);
});

describe("in a file and a still", () => {
  it("取消 ends the wait for it", async () => {
    // (this window's page and graphics card; neither of the two below uses this stage)
    close = (await openExport(demoSong())).close;
    vi.stubGlobal("fetch", silent);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const p = figureSong("heart");
    const settings = { rate: { num: 30, den: 1 }, range: { start: 10, end: 12 }, variants: ["full"], audio: false };
    for (const make of [
      (signal: AbortSignal) => renderPreview(p, 20, 30, signal),
      (signal: AbortSignal) => runExport({ project: p, settings, dir: null, signal, onProgress: () => {}, plans: {}, audioCodec: {} } as unknown as Parameters<typeof runExport>[0]),
    ]) {
      const stop = new AbortController();
      const from = performance.now();
      setTimeout(() => stop.abort(), 100);
      await expect(make(stop.signal)).rejects.toThrow(/^已取消/);
      expect(performance.now() - from).toBeLessThan(5_000);
    }
  }, 30000);

  it("單格預覽 that had to do without it: pressed again, it is asked for at once", async () => {
    close = (await openExport(demoSong())).close;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const asked = vi.fn(async (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch")));
    vi.stubGlobal("fetch", asked);
    const p = figureSong("padlock");
    askBaked(modelOf(p));
    await new Promise((r) => setTimeout(r, 3_000));
    // (the first tries have failed, and a minute later the network is back: nobody has told the browser)
    const clock = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => clock() + 60_000);
    asked.mockImplementation(async () => new Response(modelFile("padlock")));
    const from = clock();
    expect((await renderPreview(p, 20, 30, new AbortController().signal)).warnings).toEqual([]);
    expect(clock() - from).toBeLessThan(4_000);
  }, 60000);

  it("a video whose subject lacks the fine grain of its surface says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => (url.includes("/skins/") ? new Response("no", { status: 404 }) : new Response(modelFile("guitar"))));
    const e = await openExport(figureSong("guitar"));
    close = e.close;
    expect(e.stage.modelFrom).toBe("none");
    expect(e.errors).toEqual(["warning: 立體主角的表面紋路沒有下載完成，影片裡的表面會比較平滑。請確認網路，再匯出一次。"]);
    await e.frame(24.5);
    expect(e.stage.modelFrom).toBe("blender");
  }, 60000);
});
