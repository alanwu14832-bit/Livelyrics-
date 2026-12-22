// 音樂祭看板 (round 43) through the designers: every path that makes a plan gives it a poster, a stored plan
// without one stays without, an operator's 「關閉」 is kept, Claude's proposal is read field by field, the scene
// step asks only for the model that is printed, and 看成品 may change the poster once.

import { afterEach, describe, expect, it, vi } from "vitest";
import { INK_SET_IDS, INK_SETS } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLE_INFO, POSTER_STYLES, type Poster } from "@/lib/poster/spec";
import { DesignPlanSchema } from "@/lib/schema";
import { selfCheckConfig } from "@/lib/stage/program/self-check-config";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import { validateProgram } from "@/lib/stage/program/validate";
import type { DesignPlan } from "@/lib/types";
import { planHash } from "@/lib/plan-hash";
import { frameThumb } from "../thumb";
import { designParams } from "./claude";
import { buildDirections, DirectionDraftSchema, DIRECTIONS_SYSTEM, normalizeDirectionDrafts, offlineDirectionSpecs } from "./directions";
import { designSceneProgram, designSong, normalizePlan, offlineDesign, proposeDirections, reviewPoster } from "./index";
import { checkPlan } from "./manual-reply";
import { buildManualPrompt } from "./manual";
import { jsonOutputFormat } from "./output-schema";
import { choosePoster, posterInput } from "./poster-choice";
import { buildPosterScenePrompt, modelFormat, POSTER_REVIEW_SYSTEM, POSTER_SCENE_SYSTEM, PosterReviewDraftSchema, PosterSceneDraftSchema } from "./poster-scene";
import { SCENE_SYSTEM } from "./scene-program";
import type { SceneReviewFrame } from "./scene-review";
import { auditInput, auditSong } from "./testing/audit-songs";
import { fakeTransport, message, text } from "./testing/fake-claude";
import { demoInput } from "./testing/fixtures";
import type { DesignRequest } from "./types";

afterEach(() => vi.unstubAllEnvs());

const req = (over: Partial<DesignRequest> = {}): DesignRequest => ({ ...demoInput(), research: null, ...over });
const base = offlineDesign(demoInput());
const bare: DesignPlan = { ...base, poster: undefined };
const poster = (over: Partial<Poster> = {}): Poster => ({ on: true, style: "print", inks: "ember", subject: "tram", glyph: "歌", vary: 3, ...over });
const withIt = (over: Partial<Poster> = {}): DesignPlan => ({ ...bare, poster: poster(over) });
const answer = (body: unknown) => message([text(JSON.stringify(body))], "end_turn", { model: "m1" });
const deps = (t: ReturnType<typeof fakeTransport>) => ({ transport: t, configured: true, model: "m1" });
const free = { configured: false };
const systemOf = (t: ReturnType<typeof fakeTransport>, i = 0) => (t.calls[i].system as Array<{ text: string }>)[0].text;
const promptOf = (t: ReturnType<typeof fakeTransport>, i = 0) => {
  const c = t.calls[i].messages[0].content;
  return typeof c === "string" ? c : ((c[c.length - 1] as { text: string }).text ?? "");
};

/** What Claude writes for the design call: the plan with a poster proposal. */
function draftPlan(proposal?: unknown): Record<string, unknown> {
  const d = JSON.parse(JSON.stringify(bare)) as Record<string, unknown>;
  delete d.sceneProgram;
  delete d.transitionCharacter;
  if (proposal !== undefined) d.poster = proposal;
  return d;
}

