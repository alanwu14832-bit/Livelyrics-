import { afterEach, describe, expect, it, vi } from "vitest";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { wallModel } from "@/lib/poster/view";
import { bakedNow } from "@/lib/stage/sculpture/baked/store";
import { posterFaces } from "@/lib/type/poster";
import { createTypeSystem } from "@/lib/type/edit";
import type { Project } from "@/lib/types";
import { figureSong, modelFile } from "./test-stage";
import { ProjectWarmer, typeFaces } from "./warm";

const lyrics = testLyrics();
const plan = testPlan();
const typed = { ...plan, typeSystem: createTypeSystem("mv-card", { lines: lyrics.lines, sections: plan.sections, duration: 40 }) };
const project = (over: Partial<Project["plan"]> = {}, base: unknown = typed) => ({ id: "p1", meta: { title: "雨夜", duration: 40 }, lyrics, analysis: null, plan: { ...(base as object), ...over } }) as unknown as Project;

describe("the next song's faces, loaded before it is on stage", () => {
  it("are the ones its type is set in, not the design's typography", () => {
    const got = typeFaces(project())!;
    expect(got.fonts).toEqual(typed.typeSystem.fonts);
    expect(got.weights).toContain(700);
    for (const ch of `雨夜${lyrics.lines[0].text.replace(/\s/g, "")}`) expect(got.text).toContain(ch);
  });

  it("with a 音樂祭看板: that style's faces, and its large character", () => {
    const poster = { on: true, style: "showtime", inks: "show", subject: "none", glyph: "港", vary: 0 };
    const got = typeFaces(project({ poster } as never))!;
    const faces = posterFaces("showtime", 1);
    expect(got.fonts).toEqual({ cjk: faces.cjk, latin: faces.latin });
    expect(got.weights).toContain(faces.weight);
    expect(got.text).toContain("港");
  });

  it("a plan without 字體藝術 has none (its typography is loaded instead)", () => {
    expect(typeFaces(project({}, plan))).toBeNull();
    expect(typeFaces({ ...project(), plan: null } as Project)).toBeNull();
  });
});

describe("the next song's 立體主角, asked for before it is on stage (round 47)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** A network that is out until `back` (s); what was asked for, and when. */
  function network(back = Infinity) {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const began = performance.now();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const model = /models\/([\w-]+)\.bin/.exec(url)![1];
      asked.push(model);
      if (performance.now() - began < back * 1000) throw new TypeError("Failed to fetch");
      return new Response(modelFile(model));
    });
    return { of: (model: string) => asked.filter((x) => x === model).length, pass: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000) };
  }
  const real = setTimeout;

  it("goes on being asked for while the hall's network is out, and no longer once it is here", async () => {
    const { of, pass } = network(200);
    // (one that has no height maps to wait for)
    const song = figureSong("padlock");
    const now = () => bakedNow(wallModel(song.plan)!);
    const warmer = new ProjectWarmer();
    warmer.warm(song);
    await pass(200);
    expect(now()).toBe("none");
    // (one round of tries lasts two minutes: then a minute's rest, and the next)
    await pass(65);
    for (let i = 0; i < 1000 && typeof now() !== "object"; i++) await new Promise((r) => real(r, 5));
    expect(now()).toBeTypeOf("object");
    const asked = of("padlock");
    await pass(300);
    expect(of("padlock")).toBe(asked);
    warmer.destroy();
  });

  it("is left alone when another song is the next one, or when the window goes", async () => {
    const { of, pass } = network();
    const warmer = new ProjectWarmer();
    warmer.warm(figureSong("candles"));
    await pass(10);
    warmer.warm(figureSong("keys"));
    // (the round that was begun is seen through)
    await pass(150);
    const first = of("candles");
    await pass(300);
    expect(of("candles")).toBe(first);
    expect(of("keys")).toBeGreaterThan(8);
    warmer.destroy();
    await pass(150);
    const second = of("keys");
    await pass(300);
    expect(of("keys")).toBe(second);
  });
});
