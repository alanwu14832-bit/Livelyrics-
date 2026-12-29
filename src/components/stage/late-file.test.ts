// 立體主角 made in Blender whose file comes late (round 47): what the wall shows meanwhile, how it changes over, and how
// long a video and a still wait for it. The next song's file is in warm.test.ts, the loader itself in baked.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPreview, runExport } from "@/components/export/runExport";
import { normalizePoster } from "@/lib/poster/spec";
import type { StageRenderer } from "@/lib/stage/gl/renderer";
import type { StageOverrides } from "@/lib/stage/protocol";
import { SculpturePass } from "@/lib/stage/sculpture/gl";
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
/** A wall in a hall whose network answers nothing. Its clock goes with its frames. */
async function wall(p: Project) {
  vi.stubGlobal("fetch", silent);
  const s = await openStage(p);
  close = s.close;
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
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
    const show = seen.map((x) => x.show);
    // (going, in 0.4 s, is the quickest of it)
    for (let i = 1; i < show.length; i++) expect(Math.abs(show[i] - show[i - 1]), `frame ${i}`).toBeLessThan(0.13);
    // (they come up whole first; the change is made where there is nothing to be seen of either)
    const over = seen.findIndex((x) => x.from === "blender");
    expect(Math.max(...show.slice(0, over))).toBeGreaterThan(0.95);
    expect(Math.max(show[over - 1], show[over])).toBeLessThan(0.1);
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

  // (print leaves out the people in a tram: its mesh there is not the one 電影感 draws)
  const sheet = demoSong({ poster: normalizePoster({ on: true, style: "print", inks: "signal", subject: "tram", glyph: "弦", vary: 1 }) ?? undefined });
  for (const [look, id, p] of [["電影感", "door", figureSong("door")], ["看板", "tram", sheet]] as const)
    it(`${look}: what the parts and then the file need is made between two frames, none of it in a frame that shows them`, async () => {
      const made: string[] = [];
      let drawing = 0;
      const pass = SculpturePass.prototype as unknown as Record<string, (...x: unknown[]) => unknown>;
      const over = (name: string, by: (was: () => unknown) => unknown) => {
        const was = pass[name];
        vi.spyOn(pass, name).mockImplementation(function (this: unknown, ...x: unknown[]) {
          return by(() => was.apply(this, x));
        });
      };
      for (const name of ["draw", "tone"])
        over(name, (was) => {
          drawing++;
          try {
            return was();
          } finally {
            drawing--;
          }
        });
      for (const name of ["upload", "program"])
        over(name, (was) => {
          made.push(`${name}${drawing ? " in a frame" : ""}`);
          return was();
        });
      const s = await wall(p);
      // (a window's own first frame has everything to make)
      s.run(p, 1);
      made.length = 0;
      // (not every sheet of a 看板 has its subject on it)
      const from = () => new Set(s.run(p, 14).map((x) => x.from).filter(Boolean));
      expect([...from()]).toEqual(["parts"]);
      fileComes(id);
      expect([...from()].at(-1)).toBe("blender");
      expect(made.filter((x) => x.startsWith("upload"))).toHaveLength(2);
      expect(made.filter((x) => x.endsWith("in a frame"))).toEqual([]);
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