describe("a plan and its poster", () => {
  it("the offline designer's plan has one, on; it survives normalization and the schema", async () => {
    expect(base.poster).toMatchObject({ on: true });
    expect(DesignPlanSchema.parse(base).poster).toEqual(base.poster);
    const plan = await designSong(req(), {}, free);
    expect(plan.poster!.on).toBe(true);
    expect(normalizePlan(plan, req(), { typeSystem: "keep" }).poster).toEqual(plan.poster);
  });

  it("a stored plan without a poster stays without one; an unknown style is dropped", () => {
    expect(normalizePlan(bare, req(), { typeSystem: "keep" }).poster).toBeUndefined();
    expect(normalizePlan(bare, req()).poster).toBeUndefined();
    expect(normalizePlan({ ...bare, poster: { on: true, style: "disco" } }, req()).poster).toBeUndefined();
    expect(normalizePlan({ ...bare, poster: { on: false, style: "wave", inks: "x", subject: "unicorn", glyph: "海浪", vary: 2 } }, req()).poster).toEqual({ on: false, style: "wave", inks: INK_SET_IDS[0], subject: "own", glyph: "海", vary: 2 });
  });

  it("designed again: off stays off; an edit and a kept world keep the poster; a new direction prints another", async () => {
    const off = { ...withIt({ style: "wave" }), poster: poster({ style: "wave", on: false }) };
    expect((await designSong(req({ previous: off }), {}, free)).poster!.on).toBe(false);
    expect((await designSong(req({ previous: off, instruction: "換一個新方向" }), {}, free)).poster!.on).toBe(false);
    const worn = withIt({ style: "wave", inks: "moss" });
    expect((await designSong(req({ previous: worn, instruction: "黑白" }), {}, free)).poster).toEqual(worn.poster);
    expect((await designSong(req({ previous: worn, keepWorld: true }), {}, free)).poster).toEqual(worn.poster);
    const fresh = await designSong(req({ previous: base, instruction: "換一個新方向" }), {}, free);
    expect(fresh.poster!.style).not.toBe(base.poster!.style);
    expect(fresh.poster!.inks).not.toBe(base.poster!.inks);
    // a design from before there were posters keeps its look through an edit and a re-research; another direction is a poster
    for (const instruction of ["黑白", "嗯哼"]) expect((await designSong(req({ previous: bare, instruction }), {}, free)).poster).toBeUndefined();
    expect((await designSong(req({ previous: bare, keepWorld: true }), {}, free)).poster).toBeUndefined();
    expect((await designSong(req({ previous: bare, instruction: "黑白" }), {}, deps(fakeTransport([answer(draftPlan({ style: "collage", inks: "moss", subject: "none", glyph: "", reason: "" }))])))).poster).toBeUndefined();
    expect((await designSong(req({ previous: bare, instruction: "換一個新方向" }), {}, free)).poster!.on).toBe(true);
  });

  it("LIVELYRICS_POSTER=off: new designs keep a poster that is not shown", async () => {
    vi.stubEnv("LIVELYRICS_POSTER", "off");
    expect((await designSong(req(), {}, free)).poster!.on).toBe(false);
    expect((await designSong(req(), {}, deps(fakeTransport([answer(draftPlan({ style: "collage", inks: "moss", subject: "none", glyph: "", reason: "" }))])))).poster).toMatchObject({ on: false, style: "collage" });
  });
});

describe("Claude chooses", () => {
  it("the schema offers the poster and the rules teach the look: every style, every ink set with its grounds", () => {
    const p = designParams(req(), "m1");
    const schema = JSON.stringify(p.output_config);
    expect(schema).toContain('"poster"');
    expect(schema).toContain('"monolith"');
    const system = (p.system as Array<{ text: string }>)[0].text;
    expect(system).toContain("# 音樂祭看板 poster");
    for (const id of POSTER_STYLES) expect(system).toContain(`- ${id}（${POSTER_STYLE_INFO[id].label}）`);
    for (const id of INK_SET_IDS) expect(system).toContain(`- ${id}（${INK_SETS[id].label}）：${INK_SETS[id].calm.ground}／${INK_SETS[id].rise.ground}／${INK_SETS[id].loud.ground}／${INK_SETS[id].flip.ground}`);
    expect(system).toContain("不是最安全的一組");
    expect(buildManualPrompt(req(), { target: "plan" }).prompt).toContain("# 音樂祭看板 poster");
  });

  it("a proposal is taken as it is, without counting as a broken field; its reason is told", async () => {
    const logs: string[] = [];
    const plan = await designSong(req(), { onLog: (m) => logs.push(m) }, deps(fakeTransport([answer(draftPlan({ style: "collage", inks: "moss", subject: "umbrella", glyph: "範", reason: "浪花撕成紙邊" }))])));
    expect(plan.poster).toMatchObject({ on: true, style: "collage", inks: "moss", subject: "umbrella", glyph: "範" });
    expect(logs.join("\n")).toContain("音樂祭看板：「撕紙拼貼」配「青苔」。浪花撕成紙邊");
    expect(logs.join("\n")).not.toContain("欄位不符合規格");
  });

  it("missing or wrong fields are the song's own choice", async () => {
    const own = choosePoster(posterInput(demoInput(), bare));
    const bad = await designSong(req(), {}, deps(fakeTransport([answer(draftPlan({ style: "disco", inks: "moss", subject: "a dragon", glyph: "的" }))])));
    expect(bad.poster).toEqual({ ...own, inks: "moss" });
    for (const none of [undefined, null, "x"]) expect((await designSong(req(), {}, deps(fakeTransport([answer(draftPlan(none))])))).poster).toEqual(own);
    // Claude failed: the offline design has its own
    expect((await designSong(req(), {}, deps(fakeTransport([new Error("boom")])))).poster).toEqual(own);
  });

  it("asks for the song's own model: the wish waits for the scene step, on a style that prints one", async () => {
    const wish = async (style: string) => (await designSong(req(), {}, deps(fakeTransport([answer(draftPlan({ style, inks: "moss", subject: "own", glyph: "" }))])))).poster!;
    for (const style of ["print", "labels", "collage", "concrete"]) expect((await wish(style)).subject, style).toBe("own");
    for (const style of ["billboard", "monolith"]) expect((await wish(style)).subject, style).toBe("none");
    // the step that was to build it got no answer: the song's other choice is printed, never an empty half of a wall
    const plan = { ...bare, sceneProgram: { ...bare.sceneProgram!, sculpture: undefined }, poster: poster({ style: "print", subject: "own" }) };
    const r = await designSceneProgram(req(), plan, {}, deps(fakeTransport([new Error("boom")])));
    expect(r.poster!.subject).not.toBe("own");
  });

  it("a claude.ai reply: the same reading", () => {
    const ok = checkPlan(draftPlan({ style: "matrix", inks: "night", subject: "none", glyph: "", reason: "" }), req());
    expect(ok.ok && ok.plan.poster).toMatchObject({ on: true, style: "matrix", inks: "night", subject: "none", glyph: "" });
    expect(ok.ok && ok.notes.join()).not.toMatch(/poster/);
    const off = checkPlan(draftPlan({ style: "matrix" }), req({ previous: { ...bare, poster: poster({ on: false }) } }));
    expect(off.ok && off.plan.poster).toMatchObject({ on: false, style: "matrix" });
  });
});

describe("three directions", () => {
  const now = "2026-12-22T00:00:00.000Z";
  it("print three different posters, offline and from Claude, also when it repeats itself", async () => {
    for (const key of ["demo", "ballad", "punk", "citypop", "instrumental"]) {
      const r = { ...auditInput(auditSong(key)), research: null };
      const posters = buildDirections(offlineDirectionSpecs(r), r, { engine: "offline", now }).map((d) => normalizePoster(d.plan.poster)!);
      expect(posters, key).toHaveLength(3);
      expect(new Set(posters.map((p) => p.style)).size, key).toBe(3);
      expect(new Set(posters.map((p) => p.inks)).size, key).toBe(3);
    }
    const r = req();
    const offline = offlineDirectionSpecs(r);
    const same = { style: "billboard", inks: "acid", subject: "none", glyph: "", reason: "" };
    const raw = {
      directions: ["一", "二", "三"].map((name, i) => ({ name: `方向${name}`, palette: [{ hex: "#0a0a10" }, { hex: ["#c02040", "#20c040", "#2040c0"][i] }, { hex: "#f0f0f0" }], poster: i === 2 ? { ...same, style: "wave" } : same })),
    };
    const specs = normalizeDirectionDrafts(raw, r, offline);
    const posters = buildDirections(specs, r, { engine: "claude", now }).map((d) => d.plan.poster!);
    expect(posters[0]).toMatchObject({ style: "billboard", inks: "acid" });
    expect(posters[2].style).toBe("wave");
    expect(new Set(posters.map((p) => p.style)).size).toBe(3);
    expect(new Set(posters.map((p) => p.inks)).size).toBe(3);
    expect(JSON.stringify(jsonOutputFormat(DirectionDraftSchema))).toContain('"poster"');
    expect(DIRECTIONS_SYSTEM).toContain("# 音樂祭看板 poster");
  });

  it("a song whose poster is switched off proposes directions with theirs off", async () => {
    const set = await proposeDirections(req({ previous: { ...bare, poster: poster({ on: false }) } }), {}, free);
    expect(set.directions.every((d) => d.plan.poster?.on === false)).toBe(true);
  });
});

const lighthouse = { name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.9 }, dark: { color: "pri", kind: "matte", tone: 0.08 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, top: 0.34, h: 2.2 }, { shape: "box", mat: "dark", size: [0.9, 0.4, 0.9], at: [0, 2.4, 0] }] };

describe("the scene step of a poster song", () => {
  it("asks for the printed model alone, in a request far shorter than the GLSL one", async () => {
    const t = fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "港口的燈塔。", poster: null })]);
    const r = await designSceneProgram(req(), withIt(), {}, deps(t));
    expect(t.calls).toHaveLength(1);
    const system = systemOf(t);
    expect(system).toBe(POSTER_SCENE_SYSTEM);
    for (const word of ["30 公尺", "兩種油墨", "輪廓", "不用 glow 和 glass", "tone", '"shape"']) expect(system).toContain(word);
    expect(system).not.toContain("vec3 scene");
    expect(system.length + promptOf(t).length).toBeLessThan(SCENE_SYSTEM.length + 20_000);
    expect(promptOf(t)).toContain("style print（網點海報）");
    expect(JSON.stringify(t.calls[0].output_config)).not.toContain("source");
    // the model is the song's own, printed; the design underneath is that model on a backdrop, the drawing kept
    expect(r).toMatchObject({ engine: "claude", model: "m1", poster: { ...poster(), subject: "own" } });
    expect(storedSculpture(r.program.sculpture)?.name).toBe("燈塔");
    expect(r.program).toMatchObject({ engine: "claude", title: "燈塔", enabled: true, concept: "港口的燈塔。" });
    expect(validateProgram(r.program.source).ok).toBe(true);
    expect(r.program.sections.map((s) => s.sectionId)).toEqual(base.sections.map((s) => s.id));
    expect((r.program.replaced as { source: string }).source).toBe(base.sceneProgram!.source);
    expect(DesignPlanSchema.safeParse({ ...bare, sceneProgram: r.program, poster: r.poster }).success).toBe(true);
    expect(jsonOutputFormat(PosterSceneDraftSchema).type).toBe("json_schema");
  });

  it("in production the picture underneath passes the same self-check as a library model's", async () => {
    selfCheckConfig.enabled = true;
    try {
      const r = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })])));
      expect(r.program.check!.passed).toBeGreaterThanOrEqual(r.program.check!.total - 1);
    } finally {
      selfCheckConfig.enabled = false;
    }
  }, 60_000);

  it("the model format is the doc's, without the paragraphs about a GLSL backdrop", () => {
    expect(modelFormat()).toMatch(/^JSON 格式/);
    expect(modelFormat()).toContain("範例：");
    expect(modelFormat()).not.toContain("source 只畫");
    expect(modelFormat("別的")).toBe("別的");
  });

  it("may correct the style, the inks and the character; a wrong correction is ignored", async () => {
    const run = (p: unknown) => designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: p })])));
    expect((await run({ style: "labels", inks: "taxi", glyph: "燈" })).poster).toEqual(poster({ style: "labels", inks: "taxi", glyph: "燈", subject: "own" }));
    expect((await run({ style: "nope", inks: "nope", glyph: "的" })).poster).toEqual(poster({ subject: "own" }));
  });

  it("a refused model goes back once with the reasons; then the poster keeps what it had", async () => {
    const bad = answer({ sculpture: '{"parts":[{"shape":"teapot"}]}', concept: "", poster: null });
    const t = fakeTransport([bad, answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })]);
    expect((await designSceneProgram(req(), withIt(), {}, deps(t))).poster!.subject).toBe("own");
    expect(promptOf(t, 1)).toContain("teapot");
    for (const script of [[bad, bad], [new Error("boom")], [answer({ sculpture: "piece:ribbon/silver", concept: "", poster: null }), bad]]) {
      const r = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport(script)));
      expect(r).toMatchObject({ engine: "offline", poster: poster() });
      expect(r.program).toEqual(bare.sceneProgram);
    }
    const lib = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: "library:door", concept: "", poster: null })])));
    expect(lib.poster!.subject).toBe("door");
    expect(lib.program).toEqual(bare.sceneProgram);
  });

  it("a style that prints no picture needs no call; only words that ask for a thing do", async () => {
    for (const p of [poster({ style: "billboard" }), poster({ style: "wave" }), poster({ style: "monolith" }), poster({ style: "concrete", subject: "none" })]) {
      const t = fakeTransport([]);
      const r = await designSceneProgram(req(), { ...bare, poster: p }, {}, deps(t));
      expect(t.calls, p.style).toHaveLength(0);
      expect(r.skipped).toContain("不需要另外做畫面");
      expect(r.program).toEqual(bare.sceneProgram);
      expect(r.poster).toEqual(p);
    }
    const made = () => fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })]);
    const named = made();
    await designSceneProgram(req(), withIt({ style: "concrete", subject: "umbrella" }), {}, deps(named));
    expect(named.calls).toHaveLength(1);
    const asked = made();
    await designSceneProgram(req({ instruction: "做一座燈塔" }), withIt({ style: "wave", subject: "none" }), {}, deps(asked));
    expect(promptOf(asked)).toContain("做一座燈塔");
    // a note about something else is not paid for
    const other = made();
    const r = await designSceneProgram(req({ instruction: "副歌再亮一點" }), withIt({ style: "billboard", subject: "none" }), {}, deps(other));
    expect(other.calls).toHaveLength(0);
    expect(r.poster!.subject).toBe("none");
  });

  it("「重新產生畫面」 without Claude arranges the sheets anew and never throws a written model away", async () => {
    const r = await designSceneProgram(req(), withIt(), {}, free, { salt: 1, redraw: true });
    expect(r.poster!.vary).toBe(4);
    const own = { ...withIt({ subject: "own" }), sceneProgram: { ...bare.sceneProgram!, engine: "claude" as const, sculpture: { data: lighthouse } } };
    const kept = await designSceneProgram(req(), own, {}, free, { salt: 1, redraw: true });
    expect(kept.program).toEqual(own.sceneProgram);
    expect(kept.poster).toEqual({ ...own.poster, vary: 4 });
  });

  it("an instruction hands back the model it is about; with the poster off the GLSL picture is asked for", async () => {
    const own = { ...withIt({ subject: "own" }), sceneProgram: { ...bare.sceneProgram!, sculpture: { data: lighthouse } } };
    expect(buildPosterScenePrompt(req({ instruction: "矮一點" }), own, poster())).toContain('"name":"燈塔"');
    const t = fakeTransport([new Error("stop here")]);
    const r = await designSceneProgram(req(), withIt({ on: false }), {}, deps(t));
    expect(systemOf(t)).toBe(SCENE_SYSTEM);
    expect(r.poster).toBeUndefined();
  });
});

describe("看成品 of a poster", () => {
  const frames: SceneReviewFrame[] = [{ state: "chorus", sectionId: base.sections.find((s) => s.kind === "chorus")!.id, t: 30, image: { mediaType: "image/jpeg", data: "/9j/AAAA" } }];
  const look = (body: unknown, plan = withIt()) => {
    const t = fakeTransport([body instanceof Error ? body : answer(body)]);
    return reviewPoster(req(), plan, frames, {}, deps(t)).then((r) => ({ ...r, t }));
  };

  it("asks about the printed sheets, in its own short prompt", async () => {
    const { t, program, poster: p } = await look({ seen: "字很大。", verdict: "keep", notes: "一眼就讀得到。", poster: null });
    expect(systemOf(t)).toBe(POSTER_REVIEW_SYSTEM);
    const content = t.calls[0].messages[0].content as Array<{ type: string }>;
    expect(content.map((c) => c.type)).toEqual(["text", "image", "text"]);
    expect(promptOf(t)).toContain("style print（網點海報）、inks ember（橘火）、subject tram、glyph「歌」、vary 3");
    expect(promptOf(t)).toContain('subject 不能填 "own"');
    expect(promptOf(t)).not.toContain("vec3 scene");
    expect(jsonOutputFormat(PosterReviewDraftSchema).type).toBe("json_schema");
    expect(p).toEqual(poster());
    expect(program).toEqual({ ...bare.sceneProgram, review: expect.objectContaining({ verdict: "keep", notes: "一眼就讀得到。", frames: 1, model: "m1" }) });
  });

  it("changes the four choices once, never the program; a choice that does not exist is not one", async () => {
    const r = await look({ seen: "", verdict: "revise", notes: "桃紅太吵，換成海與珊瑚。", poster: { style: "print", inks: "teal", subject: "umbrella", vary: 12 } });
    expect(r.poster).toEqual(poster({ inks: "teal", subject: "umbrella", vary: 12 }));
    expect(r.program).toEqual({ ...bare.sceneProgram, review: expect.objectContaining({ verdict: "revised", notes: "桃紅太吵，換成海與珊瑚。" }) });
    const none = await look({ seen: "還好。", verdict: "revise", notes: "", poster: { style: "disco", inks: "??", subject: "own", vary: 3 } });
    expect(none.poster).toEqual(poster());
    expect(none.program.review!.verdict).toBe("keep");
    expect((await look({ seen: "", verdict: "keep", notes: "", poster: { style: "wave", inks: "teal", subject: "none", vary: 1 } })).poster).toEqual(poster());
  });

  it("a failed turn is recorded, and nothing changes", async () => {
    const r = await look(new Error("overloaded"));
    expect(r.poster).toEqual(poster());
    expect(r.program.review).toMatchObject({ verdict: "failed", notes: expect.stringMatching(/^看成品沒有完成：/) });
    await expect(reviewPoster(req(), bare, frames, {}, free)).rejects.toThrow("沒有看板");
  });
});

it("the library card of a poster song wears its inks, under the stored plan's hash", () => {
  const input = demoInput();
  const card = (plan: DesignPlan) => frameThumb({ plan, meta: input.meta, analysis: input.analysis, lyrics: input.lyrics } as never)!;
  const plan = withIt();
  const printed = card(plan);
  const design = card(bare).url;
  expect(printed).toMatchObject({ kind: "frame", plan: planHash(plan) });
  expect(printed.url).not.toBe(design);
  expect(card(withIt({ on: false })).url).toBe(design);
}, 30_000);
